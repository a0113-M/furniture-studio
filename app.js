(function () {
  'use strict';

  /* ================================================================== 两种运行模式
   * 1) GitHub 直连模式：github-config.js 里填了 owner / repo → 页面读 GitHub 仓库里的 repairs.json，
   *    管理员用有写权限的 GitHub Token 解锁并提交修改（不需要任何服务器）。
   * 2) 独立后台模式：owner / repo 留空 → 连接 backend/server.py 后台。
   */
  var GH_CFG = window.STUDIO_GITHUB || {};
  var GH = (GH_CFG && GH_CFG.owner && GH_CFG.repo) ? {
    owner: String(GH_CFG.owner).trim(),
    repo: String(GH_CFG.repo).trim(),
    branch: String(GH_CFG.branch || 'main').trim(),
    path: String(GH_CFG.path || 'repairs.json').replace(/^\/+/, '')
  } : null;
  var IS_GITHUB = !!GH;

  var API_BASE = String(window.FURNI_API_BASE || new URLSearchParams(location.search).get('api') || '').replace(/\/+$/, '');
  var TOKEN_KEY = IS_GITHUB ? 'furni_studio_github_token' : 'furni_studio_token';
  var TOKEN = '';
  try { TOKEN = localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { TOKEN = ''; }
  var isOwner = false;      // 是否可以编辑（GitHub 模式加载完成后直接可编辑；后台模式需登录）
  var ghVerified = false;   // GitHub 模式下本机是否已验证过 Token（保存/同步用）
  var pendingUnlock = null; // 验证 Token 成功后要继续执行的动作（保存 / 还原 / 导入）

  function saveToken() {
    try { if (TOKEN) localStorage.setItem(TOKEN_KEY, TOKEN); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* 忽略 */ }
  }
  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/json' };
    var body = opts.body;
    if (body !== undefined && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (TOKEN) headers['Authorization'] = 'Bearer ' + TOKEN;
    return fetch(API_BASE + path, { method: opts.method || 'GET', headers: headers, body: body, cache: 'no-store' }).then(function (res) {
      return res.text().then(function (txt) {
        var data = {};
        try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = {}; }
        if (!res.ok) {
          var err = new Error(data.error || ('请求失败（' + res.status + '）'));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }
  function sessionExpired(msg) {
    TOKEN = '';
    saveToken();
    if (IS_GITHUB) ghVerified = false;
    else isOwner = false;
    pendingUnlock = null;
    applyMode();
    toast(msg || (IS_GITHUB ? 'GitHub Token 已失效，可以继续本地编辑，保存时需重新验证' : '登录已过期，请重新解锁管理员'));
  }
  function ensureVerified(action) {
    if (!IS_GITHUB || ghVerified) { action(); return; }
    pendingUnlock = action;
    openLock();
  }

  /* ================================================================== GitHub 直连辅助 */
  function ghApiPath(suffix) { return '/repos/' + encodeURIComponent(GH.owner) + '/' + encodeURIComponent(GH.repo) + suffix; }
  function ghContentsPath() { return ghApiPath('/contents/' + GH.path.split('/').map(encodeURIComponent).join('/')); }
  function ghRawUrl() {
    return 'https://raw.githubusercontent.com/' + encodeURIComponent(GH.owner) + '/' + encodeURIComponent(GH.repo) + '/' + encodeURIComponent(GH.branch) + '/' + GH.path.split('/').map(encodeURIComponent).join('/');
  }
  function b64EncodeUtf8(str) {
    return btoa(unescape(encodeURIComponent(str)));
  }
  function b64DecodeUtf8(b64) {
    var bin = atob(String(b64 || '').replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (window.TextDecoder) return new TextDecoder('utf-8').decode(bytes);
    return decodeURIComponent(escape(bin));
  }
  function ghFetch(path, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (opts.token) headers['Authorization'] = 'Bearer ' + opts.token;
    var body;
    if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
    return fetch('https://api.github.com' + path, { method: opts.method || 'GET', headers: headers, body: body, cache: 'no-store' }).then(function (res) {
      return res.text().then(function (txt) {
        var data = {};
        try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = {}; }
        if (!res.ok) {
          var msg = (data && data.message) || ('GitHub 请求失败（' + res.status + '）');
          if (res.status === 401) msg = 'GitHub Token 无效或已过期';
          else if (res.status === 403) msg = /rate limit/i.test(msg) ? 'GitHub API 频率限制，请稍后再试' : 'GitHub 拒绝访问：Token 没有该仓库的写入权限';
          else if (res.status === 422) msg = 'GitHub 提交失败：仓库或分支不存在，或无写入权限';
          else if (res.status === 404) msg = '找不到 GitHub 仓库或文件，请检查 github-config.js 里的 owner / repo / branch';
          var err = new Error(msg);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }
  function normalizeRepairsMap(data) {
    var rep = data && data.repairs ? data.repairs : (data && typeof data === 'object' && !Array.isArray(data) ? data : {});
    var clean = {};
    for (var t in rep) {
      if (!rep.hasOwnProperty(t) || !BASE_TYPES[t]) continue;
      var nb = normalizeBoxes(rep[t] && rep[t].boxes);
      if (nb.length) clean[t] = { boxes: nb, savedAt: (rep[t] && rep[t].savedAt) || Date.now() };
    }
    return clean;
  }
  function verifyGitHubToken(token) {
    if (!GH) return Promise.reject(new Error('未配置 GitHub 仓库'));
    return ghFetch(ghApiPath(''), { token: token }).then(function (repo) {
      var perms = repo && repo.permissions;
      if (perms && (perms.push || perms.admin || perms.maintain)) return true;
      throw new Error('这个 Token 没有该仓库的写入权限');
    });
  }
  function loadRepairsGitHub(token) {
    // 优先读 raw 文件（快、不占 API 限额）；读不到（文件还不存在 / 私有仓库）再走 GitHub API
    return fetch(ghRawUrl() + '?t=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('raw ' + res.status);
      return res.json();
    }).then(function (data) {
      return normalizeRepairsMap(data);
    }).catch(function () {
      return ghFetch(ghContentsPath() + '?ref=' + encodeURIComponent(GH.branch), { token: token || '' }).then(function (file) {
        if (file && file.content) {
          return normalizeRepairsMap(JSON.parse(b64DecodeUtf8(file.content) || '{}'));
        }
        if (file && file.download_url) {
          return fetch(file.download_url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(normalizeRepairsMap);
        }
        return {};
      }).catch(function () { return {}; });
    });
  }
  function saveRepairsGitHub(nextRepairs, message, token) {
    return ghFetch(ghContentsPath() + '?ref=' + encodeURIComponent(GH.branch), { token: token }).then(function (file) {
      return file && file.sha ? file.sha : null;
    }, function (err) {
      if (err && err.status === 404) return null;
      throw err;
    }).then(function (sha) {
      var clean = {};
      for (var t in nextRepairs) {
        if (!nextRepairs.hasOwnProperty(t)) continue;
        var nb = normalizeBoxes(nextRepairs[t] && nextRepairs[t].boxes);
        if (nb.length) clean[t] = { boxes: nb };
      }
      var payload = { version: 1, updatedAt: new Date().toISOString(), repairs: clean };
      var body = {
        message: message || 'Update furniture repairs',
        content: b64EncodeUtf8(JSON.stringify(payload, null, 2)),
        branch: GH.branch
      };
      if (sha) body.sha = sha;
      return ghFetch(ghContentsPath(), { method: 'PUT', token: token, body: body }).then(function () { return clean; });
    });
  }
  function backendSaveAll(next, message) {
    if (IS_GITHUB) return saveRepairsGitHub(next, message || 'Update furniture repairs', TOKEN).then(function (clean) { return { repairs: clean }; });
    return apiFetch('/api/repairs', { method: 'PUT', body: { repairs: next } });
  }
  function backendResetType(type) {
    if (IS_GITHUB) {
      var next = clone(REPAIRS);
      delete next[type];
      return saveRepairsGitHub(next, 'Reset ' + type + ' to official model', TOKEN).then(function (clean) { return { repairs: clean }; });
    }
    return apiFetch('/api/repairs/' + encodeURIComponent(type), { method: 'DELETE' });
  }
  function backendFetchRepairs() {
    if (IS_GITHUB) return Promise.resolve({ repairs: REPAIRS });
    return apiFetch('/api/repairs');
  }

  /* ================================================================== 数据 */
  var ORDER = [];
  var CATS = [];
  var BASE_TYPES = {};
  var REPAIRS = {};
  var working = {};
  var dirty = {};
  var loaded = false;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function normalizeBoxes(boxes) {
    var out = [];
    if (!Array.isArray(boxes)) return out;
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (!Array.isArray(b) || b.length < 7) continue;
      var x0 = Number(b[0]), x1 = Number(b[1]), y0 = Number(b[2]), y1 = Number(b[3]), z0 = Number(b[4]), z1 = Number(b[5]);
      if ([x0, x1, y0, y1, z0, z1].some(function (v) { return !isFinite(v); })) continue;
      var color = String(b[6] || '#cccccc').toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(color)) color = '#cccccc';
      var r = function (v) { return Math.round(v * 1000) / 1000; };
      var cl = function (v, a, c) { return Math.max(a, Math.min(c, v)); };
      out.push([
        r(cl(Math.min(x0, x1), -10, 10)), r(cl(Math.max(x0, x1), -10, 10)),
        r(cl(Math.min(y0, y1), 0, 10)), r(cl(Math.max(y0, y1), 0, 10)),
        r(cl(Math.min(z0, z1), -10, 10)), r(cl(Math.max(z0, z1), -10, 10)), color
      ]);
      if (out.length >= 600) break;
    }
    return out;
  }
  function mergedType(t) {
    var src = BASE_TYPES[t];
    if (!src) return null;
    var rep = REPAIRS[t] && Array.isArray(REPAIRS[t].boxes) ? REPAIRS[t] : null;
    var boxes = normalizeBoxes(rep ? rep.boxes : src.boxes);
    return { name: src.name, w: src.w, d: src.d, boxes: boxes, repaired: !!rep };
  }
  function buildWorking() {
    var out = {};
    for (var i = 0; i < ORDER.length; i++) {
      var t = ORDER[i];
      var m = mergedType(t);
      if (m) out[t] = m;
    }
    return out;
  }
  function buildWorkingType(t) {
    var m = mergedType(t);
    if (m) working[t] = m;
  }

  var curCat = '';
  var curType = '';
  var expandedBox = 0;
  var viewRot = 0;
  var wireMode = false;

  /* ================================================================== DOM */
  var $ = function (id) { return document.getElementById(id); };
  var viewCanvas = $('view');
  var catsEl = $('cats');
  var typeRow = $('typeRow');
  var partsEl = $('parts');
  var modelName = $('modelName');
  var modelTag = $('modelTag');
  var modelMeta = $('modelMeta');
  var saveBtn = $('saveBtn');
  var resetBtn = $('resetBtn');
  var addBoxBtn = $('addBoxBtn');
  var exportBtn = $('exportBtn');
  var importLabel = $('importLabel');
  var importFile = $('importFile');
  var dirtyTag = $('dirtyTag');
  var rotBtn = $('rotBtn');
  var wireBtn = $('wireBtn');
  var roBanner = $('roBanner');
  var unlockBtn = $('unlockBtn');
  var modeBadge = $('modeBadge');
  var stageHint = $('stageHint');
  var lockMask = $('lockMask');
  var lockTitle = $('lockTitle');
  var lockDesc = $('lockDesc');
  var pinInput = $('pinInput');
  var pinOk = $('pinOk');
  var pinCancel = $('pinCancel');
  var lockErr = $('lockErr');
  var toastEl = $('toast');
  var toastTimer = null;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2400);
  }

  /* ================================================================== 3D 预览渲染（和房间同款轴测相机） */
  var TAU = Math.PI * 2;
  var YAW = 38 * Math.PI / 180, PITCH = 32 * Math.PI / 180;
  var CY = Math.cos(YAW), SY = Math.sin(YAW), CP = Math.cos(PITCH), SP = Math.sin(PITCH);
  var CAM_X = SY * CP, CAM_Y = SP, CAM_Z = CY * CP;
  var INK = '#6a4938';

  function rawProj(x, y, z) {
    return [x * CY - z * SY, x * SP * SY - y * CP + z * SP * CY];
  }
  function shadeHex(hex, f) {
    var h = String(hex || '#cccccc').replace('#', '');
    if (h.length !== 6) h = 'cccccc';
    var r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16);
    r = Math.min(255, Math.max(0, Math.round(r * f)));
    g = Math.min(255, Math.max(0, Math.round(g * f)));
    b = Math.min(255, Math.max(0, Math.round(b * f)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function rotXZ(x, z, rot) {
    for (var t = 0; t < rot; t++) { var nx = z, nz = -x; x = nx; z = nz; }
    return [x, z];
  }
  function rotatedBoxes(boxes, rot) {
    var out = [];
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (!Array.isArray(b) || b.length < 7) continue;
      var x0 = Math.min(Number(b[0]), Number(b[1])), x1 = Math.max(Number(b[0]), Number(b[1]));
      var y0 = Math.min(Number(b[2]), Number(b[3])), y1 = Math.max(Number(b[2]), Number(b[3]));
      var z0 = Math.min(Number(b[4]), Number(b[5])), z1 = Math.max(Number(b[4]), Number(b[5]));
      if ([x0, x1, y0, y1, z0, z1].some(isNaN)) continue;
      var xs = [], zs = [];
      var cs = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
      for (var c = 0; c < 4; c++) { var q = rotXZ(cs[c][0], cs[c][1], rot); xs.push(q[0]); zs.push(q[1]); }
      out.push({
        x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: y0, y1: y1,
        z0: Math.min.apply(null, zs), z1: Math.max.apply(null, zs), color: /^#[0-9a-fA-F]{6}$/.test(b[6]) ? b[6] : '#cccccc',
        idx: i
      });
    }
    return out;
  }

  function renderModel(target, boxesRaw, opts) {
    opts = opts || {};
    if (!target) return null;
    var cssW = target.clientWidth, cssH = target.clientHeight;
    if (!cssW || !cssH) { cssW = opts.fallbackW || 320; cssH = opts.fallbackH || 280; }
    var dpr = 2;
    var pw = Math.round(cssW * dpr), ph = Math.round(cssH * dpr);
    if (target.width !== pw) target.width = pw;
    if (target.height !== ph) target.height = ph;
    var c2 = target.getContext('2d');
    if (!c2) return null;
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    c2.clearRect(0, 0, cssW, cssH);

    var rot = opts.rot || 0;
    var boxes = rotatedBoxes(boxesRaw || [], rot);
    if (!boxes.length) {
      c2.fillStyle = '#cbb8a0'; c2.font = '700 12px sans-serif'; c2.textAlign = 'center';
      c2.fillText(opts.emptyText || '暂无部件', cssW / 2, cssH / 2);
      return { boxes: [], handles: [], sc: 0, ox: 0, oy: 0, w: cssW, h: cssH };
    }
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minBX = Infinity, maxBX = -Infinity, minBZ = Infinity, maxBZ = -Infinity;
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      var xs = [b.x0, b.x1], ys = [b.y0, b.y1], zs = [b.z0, b.z1];
      for (var a = 0; a < 2; a++) for (var d = 0; d < 2; d++) for (var e = 0; e < 2; e++) {
        var r = rawProj(xs[a], ys[d], zs[e]);
        if (r[0] < minX) minX = r[0]; if (r[0] > maxX) maxX = r[0];
        if (r[1] < minY) minY = r[1]; if (r[1] > maxY) maxY = r[1];
      }
      minBX = Math.min(minBX, b.x0); maxBX = Math.max(maxBX, b.x1);
      minBZ = Math.min(minBZ, b.z0); maxBZ = Math.max(maxBZ, b.z1);
    }
    var bw = Math.max(0.001, maxX - minX), bh = Math.max(0.001, maxY - minY);
    var pad = opts.padPx != null ? opts.padPx : Math.max(16, Math.min(cssW, cssH) * (opts.pad || 0.12));
    var sc = Math.min((cssW - pad * 2) / bw, (cssH - pad * 2) / bh);
    var ox = cssW / 2 - (minX + maxX) / 2 * sc;
    var oy = cssH / 2 - (minY + maxY) / 2 * sc;
    // 拖动过程中锁定视图缩放 / 偏移，避免方块缩放导致手指和面“打滑”；松手后再自动居中
    if (opts.fixedView && opts.fixedView.sc > 0) {
      sc = opts.fixedView.sc; ox = opts.fixedView.ox; oy = opts.fixedView.oy;
    }
    function proj(x, y, z) { var r = rawProj(x, y, z); return [ox + r[0] * sc, oy + r[1] * sc]; }

    var shadowC = proj((minBX + maxBX) / 2, 0, (minBZ + maxBZ) / 2);
    var shadowR = Math.max((maxBX - minBX) / 2 * sc, 22);
    c2.save();
    c2.translate(shadowC[0], shadowC[1]);
    c2.scale(1, 0.36);
    var sg = c2.createRadialGradient(0, 0, 0, 0, 0, shadowR);
    sg.addColorStop(0, 'rgba(74,54,38,.24)'); sg.addColorStop(0.6, 'rgba(74,54,38,.08)'); sg.addColorStop(1, 'rgba(74,54,38,0)');
    c2.fillStyle = sg; c2.beginPath(); c2.arc(0, 0, shadowR, 0, TAU); c2.fill();
    c2.restore();

    boxes.sort(function (p, q) {
      if (Math.abs(p.y0 - q.y0) > 0.001) return p.y0 - q.y0;
      var dp = ((p.x0 + p.x1) / 2) * CAM_X + ((p.z0 + p.z1) / 2) * CAM_Z;
      var dq = ((q.x0 + q.x1) / 2) * CAM_X + ((q.z0 + q.z1) / 2) * CAM_Z;
      if (Math.abs(dp - dq) > 1e-6) return dp - dq;
      return p.idx - q.idx;
    });

    var wire = !!opts.wire;
    var lwBase = opts.lw || 1.6;
    var hi = opts.highlight;
    function projPoly(pts3) {
      var p2 = [];
      for (var k = 0; k < pts3.length; k++) p2.push(proj(pts3[k][0], pts3[k][1], pts3[k][2]));
      return p2;
    }
    function drawPoly2(p2, fill, lw, stroke) {
      c2.beginPath();
      c2.moveTo(p2[0][0], p2[0][1]);
      for (var k2 = 1; k2 < p2.length; k2++) c2.lineTo(p2[k2][0], p2[k2][1]);
      c2.closePath();
      if (!wire) { c2.fillStyle = fill; c2.fill(); }
      else { c2.fillStyle = 'rgba(255,252,246,.05)'; c2.fill(); }
      c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.lineJoin = 'round'; c2.stroke();
    }
    for (var bi = 0; bi < boxes.length; bi++) {
      var bx = boxes[bi];
      var isHi = hi === bx.idx;
      var lw = isHi ? lwBase + 0.7 : lwBase;
      var stroke = isHi ? '#c4633c' : INK;
      var top = shadeHex(bx.color, 1.06), zc = bx.color, xc = shadeHex(bx.color, 0.83);
      bx.polys = {
        x: projPoly([[bx.x1, bx.y0, bx.z0], [bx.x1, bx.y0, bx.z1], [bx.x1, bx.y1, bx.z1], [bx.x1, bx.y1, bx.z0]]),
        z: projPoly([[bx.x0, bx.y0, bx.z1], [bx.x1, bx.y0, bx.z1], [bx.x1, bx.y1, bx.z1], [bx.x0, bx.y1, bx.z1]]),
        top: projPoly([[bx.x0, bx.y1, bx.z0], [bx.x1, bx.y1, bx.z0], [bx.x1, bx.y1, bx.z1], [bx.x0, bx.y1, bx.z1]])
      };
      drawPoly2(bx.polys.x, xc, lw, stroke);
      drawPoly2(bx.polys.z, zc, lw, stroke);
      drawPoly2(bx.polys.top, top, lw, stroke);
    }

    // 可拖动的面手柄：顶面 / 世界 +x 面 / 世界 +z 面（切换到另外 3 个角度可以摸到左、后等所有侧面）
    var handles = [];
    if (opts.handles && hi != null) {
      var hiBox = null;
      for (var hb = 0; hb < boxes.length; hb++) if (boxes[hb].idx === hi) { hiBox = boxes[hb]; break; }
      if (hiBox) {
        function center(p2) {
          var sx = 0, sy = 0;
          for (var k = 0; k < p2.length; k++) { sx += p2[k][0]; sy += p2[k][1]; }
          return [sx / p2.length, sy / p2.length];
        }
        var cTop = center(hiBox.polys.top), cX = center(hiBox.polys.x), cZ = center(hiBox.polys.z);
        handles = [
          { kind: 'top', x: cTop[0], y: cTop[1] },
          { kind: 'wx', x: cX[0], y: cX[1] },
          { kind: 'wz', x: cZ[0], y: cZ[1] }
        ];
        var R = opts.handleR || 10.5;
        function norm2(x, y) { var l = Math.sqrt(x * x + y * y) || 1; return [x / l, y / l]; }
        var dirTop = [0, -1];
        var dirX = norm2(CY, SP * SY);
        var dirZ = norm2(-SY, SP * CY);
        for (var hi2 = 0; hi2 < handles.length; hi2++) {
          var hd = handles[hi2];
          c2.save();
          c2.shadowColor = 'rgba(50,35,20,.28)'; c2.shadowBlur = 6; c2.shadowOffsetY = 2;
          c2.beginPath(); c2.arc(hd.x, hd.y, R, 0, TAU); c2.fillStyle = '#f3b55c'; c2.fill();
          c2.shadowColor = 'transparent'; c2.shadowBlur = 0; c2.shadowOffsetY = 0;
          c2.beginPath(); c2.arc(hd.x, hd.y, R, 0, TAU);
          c2.lineWidth = 2.4; c2.strokeStyle = '#fffaf0'; c2.stroke();
          var dir = hd.kind === 'top' ? dirTop : (hd.kind === 'wx' ? dirX : dirZ);
          var L = R * 0.44, H = R * 0.24, ang = 0.62;
          var ex = hd.x + dir[0] * L, ey = hd.y + dir[1] * L;
          var sx = hd.x - dir[0] * L, sy = hd.y - dir[1] * L;
          c2.beginPath();
          c2.moveTo(sx, sy); c2.lineTo(ex, ey);
          function arrowHead(px, py, dx, dy) {
            var a1 = Math.atan2(dy, dx) + ang, a2 = Math.atan2(dy, dx) - ang;
            c2.moveTo(px, py); c2.lineTo(px - Math.cos(a1) * H, py - Math.sin(a1) * H);
            c2.moveTo(px, py); c2.lineTo(px - Math.cos(a2) * H, py - Math.sin(a2) * H);
          }
          arrowHead(ex, ey, dir[0], dir[1]);
          arrowHead(sx, sy, -dir[0], -dir[1]);
          c2.strokeStyle = '#fffaf0'; c2.lineWidth = 1.9; c2.lineCap = 'round'; c2.stroke();
          c2.restore();
        }
      }
    }
    return { boxes: boxes, handles: handles, sc: sc, ox: ox, oy: oy, w: cssW, h: cssH };
  }

  function curBoxes() { return working[curType] ? working[curType].boxes : []; }

  /* 四个编辑角度：每次旋转 90°，四个角度合起来可以摸到 左 / 右 / 前 / 后 / 顶 五个面 */
  // 每个角度下，可见的世界面（wx = 朝相机右侧的面，wz = 朝相机前方的面）对应哪条本地坐标边
  // axis: 盒子数组下标基准（0=X, 4=Z），side: 1=最大边，0=最小边
  var FACE_MAP = [
    { wx: { axis: 0, side: 1, name: '右面（X 最大）' }, wz: { axis: 4, side: 1, name: '前面（Z 最大）' } },
    { wx: { axis: 4, side: 1, name: '前面（Z 最大）' }, wz: { axis: 0, side: 0, name: '左面（X 最小）' } },
    { wx: { axis: 0, side: 0, name: '左面（X 最小）' }, wz: { axis: 4, side: 0, name: '后面（Z 最小）' } },
    { wx: { axis: 4, side: 0, name: '后面（Z 最小）' }, wz: { axis: 0, side: 1, name: '右面（X 最大）' } }
  ];

  var previewInfo = null;
  var viewHintEl = $('viewHint');
  var viewBar = $('viewBar');
  function shortFace(f) {
    if (f.axis === 0) return f.side === 1 ? '右面' : '左面';
    return f.side === 1 ? '前面' : '后面';
  }
  function updateViewHint() {
    if (viewHintEl) {
      var fm = FACE_MAP[viewRot];
      viewHintEl.textContent = '可见：顶 / ' + shortFace(fm.wx) + ' / ' + shortFace(fm.wz) + '（橙点可拖）';
    }
    if (viewBar) {
      var chips = viewBar.querySelectorAll('.view-chip');
      for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', parseInt(chips[i].getAttribute('data-rot'), 10) === viewRot);
    }
  }
  function setViewRot(r) {
    viewRot = ((r % 4) + 4) % 4;
    updateViewHint();
    drawPreview();
  }
  function updateStageHint(text) {
    if (!stageHint) return;
    if (text) { stageHint.textContent = text; return; }
    if (!loaded) { stageHint.textContent = IS_GITHUB ? '正在读取 GitHub 仓库…' : '正在连接后台…'; return; }
    stageHint.textContent = isOwner
      ? '点方块选中；拖方块移动，拖橙点改面；切 4 个角度调完所有面后点「保存并投入游戏」'
      : '只读预览：可以切换角度 / 线稿检查；解锁管理员后才能编辑';
  }

  function drawPreview(fixedView) {
    previewInfo = renderModel(viewCanvas, curBoxes(), {
      rot: viewRot, wire: wireMode, highlight: expandedBox, handles: isOwner && loaded, lw: 1.65, pad: 0.13, fallbackW: 320, fallbackH: 280,
      fixedView: fixedView || null,
      emptyText: loaded ? '暂无部件' : (IS_GITHUB ? '正在读取 GitHub 仓库…' : '正在连接后台…')
    });
  }
  function drawThumbs() {
    var cvs = typeRow.querySelectorAll('canvas[data-type]');
    for (var i = 0; i < cvs.length; i++) {
      var t = cvs[i].getAttribute('data-type');
      renderModel(cvs[i], working[t] ? working[t].boxes : [], { rot: 0, lw: 1.05, padPx: 4, fallbackW: 46, fallbackH: 42 });
    }
  }

  /* ================================================================== 预览区直接拖动方块 / 面手柄 */
  var dragState = null;
  var HANDLE_HIT_R = 18;

  function canvasPoint(ev) {
    var rect = viewCanvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }
  function pointInPoly(px, py, poly) {
    if (!poly || poly.length < 3) return false;
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function hitHandle(pt) {
    if (!previewInfo || !previewInfo.handles || !previewInfo.handles.length) return null;
    for (var i = previewInfo.handles.length - 1; i >= 0; i--) {
      var h = previewInfo.handles[i];
      var dx = pt.x - h.x, dy = pt.y - h.y;
      if (Math.sqrt(dx * dx + dy * dy) <= HANDLE_HIT_R) return h;
    }
    return null;
  }
  function hitBox(pt) {
    if (!previewInfo || !previewInfo.boxes) return null;
    // previewInfo.boxes 已经按“从后到前”排好序，倒着找就是先命中前面的方块
    for (var i = previewInfo.boxes.length - 1; i >= 0; i--) {
      var b = previewInfo.boxes[i];
      if (!b.polys) continue;
      if (pointInPoly(pt.x, pt.y, b.polys.top) || pointInPoly(pt.x, pt.y, b.polys.x) || pointInPoly(pt.x, pt.y, b.polys.z)) return b;
    }
    return null;
  }
  function round3(n) { return Math.round(n * 1000) / 1000; }

  viewCanvas.addEventListener('pointerdown', function (ev) {
    if (!isOwner || !loaded) return;
    if (ev.button != null && ev.button !== 0) return;
    if (!previewInfo || !previewInfo.sc) return;
    var pt = canvasPoint(ev);
    var view = { sc: previewInfo.sc, ox: previewInfo.ox, oy: previewInfo.oy };
    var h = hitHandle(pt);
    if (h) {
      var box = curBoxes()[expandedBox];
      if (!box) return;
      var orig = normalizeBoxes([box])[0];
      if (!orig) return;
      dragState = {
        mode: h.kind === 'top' ? 'top' : 'face',
        face: h.kind === 'wx' ? FACE_MAP[viewRot].wx : (h.kind === 'wz' ? FACE_MAP[viewRot].wz : null),
        boxIdx: expandedBox,
        startX: pt.x, startY: pt.y,
        orig: orig,
        view: view,
        moved: false
      };
    } else {
      var hit = hitBox(pt);
      if (!hit) return;
      if (expandedBox !== hit.idx) {
        expandedBox = hit.idx;
        renderParts();
        drawPreview();
      }
      var box2 = curBoxes()[expandedBox];
      var orig2 = box2 ? normalizeBoxes([box2])[0] : null;
      if (!orig2) return;
      dragState = {
        mode: 'move',
        boxIdx: expandedBox,
        startX: pt.x, startY: pt.y,
        orig: orig2,
        view: view,
        moved: false
      };
    }
    try { viewCanvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    viewCanvas.style.cursor = 'grabbing';
    ev.preventDefault();
  });

  viewCanvas.addEventListener('pointermove', function (ev) {
    if (!dragState) {
      if (isOwner && loaded && previewInfo) {
        var hp = canvasPoint(ev);
        viewCanvas.style.cursor = hitHandle(hp) ? 'grab' : (hitBox(hp) ? 'move' : 'default');
      }
      return;
    }
    var pt = canvasPoint(ev);
    var dx = pt.x - dragState.startX, dy = pt.y - dragState.startY;
    if (!dragState.moved) {
      if (dx * dx + dy * dy < 9) return;
      dragState.moved = true;
    }
    var sc = dragState.view.sc;
    var vX = [sc * CY, sc * SP * SY];   // 世界 +X 在屏幕上的方向
    var vZ = [-sc * SY, sc * SP * CY];  // 世界 +Z 在屏幕上的方向
    var vY = [0, -sc * CP];             // 世界 +Y 在屏幕上的方向（屏幕向上）
    var boxes = curBoxes();
    var b = boxes[dragState.boxIdx];
    if (!b) return;
    var o = dragState.orig;
    var nx0 = o[0], nx1 = o[1], ny0 = o[2], ny1 = o[3], nz0 = o[4], nz1 = o[5];
    var hint = '';
    if (dragState.mode === 'top') {
      var aY = (dx * vY[0] + dy * vY[1]) / (vY[0] * vY[0] + vY[1] * vY[1]);
      ny1 = Math.max(o[2] + 0.02, Math.min(4, o[3] + aY));
      hint = '顶面高度 Y 最大 → ' + fmtNum(ny1) + ' m';
    } else if (dragState.mode === 'face') {
      var f = dragState.face;
      var v = f.axis === 0 ? vX : vZ;
      var a = (dx * v[0] + dy * v[1]) / (v[0] * v[0] + v[1] * v[1]);
      var delta = a * (f.side === 1 ? 1 : -1);
      if (f.axis === 0) {
        if (f.side === 1) nx1 = Math.max(o[0] + 0.02, Math.min(3, o[1] + delta));
        else nx0 = Math.min(o[1] - 0.02, Math.max(-3, o[0] + delta));
      } else {
        if (f.side === 1) nz1 = Math.max(o[4] + 0.02, Math.min(3, o[5] + delta));
        else nz0 = Math.min(o[5] - 0.02, Math.max(-3, o[4] + delta));
      }
      hint = '调整 ' + f.name + ' → ' + fmtNum(f.side === 1 ? (f.axis === 0 ? nx1 : nz1) : (f.axis === 0 ? nx0 : nz0)) + ' m';
    } else if (dragState.mode === 'move') {
      var det = vX[0] * vZ[1] - vZ[0] * vX[1];
      if (!det) return;
      var wdx = (dx * vZ[1] - vZ[0] * dy) / det;
      var wdz = (vX[0] * dy - dx * vX[1]) / det;
      var sxz = o[1] - o[0], szz = o[5] - o[4];
      var cx = Math.max(-3, Math.min(3 - sxz, o[0] + wdx));
      var cz = Math.max(-3, Math.min(3 - szz, o[4] + wdz));
      nx0 = cx; nx1 = cx + sxz;
      nz0 = cz; nz1 = cz + szz;
      hint = '移动部件 ' + (dragState.boxIdx + 1) + ' → X ' + fmtNum(nx0) + '～' + fmtNum(nx1) + ' · Z ' + fmtNum(nz0) + '～' + fmtNum(nz1);
    }
    boxes[dragState.boxIdx] = [
      round3(nx0), round3(nx1), round3(ny0), round3(ny1), round3(nz0), round3(nz1),
      /^#[0-9a-fA-F]{6}$/.test(o[6]) ? o[6] : '#cccccc'
    ];
    markDirty();
    renderParts();
    drawPreview(dragState.view);
    if (stageHint) stageHint.textContent = hint;
    ev.preventDefault();
  });

  function endDrag(ev) {
    if (!dragState) return;
    var moved = dragState.moved;
    dragState = null;
    try { if (ev && ev.pointerId != null) viewCanvas.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    viewCanvas.style.cursor = 'default';
    if (moved) {
      drawPreview(); // 松手后恢复自动居中 / 自适应缩放
      updateStageHint();
    }
  }
  viewCanvas.addEventListener('pointerup', endDrag);
  viewCanvas.addEventListener('pointercancel', endDrag);
  viewCanvas.addEventListener('pointerleave', function () { if (!dragState) viewCanvas.style.cursor = 'default'; });

  /* ================================================================== 界面渲染 */
  function fmtNum(v) {
    var n = Number(v);
    if (!isFinite(n)) return '0';
    var s = String(Math.round(n * 1000) / 1000);
    return s === '-0' ? '0' : s;
  }
  function boxSummary(b) {
    var n = normalizeBoxes([b])[0] || b;
    return 'X[' + fmtNum(n[0]) + ', ' + fmtNum(n[1]) + '] · Y[' + fmtNum(n[2]) + ', ' + fmtNum(n[3]) + '] · Z[' + fmtNum(n[4]) + ', ' + fmtNum(n[5]) + ']';
  }
  function modelExtentText(boxes) {
    var hx = 0, hz = 0;
    for (var i = 0; i < boxes.length; i++) {
      var n = normalizeBoxes([boxes[i]])[0]; if (!n) continue;
      hx = Math.max(hx, Math.abs(n[0]), Math.abs(n[1]));
      hz = Math.max(hz, Math.abs(n[4]), Math.abs(n[5]));
    }
    function f(m) { return String(Math.round(m * 10) / 10); }
    return f(hx * 2) + ' × ' + f(hz * 2) + ' m';
  }

  function renderCats() {
    var html = '';
    for (var i = 0; i < CATS.length; i++) {
      html += '<button class="cat-btn' + (CATS[i].id === curCat ? ' active' : '') + '" type="button" data-cat="' + CATS[i].id + '">' + CATS[i].name + '</button>';
    }
    catsEl.innerHTML = html;
  }
  function currentCat() {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].id === curCat) return CATS[i];
    return { id: '', types: [] };
  }
  function renderTypeList() {
    var cat = currentCat();
    if (cat.types.indexOf(curType) < 0) curType = cat.types[0] || '';
    var html = '';
    for (var i = 0; i < cat.types.length; i++) {
      var t = cat.types[i], d = working[t];
      if (!d) continue;
      var fixed = !!(REPAIRS[t] || dirty[t]);
      html += '<button class="type-chip' + (t === curType ? ' active' : '') + '" type="button" data-type="' + t + '">' +
        '<canvas data-type="' + t + '" width="92" height="84"></canvas>' +
        '<span>' + d.name + '</span>' +
        '<span class="dot">' + (fixed ? '已修改' : '') + '</span></button>';
    }
    typeRow.innerHTML = html;
    drawThumbs();
  }

  function renderParts() {
    var boxes = curBoxes();
    var ro = !isOwner;
    if (expandedBox >= boxes.length) expandedBox = boxes.length - 1;
    if (expandedBox < 0 && boxes.length) expandedBox = 0;
    var html = '';
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      var open = i === expandedBox;
      var n = normalizeBoxes([b])[0] || [0, 0, 0, 0, 0, 0, '#cccccc'];
      var hex = /^#[0-9a-fA-F]{6}$/.test(n[6]) ? n[6] : '#cccccc';
      var fields = [
        ['X 最小', 0, n[0]], ['X 最大', 1, n[1]],
        ['Y 最小', 2, n[2]], ['Y 最大', 3, n[3]],
        ['Z 最小', 4, n[4]], ['Z 最大', 5, n[5]]
      ];
      html += '<div class="part' + (open ? ' open' : '') + '" data-box="' + i + '">' +
        '<button class="part-head" type="button" data-toggle="' + i + '">' +
          '<span class="swatch" style="background:' + hex + '"></span>' +
          '<span class="title">部件 ' + (i + 1) + '</span>' +
          '<span class="sum">' + boxSummary(b) + '</span>' +
          '<span class="chev">' + (open ? '▾' : '▸') + '</span>' +
        '</button>';
      if (open) {
        html += '<div class="part-body"><div class="fields">';
        for (var f = 0; f < fields.length; f++) {
          html += '<label class="field"><span>' + fields[f][0] + '</span><input type="number" step="0.01" inputmode="decimal" data-idx="' + fields[f][1] + '" value="' + fmtNum(fields[f][2]) + '"' + (ro ? ' disabled' : '') + '></label>';
        }
        html += '</div><div class="part-row2">' +
          '<label class="color-field">颜色 <input type="color" data-idx="6" value="' + hex + '"' + (ro ? ' disabled' : '') + '></label>' +
          '<div class="part-btns">' +
            '<button class="mini" type="button" data-act="dup" data-i="' + i + '"' + (ro ? ' disabled' : '') + '>复制</button>' +
            '<button class="mini danger" type="button" data-act="del" data-i="' + i + '"' + (ro ? ' disabled' : '') + '>删除</button>' +
          '</div></div></div>';
      }
      html += '</div>';
    }
    if (!boxes.length) {
      html = '<div class="hint-text" style="padding:10px 2px;">' + (loaded ? '这件家具还没有部件，管理员可以点「＋ 添加部件」。' : '正在读取后台数据…') + '</div>';
    }
    partsEl.innerHTML = html;
  }

  function dirtyCount() {
    var n = 0;
    for (var k in dirty) if (dirty.hasOwnProperty(k) && dirty[k]) n++;
    return n;
  }
  function updateHead() {
    if (!loaded) {
      saveBtn.disabled = true; resetBtn.disabled = true; addBoxBtn.disabled = true;
      exportBtn.disabled = true; importFile.disabled = true; importLabel.classList.add('disabled');
      dirtyTag.textContent = '';
      return;
    }
    var d = working[curType];
    if (!d) return;
    modelName.textContent = d.name;
    var hasRepair = !!REPAIRS[curType];
    var isDirty = !!dirty[curType];
    modelTag.textContent = isDirty ? '未保存修改' : (hasRepair ? '已修复 · 已投入游戏' : '官方模型');
    modelTag.className = 'tag' + ((hasRepair && !isDirty) ? ' ok' : '');
    modelMeta.textContent = modelExtentText(d.boxes) + ' · ' + d.boxes.length + ' 个部件';
    var dc = dirtyCount();
    dirtyTag.textContent = dc ? ('有 ' + dc + ' 件家具的修复还没保存') : (hasRepair ? '当前家具已修复并同步' : '');
    saveBtn.disabled = !isOwner || dc === 0;
    resetBtn.disabled = !isOwner || (!hasRepair && !isDirty);
    addBoxBtn.disabled = !isOwner;
    exportBtn.disabled = !isOwner || Object.keys(REPAIRS).length === 0;
    importFile.disabled = !isOwner;
    importLabel.classList.toggle('disabled', !isOwner);
    rotBtn.disabled = false;
    wireBtn.disabled = false;
  }
  function applyMode() {
    var canEdit = isOwner;
    document.body.classList.toggle('readonly', !canEdit);
    if (modeBadge) {
      if (IS_GITHUB) {
        if (!loaded) {
          modeBadge.textContent = '只读 · 加载失败';
          modeBadge.classList.remove('owner', 'local');
          modeBadge.title = '';
        } else if (ghVerified) {
          modeBadge.textContent = '管理员 · 已同步';
          modeBadge.classList.add('owner');
          modeBadge.classList.remove('local');
          modeBadge.title = '已记住 GitHub Token；点击可退出同步验证';
        } else {
          modeBadge.textContent = '编辑模式 · 未验证';
          modeBadge.classList.remove('owner');
          modeBadge.classList.add('local');
          modeBadge.title = '点击验证 GitHub Token（保存前需要）';
        }
      } else {
        modeBadge.textContent = isOwner ? '管理员 · 可编辑' : '只读 · 浏览中';
        modeBadge.classList.toggle('owner', isOwner);
        modeBadge.classList.remove('local');
        modeBadge.title = isOwner ? '点击退出管理员编辑模式' : '';
      }
    }
    if (roBanner) roBanner.hidden = canEdit;
    updateStageHint();
    renderAll();
    updateViewHint();
  }
  function renderAll() {
    renderCats();
    renderTypeList();
    renderParts();
    updateHead();
    drawPreview();
  }
  function refreshCurrent() {
    renderTypeList();
    renderParts();
    updateHead();
    drawPreview();
  }

  function markDirty() {
    dirty[curType] = true;
    updateHead();
    var chip = typeRow.querySelector('.type-chip[data-type="' + curType + '"]');
    if (chip) {
      var dots = chip.querySelectorAll('.dot');
      if (dots.length) dots[0].textContent = '已修改';
    }
  }

  /* ================================================================== 交互事件 */
  catsEl.addEventListener('click', function (ev) {
    var btn = ev.target.closest ? ev.target.closest('.cat-btn') : null;
    if (!btn) return;
    var id = btn.getAttribute('data-cat');
    if (!id || id === curCat) return;
    curCat = id;
    var cat = currentCat();
    if (cat.types.indexOf(curType) < 0) curType = cat.types[0] || '';
    expandedBox = 0;
    renderAll();
  });
  typeRow.addEventListener('click', function (ev) {
    var chip = ev.target.closest ? ev.target.closest('.type-chip') : null;
    if (!chip) return;
    var t = chip.getAttribute('data-type');
    if (!working[t] || t === curType) return;
    curType = t;
    expandedBox = 0;
    renderAll();
  });

  partsEl.addEventListener('click', function (ev) {
    var head = ev.target.closest ? ev.target.closest('[data-toggle]') : null;
    if (head) {
      var i = parseInt(head.getAttribute('data-toggle'), 10);
      expandedBox = (expandedBox === i) ? -1 : i;
      renderParts();
      drawPreview();
      return;
    }
    var actBtn = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (actBtn) {
      if (!isOwner) return;
      var act = actBtn.getAttribute('data-act');
      var bi = parseInt(actBtn.getAttribute('data-i'), 10);
      var boxes = curBoxes();
      if (!boxes[bi]) return;
      if (act === 'dup') {
        var copy = clone(boxes[bi]);
        boxes.splice(bi + 1, 0, copy);
        expandedBox = bi + 1;
        markDirty();
        renderParts();
        drawPreview();
        var el = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
        toast('已复制部件 ' + (bi + 1));
      } else if (act === 'del') {
        if (boxes.length <= 1) { toast('至少要保留 1 个部件'); return; }
        boxes.splice(bi, 1);
        if (expandedBox >= boxes.length) expandedBox = boxes.length - 1;
        else if (expandedBox > bi) expandedBox--;
        markDirty();
        renderParts();
        drawPreview();
        toast('已删除部件 ' + (bi + 1));
      }
    }
  });

  partsEl.addEventListener('input', function (ev) {
    if (!isOwner) return;
    var t = ev.target;
    if (!t || !t.closest) return;
    var part = t.closest('.part');
    if (!part) return;
    var bi = parseInt(part.getAttribute('data-box'), 10);
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    var idx = parseInt(t.getAttribute('data-idx'), 10);
    if (idx === 6) {
      boxes[bi][6] = t.value;
      var sw = part.querySelector('.swatch');
      if (sw) sw.style.background = t.value;
      markDirty();
      drawPreview();
      return;
    }
    var v = parseFloat(t.value);
    if (!isFinite(v)) return;
    boxes[bi][idx] = v;
    markDirty();
    drawPreview();
    var sumEl = part.querySelector('.sum');
    if (sumEl) sumEl.textContent = boxSummary(boxes[bi]);
  });
  partsEl.addEventListener('change', function (ev) {
    if (!isOwner) return;
    var t = ev.target;
    if (!t || t.tagName !== 'INPUT' || t.type === 'color') return;
    var part = t.closest ? t.closest('.part') : null;
    if (!part) return;
    var bi = parseInt(part.getAttribute('data-box'), 10);
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    var b = boxes[bi];
    var v = parseFloat(t.value);
    if (!isFinite(v)) v = 0;
    var idx = parseInt(t.getAttribute('data-idx'), 10);
    if (isFinite(idx) && idx >= 0 && idx <= 5) b[idx] = v;
    var x0 = Math.min(Number(b[0]), Number(b[1])), x1 = Math.max(Number(b[0]), Number(b[1]));
    var y0 = Math.max(0, Math.min(Number(b[2]), Number(b[3]))), y1 = Math.max(0, Math.max(Number(b[2]), Number(b[3])));
    var z0 = Math.min(Number(b[4]), Number(b[5])), z1 = Math.max(Number(b[4]), Number(b[5]));
    function r(n) { return Math.round(n * 1000) / 1000; }
    boxes[bi] = [r(Math.max(-3, Math.min(3, x0))), r(Math.max(-3, Math.min(3, x1))),
                 r(Math.min(3, y0)), r(Math.min(4, y1)),
                 r(Math.max(-3, Math.min(3, z0))), r(Math.max(-3, Math.min(3, z1))),
                 /^#[0-9a-fA-F]{6}$/.test(b[6]) ? b[6] : '#cccccc'];
    markDirty();
    renderParts();
    drawPreview();
  });

  addBoxBtn.addEventListener('click', function () {
    if (!isOwner) return;
    var boxes = curBoxes();
    boxes.push([-0.2, 0.2, 0.05, 0.25, -0.2, 0.2, '#e9826d']);
    expandedBox = boxes.length - 1;
    markDirty();
    renderParts();
    drawPreview();
    var el = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    toast('已添加部件 ' + boxes.length + '，修改坐标即可');
  });

  if (viewBar) viewBar.addEventListener('click', function (ev) {
    var chip = ev.target.closest ? ev.target.closest('.view-chip') : null;
    if (!chip) return;
    var r = parseInt(chip.getAttribute('data-rot'), 10);
    if (isFinite(r)) setViewRot(r);
  });
  rotBtn.addEventListener('click', function () {
    setViewRot(viewRot + 1);
  });
  wireBtn.addEventListener('click', function () {
    wireMode = !wireMode;
    wireBtn.classList.toggle('active', wireMode);
    drawPreview();
  });

  function doSave() {
    if (!isOwner || !loaded) return;
    var keys = [];
    for (var k in dirty) if (dirty.hasOwnProperty(k) && dirty[k]) keys.push(k);
    if (!keys.length) return;
    var next = clone(REPAIRS);
    for (var i = 0; i < keys.length; i++) {
      var t = keys[i], d = working[t];
      if (!d) continue;
      var nb = normalizeBoxes(d.boxes);
      if (!nb.length) { toast('「' + (d.name || t) + '」至少要保留 1 个部件'); return; }
      next[t] = { boxes: nb };
    }
    saveBtn.disabled = true;
    backendSaveAll(next, 'Update furniture repairs: ' + keys.join(', ')).then(function (res) {
      REPAIRS = res.repairs || next;
      dirty = {};
      working = buildWorking();
      refreshCurrent();
      toast('已保存并投入游戏（' + keys.length + ' 件家具）· 所有玩家刷新后同步生效');
    }).catch(function (err) {
      if (err && err.status === 401) sessionExpired(err.message);
      else toast('保存失败：' + (err && err.message ? err.message : '网络错误'));
      updateHead();
    });
  }
  saveBtn.addEventListener('click', function () {
    if (!isOwner || !loaded) return;
    if (!dirtyCount()) return;
    ensureVerified(doSave);
  });

  function doReset() {
    if (!isOwner || !loaded) return;
    backendResetType(curType).then(function (res) {
      REPAIRS = res.repairs || {};
      delete dirty[curType];
      buildWorkingType(curType);
      expandedBox = 0;
      refreshCurrent();
      toast('已把「' + (working[curType] ? working[curType].name : curType) + '」还原为官方模型');
    }).catch(function (err) {
      if (err && err.status === 401) sessionExpired(err.message);
      else toast('还原失败：' + (err && err.message ? err.message : '网络错误'));
    });
  }
  resetBtn.addEventListener('click', function () {
    if (!isOwner || !loaded) return;
    ensureVerified(doReset);
  });

  exportBtn.addEventListener('click', function () {
    if (!isOwner || !loaded) return;
    backendFetchRepairs().then(function (res) {
      var data = (res && res.repairs) || REPAIRS || {};
      if (!Object.keys(data).length) { toast('还没有保存任何修复'); return; }
      var text = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), repairs: data }, null, 2);
      var blob = new Blob([text], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      var d = new Date();
      var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
      a.href = url;
      a.download = 'furniture-repairs-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 300);
      toast('已导出修复包（' + Object.keys(data).length + ' 件家具）');
    }).catch(function (err) {
      toast('导出失败：' + (err && err.message ? err.message : '网络错误'));
    });
  });

  importFile.addEventListener('change', function () {
    if (!isOwner || !loaded) return;
    var f = importFile.files && importFile.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result || '{}'));
        var rep = data && data.repairs ? data.repairs : data;
        if (!rep || typeof rep !== 'object' || Array.isArray(rep)) throw new Error('bad');
        var next = clone(REPAIRS);
        var n = 0;
        for (var t in rep) {
          if (!rep.hasOwnProperty(t) || !BASE_TYPES[t]) continue;
          var nb = normalizeBoxes(rep[t] && rep[t].boxes);
          if (nb.length) { next[t] = { boxes: nb }; n++; }
        }
        if (!n) throw new Error('empty');
        ensureVerified(function () {
          backendSaveAll(next, 'Import furniture repairs').then(function (res) {
            REPAIRS = res.repairs || next;
            dirty = {};
            working = buildWorking();
            refreshCurrent();
            toast('已导入修复包（' + n + ' 件家具）并同步到游戏');
          }).catch(function (err) {
            if (err && err.status === 401) sessionExpired(err.message);
            else toast('导入失败：' + (err && err.message ? err.message : '网络错误'));
          });
        });
      } catch (e) {
        toast('修复包格式不正确，导入失败');
      }
      importFile.value = '';
    };
    reader.readAsText(f);
  });

  /* ================================================================== 管理员解锁 */
  function applyModeLabels() {
    if (!IS_GITHUB) return;
    if (lockTitle) lockTitle.textContent = 'GitHub 管理员验证';
    if (lockDesc) lockDesc.textContent = '编辑功能已直接开放；保存 / 还原 / 导入同步时需要验证你对仓库有写权限的 GitHub Token（Fine-grained token，仅限该仓库 Contents 读写）。验证成功后会记住在这个浏览器，以后打开可直接保存；公共电脑可点右上角「管理员 · 已同步」退出。';
    pinInput.placeholder = 'GitHub Token';
    try { pinInput.removeAttribute('inputmode'); } catch (e) { /* 忽略 */ }
    if (unlockBtn) unlockBtn.textContent = '管理员验证';
    if (roBanner) roBanner.firstElementChild.textContent = '只读预览 · 只有管理员可以编辑';
  }
  function openLock() {
    lockErr.textContent = '';
    pinInput.value = '';
    lockMask.hidden = false;
    setTimeout(function () { try { pinInput.focus(); } catch (e) { /* 忽略 */ } }, 30);
  }
  function closeLock() {
    lockMask.hidden = true;
    pendingUnlock = null;
  }
  function tryUnlock() {
    var pin = (pinInput.value || '').trim();
    if (!pin) { lockErr.textContent = IS_GITHUB ? '请输入 GitHub Token' : '请输入管理员密码'; return; }
    lockErr.textContent = '';
    pinOk.disabled = true;
    var loginPromise = IS_GITHUB
      ? verifyGitHubToken(pin).then(function () { return { token: pin }; })
      : apiFetch('/api/login', { method: 'POST', body: { password: pin } });
    loginPromise.then(function (data) {
      TOKEN = data.token || '';
      saveToken();
      isOwner = true;
      if (IS_GITHUB) ghVerified = true;
      var nextAction = pendingUnlock;
      pendingUnlock = null;
      lockMask.hidden = true;
      applyMode();
      toast(IS_GITHUB ? '已通过 GitHub 验证，本机已记住 Token，可以保存同步了' : '已解锁管理员编辑模式');
      if (nextAction) nextAction();
    }).catch(function (err) {
      if (IS_GITHUB) {
        lockErr.textContent = (err && err.message) ? err.message : 'GitHub Token 验证失败';
      } else {
        lockErr.textContent = (err && err.status === 401) ? '密码不对，请再试一次' : ('登录失败：' + (err && err.message ? err.message : '网络错误'));
      }
      try { pinInput.select(); } catch (e) { /* 忽略 */ }
    }).then(function () { pinOk.disabled = false; });
  }
  unlockBtn.addEventListener('click', function () { pendingUnlock = null; openLock(); });
  modeBadge.addEventListener('click', function () {
    if (!IS_GITHUB || !loaded) return;
    if (ghVerified) {
      TOKEN = '';
      ghVerified = false;
      pendingUnlock = null;
      saveToken();
      applyMode();
      toast('已退出同步验证并清除本机 Token，仍可继续本地编辑；保存时需重新验证');
    } else {
      pendingUnlock = null;
      openLock();
    }
  });
  pinOk.addEventListener('click', tryUnlock);
  pinCancel.addEventListener('click', closeLock);
  pinInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') tryUnlock(); });
  lockMask.addEventListener('click', function (ev) { if (ev.target === lockMask) closeLock(); });

  /* ================================================================== 启动 */
  window.addEventListener('resize', function () {
    drawPreview();
    drawThumbs();
  });
  if (window.ResizeObserver) {
    try { new ResizeObserver(function () { drawPreview(); }).observe(viewCanvas.parentNode); } catch (e) { /* 忽略 */ }
  }

  function boot() {
    // 初始占位
    document.body.classList.add('readonly');
    applyModeLabels();
    modelName.textContent = IS_GITHUB ? '正在读取 GitHub 仓库…' : '正在连接后台…';
    modelMeta.textContent = '读取家具数据中';
    drawPreview();

    if (IS_GITHUB) {
      fetch('furniture-base.json', { cache: 'no-store' }).then(function (res) {
        if (!res.ok) throw new Error('读取 furniture-base.json 失败');
        return res.json();
      }).then(function (base) {
        ORDER = base.order || [];
        CATS = base.cats || [];
        BASE_TYPES = base.base || base.types || {};
        curCat = CATS.length ? CATS[0].id : '';
        curType = (CATS.length && CATS[0].types && CATS[0].types[0]) || '';
        return loadRepairsGitHub(TOKEN);
      }).then(function (reps) {
        REPAIRS = reps || {};
        working = buildWorking();
        loaded = true;
        isOwner = true; // GitHub 模式：打开即可直接编辑，保存/同步时才需要验证 Token
        if (TOKEN) {
          return verifyGitHubToken(TOKEN).then(function () {
            ghVerified = true;
          }).catch(function () {
            ghVerified = false;
            TOKEN = '';
            saveToken();
            toast('本机保存的 GitHub Token 已失效，仍可直接编辑；保存时需要重新验证');
          });
        }
        ghVerified = false;
      }).then(function () {
        applyMode();
      }).catch(function (err) {
        loaded = false;
        isOwner = false;
        applyMode();
        modelName.textContent = 'GitHub 读取失败';
        modelTag.textContent = '离线';
        modelMeta.textContent = '请检查 github-config.js 里的 owner / repo / branch 是否正确';
        toast('GitHub 读取失败：' + (err && err.message ? err.message : '网络错误'));
      });
      return;
    }

    apiFetch('/api/furniture').then(function (data) {
      ORDER = data.order || [];
      CATS = data.cats || [];
      BASE_TYPES = data.base || {};
      REPAIRS = data.repairs || {};
      curCat = CATS.length ? CATS[0].id : '';
      curType = (CATS.length && CATS[0].types && CATS[0].types[0]) || '';
      working = buildWorking();
      loaded = true;
      if (TOKEN) {
        return apiFetch('/api/me').then(function () { isOwner = true; }).catch(function () { isOwner = false; TOKEN = ''; saveToken(); });
      }
      isOwner = false;
    }).then(function () {
      applyMode();
    }).catch(function (err) {
      loaded = false;
      isOwner = false;
      applyMode();
      modelName.textContent = '后台连接失败';
      modelTag.textContent = '离线';
      modelMeta.textContent = '请确认后台已启动（python3 backend/server.py），然后刷新重试';
      toast('无法连接后台：' + (err && err.message ? err.message : '网络错误'));
    });
  }

  boot();
})();
