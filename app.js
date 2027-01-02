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
      var item = normalizeRepairItem(rep[t]);
      if (item) {
        item.savedAt = (rep[t] && rep[t].savedAt) || Date.now();
        clean[t] = item;
      }
    }
    return clean;
  }
  function normalizePayload(data) {
    return {
      repairs: normalizeRepairsMap(data),
      custom: normalizeCustomMap(data && data.custom)
    };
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
      return normalizePayload(data);
    }).catch(function () {
      return ghFetch(ghContentsPath() + '?ref=' + encodeURIComponent(GH.branch), { token: token || '' }).then(function (file) {
        if (file && file.content) {
          return normalizePayload(JSON.parse(b64DecodeUtf8(file.content) || '{}'));
        }
        if (file && file.download_url) {
          return fetch(file.download_url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(normalizePayload);
        }
        return { repairs: {}, custom: {} };
      }).catch(function () { return { repairs: {}, custom: {} }; });
    });
  }
  function saveRepairsGitHub(nextRepairs, message, token, nextCustom) {
    return ghFetch(ghContentsPath() + '?ref=' + encodeURIComponent(GH.branch), { token: token }).then(function (file) {
      return file && file.sha ? file.sha : null;
    }, function (err) {
      if (err && err.status === 404) return null;
      throw err;
    }).then(function (sha) {
      var clean = {};
      for (var t in nextRepairs) {
        if (!nextRepairs.hasOwnProperty(t)) continue;
        var ser = serializeRepairItem(nextRepairs[t]);
        if (ser) clean[t] = ser;
      }
      var cleanCustom = serializeCustomMap(nextCustom !== undefined ? nextCustom : CUSTOM);
      var payload = { version: 1, updatedAt: new Date().toISOString(), repairs: clean, custom: cleanCustom };
      var body = {
        message: message || 'Update furniture repairs',
        content: b64EncodeUtf8(JSON.stringify(payload, null, 2)),
        branch: GH.branch
      };
      if (sha) body.sha = sha;
      return ghFetch(ghContentsPath(), { method: 'PUT', token: token, body: body }).then(function () {
        return { repairs: clean, custom: cleanCustom };
      });
    });
  }
  function backendSaveAll(next, message, nextCustom) {
    var customPayload = serializeCustomMap(nextCustom !== undefined ? nextCustom : CUSTOM);
    if (IS_GITHUB) return saveRepairsGitHub(next, message || 'Update furniture repairs', TOKEN, customPayload);
    return apiFetch('/api/repairs', { method: 'PUT', body: { repairs: next, custom: customPayload } });
  }
  function backendResetType(type) {
    if (IS_GITHUB) {
      var next = clone(REPAIRS);
      delete next[type];
      return saveRepairsGitHub(next, 'Reset ' + type + ' to official model', TOKEN, CUSTOM);
    }
    return apiFetch('/api/repairs/' + encodeURIComponent(type), { method: 'DELETE' });
  }
  function backendFetchRepairs() {
    if (IS_GITHUB) return Promise.resolve({ repairs: REPAIRS, custom: CUSTOM });
    return apiFetch('/api/repairs');
  }

  /* ================================================================== 数据 */
  var ORDER = [];
  var CATS = [];
  var BASE_CATS = [];
  var BASE_TYPES = {};
  var REPAIRS = {};
  var CUSTOM = {};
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
      var row = [
        r(cl(Math.min(x0, x1), -10, 10)), r(cl(Math.max(x0, x1), -10, 10)),
        r(cl(Math.min(y0, y1), 0, 10)), r(cl(Math.max(y0, y1), 0, 10)),
        r(cl(Math.min(z0, z1), -10, 10)), r(cl(Math.max(z0, z1), -10, 10)), color
      ];
      // 第 8 位是可选的「层级」：数字越大画得越靠上层；没有则沿用按高度自动排序
      var layer = null;
      if (b.length >= 8 && b[7] !== null && b[7] !== '' && isFinite(Number(b[7]))) {
        layer = Math.max(0, Math.min(599, Math.round(Number(b[7]))));
      }
      // 第 9 位是可选的形状：0 方块（默认）、1 圆柱/圆台、2 球、3 圆锥/圆台、4 扇型
      // 第 10 位起是形状参数：圆柱/圆锥 = 顶面大小比例；扇型 = 角度、内圈比例、朝向
      var shape = 0;
      if (b.length >= 9 && b[8] !== null && b[8] !== '' && isFinite(Number(b[8]))) {
        var sv = Math.round(Number(b[8]));
        if (sv >= 1 && sv <= 4) shape = sv;
      }
      if (layer !== null || shape) row.push(layer === null ? 0 : layer);
      if (shape) {
        row.push(shape);
        if (shape === 1 || shape === 3) {
          var topRatio = (shape === 3 ? 0 : 1);
          if (b.length >= 10 && b[9] !== null && b[9] !== '' && isFinite(Number(b[9]))) topRatio = Number(b[9]);
          topRatio = Math.max(shape === 3 ? 0 : 0.02, Math.min(1, topRatio));
          row.push(Math.round(topRatio * 1000) / 1000);
        } else if (shape === 4) {
          var fa = (b.length >= 10 && isFinite(Number(b[9]))) ? Number(b[9]) : 180;
          var fi = (b.length >= 11 && isFinite(Number(b[10]))) ? Number(b[10]) : 0;
          var fo = (b.length >= 12 && isFinite(Number(b[11]))) ? Number(b[11]) : 0;
          fa = Math.max(10, Math.min(340, fa));
          fi = Math.max(0, Math.min(0.9, fi));
          fo = ((Math.round(fo) % 4) + 4) % 4;
          row.push(Math.round(fa * 10) / 10, Math.round(fi * 1000) / 1000, fo);
        }
      }
      out.push(row);
      if (out.length >= 600) break;
    }
    return out;
  }
  function shapeOf(b) {
    if (!(Array.isArray(b) && b.length >= 9 && b[8] !== null && b[8] !== '' && isFinite(Number(b[8])))) return 0;
    var sh = Math.round(Number(b[8]));
    return (sh >= 1 && sh <= 4) ? sh : 0;
  }
  function shapeParams(b) {
    var sh = shapeOf(b);
    if (sh === 1 || sh === 3) {
      var tr = (b.length >= 10 && b[9] !== null && b[9] !== '' && isFinite(Number(b[9]))) ? Number(b[9]) : (sh === 3 ? 0 : 1);
      return { top: Math.max(sh === 3 ? 0 : 0.02, Math.min(1, tr)) };
    }
    if (sh === 4) {
      var fa = (b.length >= 10 && isFinite(Number(b[9]))) ? Number(b[9]) : 180;
      var fi = (b.length >= 11 && isFinite(Number(b[10]))) ? Number(b[10]) : 0;
      var fo = (b.length >= 12 && isFinite(Number(b[11]))) ? Number(b[11]) : 0;
      return { angle: Math.max(10, Math.min(340, fa)), inner: Math.max(0, Math.min(0.9, fi)), orient: ((Math.round(fo) % 4) + 4) % 4 };
    }
    return null;
  }
  function buildBoxRow(o, x0, x1, y0, y1, z0, z1) {
    function r(v) { return Math.round(v * 1000) / 1000; }
    var row = [r(x0), r(x1), r(y0), r(y1), r(z0), r(z1), /^#[0-9a-fA-F]{6}$/.test(o[6]) ? o[6] : '#cccccc'];
    if (o.length >= 8 && o[7] !== null && o[7] !== '' && isFinite(Number(o[7]))) row.push(o[7]);
    var sh = shapeOf(o);
    if (sh) {
      if (row.length < 8) row.push(0);
      row.push(sh);
      var sp = shapeParams(o);
      if (sh === 1 || sh === 3) row.push(sp.top);
      else if (sh === 4) row.push(sp.angle, sp.inner, sp.orient);
    }
    return row;
  }
  function normalizeCustomMap(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    var n = 0;
    for (var id in raw) {
      if (!raw.hasOwnProperty(id)) continue;
      if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) continue;
      var item = raw[id];
      if (!item || typeof item !== 'object') continue;
      var name = String(item.name || '').trim().slice(0, 20) || '自定义家具';
      var parts = normalizeBoxes(item.parts || item.boxes);
      if (!parts.length) continue;
      out[id] = { name: name, parts: parts };
      if (++n >= 80) break;
    }
    return out;
  }
  function serializeCustomMap(raw) {
    return normalizeCustomMap(raw);
  }
  /* 每个家具类型支持 4 个视角（对应家具在游戏里的 4 个旋转方向）各自保存一套方块。
   * 兼容旧格式：只有 boxes 时，4 个视角都使用同一套 boxes。 */
  function normalizeRepairItem(item) {
    if (!item) return null;
    var rawViews = (typeof item === 'object' && !Array.isArray(item) && Array.isArray(item.views)) ? item.views : null;
    var legacy = [];
    if (Array.isArray(item)) legacy = normalizeBoxes(item);
    else if (typeof item === 'object' && Array.isArray(item.boxes)) legacy = normalizeBoxes(item.boxes);
    var views = [null, null, null, null];
    var any = false;
    if (rawViews) {
      for (var v = 0; v < 4; v++) {
        var nb = normalizeBoxes(rawViews[v]);
        if (nb.length) { views[v] = nb; any = true; }
      }
    }
    if (legacy.length) {
      any = true;
      for (var v2 = 0; v2 < 4; v2++) if (!views[v2]) views[v2] = normalizeBoxes(legacy);
    }
    if (!any) return null;
    var first = null;
    for (var k = 0; k < 4; k++) if (views[k] && views[k].length) { first = views[k]; break; }
    for (var k2 = 0; k2 < 4; k2++) if (!views[k2] || !views[k2].length) views[k2] = normalizeBoxes(first);
    return { views: views };
  }
  function serializeRepairItem(item) {
    var norm = normalizeRepairItem(item);
    if (!norm) return null;
    return {
      boxes: normalizeBoxes(norm.views[0]),
      views: [normalizeBoxes(norm.views[0]), normalizeBoxes(norm.views[1]), normalizeBoxes(norm.views[2]), normalizeBoxes(norm.views[3])]
    };
  }
  function customTypeIds() {
    var ids = [];
    for (var id in CUSTOM) if (CUSTOM.hasOwnProperty(id)) ids.push(id);
    return ids;
  }
  function rebuildCatalog() {
    CATS = BASE_CATS.slice();
    var ids = customTypeIds();
    if (ids.length) CATS.push({ id: 'custom', name: '自定义', types: ids });
  }
  function mergedType(t) {
    if (CUSTOM[t]) {
      var parts = normalizeBoxes(CUSTOM[t].parts);
      return { name: CUSTOM[t].name || '自定义家具', w: 0, d: 0, custom: true, views: [parts, parts, parts, parts], boxes: parts, repaired: true };
    }
    var src = BASE_TYPES[t];
    if (!src) return null;
    var norm = REPAIRS[t] ? normalizeRepairItem(REPAIRS[t]) : null;
    var baseBoxes = normalizeBoxes(src.boxes);
    var views = [];
    for (var v = 0; v < 4; v++) {
      views.push(norm && norm.views[v] ? normalizeBoxes(norm.views[v]) : normalizeBoxes(baseBoxes));
    }
    return { name: src.name, w: src.w, d: src.d, views: views, boxes: views[0], repaired: !!norm };
  }
  function buildWorking() {
    var out = {};
    for (var i = 0; i < ORDER.length; i++) {
      var t = ORDER[i];
      var m = mergedType(t);
      if (m) out[t] = m;
    }
    var ids = customTypeIds();
    for (var j = 0; j < ids.length; j++) {
      var cm = mergedType(ids[j]);
      if (cm) out[ids[j]] = cm;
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
  var gridMode = false;
  var GRID_STEP = 0.05;
  var previewZoom = 1, previewPanX = 0, previewPanY = 0;
  var ZOOM_MIN = 0.6, ZOOM_MAX = 4;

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
  var gridBtn = $('gridBtn');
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
  var newShapeSel = $('newShapeSel');
  var newFurniBtn = $('newFurniBtn');
  var renameFurniBtn = $('renameFurniBtn');
  var delFurniBtn = $('delFurniBtn');
  var rotatePartBtn = $('rotatePartBtn');
  var moveDupBtn = $('moveDupBtn');
  var moveColor = $('moveColor');
  var editHint = $('editHint');
  var newFurniMask = $('newFurniMask');
  var newFurniTitle = $('newFurniTitle');
  var newFurniDesc = $('newFurniDesc');
  var newFurniName = $('newFurniName');
  var newFurniCancel = $('newFurniCancel');
  var newFurniOk = $('newFurniOk');
  var newFurniErr = $('newFurniErr');
  var furniModalMode = 'create';
  var zoomInBtn = $('zoomInBtn');
  var zoomOutBtn = $('zoomOutBtn');
  var zoomResetBtn = $('zoomResetBtn');
  var zoomLabel = $('zoomLabel');
  var stageEditBar = $('stageEditBar');
  var stageRotateBtn = $('stageRotateBtn');
  var stageDupBtn = $('stageDupBtn');
  var stageDelBtn = $('stageDelBtn');
  var stageLayer = $('stageLayer');
  var stageLayerUpBtn = $('stageLayerUpBtn');
  var stageLayerDownBtn = $('stageLayerDownBtn');
  var stageColorBtn = $('stageColorBtn');
  var stageColor = $('stageColor');
  var aiBtn = $('aiBtn');
  var aiMask = $('aiMask');
  var aiPrompt = $('aiPrompt');
  var aiChips = $('aiChips');
  var aiCancel = $('aiCancel');
  var aiOk = $('aiOk');
  var aiErr = $('aiErr');
  var appRoot = document.querySelector('.app');
  var panelToggle = $('panelToggle');
  var panelToggleText = $('panelToggleText');
  var PARAMS_COLLAPSED_KEY = 'furni_params_collapsed_v1';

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
      var hasLayer = b.length >= 8 && b[7] !== null && b[7] !== '' && isFinite(Number(b[7]));
      var shapeVal = shapeOf(b);
      var sp = shapeParams(b);
      out.push({
        x0: Math.min.apply(null, xs), x1: Math.max.apply(null, xs), y0: y0, y1: y1,
        z0: Math.min.apply(null, zs), z1: Math.max.apply(null, zs), color: /^#[0-9a-fA-F]{6}$/.test(b[6]) ? b[6] : '#cccccc',
        layer: hasLayer ? Math.round(Number(b[7])) : NaN,
        shape: shapeVal,
        topRatio: sp && sp.top != null ? sp.top : 1,
        fanAngle: sp && sp.angle != null ? sp.angle : 180,
        fanInner: sp && sp.inner != null ? sp.inner : 0,
        fanOrient: sp && sp.orient != null ? ((sp.orient + rot) % 4) : 0,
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
    } else {
      // 预览缩放：只放大模型本身（以画布中心缩放），手柄等编辑图标保持固定像素大小
      var zoomV = (opts.zoom && isFinite(opts.zoom) && opts.zoom > 0) ? opts.zoom : 1;
      var panXV = Number(opts.panX) || 0, panYV = Number(opts.panY) || 0;
      if (zoomV !== 1 || panXV || panYV) {
        var zcx = cssW / 2, zcy = cssH / 2;
        ox = zcx + (ox - zcx) * zoomV + panXV;
        oy = zcy + (oy - zcy) * zoomV + panYV;
        sc = sc * zoomV;
      }
    }
    function proj(x, y, z) { var r = rawProj(x, y, z); return [ox + r[0] * sc, oy + r[1] * sc]; }

    // 网格视图：立体三面网格（地面 X/Z + 背面 Z=后 的高度网格 + 左面 X=左 的高度网格），每小格 5cm，每 25cm 一条深线
    if (opts.grid) {
      var gs = 0.05, gm = 0.25;
      var gx0 = Math.floor(minBX / gs) * gs - gm, gx1 = Math.ceil(maxBX / gs) * gs + gm;
      var gz0 = Math.floor(minBZ / gs) * gs - gm, gz1 = Math.ceil(maxBZ / gs) * gs + gm;
      var maxY = 0;
      for (var gbi = 0; gbi < boxes.length; gbi++) maxY = Math.max(maxY, boxes[gbi].y1);
      var gy1 = Math.ceil(maxY / gm) * gm + gm;
      function gridLine(a, b3, major, alphaScale) {
        var p1 = proj(a[0], a[1], a[2]), p2 = proj(b3[0], b3[1], b3[2]);
        c2.beginPath(); c2.moveTo(p1[0], p1[1]); c2.lineTo(p2[0], p2[1]);
        c2.strokeStyle = major ? 'rgba(106,73,56,' + (0.24 * alphaScale) + ')' : 'rgba(106,73,56,' + (0.085 * alphaScale) + ')';
        c2.lineWidth = major ? 1.0 : 0.55;
        c2.stroke();
      }
      var nX = Math.max(0, Math.round((gx1 - gx0) / gs));
      var nZ = Math.max(0, Math.round((gz1 - gz0) / gs));
      var nY = Math.max(0, Math.round(gy1 / gs));
      for (var ix = 0; ix <= nX; ix++) {
        var gx = gx0 + ix * gs;
        var majorX = Math.abs(gx / gm - Math.round(gx / gm)) < 1e-4;
        gridLine([gx, 0, gz0], [gx, 0, gz1], majorX, 1);          // 地面
        gridLine([gx, 0, gz0], [gx, gy1, gz0], majorX, 0.55);     // 背面高度网格
      }
      for (var iz = 0; iz <= nZ; iz++) {
        var gz = gz0 + iz * gs;
        var majorZ = Math.abs(gz / gm - Math.round(gz / gm)) < 1e-4;
        gridLine([gx0, 0, gz], [gx1, 0, gz], majorZ, 1);          // 地面
        gridLine([gx0, 0, gz], [gx0, gy1, gz], majorZ, 0.55);     // 左侧高度网格
      }
      for (var iy = 0; iy <= nY; iy++) {
        var gy = iy * gs;
        var majorY = Math.abs(gy / gm - Math.round(gy / gm)) < 1e-4;
        gridLine([gx0, gy, gz0], [gx1, gy, gz0], majorY, 0.55);    // 背面高度网格
        gridLine([gx0, gy, gz0], [gx0, gy, gz1], majorY, 0.55);    // 左侧高度网格
      }
    }

    var shadowC = proj((minBX + maxBX) / 2, 0, (minBZ + maxBZ) / 2);
    var shadowR = Math.max((maxBX - minBX) / 2 * sc, 22);
    c2.save();
    c2.translate(shadowC[0], shadowC[1]);
    c2.scale(1, 0.36);
    var sg = c2.createRadialGradient(0, 0, 0, 0, 0, shadowR);
    sg.addColorStop(0, 'rgba(74,54,38,.24)'); sg.addColorStop(0.6, 'rgba(74,54,38,.08)'); sg.addColorStop(1, 'rgba(74,54,38,0)');
    c2.fillStyle = sg; c2.beginPath(); c2.arc(0, 0, shadowR, 0, TAU); c2.fill();
    c2.restore();

    // 全部方块都设置了「层级」时按层级从小到大画（大的在上层）；否则按高度 / 距离自动排序
    var allLayered = true;
    for (var li = 0; li < boxes.length; li++) if (!isFinite(boxes[li].layer)) { allLayered = false; break; }
    if (allLayered) {
      boxes.sort(function (p, q) {
        if (p.layer !== q.layer) return p.layer - q.layer;
        return p.idx - q.idx;
      });
    } else {
      boxes.sort(function (p, q) {
        if (Math.abs(p.y0 - q.y0) > 0.001) return p.y0 - q.y0;
        var dp = ((p.x0 + p.x1) / 2) * CAM_X + ((p.z0 + p.z1) / 2) * CAM_Z;
        var dq = ((q.x0 + q.x1) / 2) * CAM_X + ((q.z0 + q.z1) / 2) * CAM_Z;
        if (Math.abs(dp - dq) > 1e-6) return dp - dq;
        return p.idx - q.idx;
      });
    }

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
    function drawPolyGrad2(p2, cTop, cBot, lw, stroke, noStroke) {
      if (!p2.length) return;
      c2.beginPath();
      c2.moveTo(p2[0][0], p2[0][1]);
      var mnY = p2[0][1], mxY = p2[0][1];
      for (var k2 = 1; k2 < p2.length; k2++) {
        c2.lineTo(p2[k2][0], p2[k2][1]);
        if (p2[k2][1] < mnY) mnY = p2[k2][1];
        if (p2[k2][1] > mxY) mxY = p2[k2][1];
      }
      c2.closePath();
      if (!wire) {
        var g = c2.createLinearGradient(0, mnY, 0, Math.max(mnY + 0.01, mxY));
        g.addColorStop(0, cTop); g.addColorStop(1, cBot);
        c2.fillStyle = g; c2.fill();
      } else {
        c2.fillStyle = 'rgba(255,252,246,.05)'; c2.fill();
      }
      if (!noStroke) {
        c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.lineJoin = 'round'; c2.stroke();
      }
    }
    function projEllipse(cx, y, cz, rx, ry, rz) {
      var C = proj(cx, y, cz);
      var px = proj(cx + rx, y, cz), py = proj(cx, y + ry, cz), pz = proj(cx, y, cz + rz);
      var vx = [px[0] - C[0], px[1] - C[1]], vy = [py[0] - C[0], py[1] - C[1]], vz = [pz[0] - C[0], pz[1] - C[1]];
      var a = vx[0] * vx[0] + vy[0] * vy[0] + vz[0] * vz[0];
      var b = vx[0] * vx[1] + vy[0] * vy[1] + vz[0] * vz[1];
      var c = vx[1] * vx[1] + vy[1] * vy[1] + vz[1] * vz[1];
      var tr = a + c, diff = a - c, disc = Math.sqrt(diff * diff + 4 * b * b);
      return {
        x: C[0], y: C[1],
        r1: Math.sqrt(Math.max(0.0001, (tr + disc) / 2)),
        r2: Math.sqrt(Math.max(0.0001, (tr - disc) / 2)),
        ang: 0.5 * Math.atan2(2 * b, diff)
      };
    }
    function ellipsePt(e, t) {
      var co = Math.cos(e.ang), si = Math.sin(e.ang);
      var lx = e.r1 * Math.cos(t), ly = e.r2 * Math.sin(t);
      return [e.x + lx * co - ly * si, e.y + lx * si + ly * co];
    }
    function convexHull(pts) {
      pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
      var lo = [], up = [];
      for (var i1 = 0; i1 < pts.length; i1++) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], pts[i1]) <= 0) lo.pop(); lo.push(pts[i1]); }
      for (var i2 = pts.length - 1; i2 >= 0; i2--) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], pts[i2]) <= 0) up.pop(); up.push(pts[i2]); }
      lo.pop(); up.pop();
      return lo.concat(up);
    }
    function pathEllipse(e) {
      c2.beginPath();
      c2.ellipse(e.x, e.y, Math.max(0.01, e.r1), Math.max(0.01, e.r2), e.ang, 0, TAU);
    }
    // 圆柱 / 圆台 / 圆锥：topRatio=1 圆柱，0 圆锥，中间值为圆台
    function drawTaperCyl2(bx, topRatio, lw, stroke) {
      var cx = (bx.x0 + bx.x1) / 2, cz = (bx.z0 + bx.z1) / 2;
      var rx = (bx.x1 - bx.x0) / 2, rz = (bx.z1 - bx.z0) / 2;
      var tr = Math.max(0, Math.min(1, topRatio));
      var top = tr >= 0.02 ? projEllipse(cx, bx.y1, cz, rx * tr, 0, rz * tr) : null;
      var bot = projEllipse(cx, bx.y0, cz, rx, 0, rz);
      var pts = [];
      for (var k = 0; k < 28; k++) { var t = k / 28 * TAU; pts.push(ellipsePt(bot, t)); }
      if (top) { for (var k2 = 0; k2 < 28; k2++) { var t2 = k2 / 28 * TAU; pts.push(ellipsePt(top, t2)); } }
      else pts.push(proj(cx, bx.y1, cz));
      var hull = convexHull(pts);
      var mnY = Infinity, mxY = -Infinity;
      for (var hp = 0; hp < hull.length; hp++) { if (hull[hp][1] < mnY) mnY = hull[hp][1]; if (hull[hp][1] > mxY) mxY = hull[hp][1]; }
      c2.beginPath();
      c2.moveTo(hull[0][0], hull[0][1]);
      for (var h = 1; h < hull.length; h++) c2.lineTo(hull[h][0], hull[h][1]);
      c2.closePath();
      if (!wire) {
        var gs = c2.createLinearGradient(0, mnY, 0, Math.max(mnY + 0.01, mxY));
        gs.addColorStop(0, shadeHex(bx.color, 1.04)); gs.addColorStop(0.55, bx.color); gs.addColorStop(1, shadeHex(bx.color, 0.73));
        c2.fillStyle = gs; c2.fill();
      } else { c2.fillStyle = 'rgba(255,252,246,.05)'; c2.fill(); }
      c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.lineJoin = 'round'; c2.stroke();
      if (top) {
        pathEllipse(top);
        if (!wire) {
          var gt = c2.createLinearGradient(top.x - top.r1, top.y, top.x + top.r1, top.y);
          gt.addColorStop(0, shadeHex(bx.color, 1.18)); gt.addColorStop(1, shadeHex(bx.color, 1.04));
          c2.fillStyle = gt; c2.fill();
        } else { c2.fillStyle = 'rgba(255,252,246,.08)'; c2.fill(); }
        c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.stroke();
      }
    }
    function drawSphere2(bx, lw, stroke) {
      var cx = (bx.x0 + bx.x1) / 2, cy = (bx.y0 + bx.y1) / 2, cz = (bx.z0 + bx.z1) / 2;
      var rx = (bx.x1 - bx.x0) / 2, ry = (bx.y1 - bx.y0) / 2, rz = (bx.z1 - bx.z0) / 2;
      var e = projEllipse(cx, cy, cz, rx, ry, rz);
      pathEllipse(e);
      if (!wire) {
        var gr = c2.createRadialGradient(e.x - e.r1 * 0.34, e.y - e.r2 * 0.36, Math.max(1, e.r1 * 0.08), e.x, e.y, Math.max(e.r1, e.r2) * 1.12);
        gr.addColorStop(0, shadeHex(bx.color, 1.22)); gr.addColorStop(0.48, shadeHex(bx.color, 1.02)); gr.addColorStop(1, shadeHex(bx.color, 0.74));
        c2.fillStyle = gr; c2.fill();
      } else { c2.fillStyle = 'rgba(255,252,246,.05)'; c2.fill(); }
      c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.lineJoin = 'round'; c2.stroke();
      if (!wire) {
        c2.save();
        pathEllipse(e); c2.clip();
        pathEllipse({ x: e.x + e.r1 * 0.3, y: e.y + e.r2 * 0.35, r1: Math.max(1, e.r1 * 0.75), r2: Math.max(1, e.r2 * 0.6), ang: e.ang });
        c2.fillStyle = 'rgba(70,45,30,.10)'; c2.fill();
        pathEllipse({ x: e.x - e.r1 * 0.28, y: e.y - e.r2 * 0.3, r1: Math.max(1, e.r1 * 0.3), r2: Math.max(1, e.r2 * 0.2), ang: e.ang });
        c2.fillStyle = 'rgba(255,255,255,.38)'; c2.fill();
        c2.restore();
        pathEllipse(e); c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.stroke();
      }
    }
    // 扇型：带高度的扇形 / 圆环扇形柱体（角度、内圈比例、朝向可调）
    function drawFan2(bx, lw, stroke) {
      var cx = (bx.x0 + bx.x1) / 2, cz = (bx.z0 + bx.z1) / 2;
      var rx = (bx.x1 - bx.x0) / 2, rz = (bx.z1 - bx.z0) / 2;
      var A = Math.max(10, Math.min(340, bx.fanAngle != null ? bx.fanAngle : 180)) * Math.PI / 180;
      var inner = Math.max(0, Math.min(0.9, bx.fanInner != null ? bx.fanInner : 0));
      var orient = bx.fanOrient || 0;
      var phi0 = -A / 2, phi1 = A / 2;
      var segs = Math.max(6, Math.ceil(A / (Math.PI / 18)));
      function fanPt(phi, ratio) {
        var dx = rx * ratio * Math.sin(phi), dz = rz * ratio * Math.cos(phi);
        var r = rotXZ(dx, dz, orient);
        return [cx + r[0], cz + r[1]];
      }
      var outline = [];
      if (inner > 0.01) {
        for (var i = 0; i <= segs; i++) outline.push(fanPt(phi0 + (phi1 - phi0) * i / segs, 1));
        for (var j = segs; j >= 0; j--) outline.push(fanPt(phi0 + (phi1 - phi0) * j / segs, inner));
      } else {
        outline.push([cx, cz]);
        for (var k = 0; k <= segs; k++) outline.push(fanPt(phi0 + (phi1 - phi0) * k / segs, 1));
      }
      var area2 = 0;
      for (var ai = 0; ai < outline.length; ai++) {
        var pa = outline[ai], pb = outline[(ai + 1) % outline.length];
        area2 += pa[0] * pb[1] - pb[0] * pa[1];
      }
      var ccw = area2 > 0;
      var walls = [];
      for (var wi = 0; wi < outline.length; wi++) {
        var p0 = outline[wi], p1 = outline[(wi + 1) % outline.length];
        var ex = p1[0] - p0[0], ez = p1[1] - p0[1];
        var elen = Math.sqrt(ex * ex + ez * ez);
        if (elen < 1e-5) continue;
        var nx = ccw ? ez / elen : -ez / elen;
        var nz = ccw ? -ex / elen : ex / elen;
        var vis = nx * CAM_X + nz * CAM_Z;
        if (vis <= 0.015) continue;
        walls.push({ p0: p0, p1: p1, nx: nx, nz: nz, depth: ((p0[0] + p1[0]) / 2) * CAM_X + ((p0[1] + p1[1]) / 2) * CAM_Z });
      }
      walls.sort(function (a, b) { return a.depth - b.depth; });
      for (var w = 0; w < walls.length; w++) {
        var wl = walls[w];
        var q = [proj(wl.p0[0], bx.y0, wl.p0[1]), proj(wl.p1[0], bx.y0, wl.p1[1]), proj(wl.p1[0], bx.y1, wl.p1[1]), proj(wl.p0[0], bx.y1, wl.p0[1])];
        var f = 0.8 + 0.12 * Math.abs(wl.nz);
        drawPolyGrad2(q, shadeHex(bx.color, f + 0.04), shadeHex(bx.color, f - 0.08), lw, stroke, true);
        // 只画底部弧线，不画相邻面之间的竖线（避免一条条竖纹）
        var b0 = proj(wl.p0[0], bx.y0, wl.p0[1]), b1 = proj(wl.p1[0], bx.y0, wl.p1[1]);
        c2.beginPath(); c2.moveTo(b0[0], b0[1]); c2.lineTo(b1[0], b1[1]);
        c2.strokeStyle = stroke || INK; c2.lineWidth = lw; c2.lineCap = 'round'; c2.stroke();
      }
      var topPts = [];
      for (var ti = 0; ti < outline.length; ti++) topPts.push(proj(outline[ti][0], bx.y1, outline[ti][1]));
      drawPolyGrad2(topPts, shadeHex(bx.color, 1.15), shadeHex(bx.color, 1.02), lw, stroke);
      // 顶面内侧加一条浅色高光边
      if (!wire && topPts.length > 2) {
        c2.beginPath();
        var hiPts = [];
        for (var hj = 0; hj < outline.length; hj++) {
          var ox = cx + (outline[hj][0] - cx) * 0.86, oz = cz + (outline[hj][1] - cz) * 0.86;
          hiPts.push(proj(ox, bx.y1, oz));
        }
        c2.moveTo(hiPts[0][0], hiPts[0][1]);
        for (var hk = 1; hk < hiPts.length; hk++) c2.lineTo(hiPts[hk][0], hiPts[hk][1]);
        c2.closePath();
        c2.strokeStyle = 'rgba(255,255,255,.28)'; c2.lineWidth = Math.max(0.8, lw * 0.55); c2.stroke();
      }
    }
    for (var bi = 0; bi < boxes.length; bi++) {
      var bx = boxes[bi];
      var isHi = hi === bx.idx;
      var lw = isHi ? lwBase + 0.7 : lwBase;
      var stroke = isHi ? '#c4633c' : INK;
      bx.polys = {
        x: projPoly([[bx.x1, bx.y0, bx.z0], [bx.x1, bx.y0, bx.z1], [bx.x1, bx.y1, bx.z1], [bx.x1, bx.y1, bx.z0]]),
        z: projPoly([[bx.x0, bx.y0, bx.z1], [bx.x1, bx.y0, bx.z1], [bx.x1, bx.y1, bx.z1], [bx.x0, bx.y1, bx.z1]]),
        top: projPoly([[bx.x0, bx.y1, bx.z0], [bx.x1, bx.y1, bx.z0], [bx.x1, bx.y1, bx.z1], [bx.x0, bx.y1, bx.z1]])
      };
      if (bx.shape === 1 || bx.shape === 3) drawTaperCyl2(bx, bx.shape === 3 ? (bx.topRatio != null ? bx.topRatio : 0) : (bx.topRatio != null ? bx.topRatio : 1), lw, stroke);
      else if (bx.shape === 2) drawSphere2(bx, lw, stroke);
      else if (bx.shape === 4) drawFan2(bx, lw, stroke);
      else {
        drawPolyGrad2(bx.polys.x, shadeHex(bx.color, 1.01), shadeHex(bx.color, 0.76), lw, stroke);
        drawPolyGrad2(bx.polys.z, shadeHex(bx.color, 1.06), shadeHex(bx.color, 0.84), lw, stroke);
        drawPolyGrad2(bx.polys.top, shadeHex(bx.color, 1.16), shadeHex(bx.color, 1.03), lw, stroke);
      }
    }

    // 选中方块上的直接操作手柄：
    // 橙色圆点 = 拖对应可见面改厚薄；蓝绿色圆点 = 上下移动整个部件（拖方块本身 = 水平移动）
    var handles = [];
    if (opts.handles && hi != null) {
      var hiBox = null;
      for (var hb = 0; hb < boxes.length; hb++) if (boxes[hb].idx === hi) { hiBox = boxes[hb]; break; }
      if (hiBox) {
        function polyCenter2(poly) {
          var sx = 0, sy = 0;
          for (var pk = 0; pk < poly.length; pk++) { sx += poly[pk][0]; sy += poly[pk][1]; }
          return [sx / poly.length, sy / poly.length];
        }
        var cTop = polyCenter2(hiBox.polys.top), cX = polyCenter2(hiBox.polys.x), cZ = polyCenter2(hiBox.polys.z);
        var moveYH = { kind: 'moveY', x: cTop[0], y: Math.max(22, cTop[1] - 34) };
        handles = [
          { kind: 'resizeTop', x: cTop[0], y: cTop[1] },
          { kind: 'resizeWx', x: cX[0], y: cX[1] },
          { kind: 'resizeWz', x: cZ[0], y: cZ[1] },
          moveYH
        ];
        c2.save();
        // 上下移动手柄（蓝绿色）
        c2.setLineDash([4, 3]);
        c2.strokeStyle = 'rgba(95,168,159,.85)'; c2.lineWidth = 1.5;
        c2.beginPath(); c2.moveTo(cTop[0], cTop[1]); c2.lineTo(moveYH.x, moveYH.y + 10); c2.stroke();
        c2.setLineDash([]);
        c2.shadowColor = 'rgba(50,35,20,.28)'; c2.shadowBlur = 6; c2.shadowOffsetY = 2;
        c2.beginPath(); c2.arc(moveYH.x, moveYH.y, 10.5, 0, TAU); c2.fillStyle = '#5fa89f'; c2.fill();
        c2.shadowColor = 'transparent'; c2.shadowBlur = 0; c2.shadowOffsetY = 0;
        c2.beginPath(); c2.arc(moveYH.x, moveYH.y, 10.5, 0, TAU); c2.lineWidth = 2.2; c2.strokeStyle = '#fffaf0'; c2.stroke();
        c2.strokeStyle = '#fffaf0'; c2.lineWidth = 1.9; c2.lineCap = 'round';
        c2.beginPath();
        c2.moveTo(moveYH.x, moveYH.y - 4.6); c2.lineTo(moveYH.x, moveYH.y + 4.6);
        c2.moveTo(moveYH.x - 3.2, moveYH.y - 1.8); c2.lineTo(moveYH.x, moveYH.y - 5); c2.lineTo(moveYH.x + 3.2, moveYH.y - 1.8);
        c2.moveTo(moveYH.x - 3.2, moveYH.y + 1.8); c2.lineTo(moveYH.x, moveYH.y + 5); c2.lineTo(moveYH.x + 3.2, moveYH.y + 1.8);
        c2.stroke();
        // 改厚薄手柄（橙色）
        var R = 9;
        function norm2h(x, y) { var l = Math.sqrt(x * x + y * y) || 1; return [x / l, y / l]; }
        var dirTop = [0, -1], dirX = norm2h(CY, SP * SY), dirZ = norm2h(-SY, SP * CY);
        var resHandles = handles.slice(0, 3);
        for (var hh = 0; hh < resHandles.length; hh++) {
          var hd = resHandles[hh];
          c2.beginPath(); c2.arc(hd.x, hd.y, R, 0, TAU); c2.fillStyle = '#f3b55c'; c2.fill();
          c2.lineWidth = 2.2; c2.strokeStyle = '#fffaf0'; c2.stroke();
          var dir = hd.kind === 'resizeTop' ? dirTop : (hd.kind === 'resizeWx' ? dirX : dirZ);
          var L = R * 0.42, H = R * 0.23, ang = 0.62;
          var ex = hd.x + dir[0] * L, ey = hd.y + dir[1] * L;
          var sx = hd.x - dir[0] * L, sy = hd.y - dir[1] * L;
          c2.beginPath();
          c2.moveTo(sx, sy); c2.lineTo(ex, ey);
          function arrowHead2(px, py, dx2, dy2) {
            var a1 = Math.atan2(dy2, dx2) + ang, a2 = Math.atan2(dy2, dx2) - ang;
            c2.moveTo(px, py); c2.lineTo(px - Math.cos(a1) * H, py - Math.sin(a1) * H);
            c2.moveTo(px, py); c2.lineTo(px - Math.cos(a2) * H, py - Math.sin(a2) * H);
          }
          arrowHead2(ex, ey, dir[0], dir[1]);
          arrowHead2(sx, sy, -dir[0], -dir[1]);
          c2.strokeStyle = '#fffaf0'; c2.lineWidth = 1.8; c2.lineCap = 'round'; c2.stroke();
        }
        c2.restore();
      }
    }
    return { boxes: boxes, handles: handles, sc: sc, ox: ox, oy: oy, w: cssW, h: cssH };
  }

  function curBoxes() {
    var d = working[curType];
    return d && d.views && d.views[viewRot] ? d.views[viewRot] : [];
  }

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
      var isCustomNow = !!(working[curType] && working[curType].custom);
      viewHintEl.textContent = '当前可见：顶 / ' + shortFace(fm.wx) + ' / ' + shortFace(fm.wz) + (isCustomNow ? ' · 自定义家具各角度通用' : ' · 4 个角度分别保存') + (gridMode ? ' · 三面网格 5cm 开' : '') + (previewZoom !== 1 ? ' · 预览 ' + Math.round(previewZoom * 100) + '%' : '');
    }
    if (viewBar) {
      var chips = viewBar.querySelectorAll('.view-chip');
      for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', parseInt(chips[i].getAttribute('data-rot'), 10) === viewRot);
    }
  }
  function setViewRot(r) {
    var next = ((r % 4) + 4) % 4;
    if (next === viewRot) { updateViewHint(); return; }
    viewRot = next;
    var boxes = curBoxes();
    if (expandedBox >= boxes.length) expandedBox = boxes.length - 1;
    if (expandedBox < 0 && boxes.length) expandedBox = 0;
    updateViewHint();
    renderParts();
    updateHead();
    drawPreview();
    updateMovePanel();
  }
  function updateStageHint(text) {
    if (!stageHint) return;
    if (text) { stageHint.textContent = text; return; }
    if (!loaded) { stageHint.textContent = IS_GITHUB ? '正在读取 GitHub 仓库…' : '正在连接后台…'; return; }
    stageHint.textContent = isOwner
      ? (gridMode
        ? '网格已开（5cm）：拖方块 / 蓝色箭头移动，拖橙色圆点改厚薄，自动对齐网格'
        : '点方块选中；拖方块水平移动，蓝箭头上下移动，橙点改厚薄；方向键也可移动')
      : '只读预览：可以切换角度 / 线稿 / 网格检查；解锁管理员后才能编辑';
  }

  function drawPreview(fixedView) {
    previewInfo = renderModel(viewCanvas, curBoxes(), {
      rot: viewRot, wire: wireMode, grid: gridMode, highlight: expandedBox, handles: isOwner && loaded,
      zoom: previewZoom, panX: previewPanX, panY: previewPanY,
      lw: 1.65, pad: 0.10, fallbackW: 320, fallbackH: 280,
      fixedView: fixedView || null,
      emptyText: loaded ? '暂无部件' : (IS_GITHUB ? '正在读取 GitHub 仓库…' : '正在连接后台…')
    });
  }
  function drawThumbs() {
    var cvs = typeRow.querySelectorAll('canvas[data-type]');
    for (var i = 0; i < cvs.length; i++) {
      var t = cvs[i].getAttribute('data-type');
      renderModel(cvs[i], working[t] && working[t].views ? working[t].views[0] : [], { rot: 0, lw: 1.05, padPx: 4, fallbackW: 46, fallbackH: 42 });
    }
  }

  /* ================================================================== 层级计算 / 方向键移动 / 预览拖动 */
  var MOVE_STEP = 0.05;
  var dragState = null;
  var panDrag = null;

  function layerRanks(boxes) {
    var n = boxes.length, ranks = new Array(n), all = n > 0;
    for (var i = 0; i < n; i++) {
      if (!(boxes[i].length >= 8 && isFinite(Number(boxes[i][7])))) { all = false; break; }
    }
    var idxs = [];
    for (var j = 0; j < n; j++) idxs.push(j);
    if (all) {
      idxs.sort(function (p, q) {
        var lp = Number(boxes[p][7]), lq = Number(boxes[q][7]);
        if (lp !== lq) return lp - lq;
        return p - q;
      });
    } else {
      // 没有层级时按默认绘制顺序（高度 y0 → 离相机距离 → 原顺序）计算，和预览渲染一致
      idxs.sort(function (p, q) {
        var bp = boxes[p], bq = boxes[q];
        var py = Math.min(Number(bp[2]), Number(bp[3])), qy = Math.min(Number(bq[2]), Number(bq[3]));
        if (Math.abs(py - qy) > 0.001) return py - qy;
        var cp = rotXZ((Number(bp[0]) + Number(bp[1])) / 2, (Number(bp[4]) + Number(bp[5])) / 2, viewRot);
        var cq = rotXZ((Number(bq[0]) + Number(bq[1])) / 2, (Number(bq[4]) + Number(bq[5])) / 2, viewRot);
        var dp = cp[0] * CAM_X + cp[1] * CAM_Z, dq = cq[0] * CAM_X + cq[1] * CAM_Z;
        if (Math.abs(dp - dq) > 1e-6) return dp - dq;
        return p - q;
      });
    }
    for (var k = 0; k < n; k++) ranks[idxs[k]] = k;
    return ranks;
  }
  function ensureLayers(boxes) {
    var all = boxes.length > 0;
    for (var i = 0; i < boxes.length; i++) {
      if (!(boxes[i].length >= 8 && isFinite(Number(boxes[i][7])))) { all = false; break; }
    }
    if (all) return;
    var ranks = layerRanks(boxes);
    for (var j = 0; j < boxes.length; j++) boxes[j][7] = ranks[j];
  }
  function normalizeLayers(boxes) {
    if (!boxes.length) return;
    for (var i = 0; i < boxes.length; i++) {
      if (!(boxes[i].length >= 8 && isFinite(Number(boxes[i][7])))) return;
    }
    var ranks = layerRanks(boxes);
    for (var j = 0; j < boxes.length; j++) boxes[j][7] = ranks[j];
  }
  function shiftLayer(boxes, idx, dir) {
    if (!boxes[idx]) return false;
    ensureLayers(boxes);
    var ranks = layerRanks(boxes);
    var cur = ranks[idx], target = cur + dir;
    if (target < 0 || target >= boxes.length) return false;
    var other = -1;
    for (var i = 0; i < boxes.length; i++) if (ranks[i] === target) { other = i; break; }
    if (other < 0) return false;
    var tmp = boxes[idx][7];
    boxes[idx][7] = boxes[other][7];
    boxes[other][7] = tmp;
    normalizeLayers(boxes);
    return true;
  }

  function moveSelected(dir, step) {
    if (!isOwner || !loaded) return;
    var boxes = curBoxes();
    var b = boxes[expandedBox];
    if (!b) return;
    step = step || MOVE_STEP;
    var o = normalizeBoxes([b])[0];
    if (!o) return;
    var x0 = o[0], x1 = o[1], y0 = o[2], y1 = o[3], z0 = o[4], z1 = o[5];
    // 先把「当前视角」里的方向换算回方块自身的本地坐标，保证切换哪个角度，方向键都是屏幕上那个方向
    var dvx = 0, dvz = 0;
    if (dir === 'left') dvx = -step;
    else if (dir === 'right') dvx = step;
    else if (dir === 'back') dvz = -step;
    else if (dir === 'front') dvz = step;
    var locDelta = rotXZ(dvx, dvz, (4 - viewRot) % 4);
    if (locDelta[0]) {
      var ndx = Math.max(-3 - x0, Math.min(3 - x1, locDelta[0]));
      x0 += ndx; x1 += ndx;
    }
    if (locDelta[1]) {
      var ndz = Math.max(-3 - z0, Math.min(3 - z1, locDelta[1]));
      z0 += ndz; z1 += ndz;
    }
    if (dir === 'up') { var du = Math.min(4 - y1, step); y0 += du; y1 += du; }
    else if (dir === 'down') { var dd = Math.max(-y0, -step); y0 += dd; y1 += dd; }
    else if (!locDelta[0] && !locDelta[1]) return;
    boxes[expandedBox] = buildBoxRow(o, x0, x1, y0, y1, z0, z1);
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
  }

  var VIEW_NAMES = ['1 右前', '2 左前', '3 左后', '4 右后'];
  function updateMovePanel() {
    var panel = $('movePanel');
    if (!panel) return;
    var title = $('moveTitle');
    var layerEl = $('moveLayer');
    var upBtn = $('layerUpBtn');
    var downBtn = $('layerDownBtn');
    var boxes = curBoxes();
    var n = boxes.length;
    var ok = isOwner && loaded && n > 0 && expandedBox >= 0 && expandedBox < n;
    var ranks = n ? layerRanks(boxes) : [];
    var curRank = ok ? ranks[expandedBox] : -1;
    if (title) {
      var isCustomMove = !!(working[curType] && working[curType].custom);
      if (!loaded) title.textContent = '移动部件（加载中…）';
      else if (!n) title.textContent = '移动部件（这件家具还没有部件）';
      else if (isCustomMove) title.textContent = '移动部件 ' + (expandedBox + 1) + ' · 自定义家具（各角度通用）';
      else title.textContent = '移动部件 ' + (expandedBox + 1) + ' · 视角 ' + VIEW_NAMES[viewRot] + '（独立保存）';
    }
    if (layerEl) layerEl.textContent = n ? ('层级 ' + (curRank + 1) + ' / ' + n) : '层级 -';
    if (upBtn) upBtn.disabled = !ok || curRank >= n - 1;
    if (downBtn) downBtn.disabled = !ok || curRank <= 0;
    if (rotatePartBtn) rotatePartBtn.disabled = !ok;
    if (moveDupBtn) moveDupBtn.disabled = !ok;
    if (moveColor) moveColor.disabled = !ok;
    if (stageRotateBtn) stageRotateBtn.disabled = !ok;
    if (stageDupBtn) stageDupBtn.disabled = !ok;
    if (stageDelBtn) stageDelBtn.disabled = !ok || n <= 1;
    if (stageLayer) stageLayer.textContent = n ? ('层 ' + (curRank + 1) + '/' + n) : '层 -';
    if (stageLayerUpBtn) stageLayerUpBtn.disabled = !ok || curRank >= n - 1;
    if (stageLayerDownBtn) stageLayerDownBtn.disabled = !ok || curRank <= 0;
    if (stageColor) stageColor.disabled = !ok;
    if (stageColorBtn) stageColorBtn.classList.toggle('disabled', !ok);
    if (ok) {
      var selNorm = normalizeBoxes([boxes[expandedBox]])[0];
      var hx = selNorm && /^#[0-9a-fA-F]{6}$/.test(selNorm[6]) ? selNorm[6].toLowerCase() : '#d9a474';
      if (moveColor) moveColor.value = hx;
      if (stageColor) stageColor.value = hx;
    }
    var btns = panel.querySelectorAll('.mv-btn');
    for (var i = 0; i < btns.length; i++) btns[i].disabled = !ok;
    if (stageEditBar) {
      var sbs = stageEditBar.querySelectorAll('.se-btn[data-move]');
      for (var j = 0; j < sbs.length; j++) sbs[j].disabled = !ok;
    }
  }

  function rotatePartAt(bi) {
    if (!isOwner || !loaded) return;
    var boxes = curBoxes();
    var b = boxes[bi];
    if (!b) return;
    var o = normalizeBoxes([b])[0];
    if (!o) return;
    var cx = (o[0] + o[1]) / 2, cz = (o[4] + o[5]) / 2;
    var w = o[1] - o[0], d = o[5] - o[4];
    var nw = d, nd = w;
    cx = Math.max(-3 + nw / 2, Math.min(3 - nw / 2, cx));
    cz = Math.max(-3 + nd / 2, Math.min(3 - nd / 2, cz));
    var rsp = shapeParams(o);
    if (shapeOf(o) === 4 && rsp) {
      // 扇型跟着旋转朝向，而不是只换外框
      o[8] = 4; o[9] = rsp.angle; o[10] = rsp.inner; o[11] = (rsp.orient + 1) % 4;
    }
    boxes[bi] = buildBoxRow(o, cx - nw / 2, cx + nw / 2, o[2], o[3], cz - nd / 2, cz + nd / 2);
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
    toast('部件 ' + (bi + 1) + ' 已水平旋转 90°');
  }
  function duplicatePartAt(bi) {
    if (!isOwner || !loaded) return;
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    ensureLayers(boxes);
    var copy = clone(boxes[bi]);
    copy[7] = boxes.length;
    boxes.splice(bi + 1, 0, copy);
    normalizeLayers(boxes);
    expandedBox = bi + 1;
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
    var el = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    toast('已复制部件 ' + (bi + 1));
  }
  function deletePartAt(bi) {
    if (!isOwner || !loaded) return;
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    if (boxes.length <= 1) { toast('至少要保留 1 个部件'); return; }
    boxes.splice(bi, 1);
    normalizeLayers(boxes);
    if (expandedBox >= boxes.length) expandedBox = boxes.length - 1;
    else if (expandedBox > bi) expandedBox--;
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
    toast('已删除部件 ' + (bi + 1));
  }

  function changeLayerAt(bi, dir) {
    if (!isOwner || !loaded) return;
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    if (shiftLayer(boxes, bi, dir)) {
      markDirty();
      renderParts();
      drawPreview();
      updateMovePanel();
      toast('部件 ' + (bi + 1) + ' 在视角 ' + VIEW_NAMES[viewRot] + ' 调整到第 ' + (layerRanks(boxes)[bi] + 1) + ' 层');
    } else {
      toast(dir > 0 ? '已经是该视角的最高层了' : '已经是该视角的最底层了');
    }
  }

  function moveDirFromKey(ev) {
    var k = ev.key;
    if (k === 'ArrowLeft') return 'left';
    if (k === 'ArrowRight') return 'right';
    if (k === 'ArrowUp') return ev.shiftKey ? 'up' : 'back';
    if (k === 'ArrowDown') return ev.shiftKey ? 'down' : 'front';
    if (k === 'PageUp') return 'up';
    if (k === 'PageDown') return 'down';
    return null;
  }
  document.addEventListener('keydown', function (ev) {
    if (!isOwner || !loaded) return;
    if (lockMask && !lockMask.hidden) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var t = ev.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    var dir = moveDirFromKey(ev);
    if (!dir) return;
    ev.preventDefault();
    moveSelected(dir, MOVE_STEP);
  });

  function bindMoveButtons() {
    var panel = $('movePanel');
    if (!panel) return;
    var holdTimer = null, repeatTimer = null;
    function stopHold() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
    }
    function fire(btn) {
      var dir = btn.getAttribute('data-move');
      if (dir) moveSelected(dir, MOVE_STEP);
    }
    panel.addEventListener('pointerdown', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('.mv-btn') : null;
      if (!btn || btn.disabled) return;
      ev.preventDefault();
      stopHold();
      try { btn.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
      fire(btn);
      holdTimer = setTimeout(function () {
        repeatTimer = setInterval(function () { fire(btn); }, 80);
      }, 360);
    });
    panel.addEventListener('pointerup', stopHold);
    panel.addEventListener('pointercancel', stopHold);
    panel.addEventListener('lostpointercapture', stopHold);
    panel.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('.mv-btn') : null;
      if (!btn || btn.disabled) return;
      if (ev.detail === 0) fire(btn); // 键盘 Enter / Space 触发按钮时移动一次
    });
    var upBtn = $('layerUpBtn'), downBtn = $('layerDownBtn');
    if (upBtn) upBtn.addEventListener('click', function () { changeLayerAt(expandedBox, 1); });
    if (downBtn) downBtn.addEventListener('click', function () { changeLayerAt(expandedBox, -1); });
    if (rotatePartBtn) rotatePartBtn.addEventListener('click', function () { rotatePartAt(expandedBox); });
    if (moveDupBtn) moveDupBtn.addEventListener('click', function () { duplicatePartAt(expandedBox); });
    if (moveColor) moveColor.addEventListener('input', function () {
      if (!isOwner) return;
      var boxes = curBoxes();
      var b = boxes[expandedBox];
      if (!b) return;
      b[6] = moveColor.value;
      markDirty();
      if (stageColor) stageColor.value = moveColor.value;
      var part = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
      if (part) {
        var sw = part.querySelector('.swatch');
        if (sw) sw.style.background = moveColor.value;
        var ci = part.querySelector('input[type=color]');
        if (ci) ci.value = moveColor.value;
      }
      drawPreview();
    });
    // 预览画面上的快捷编辑条（移动 / 旋转 / 复制）
    if (stageEditBar) {
      var sHold = null, sRep = null;
      function stopStageHold() {
        if (sHold) { clearTimeout(sHold); sHold = null; }
        if (sRep) { clearInterval(sRep); sRep = null; }
      }
      function fireStageMove(btn) { var dir = btn.getAttribute('data-move'); if (dir) moveSelected(dir, MOVE_STEP); }
      stageEditBar.addEventListener('pointerdown', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('.se-btn[data-move]') : null;
        if (!btn || btn.disabled) return;
        ev.preventDefault();
        stopStageHold();
        try { btn.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
        fireStageMove(btn);
        sHold = setTimeout(function () {
          sRep = setInterval(function () { if (btn.disabled) { stopStageHold(); return; } fireStageMove(btn); }, 80);
        }, 360);
      });
      stageEditBar.addEventListener('pointerup', stopStageHold);
      stageEditBar.addEventListener('pointercancel', stopStageHold);
      stageEditBar.addEventListener('lostpointercapture', stopStageHold);
      stageEditBar.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('.se-btn[data-move]') : null;
        if (btn && !btn.disabled && ev.detail === 0) fireStageMove(btn);
      });
    }
    if (stageRotateBtn) stageRotateBtn.addEventListener('click', function () { rotatePartAt(expandedBox); });
    if (stageDupBtn) stageDupBtn.addEventListener('click', function () { duplicatePartAt(expandedBox); });
    if (stageDelBtn) stageDelBtn.addEventListener('click', function () { deletePartAt(expandedBox); });
    if (stageLayerUpBtn) stageLayerUpBtn.addEventListener('click', function () { changeLayerAt(expandedBox, 1); });
    if (stageLayerDownBtn) stageLayerDownBtn.addEventListener('click', function () { changeLayerAt(expandedBox, -1); });
    if (stageColor) stageColor.addEventListener('input', function () {
      if (!isOwner) return;
      var boxes = curBoxes();
      var b = boxes[expandedBox];
      if (!b) return;
      b[6] = stageColor.value;
      markDirty();
      if (moveColor) moveColor.value = stageColor.value;
      var part = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
      if (part) {
        var sw = part.querySelector('.swatch');
        if (sw) sw.style.background = stageColor.value;
        var ci = part.querySelector('input[type=color]');
        if (ci) ci.value = stageColor.value;
      }
      drawPreview();
    });
  }
  bindMoveButtons();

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
  var HANDLE_HIT_R = 17;
  function hitHandle(pt) {
    if (!previewInfo || !previewInfo.handles || !previewInfo.handles.length) return null;
    for (var i = previewInfo.handles.length - 1; i >= 0; i--) {
      var h = previewInfo.handles[i];
      var dx = pt.x - h.x, dy = pt.y - h.y;
      if (dx * dx + dy * dy <= HANDLE_HIT_R * HANDLE_HIT_R) return h;
    }
    return null;
  }

  viewCanvas.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var f = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    setPreviewZoom(previewZoom * f);
  }, { passive: false });
  viewCanvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

  viewCanvas.addEventListener('pointerdown', function (ev) {
    if (ev.button === 1 || ev.button === 2) {
      // 鼠标中键 / 右键拖动 = 平移缩放后的预览画面
      ev.preventDefault();
      panDrag = { startX: ev.clientX, startY: ev.clientY, origX: previewPanX, origY: previewPanY, pointerId: ev.pointerId };
      try { viewCanvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
      viewCanvas.style.cursor = 'grabbing';
      return;
    }
    if (!isOwner || !loaded) return;
    if (ev.button != null && ev.button !== 0) return;
    if (!previewInfo || !previewInfo.sc) return;
    var pt = canvasPoint(ev);
    var view = { sc: previewInfo.sc, ox: previewInfo.ox, oy: previewInfo.oy };
    var h = hitHandle(pt);
    if (h) {
      var selBox = curBoxes()[expandedBox];
      var selOrig = selBox ? normalizeBoxes([selBox])[0] : null;
      if (!selOrig) return;
      dragState = {
        mode: h.kind,
        boxIdx: expandedBox,
        startX: pt.x, startY: pt.y,
        orig: selOrig,
        view: view,
        moved: false
      };
      try { viewCanvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
      viewCanvas.style.cursor = 'grabbing';
      ev.preventDefault();
      return;
    }
    var hit = hitBox(pt);
    if (!hit) return;
    if (expandedBox !== hit.idx) {
      expandedBox = hit.idx;
      renderParts();
      drawPreview();
      updateMovePanel();
    }
    var box = curBoxes()[hit.idx];
    var orig = box ? normalizeBoxes([box])[0] : null;
    if (!orig) return;
    dragState = {
      mode: 'move',
      boxIdx: hit.idx,
      startX: pt.x, startY: pt.y,
      orig: orig,
      view: view,
      moved: false
    };
    try { viewCanvas.setPointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    viewCanvas.style.cursor = 'grabbing';
    ev.preventDefault();
  });

  viewCanvas.addEventListener('pointermove', function (ev) {
    if (panDrag) {
      previewPanX = panDrag.origX + (ev.clientX - panDrag.startX);
      previewPanY = panDrag.origY + (ev.clientY - panDrag.startY);
      drawPreview();
      ev.preventDefault();
      return;
    }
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
    var det = vX[0] * vZ[1] - vZ[0] * vX[1];
    if (!det) return;
    var boxes = curBoxes();
    if (!boxes[dragState.boxIdx]) return;
    var o = dragState.orig;
    var nx0 = o[0], nx1 = o[1], ny0 = o[2], ny1 = o[3], nz0 = o[4], nz1 = o[5];
    var minSize = gridMode ? GRID_STEP : 0.02;
    var hint = '';
    if (dragState.mode === 'move') {
      var wdx = (dx * vZ[1] - vZ[0] * dy) / det;
      var wdz = (vX[0] * dy - dx * vX[1]) / det;
      // wdx / wdz 是当前视角方向，换算回方块本地坐标
      var locDrag = rotXZ(wdx, wdz, (4 - viewRot) % 4);
      var sxz = o[1] - o[0], szz = o[5] - o[4];
      var tx = o[0] + locDrag[0], tz = o[4] + locDrag[1];
      if (gridMode) { tx = snapGrid5(tx); tz = snapGrid5(tz); }
      var cx = Math.max(-3, Math.min(3 - sxz, tx));
      var cz = Math.max(-3, Math.min(3 - szz, tz));
      nx0 = round3(cx); nx1 = round3(cx + sxz);
      nz0 = round3(cz); nz1 = round3(cz + szz);
      hint = '正在水平移动部件 ' + (dragState.boxIdx + 1) + '（松手后自动居中）';
    } else if (dragState.mode === 'moveY') {
      var aY = (dx * vY[0] + dy * vY[1]) / (vY[0] * vY[0] + vY[1] * vY[1]);
      var bh = o[3] - o[2];
      var ty = o[2] + aY;
      if (gridMode) ty = snapGrid5(ty);
      ty = Math.max(0, Math.min(4 - bh, ty));
      ny0 = round3(ty); ny1 = round3(ty + bh);
      hint = '上下移动部件 ' + (dragState.boxIdx + 1) + ' → 离地 ' + fmtNum(ny0) + ' m';
    } else if (dragState.mode === 'resizeTop') {
      var aY2 = (dx * vY[0] + dy * vY[1]) / (vY[0] * vY[0] + vY[1] * vY[1]);
      var candY = o[3] + aY2;
      if (gridMode) candY = snapGrid5(candY);
      ny1 = round3(Math.max(o[2] + minSize, Math.min(4, candY)));
      hint = '调整高度 / 厚度 → ' + fmtNum(ny1 - o[2]) + ' m';
    } else if (dragState.mode === 'resizeWx' || dragState.mode === 'resizeWz') {
      var f = dragState.mode === 'resizeWx' ? FACE_MAP[viewRot].wx : FACE_MAP[viewRot].wz;
      // 手柄 wx 永远在“当前视角的 +X 面”（屏幕右下方向），wz 在“当前视角的 +Z 面”（屏幕左下方向）；
      // 不能按本地坐标轴选 vX / vZ，否则视角转到 90°/270° 时拖动方向会反过来
      var vv = dragState.mode === 'resizeWx' ? vX : vZ;
      var a = (dx * vv[0] + dy * vv[1]) / (vv[0] * vv[0] + vv[1] * vv[1]);
      if (f.axis === 0) {
        if (f.side === 1) {
          var c1 = o[1] + a; if (gridMode) c1 = snapGrid5(c1);
          nx1 = round3(Math.max(o[0] + minSize, Math.min(3, c1)));
        } else {
          var c0 = o[0] - a; if (gridMode) c0 = snapGrid5(c0);
          nx0 = round3(Math.min(o[1] - minSize, Math.max(-3, c0)));
        }
        hint = '调整' + f.name + ' → 宽 ' + fmtNum(nx1 - nx0) + ' m';
      } else {
        if (f.side === 1) {
          var c1z = o[5] + a; if (gridMode) c1z = snapGrid5(c1z);
          nz1 = round3(Math.max(o[4] + minSize, Math.min(3, c1z)));
        } else {
          var c0z = o[4] - a; if (gridMode) c0z = snapGrid5(c0z);
          nz0 = round3(Math.min(o[5] - minSize, Math.max(-3, c0z)));
        }
        hint = '调整' + f.name + ' → 深 ' + fmtNum(nz1 - nz0) + ' m';
      }
    } else {
      return;
    }
    boxes[dragState.boxIdx] = buildBoxRow(o, nx0, nx1, ny0, ny1, nz0, nz1);
    markDirty();
    renderParts();
    drawPreview(dragState.view);
    updateMovePanel();
    if (stageHint) stageHint.textContent = hint + (gridMode ? '（已对齐 5cm 网格）' : '');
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
  function endPan(ev) {
    if (!panDrag) return;
    try { if (ev && ev.pointerId != null) viewCanvas.releasePointerCapture(ev.pointerId); } catch (e) { /* 忽略 */ }
    panDrag = null;
    viewCanvas.style.cursor = 'default';
  }
  viewCanvas.addEventListener('pointerup', endPan);
  viewCanvas.addEventListener('pointercancel', endPan);
  viewCanvas.addEventListener('pointerup', endDrag);
  viewCanvas.addEventListener('pointercancel', endDrag);
  viewCanvas.addEventListener('pointerleave', function () { if (!dragState && !panDrag) viewCanvas.style.cursor = 'default'; });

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

  var SHAPE_NAMES = ['方块', '圆柱', '球体', '圆锥', '扇型'];
  function renderParts() {
    var boxes = curBoxes();
    var ro = !isOwner;
    var isCustom = !!(working[curType] && working[curType].custom);
    if (expandedBox >= boxes.length) expandedBox = boxes.length - 1;
    if (expandedBox < 0 && boxes.length) expandedBox = 0;
    var ranks = boxes.length ? layerRanks(boxes) : [];
    var total = boxes.length;
    var html = '';
    for (var i = 0; i < total; i++) {
      var b = boxes[i];
      var open = i === expandedBox;
      var n = normalizeBoxes([b])[0] || [0, 0, 0, 0, 0, 0, '#cccccc'];
      var hex = /^#[0-9a-fA-F]{6}$/.test(n[6]) ? n[6] : '#cccccc';
      var layerNo = (ranks[i] || 0) + 1;
      var sh = shapeOf(b);
      var closedLabel = isCustom ? SHAPE_NAMES[sh] : '';
      html += '<div class="part' + (open ? ' open' : '') + '" data-box="' + i + '">' +
        '<button class="part-head" type="button" data-toggle="' + i + '">' +
          '<span class="swatch" style="background:' + hex + '"></span>' +
          '<span class="title">部件 ' + (i + 1) + '</span>' +
          '<span class="layer-tag">层级 ' + layerNo + '/' + total + '</span>' +
          '<span class="sum">' + (open ? '正在编辑' : closedLabel) + '</span>' +
          '<span class="chev">' + (open ? '▾' : '▸') + '</span>' +
        '</button>';
      if (open) {
        var extra = '';
        if (isCustom) {
          var wv = Math.max(0.02, n[1] - n[0]);
          var hv = Math.max(0.02, n[3] - n[2]);
          var dv = Math.max(0.02, n[5] - n[4]);
          var sp = shapeParams(b);
          var paramHtml = '';
          if (sh === 1 || sh === 3) {
            var tp = Math.round((sp && sp.top != null ? sp.top : (sh === 3 ? 0 : 1)) * 100);
            paramHtml = '<div class="param-row"><span>顶面大小</span><input type="range" min="' + (sh === 3 ? 0 : 2) + '" max="100" step="1" data-param="top" value="' + tp + '"' + (ro ? ' disabled' : '') + '><b data-param-val="top">' + tp + '%</b></div>';
          } else if (sh === 4) {
            var fang = Math.round(sp ? sp.angle : 180);
            var finn = Math.round((sp ? sp.inner : 0) * 100);
            paramHtml = '<div class="param-row"><span>扇形角度</span><input type="range" min="20" max="340" step="5" data-param="angle" value="' + fang + '"' + (ro ? ' disabled' : '') + '><b data-param-val="angle">' + fang + '°</b></div>' +
              '<div class="param-row"><span>内圈大小</span><input type="range" min="0" max="90" step="5" data-param="inner" value="' + finn + '"' + (ro ? ' disabled' : '') + '><b data-param-val="inner">' + finn + '%</b></div>';
          }
          extra = '<div class="part-extra">' +
            '<div class="shape-row"><span>形状</span><select data-idx="8"' + (ro ? ' disabled' : '') + '>' +
              '<option value="0"' + (sh === 0 ? ' selected' : '') + '>方块</option>' +
              '<option value="1"' + (sh === 1 ? ' selected' : '') + '>圆柱</option>' +
              '<option value="3"' + (sh === 3 ? ' selected' : '') + '>圆锥</option>' +
              '<option value="2"' + (sh === 2 ? ' selected' : '') + '>球体</option>' +
              '<option value="4"' + (sh === 4 ? ' selected' : '') + '>扇型</option>' +
            '</select></div>' +
            '<div class="fields">' +
              '<label class="field"><span>宽（左右）</span><input type="number" step="0.05" min="0.02" max="3" inputmode="decimal" data-size="w" value="' + fmtNum(wv) + '"' + (ro ? ' disabled' : '') + '></label>' +
              '<label class="field"><span>高（上下）</span><input type="number" step="0.05" min="0.02" max="4" inputmode="decimal" data-size="h" value="' + fmtNum(hv) + '"' + (ro ? ' disabled' : '') + '></label>' +
              '<label class="field"><span>深（前后）</span><input type="number" step="0.05" min="0.02" max="3" inputmode="decimal" data-size="d" value="' + fmtNum(dv) + '"' + (ro ? ' disabled' : '') + '></label>' +
            '</div>' +
            paramHtml +
          '</div>';
        }
        html += '<div class="part-body">' +
          extra +
          '<div class="part-row2">' +
            '<label class="color-field">颜色 <input type="color" data-idx="6" value="' + hex + '"' + (ro ? ' disabled' : '') + '></label>' +
            '<div class="part-btns">' +
              '<button class="mini" type="button" data-act="dup" data-i="' + i + '"' + (ro ? ' disabled' : '') + '>复制</button>' +
              '<button class="mini danger" type="button" data-act="del" data-i="' + i + '"' + (ro ? ' disabled' : '') + '>删除</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      }
      html += '</div>';
    }
    if (!boxes.length) {
      html = '<div class="hint-text" style="padding:10px 2px;">' + (loaded ? '这件家具还没有部件，可以点「＋ 添加部件」。' : '正在读取数据…') + '</div>';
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
      if (newFurniBtn) newFurniBtn.disabled = true;
      dirtyTag.textContent = '';
      return;
    }
    var d = working[curType];
    if (!d) return;
    var isCustom = !!d.custom;
    modelName.textContent = d.name;
    var hasRepair = !isCustom && !!REPAIRS[curType];
    var isDirty = !!dirty[curType];
    if (isCustom) {
      modelTag.textContent = isDirty ? '未保存修改' : '自定义家具';
      modelTag.className = 'tag' + (isDirty ? '' : ' ok');
    } else {
      modelTag.textContent = isDirty ? '未保存修改' : (hasRepair ? '已修复 · 已投入游戏' : '官方模型');
      modelTag.className = 'tag' + ((hasRepair && !isDirty) ? ' ok' : '');
    }
    if (isCustom) {
      modelMeta.textContent = modelExtentText(curBoxes()) + ' · 自定义家具 · ' + curBoxes().length + ' 个部件';
    } else {
      var allBoxes = d.views ? d.views[0].concat(d.views[1], d.views[2], d.views[3]) : d.boxes;
      modelMeta.textContent = modelExtentText(allBoxes) + ' · 当前角度 ' + curBoxes().length + ' 个部件';
    }
    var dc = dirtyCount();
    dirtyTag.textContent = dc ? ('有 ' + dc + ' 件家具 / 自定义家具还没保存') : (isCustom ? '自定义家具已同步到游戏' : (hasRepair ? '当前家具已修复并同步' : ''));
    saveBtn.disabled = !isOwner || dc === 0;
    resetBtn.disabled = !isOwner || isCustom || (!hasRepair && !isDirty);
    addBoxBtn.disabled = !isOwner;
    if (newFurniBtn) newFurniBtn.disabled = !isOwner;
    if (newShapeSel) { newShapeSel.hidden = !isCustom; newShapeSel.disabled = !isOwner; }
    if (renameFurniBtn) { renameFurniBtn.hidden = !isCustom; renameFurniBtn.disabled = !isOwner; }
    if (delFurniBtn) { delFurniBtn.hidden = !isCustom; delFurniBtn.disabled = !isOwner; }
    if (editHint) editHint.textContent = isCustom
      ? '添加方块 / 圆柱 / 圆锥 / 球体 / 扇型拼造型；拖方块 / 蓝箭头 / 橙点可直接编辑，尺寸和形状参数在下方'
      : '点方块选中：拖方块 / 蓝箭头移动，拖橙色圆点改厚薄；方向键也可移动，层级在画面上方调整';
    exportBtn.disabled = !isOwner || (Object.keys(REPAIRS).length === 0 && Object.keys(CUSTOM).length === 0 && dc === 0);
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
          modeBadge.textContent = 'GitHub 已连接';
          modeBadge.classList.add('owner');
          modeBadge.classList.remove('local');
          modeBadge.title = '已记住 GitHub Token；点击可清除本机 Token';
        } else {
          modeBadge.textContent = '本地编辑中';
          modeBadge.classList.remove('owner');
          modeBadge.classList.add('local');
          modeBadge.title = '现在就可以直接编辑；只有保存到 GitHub 时需要粘贴一次 Token';
        }
      } else {
        modeBadge.textContent = isOwner ? '管理员 · 可编辑' : '只读 · 浏览中';
        modeBadge.classList.toggle('owner', isOwner);
        modeBadge.classList.remove('local');
        modeBadge.title = isOwner ? '点击退出管理员编辑模式' : '';
      }
    }
    if (roBanner) roBanner.hidden = IS_GITHUB ? true : canEdit;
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
    updateMovePanel();
    updateViewHint();
  }
  function refreshCurrent() {
    renderTypeList();
    renderParts();
    updateHead();
    drawPreview();
    updateMovePanel();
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
      if (isFinite(i)) expandedBox = i;
      renderParts();
      drawPreview();
      updateMovePanel();
      return;
    }
    var actBtn = ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (actBtn) {
      if (!isOwner) return;
      var act = actBtn.getAttribute('data-act');
      var bi = parseInt(actBtn.getAttribute('data-i'), 10);
      var boxes = curBoxes();
      if (!boxes[bi]) return;
      if (act === 'layer-up' || act === 'layer-down') {
        changeLayerAt(bi, act === 'layer-up' ? 1 : -1);
      } else if (act === 'dup') {
        duplicatePartAt(bi);
      } else if (act === 'del') {
        deletePartAt(bi);
      }
    }
  });

  function resizePartAt(bi, dim, val) {
    var boxes = curBoxes();
    var b = boxes[bi];
    if (!b) return;
    var o = normalizeBoxes([b])[0];
    if (!o || !isFinite(val)) return;
    if (gridMode) val = Math.round(val / GRID_STEP) * GRID_STEP;
    var ms = gridMode ? GRID_STEP : 0.02;
    var w = Math.max(ms, Math.min(3, o[1] - o[0]));
    var h = Math.max(ms, Math.min(4, o[3] - o[2]));
    var d = Math.max(ms, Math.min(3, o[5] - o[4]));
    if (dim === 'w') w = Math.max(ms, Math.min(3, val));
    else if (dim === 'h') h = Math.max(ms, Math.min(4, val));
    else if (dim === 'd') d = Math.max(ms, Math.min(3, val));
    var cx = Math.max(-3 + w / 2, Math.min(3 - w / 2, (o[0] + o[1]) / 2));
    var cz = Math.max(-3 + d / 2, Math.min(3 - d / 2, (o[4] + o[5]) / 2));
    var y0 = Math.max(0, Math.min(4 - h, o[2]));
    boxes[bi] = buildBoxRow(o, cx - w / 2, cx + w / 2, y0, y0 + h, cz - d / 2, cz + d / 2);
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
  }
  function setPartShapeAt(bi, shape) {
    var boxes = curBoxes();
    var b = boxes[bi];
    if (!b) return;
    var o = normalizeBoxes([b])[0];
    if (!o) return;
    var sh = (shape >= 1 && shape <= 4) ? shape : 0;
    var nr = [o[0], o[1], o[2], o[3], o[4], o[5], o[6]];
    if (o.length >= 8 && isFinite(Number(o[7]))) nr.push(o[7]);
    if (sh) {
      if (nr.length < 8) nr.push(0);
      nr.push(sh);
      if (sh === 1) nr.push(1);
      else if (sh === 3) nr.push(0);
      else if (sh === 4) nr.push(180, 0, 0);
    }
    boxes[bi] = normalizeBoxes([nr])[0] || nr;
    markDirty();
    renderParts();
    drawPreview();
  }

  partsEl.addEventListener('input', function (ev) {
    if (!isOwner) return;
    var t = ev.target;
    if (!t || !t.closest) return;
    var part = t.closest('.part');
    if (!part) return;
    var bi = parseInt(part.getAttribute('data-box'), 10);
    var boxes = curBoxes();
    if (!boxes[bi]) return;
    var param = t.getAttribute('data-param');
    if (param) {
      var po = normalizeBoxes([boxes[bi]])[0];
      if (!po) return;
      var val = parseFloat(t.value);
      if (!isFinite(val)) return;
      var psh = shapeOf(po);
      if (param === 'top' && (psh === 1 || psh === 3)) {
        po[8] = psh;
        po[9] = Math.max(psh === 3 ? 0 : 0.02, Math.min(1, val / 100));
      } else if (param === 'angle' && psh === 4) {
        var sp = shapeParams(po);
        po[8] = 4; po[9] = Math.max(10, Math.min(340, val)); po[10] = sp.inner; po[11] = sp.orient;
      } else if (param === 'inner' && psh === 4) {
        var sp2 = shapeParams(po);
        po[8] = 4; po[9] = sp2.angle; po[10] = Math.max(0, Math.min(0.9, val / 100)); po[11] = sp2.orient;
      } else {
        return;
      }
      boxes[bi] = buildBoxRow(po, po[0], po[1], po[2], po[3], po[4], po[5]);
      var vEl = t.parentNode ? t.parentNode.querySelector('[data-param-val="' + param + '"]') : null;
      if (vEl) vEl.textContent = param === 'angle' ? (Math.round(val) + '°') : (Math.round(val) + '%');
      markDirty();
      drawPreview();
      return;
    }
    if (parseInt(t.getAttribute('data-idx'), 10) === 6) {
      boxes[bi][6] = t.value;
      var sw = part.querySelector('.swatch');
      if (sw) sw.style.background = t.value;
      markDirty();
      drawPreview();
    }
  });
  partsEl.addEventListener('change', function (ev) {
    if (!isOwner) return;
    var t = ev.target;
    if (!t || !t.closest) return;
    var part = t.closest('.part');
    if (!part) return;
    var bi = parseInt(part.getAttribute('data-box'), 10);
    if (t.getAttribute('data-idx') === '8') {
      setPartShapeAt(bi, parseInt(t.value, 10) || 0);
      return;
    }
    var ds = t.getAttribute('data-size');
    if (ds) resizePartAt(bi, ds, parseFloat(t.value));
  });

  addBoxBtn.addEventListener('click', function () {
    if (!isOwner) return;
    var boxes = curBoxes();
    var isCustom = !!(working[curType] && working[curType].custom);
    var shape = (isCustom && newShapeSel && !newShapeSel.hidden) ? (parseInt(newShapeSel.value, 10) || 0) : 0;
    ensureLayers(boxes);
    var layer = boxes.length;
    var palette = ['#e9826d', '#d9a474', '#7ab8b0', '#f3b55c', '#c98f6b', '#f6e5c9'];
    var col = palette[layer % palette.length];
    var row;
    if (shape === 1) row = [-0.2, 0.2, 0.05, 0.45, -0.2, 0.2, col, layer, 1, 1];
    else if (shape === 3) row = [-0.2, 0.2, 0.05, 0.5, -0.2, 0.2, col, layer, 3, 0];
    else if (shape === 2) row = [-0.2, 0.2, 0.05, 0.45, -0.2, 0.2, col, layer, 2];
    else if (shape === 4) row = [-0.3, 0.3, 0.05, 0.35, -0.3, 0.3, col, layer, 4, 180, 0, 0];
    else row = [-0.2, 0.2, 0.05, 0.3, -0.2, 0.2, col, layer];
    boxes.push(row);
    expandedBox = boxes.length - 1;
    normalizeLayers(boxes);
    markDirty();
    renderParts();
    drawPreview();
    updateMovePanel();
    var el = partsEl.querySelector('.part[data-box="' + expandedBox + '"]');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    toast('已添加' + (isCustom ? SHAPE_NAMES[shape] : '方块') + '部件 ' + boxes.length + '，可用方向键移动');
  });

  /* ================================================================== 新建 / 重命名 / 删除自定义家具 */
  function openFurniModal(mode, currentName) {
    furniModalMode = mode;
    if (newFurniErr) newFurniErr.textContent = '';
    if (mode === 'create') {
      if (newFurniTitle) newFurniTitle.textContent = '新建自定义家具';
      if (newFurniDesc) newFurniDesc.textContent = '给新家具起个名字，创建后用方块 / 圆柱 / 圆锥 / 球体 / 扇型拼出造型；保存后游戏房间的「自定义」分类里就能摆放。';
      if (newFurniName) { newFurniName.value = ''; newFurniName.placeholder = '家具名称，例如：奶油小圆桌'; }
      if (newFurniOk) newFurniOk.textContent = '创建';
    } else {
      if (newFurniTitle) newFurniTitle.textContent = '重命名家具';
      if (newFurniDesc) newFurniDesc.textContent = '修改这件自定义家具在游戏里显示的名字。';
      if (newFurniName) newFurniName.value = currentName || '';
      if (newFurniOk) newFurniOk.textContent = '保存名称';
    }
    if (newFurniMask) newFurniMask.hidden = false;
    setTimeout(function () { try { newFurniName.focus(); newFurniName.select(); } catch (e) { /* 忽略 */ } }, 30);
  }
  function closeFurniModal() { if (newFurniMask) newFurniMask.hidden = true; }
  function submitFurniModal() {
    if (!isOwner) return;
    var name = String(newFurniName && newFurniName.value || '').trim().slice(0, 20);
    if (!name) { if (newFurniErr) newFurniErr.textContent = '请输入家具名称'; return; }
    if (furniModalMode === 'create') {
      var id = 'my_' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
      while (CUSTOM[id] || BASE_TYPES[id] || working[id]) id += 'x';
      CUSTOM[id] = { name: name, parts: [[-0.25, 0.25, 0, 0.5, -0.25, 0.25, '#d9a474', 0, 0]] };
      rebuildCatalog();
      buildWorkingType(id);
      curCat = 'custom';
      curType = id;
      expandedBox = 0;
      dirty[id] = true;
      closeFurniModal();
      renderAll();
      updateViewHint();
      toast('已新建「' + name + '」：用「＋ 添加部件」加方块 / 圆柱 / 球体，完成后点保存');
    } else {
      var tid = furniModalMode;
      if (CUSTOM[tid] && working[tid]) {
        CUSTOM[tid].name = name;
        working[tid].name = name;
        dirty[tid] = true;
        closeFurniModal();
        renderTypeList();
        renderParts();
        updateHead();
        toast('已把家具重命名为「' + name + '」');
      } else {
        closeFurniModal();
      }
    }
  }
  if (newFurniBtn) newFurniBtn.addEventListener('click', function () { if (isOwner && loaded) openFurniModal('create'); });
  if (renameFurniBtn) renameFurniBtn.addEventListener('click', function () {
    if (!isOwner || !CUSTOM[curType]) return;
    openFurniModal(curType, working[curType] ? working[curType].name : CUSTOM[curType].name);
  });
  if (delFurniBtn) delFurniBtn.addEventListener('click', function () {
    if (!isOwner || !CUSTOM[curType]) return;
    var nm = CUSTOM[curType].name || curType;
    if (typeof window.confirm === 'function' && !window.confirm('确定删除自定义家具「' + nm + '」吗？\n（删除后还要点「保存并投入游戏」才会同步到游戏）')) return;
    var t = curType;
    delete CUSTOM[t];
    delete working[t];
    dirty[t] = true; // 让保存按钮可用：保存时整份自定义家具列表会同步出去
    rebuildCatalog();
    var c0 = CATS.length ? CATS[0] : null;
    curCat = c0 ? c0.id : '';
    curType = (c0 && c0.types.length) ? c0.types[0] : '';
    expandedBox = 0;
    viewRot = 0;
    renderAll();
    updateViewHint();
    toast('已删除「' + nm + '」，点「保存并投入游戏」同步到游戏');
  });
  if (newFurniCancel) newFurniCancel.addEventListener('click', closeFurniModal);
  if (newFurniOk) newFurniOk.addEventListener('click', submitFurniModal);
  if (newFurniName) newFurniName.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submitFurniModal(); });
  if (newFurniMask) newFurniMask.addEventListener('click', function (ev) { if (ev.target === newFurniMask) closeFurniModal(); });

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
  if (gridBtn) gridBtn.addEventListener('click', function () {
    gridMode = !gridMode;
    gridBtn.classList.toggle('active', gridMode);
    gridBtn.textContent = gridMode ? '网格：开' : '网格：关';
    drawPreview();
    updateStageHint();
    updateViewHint();
    toast(gridMode ? '网格已开（5cm）：拖动方块和调厚薄会自动对齐网格' : '网格已关：恢复自由拖动');
  });
  function snapGrid5(v) { return Math.round(v / GRID_STEP) * GRID_STEP; }
  function clampPreviewZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }
  function updateZoomUI() { if (zoomLabel) zoomLabel.textContent = Math.round(previewZoom * 100) + '%'; }
  function setPreviewZoom(z, resetPan) {
    previewZoom = clampPreviewZoom(z);
    if (resetPan) { previewPanX = 0; previewPanY = 0; }
    updateZoomUI();
    drawPreview();
    updateViewHint();
  }
  if (zoomInBtn) zoomInBtn.addEventListener('click', function () { setPreviewZoom(previewZoom * 1.25); });
  if (zoomOutBtn) zoomOutBtn.addEventListener('click', function () { setPreviewZoom(previewZoom / 1.25); });
  if (zoomResetBtn) zoomResetBtn.addEventListener('click', function () { setPreviewZoom(1, true); });

  function setParamsCollapsed(collapsed, persist) {
    if (!appRoot) return;
    appRoot.classList.toggle('params-collapsed', collapsed);
    if (panelToggleText) panelToggleText.textContent = collapsed ? '展开参数面板 ▾' : '收起参数面板 ▴';
    if (panelToggle) panelToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    if (persist !== false) {
      try { localStorage.setItem(PARAMS_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) { /* 忽略 */ }
    }
    setTimeout(function () { drawPreview(); }, 60);
  }
  function toggleParamsPanel() {
    setParamsCollapsed(!(appRoot && appRoot.classList.contains('params-collapsed')));
  }
  if (panelToggle) {
    panelToggle.addEventListener('click', toggleParamsPanel);
    panelToggle.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleParamsPanel(); }
    });
  }
  try { if (localStorage.getItem(PARAMS_COLLAPSED_KEY) === '1') setParamsCollapsed(true, false); } catch (e) { /* 忽略 */ }

  function doSave() {
    if (!isOwner || !loaded) return;
    var keys = [];
    for (var k in dirty) if (dirty.hasOwnProperty(k) && dirty[k]) keys.push(k);
    if (!keys.length) return;
    var next = clone(REPAIRS);
    var nextCustom = clone(CUSTOM);
    var savedCount = 0;
    for (var i = 0; i < keys.length; i++) {
      var t = keys[i], d = working[t];
      if (!d) continue; // 已删除的自定义家具：直接不出现在新的 custom 里
      if (d.custom) {
        var parts = normalizeBoxes(d.views[0]);
        if (!parts.length) { toast('「' + (d.name || t) + '」至少要保留 1 个部件'); return; }
        nextCustom[t] = { name: d.name || '自定义家具', parts: parts };
        savedCount++;
      } else {
        if (!d.views) d.views = [d.boxes, d.boxes, d.boxes, d.boxes];
        var outViews = [];
        for (var v = 0; v < 4; v++) {
          var nb = normalizeBoxes(d.views[v]);
          if (!nb.length) { toast('「' + (d.name || t) + '」在视角 ' + VIEW_NAMES[v] + ' 至少要保留 1 个部件'); return; }
          outViews.push(nb);
        }
        next[t] = { boxes: normalizeBoxes(outViews[0]), views: outViews };
        savedCount++;
      }
    }
    saveBtn.disabled = true;
    backendSaveAll(next, 'Update furniture: ' + keys.join(', '), nextCustom).then(function (res) {
      REPAIRS = normalizeRepairsMap(res.repairs || next);
      CUSTOM = normalizeCustomMap(res.custom !== undefined ? res.custom : nextCustom);
      dirty = {};
      rebuildCatalog();
      working = buildWorking();
      if (!working[curType]) {
        var c0 = CATS.length ? CATS[0] : null;
        curCat = c0 ? c0.id : '';
        curType = (c0 && c0.types.length) ? c0.types[0] : '';
        expandedBox = 0;
        renderAll();
        updateViewHint();
      } else {
        refreshCurrent();
      }
      toast('已保存并投入游戏（' + (savedCount ? savedCount + ' 件改动' : '自定义家具已同步') + '）· 所有玩家刷新后同步生效');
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
    if (working[curType] && working[curType].custom) return;
    backendResetType(curType).then(function (res) {
      REPAIRS = normalizeRepairsMap(res.repairs || {});
      if (res && res.custom !== undefined) { CUSTOM = normalizeCustomMap(res.custom); rebuildCatalog(); }
      delete dirty[curType];
      buildWorkingType(curType);
      expandedBox = 0;
      refreshCurrent();
      toast('已把「' + (working[curType] ? working[curType].name : curType) + '」的 4 个视角还原为官方模型');
    }).catch(function (err) {
      if (err && err.status === 401) sessionExpired(err.message);
      else toast('还原失败：' + (err && err.message ? err.message : '网络错误'));
    });
  }
  resetBtn.addEventListener('click', function () {
    if (!isOwner || !loaded) return;
    ensureVerified(doReset);
  });

  function currentPayloadFromWorking() {
    var repOut = {};
    for (var i = 0; i < ORDER.length; i++) {
      var t = ORDER[i], d = working[t];
      if (!d || d.custom) continue;
      if (!REPAIRS[t] && !dirty[t]) continue;
      var views = [];
      for (var v = 0; v < 4; v++) views.push(normalizeBoxes(d.views && d.views[v] ? d.views[v] : d.boxes));
      repOut[t] = { boxes: normalizeBoxes(views[0]), views: views };
    }
    var custOut = {};
    for (var id in CUSTOM) {
      if (!CUSTOM.hasOwnProperty(id)) continue;
      var cd = working[id];
      var parts = normalizeBoxes(cd && cd.views ? cd.views[0] : CUSTOM[id].parts);
      if (!parts.length) continue;
      custOut[id] = { name: (cd && cd.name) || CUSTOM[id].name || '自定义家具', parts: parts };
    }
    return { version: 1, updatedAt: new Date().toISOString(), repairs: repOut, custom: custOut };
  }
  exportBtn.addEventListener('click', function () {
    if (!isOwner || !loaded) return;
    var payload = currentPayloadFromWorking();
    var countR = Object.keys(payload.repairs).length, countC = Object.keys(payload.custom).length;
    if (!countR && !countC) { toast('还没有修复或自定义家具可以导出'); return; }
    var text = JSON.stringify(payload, null, 2);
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
    toast('已导出 repairs.json（' + countR + ' 件修复家具、' + countC + ' 件自定义家具，含未保存修改）');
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
        var nextCustom = clone(CUSTOM);
        var n = 0, nc = 0;
        for (var t in rep) {
          if (!rep.hasOwnProperty(t) || !BASE_TYPES[t]) continue;
          var item = normalizeRepairItem(rep[t]);
          if (item) {
            var ser = serializeRepairItem(item);
            next[t] = { boxes: ser.boxes, views: ser.views };
            n++;
          }
        }
        if (data && data.custom && typeof data.custom === 'object' && !Array.isArray(data.custom)) {
          var incomingCustom = normalizeCustomMap(data.custom);
          for (var cid in incomingCustom) {
            if (!incomingCustom.hasOwnProperty(cid)) continue;
            nextCustom[cid] = incomingCustom[cid];
            nc++;
          }
        }
        if (!n && !nc) throw new Error('empty');
        ensureVerified(function () {
          backendSaveAll(next, 'Import furniture data', nextCustom).then(function (res) {
            REPAIRS = normalizeRepairsMap(res.repairs || next);
            CUSTOM = normalizeCustomMap(res.custom !== undefined ? res.custom : nextCustom);
            dirty = {};
            rebuildCatalog();
            working = buildWorking();
            if (!working[curType]) {
              var c0 = CATS.length ? CATS[0] : null;
              curCat = c0 ? c0.id : '';
              curType = (c0 && c0.types.length) ? c0.types[0] : '';
            }
            expandedBox = 0;
            renderAll();
            updateViewHint();
            toast('已导入（' + n + ' 件修复家具、' + nc + ' 件自定义家具）并同步到游戏');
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

  /* ================================================================== AI 生成家具（内置本地智能拼装，不需要联网 / API Key） */
  var AI_COLORS = [
    ['奶油', '#f6e5c9'], ['米白', '#fbf3e4'], ['米色', '#f3e3c8'], ['白色', '#fbf3e4'], ['原木', '#d9a474'],
    ['木色', '#d9a474'], ['木头', '#d9a474'], ['浅木', '#e6c39a'], ['棕色', '#c98f6b'], ['咖啡', '#8a6a52'],
    ['粉色', '#f2b6c1'], ['粉红', '#f2b6c1'], ['红色', '#e9826d'], ['橙色', '#eaa25c'], ['黄色', '#f3d27a'],
    ['绿色', '#8fc1a8'], ['薄荷', '#7ab8b0'], ['蓝色', '#8fc1d4'], ['天蓝', '#8fc1d4'], ['紫色', '#b79ad6'],
    ['灰色', '#b8b8b2'], ['黑色', '#5b514a'], ['金色', '#e6c15a'], ['银色', '#cfd6d8'], ['透明', '#d6eef2'],
    ['玻璃', '#d6eef2'], ['金属', '#cfd6d8'], ['粉', '#f2b6c1'], ['红', '#e9826d'], ['橙', '#eaa25c'],
    ['黄', '#f3d27a'], ['绿', '#8fc1a8'], ['蓝', '#8fc1d4'], ['紫', '#b79ad6'], ['灰', '#b8b8b2'],
    ['白', '#fbf3e4'], ['黑', '#5b514a']
  ];
  var AI_DEFAULTS = {
    table: { w: 1.0, d: 0.6, h: 0.75, color: '#d9a474' },
    coffee: { w: 0.9, d: 0.5, h: 0.42, color: '#d9a474' },
    desk: { w: 1.1, d: 0.6, h: 0.75, color: '#d9a474' },
    chair: { w: 0.55, d: 0.55, h: 0.85, color: '#e58d74' },
    stool: { w: 0.4, d: 0.4, h: 0.45, color: '#d9a474' },
    sofa: { w: 1.35, d: 0.78, h: 0.82, color: '#e58d74' },
    bed: { w: 1.45, d: 2.0, h: 0.95, color: '#d9a474' },
    wardrobe: { w: 1.1, d: 0.55, h: 1.95, color: '#f6e5c9' },
    bookshelf: { w: 0.9, d: 0.34, h: 1.55, color: '#d9a474' },
    cabinet: { w: 0.8, d: 0.42, h: 0.75, color: '#f6e5c9' },
    lamp: { w: 0.4, d: 0.4, h: 1.5, color: '#f3d27a' },
    plant: { w: 0.46, d: 0.46, h: 1.1, color: '#7ab8b0' },
    bathtub: { w: 1.5, d: 0.75, h: 0.58, color: '#fbf3e4' },
    toilet: { w: 0.44, d: 0.66, h: 0.78, color: '#fbf3e4' },
    vanity: { w: 0.8, d: 0.48, h: 0.85, color: '#f6e5c9' },
    fridge: { w: 0.72, d: 0.68, h: 1.8, color: '#eef3ef' },
    tv: { w: 1.1, d: 0.16, h: 0.72, color: '#4f5b62' },
    mirror: { w: 0.6, d: 0.1, h: 1.5, color: '#d9a474' },
    painting: { w: 0.8, d: 0.08, h: 0.65, color: '#d9a474' },
    screen: { w: 1.2, d: 0.14, h: 1.5, color: '#f6e5c9' },
    box: { w: 0.5, d: 0.42, h: 0.36, color: '#d9a474' },
    clock: { w: 0.42, d: 0.08, h: 0.42, color: '#d9a474' },
    cake: { w: 0.35, d: 0.35, h: 0.36, color: '#f2b6c1' },
    toy: { w: 0.46, d: 0.36, h: 0.72, color: '#c98f6b' },
    vase: { w: 0.3, d: 0.3, h: 0.48, color: '#8fc1d4' },
    decor: { w: 0.42, d: 0.42, h: 0.5, color: '#f3b55c' }
  };
  function aiClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function toneHex(hex, f) {
    var h = String(hex || '#cccccc').replace('#', '');
    if (h.length !== 6) h = 'cccccc';
    function c2(n) { return Math.max(0, Math.min(255, Math.round(n * f))).toString(16); }
    function pad(s) { return s.length < 2 ? '0' + s : s; }
    return '#' + pad(c2(parseInt(h.substr(0, 2), 16))) + pad(c2(parseInt(h.substr(2, 2), 16))) + pad(c2(parseInt(h.substr(4, 2), 16)));
  }
  function cnNum(str) {
    var s = String(str || '').trim();
    if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    var map = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
    if (s === '十') return 10;
    if (s.length === 1) return map[s] != null ? map[s] : NaN;
    if (s[0] === '十') return 10 + (map[s[1]] || 0);
    if (s[1] === '十') return (map[s[0]] || 0) * 10 + (s[2] ? (map[s[2]] || 0) : 0);
    return NaN;
  }
  function aiNormMeasure(v, unit) {
    var n = parseFloat(v);
    if (!isFinite(n)) return null;
    if (unit) { if (/cm|厘米/i.test(unit)) n = n / 100; }
    else if (n > 10) n = n / 100;
    return n;
  }
  function aiFindMeasure(text, words) {
    var w = words.join('|');
    var re1 = new RegExp('(?:' + w + ')[^0-9]{0,5}(\\d+(?:\\.\\d+)?)\\s*(cm|厘米|m|米)?', 'i');
    var m = text.match(re1);
    if (m) return aiNormMeasure(m[1], m[2]);
    var re2 = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(cm|厘米|m|米)?\\s*(?:' + w + ')', 'i');
    m = text.match(re2);
    if (m) return aiNormMeasure(m[1], m[2]);
    return null;
  }
  function parseAiPrompt(rawText) {
    var text = String(rawText || '').trim();
    var out = { text: text, colors: [], colorWord: '', w: null, d: null, h: null, legCount: null, isRound: false, type: 'table' };
    var hexes = text.match(/#[0-9a-fA-F]{6}/g) || [];
    for (var hi = 0; hi < hexes.length; hi++) {
      var hx = hexes[hi].toLowerCase();
      if (out.colors.indexOf(hx) < 0) out.colors.push(hx);
    }
    var found = [];
    for (var i = 0; i < AI_COLORS.length; i++) {
      var idx = text.indexOf(AI_COLORS[i][0]);
      if (idx >= 0) found.push({ idx: idx, len: AI_COLORS[i][0].length, hex: AI_COLORS[i][1], word: AI_COLORS[i][0] });
    }
    found.sort(function (a, b) { return a.idx - b.idx || b.len - a.len; });
    for (var j = 0; j < found.length; j++) {
      if (out.colors.indexOf(found[j].hex) < 0) out.colors.push(found[j].hex);
      if (!out.colorWord && found[j].word.length >= 2) out.colorWord = found[j].word;
    }
    if (!out.colorWord && found.length) out.colorWord = found[0].word;
    out.w = aiFindMeasure(text, ['宽度', '宽', '左右']);
    out.d = aiFindMeasure(text, ['深度', '深', '前后']);
    out.h = aiFindMeasure(text, ['高度', '高']);
    var len = aiFindMeasure(text, ['长度', '长']);
    if (out.w == null && len != null) out.w = len;
    var lm = text.match(/([0-9]+|[一二两三四五六七八九十]+)\s*(?:条|根|个|只|支)?\s*[^0-9，,。\s]{0,4}?(?:腿|脚)/);
    if (lm) {
      var ln = cnNum(lm[1]);
      if (isFinite(ln) && ln >= 1 && ln <= 8) out.legCount = Math.round(ln);
    }
    var rules = [
      ['coffee', /茶几/], ['desk', /书桌|电脑桌|办公桌|写字台/], ['table', /餐桌|桌子|圆桌|方桌|桌/],
      ['stool', /凳子|圆凳|方凳|吧台凳|凳/], ['chair', /椅子|座椅|餐椅|单人椅|椅/], ['sofa', /沙发/],
      ['bed', /床/], ['wardrobe', /衣柜|衣橱/], ['bookshelf', /书架|书柜|置物架|架子/],
      ['cabinet', /电视柜|床头柜|边柜|橱柜|柜子|柜/], ['lamp', /落地灯|台灯|壁灯|吊灯|吸顶灯|吊挂灯|灯/],
      ['vase', /花瓶/], ['plant', /绿植|植物|盆栽|花盆|鲜?花/], ['bathtub', /浴缸/], ['toilet', /马桶|坐便/],
      ['vanity', /洗手台|洗脸台/], ['fridge', /冰箱/], ['tv', /电视/],
      ['mirror', /镜子|梳妆镜|圆镜|镜/], ['painting', /挂画|画框|装饰画|油画|壁画|画/],
      ['screen', /屏风/], ['clock', /挂钟|时钟|钟表|钟/], ['cake', /蛋糕|甜点|纸杯蛋糕/],
      ['toy', /小熊|玩偶|兔子|机器人|公仔|娃娃/], ['box', /收纳箱|收纳盒|储物箱|箱子|盒子|收纳筐/],
      ['decor', /星星|月亮|爱心|摆件|雕塑|装饰品/]
    ];
    for (var k = 0; k < rules.length; k++) if (rules[k][1].test(text)) { out.type = rules[k][0]; break; }
    out.lampKind = 'floor';
    if (out.type === 'lamp') {
      if (/吊灯|吊挂灯|悬吊|吸顶灯/.test(text)) out.lampKind = 'pendant';
      else if (/壁灯|墙上灯|墙灯/.test(text)) out.lampKind = 'sconce';
      else if (/台灯|床头灯|桌灯/.test(text)) out.lampKind = 'table';
    }
    var noCyl = text.replace(/圆柱|圆腿|圆脚/g, '');
    out.isRound = /圆桌|圆凳|圆茶几|圆形|圆面|圆盘|圆几|圆沙发|圆床|圆桌面/.test(noCyl) ||
      (out.type === 'stool' && !/方凳|方/.test(noCyl)) || (out.type === 'coffee' && /圆/.test(noCyl));
    return out;
  }

  function generateAiFurniture(rawText) {
    var p = parseAiPrompt(rawText);
    var text = p.text;
    if (!text) return null;
    var def = AI_DEFAULTS[p.type] || AI_DEFAULTS.table;
    var w = p.w != null ? p.w : def.w;
    var d = p.d != null ? p.d : def.d;
    var h = p.h != null ? p.h : def.h;
    if (p.type === 'sofa' && p.w == null) {
      if (/单人/.test(text)) w = 0.9;
      else if (/三人/.test(text)) w = 2.1;
      else if (/双人/.test(text)) w = 1.5;
    }
    if (p.type === 'bed' && p.w == null) {
      if (/单人/.test(text)) w = 1.0;
      else if (/双人/.test(text)) w = 1.6;
    }
    if (p.type === 'lamp') {
      if (p.lampKind === 'pendant') {
        if (p.h == null) h = 1.9;
        if (p.w == null) { w = 0.52; d = 0.52; }
      } else if (p.lampKind === 'sconce') {
        if (p.h == null) h = 1.6;
      } else if (p.lampKind === 'table') {
        if (p.h == null) h = 0.5;
        if (p.w == null) { w = 0.34; d = 0.34; }
      }
    }
    if (p.isRound && p.d == null && p.w != null) d = w;
    // 形容词缩放（只在没有写具体尺寸时生效）
    var scaleWord = 1;
    if (/迷你|小巧/.test(text)) scaleWord = 0.72;
    else if (/大号|大型|超大/.test(text)) scaleWord = 1.3;
    else if (/小号|小型/.test(text)) scaleWord = 0.82;
    if (p.w == null) w *= scaleWord;
    if (p.d == null) d *= scaleWord;
    if (p.h == null) h *= scaleWord;
    if (p.h == null && /高挑|加高|很高|高高的/.test(text)) h *= 1.2;
    if (p.h == null && /矮/.test(text)) h *= 0.8;
    if (p.w == null && /加宽|很宽|宽大/.test(text)) w *= 1.18;
    if (p.d == null && /加厚|很厚|厚实/.test(text)) d *= 1.2;
    w = aiClamp(w, 0.2, 2.2);
    d = aiClamp(d, 0.2, 2.2);
    h = aiClamp(h, 0.12, 2.6);
    var main = p.colors[0] || def.color || '#d9a474';
    var second = p.colors[1] || null;
    var third = p.colors[2] || null;
    var legColor = toneHex(main, 0.82);
    var decoColor = third || second || '#8fc1b8';
    var legCyl = !/方腿|方脚|方块腿/.test(text);
    var parts = [];
    function P(shape, x0, x1, y0, y1, z0, z1, color, p1, p2, p3) {
      var ax0 = aiClamp(Math.min(x0, x1), -2.4, 2.4), ax1 = aiClamp(Math.max(x0, x1), -2.4, 2.4);
      var ay0 = aiClamp(Math.min(y0, y1), 0, 3.2), ay1 = aiClamp(Math.max(y0, y1), 0, 3.2);
      var az0 = aiClamp(Math.min(z0, z1), -2.4, 2.4), az1 = aiClamp(Math.max(z0, z1), -2.4, 2.4);
      if (ax1 - ax0 < 0.01 || az1 - az0 < 0.01 || ay1 - ay0 < 0.01) return;
      var row = [round3(ax0), round3(ax1), round3(ay0), round3(ay1), round3(az0), round3(az1), color, 0];
      if (shape === 1 || shape === 3) {
        row.push(shape, p1 != null ? p1 : (shape === 3 ? 0 : 1));
      } else if (shape === 2) {
        row.push(2);
      } else if (shape === 4) {
        row.push(4, p1 != null ? p1 : 180, p2 != null ? p2 : 0, p3 != null ? p3 : 0);
      }
      parts.push(row);
    }
    function addLegs(count, spanW, spanD, y0, y1, size, shapeCode, color) {
      count = Math.max(1, Math.min(8, Math.round(count) || 4));
      if (count === 1) { P(shapeCode, -size * 1.5, size * 1.5, y0, y1, -size * 1.5, size * 1.5, color); return; }
      var pts = [];
      if (count === 4) pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      else if (count === 2) pts = [[-1, 0], [1, 0]];
      else if (count === 3) pts = [[0, -1], [-0.9, 0.6], [0.9, 0.6]];
      else {
        for (var i = 0; i < count; i++) {
          var ang = i / count * Math.PI * 2 + Math.PI / 4;
          pts.push([Math.cos(ang), Math.sin(ang)]);
        }
      }
      var hx = Math.max(0.02, spanW / 2 - size * 0.9), hz = Math.max(0.02, spanD / 2 - size * 0.9);
      for (var j = 0; j < pts.length; j++) {
        P(shapeCode, pts[j][0] * hx - size / 2, pts[j][0] * hx + size / 2, y0, y1, pts[j][1] * hz - size / 2, pts[j][1] * hz + size / 2, color);
      }
    }

    if (p.type === 'table' || p.type === 'desk' || p.type === 'coffee') {
      var topT = Math.max(0.03, Math.min(0.08, h * 0.12));
      var topY = Math.max(topT + 0.05, h - topT);
      var legShape = (legCyl || p.isRound) ? 1 : 0;
      var legSize = Math.max(0.04, Math.min(0.09, Math.min(w, d) * (legCyl ? 0.11 : 0.09)));
      if (p.isRound && p.legCount == null && p.type !== 'coffee' && p.type !== 'desk') {
        var pr = Math.max(0.04, Math.min(0.09, Math.min(w, d) * 0.1));
        P(1, -pr, pr, 0.04, topY, -pr, pr, legColor);
        var br = Math.max(0.12, Math.min(w, d) * 0.28);
        P(1, -br, br, 0, 0.04, -br, br, legColor);
      } else {
        addLegs(p.legCount || 4, w, d, 0, topY, legSize, legShape, legColor);
      }
      if (p.isRound) P(1, -w / 2, w / 2, topY, h, -d / 2, d / 2, main);
      else P(0, -w / 2, w / 2, topY, h, -d / 2, d / 2, main);
      if (p.type === 'desk') {
        if (/抽屉/.test(text)) {
          P(0, -w * 0.34, w * 0.34, topY - 0.14, topY - 0.02, -d / 2 + 0.04, d / 2 - 0.04, toneHex(main, 0.92));
          P(1, -0.03, 0.03, topY - 0.095, topY - 0.065, d / 2 - 0.06, d / 2 - 0.02, '#edb95e');
        } else {
          P(0, -w / 2 + 0.05, w / 2 - 0.05, topY - 0.07, topY, -d / 2 + 0.04, d / 2 - 0.04, toneHex(main, 0.92));
        }
      } else if (!p.isRound) {
        P(0, -w / 2 + 0.05, w / 2 - 0.05, topY - 0.06, topY, -d / 2 + 0.05, d / 2 - 0.05, toneHex(main, 0.94));
      }
      if (/花瓶|花|植物|盆栽/.test(text)) {
        var vr = Math.max(0.04, Math.min(0.08, Math.min(w, d) * 0.08));
        var vh = Math.max(0.12, Math.min(0.22, h * 0.3));
        P(1, -vr, vr, h, h + vh, -vr, vr, decoColor);
        P(2, -vr * 1.25, vr * 1.25, h + vh, h + vh + vr * 2.4, -vr * 1.25, vr * 1.25, '#7ab8b0');
        P(2, -vr * 2.0, -vr * 0.1, h + vh + vr * 0.6, h + vh + vr * 2.4, -vr * 1.4, vr * 0.6, '#8fc1a8');
      }
      if (/台灯|灯/.test(text)) {
        var lx = w * 0.28, lr = Math.min(0.07, w * 0.1), lampH = Math.min(0.32, Math.max(0.2, h * 0.4));
        P(1, lx - lr, lx + lr, h, h + 0.03, -lr, lr, '#c98f6b');
        P(1, lx - 0.015, lx + 0.015, h + 0.03, h + lampH - 0.1, -0.015, 0.015, '#c98f6b');
        P(1, lx - lr * 1.7, lx + lr * 1.7, h + lampH - 0.12, h + lampH, -lr * 1.7, lr * 1.7, '#f6e5c9');
      }
      if (/书/.test(text)) {
        var bw = Math.max(0.14, w * 0.24), bd = Math.max(0.14, d * 0.36);
        P(0, -w * 0.46, -w * 0.46 + bw, h, h + 0.035, d * 0.08, d * 0.08 + bd, '#7ab8b0');
        P(0, -w * 0.46 + 0.02, -w * 0.46 + bw, h + 0.035, h + 0.07, d * 0.08 + 0.01, d * 0.08 + bd, '#ea9480');
      }
      if (/杯/.test(text)) {
        var cx2 = w * 0.18, cr = 0.035;
        P(1, cx2 - cr, cx2 + cr, h, h + 0.09, -d * 0.2 - cr, -d * 0.2 + cr, '#fbf3e4');
      }
      if (/电脑|显示器/.test(text)) {
        var sw = Math.min(w * 0.55, 0.62), sh = 0.32;
        P(0, -sw / 2, sw / 2, h, h + 0.02, -0.06, 0.06, '#5b514a');
        P(1, -0.02, 0.02, h + 0.02, h + 0.12, -0.03, 0.03, '#5b514a');
        P(0, -sw / 2, sw / 2, h + 0.12, h + 0.12 + sh, -0.005, 0.035, '#4f5b62');
        P(0, -sw / 2 + 0.02, sw / 2 - 0.02, h + 0.14, h + 0.1 + sh, 0.035, 0.045, '#bfe0e8');
      }
    } else if (p.type === 'chair') {
      var seatH = Math.min(h - 0.12, Math.max(0.32, h * 0.52));
      var seatT = 0.06;
      if (p.isRound) P(1, -w / 2, w / 2, seatH - seatT, seatH, -d / 2, d / 2, main);
      else P(0, -w / 2, w / 2, seatH - seatT, seatH, -d / 2, d / 2, main);
      var cLegSize = Math.max(0.035, Math.min(0.06, Math.min(w, d) * 0.09));
      addLegs(p.legCount || 4, w, d, 0, seatH - seatT, cLegSize, (legCyl || p.isRound) ? 1 : 0, legColor);
      var bt = Math.max(0.04, Math.min(0.08, d * 0.13));
      P(0, -w * 0.44, w * 0.44, seatH, Math.max(seatH + 0.12, h), -d / 2, -d / 2 + bt, second || main);
      if (/扶手/.test(text)) {
        var aw = Math.max(0.04, Math.min(0.07, w * 0.1));
        var armH = Math.min(h, seatH + 0.22);
        P(0, -w / 2, -w / 2 + aw, seatH, armH, -d / 2 + 0.02, d / 2 - 0.04, main);
        P(0, w / 2 - aw, w / 2, seatH, armH, -d / 2 + 0.02, d / 2 - 0.04, main);
      }
      if (/垫|软/.test(text)) {
        P(0, -w / 2 + 0.04, w / 2 - 0.04, seatH, seatH + 0.04, -d / 2 + 0.04, d / 2 - 0.04, second || toneHex(main, 1.08));
      }
    } else if (p.type === 'stool') {
      var sT = Math.max(0.035, Math.min(0.06, h * 0.13));
      var sY = h - sT;
      if (p.isRound) P(1, -w / 2, w / 2, sY, h, -d / 2, d / 2, main);
      else P(0, -w / 2, w / 2, sY, h, -d / 2, d / 2, main);
      addLegs(p.legCount || 3, w, d, 0, sY, Math.max(0.035, Math.min(0.06, Math.min(w, d) * 0.11)), (legCyl || p.isRound) ? 1 : 0, legColor);
    } else if (p.type === 'sofa') {
      var sLegH = 0.1;
      addLegs(p.legCount || 4, w * 0.86, d * 0.8, 0, sLegH, 0.055, 1, legColor);
      var baseH = Math.min(Math.max(0.24, h * 0.52), h - 0.18);
      P(0, -w / 2, w / 2, sLegH, baseH, -d / 2, d / 2, main);
      var backT = Math.max(0.12, Math.min(0.2, d * 0.22));
      P(0, -w / 2, w / 2, sLegH, Math.max(baseH + 0.15, h), -d / 2, -d / 2 + backT, main);
      var armW = Math.max(0.1, Math.min(0.18, w * 0.14));
      var armH = Math.min(h - 0.04, baseH + 0.22);
      P(0, -w / 2, -w / 2 + armW, sLegH, armH, -d / 2, d / 2, toneHex(main, 0.94));
      P(0, w / 2 - armW, w / 2, sLegH, armH, -d / 2, d / 2, toneHex(main, 0.94));
      var ix0 = -w / 2 + armW + 0.02, ix1 = w / 2 - armW - 0.02;
      var cushColor = second || toneHex(main, 1.1);
      var nCush = w > 1.15 ? 2 : 1;
      for (var ci = 0; ci < nCush; ci++) {
        var cx0 = ix0 + (ix1 - ix0) * ci / nCush + 0.015, cx1 = ix0 + (ix1 - ix0) * (ci + 1) / nCush - 0.015;
        P(0, cx0, cx1, baseH, baseH + 0.09, -d / 2 + backT + 0.02, d / 2 - 0.03, cushColor);
        P(0, cx0, cx1, baseH + 0.09, Math.max(baseH + 0.25, h - 0.03), -d / 2 + backT - 0.02, -d / 2 + backT + 0.08, cushColor);
      }
      P(2, -w * 0.34, -w * 0.13, baseH + 0.09, baseH + 0.29, d * 0.02, d * 0.24, third || '#f6e5c9');
      if (/抱枕|枕头/.test(text) || w > 1.05) P(2, w * 0.13, w * 0.34, baseH + 0.09, baseH + 0.29, d * 0.02, d * 0.24, second ? toneHex(second, 0.95) : '#7ab8b0');
    } else if (p.type === 'bed') {
      var fH = Math.min(0.32, Math.max(0.2, h * 0.3));
      P(0, -w / 2, w / 2, 0, fH, -d / 2, d / 2, main);
      var headT = Math.max(0.06, Math.min(0.1, d * 0.06));
      P(0, -w / 2, w / 2, fH, h, -d / 2, -d / 2 + headT, toneHex(main, 0.92));
      var matT = 0.16;
      P(0, -w / 2 + 0.05, w / 2 - 0.05, fH, fH + matT, -d / 2 + headT + 0.01, d / 2 - 0.04, second || '#fbf3e4');
      var blanketColor = third || (second && second !== '#fbf3e4' ? toneHex(second, 0.8) : '#ea9480');
      P(0, -w / 2 + 0.055, w / 2 - 0.055, fH + matT, fH + matT + 0.07, -d * 0.06, d / 2 - 0.045, blanketColor);
      var nPillow = w < 1.1 ? 1 : 2;
      var pz0 = -d / 2 + headT + 0.05, pz1 = Math.min(-d * 0.1, pz0 + 0.36);
      for (var pi = 0; pi < nPillow; pi++) {
        var pw = (w - 0.16) / nPillow;
        var px0 = -w / 2 + 0.08 + pi * pw + 0.02, px1 = px0 + pw - 0.04;
        P(0, px0, px1, fH + matT, fH + matT + 0.1, pz0, pz1, '#fffdf8');
      }
      P(2, -w * 0.13, w * 0.13, fH + matT + 0.05, fH + matT + 0.24, d * 0.2, d * 0.42, third || '#7ab8b0');
    } else if (p.type === 'wardrobe' || p.type === 'cabinet' || p.type === 'bookshelf' || p.type === 'fridge' || p.type === 'vanity') {
      var baseH2 = (p.type === 'wardrobe' || p.type === 'fridge') ? 0.04 : 0.08;
      if (p.type === 'wardrobe' || p.type === 'cabinet' || p.type === 'vanity' || p.type === 'bookshelf') {
        addLegs(4, w * 0.9, d * 0.85, 0, baseH2, 0.05, 1, legColor);
      }
      P(0, -w / 2, w / 2, baseH2, h, -d / 2, d / 2, main);
      var fz = d / 2;
      if (p.type === 'fridge') {
        P(0, -w / 2 + 0.015, w / 2 - 0.015, h * 0.62, h - 0.02, fz - 0.005, fz + 0.025, second || '#eef3ef');
        P(0, -w / 2 + 0.015, w / 2 - 0.015, baseH2 + 0.02, h * 0.6, fz - 0.005, fz + 0.025, second || '#eef3ef');
        P(1, -w * 0.25, -w * 0.25 + 0.045, h * 0.66, h * 0.82, fz + 0.02, fz + 0.06, '#c9d4cf');
        P(1, -w * 0.25, -w * 0.25 + 0.045, h * 0.45, h * 0.6, fz + 0.02, fz + 0.06, '#c9d4cf');
      } else if (p.type === 'bookshelf') {
        var nShelf = 4;
        for (var si = 1; si <= nShelf; si++) {
          var sy = baseH2 + (h - baseH2) * si / nShelf;
          P(0, -w / 2 + 0.04, w / 2 - 0.04, sy - 0.03, sy + 0.02, -d / 2 + 0.03, d / 2 + 0.012, toneHex(main, 0.9));
        }
        var bookCols = ['#ea9480', '#7ab8b0', '#f3b55c', '#8fc1d4'];
        for (var lv = 0; lv < 3; lv++) {
          var shelfTop = baseH2 + (h - baseH2) * lv / nShelf;
          for (var bi = 0; bi < 4; bi++) {
            var bw2 = 0.05 + (bi % 2) * 0.015, bh2 = 0.15 + (bi % 3) * 0.025;
            var bx0 = -w / 2 + 0.1 + bi * (w - 0.22) / 4.3;
            P(0, bx0, bx0 + bw2, shelfTop, shelfTop + bh2, -d / 2 + 0.07, d / 2 - 0.03, bookCols[(bi + lv) % 4]);
          }
        }
        // 书架顶上放一盆小绿植
        var dpr2 = Math.max(0.05, w * 0.1), dpx = w * 0.24, dpz = 0;
        P(1, dpx - dpr2, dpx + dpr2, h, h + 0.08, dpz - dpr2, dpz + dpr2, '#fbf3e4', 0.85);
        P(2, dpx - dpr2 * 1.3, dpx + dpr2 * 1.3, h + 0.06, h + 0.24, dpz - dpr2 * 1.3, dpz + dpr2 * 1.3, '#7ab8b0');
        P(2, dpx + dpr2 * 0.4, dpx + dpr2 * 1.9, h + 0.02, h + 0.17, dpz - dpr2 * 0.9, dpz + dpr2 * 0.7, '#8fc1a8');
      } else if (p.type === 'wardrobe') {
        P(0, -w / 2 + 0.025, -0.01, baseH2 + 0.03, h - 0.03, fz - 0.006, fz + 0.025, second || '#7ab8b0');
        P(0, 0.01, w / 2 - 0.025, baseH2 + 0.03, h - 0.03, fz - 0.006, fz + 0.025, second || '#7ab8b0');
        P(1, -0.06, -0.03, h * 0.45, h * 0.55, fz + 0.02, fz + 0.055, '#edb95e');
        P(1, 0.03, 0.06, h * 0.45, h * 0.55, fz + 0.02, fz + 0.055, '#edb95e');
      } else {
        var rows = 2;
        for (var ri = 0; ri < rows; ri++) {
          var ry0 = baseH2 + 0.04 + (h - baseH2 - 0.08) * ri / rows + 0.015;
          var ry1 = baseH2 + 0.04 + (h - baseH2 - 0.08) * (ri + 1) / rows - 0.015;
          P(0, -w / 2 + 0.035, w / 2 - 0.035, ry0, ry1, fz - 0.006, fz + 0.025, second || toneHex(main, 0.9));
          P(1, -0.03, 0.03, (ry0 + ry1) / 2 - 0.02, (ry0 + ry1) / 2 + 0.02, fz + 0.02, fz + 0.06, '#edb95e');
        }
        if (p.type === 'vanity') {
          P(1, -w * 0.22, w * 0.22, h, h + 0.07, -d * 0.2, d * 0.2, '#fbf3e4');
          P(1, -0.02, 0.02, h + 0.05, h + 0.18, -0.02, 0.02, '#c9d4cf');
          P(0, -w * 0.3, w * 0.3, h + 0.18, h + 0.72, -d * 0.34, -d * 0.3, '#bfe0e8');
        }
      }
    } else if (p.type === 'lamp') {
      if (p.lampKind === 'pendant') {
        // 吊灯：从顶部吊线垂下来，灯罩悬在半空（不落地）
        var pShadeR = Math.max(0.14, Math.min(0.32, w * 0.5));
        var pShadeH = Math.max(0.18, Math.min(0.34, h * 0.18));
        var pCord = Math.max(0.2, Math.min(0.6, h * 0.28));
        var pShadeTop = Math.max(0.55, h - pCord);
        var pShadeBot = Math.max(0.32, pShadeTop - pShadeH);
        P(1, -0.09, 0.09, h - 0.04, h, -0.09, 0.09, '#6b5b4f');                 // 天花吸盘
        P(1, -0.014, 0.014, pShadeTop, h - 0.04, -0.014, 0.014, '#6b5b4f');      // 吊线
        P(1, -pShadeR, pShadeR, pShadeBot, pShadeTop, -pShadeR, pShadeR, main, 0.66);  // 灯罩（上窄下宽的圆台）
        P(1, -pShadeR * 0.62, pShadeR * 0.62, pShadeBot - 0.03, pShadeBot + 0.02, -pShadeR * 0.62, pShadeR * 0.62, second || '#f6e5c9');
        P(2, -pShadeR * 0.34, pShadeR * 0.34, pShadeBot - 0.16, pShadeBot - 0.02, -pShadeR * 0.34, pShadeR * 0.34, '#fff7d6'); // 灯泡
      } else if (p.lampKind === 'sconce') {
        // 壁灯：墙上底座 + 支臂 + 灯罩（挂在半空）
        var wShadeR = Math.max(0.1, Math.min(0.2, w * 0.42));
        var wShadeH = Math.max(0.16, Math.min(0.26, h * 0.16));
        var wY = Math.max(0.9, h - 0.32);
        P(0, -0.11, 0.11, wY - 0.14, wY + 0.14, -0.18, -0.12, '#6b5b4f');       // 墙座
        P(0, -0.025, 0.025, wY - 0.025, wY + 0.025, -0.12, 0.14, '#6b5b4f');    // 支臂
        P(1, -wShadeR, wShadeR, wY - 0.02, wY + wShadeH, 0.14 - wShadeR * 0.5, 0.14 + wShadeR * 1.5, second || main, 0.68);
        P(2, -0.055, 0.055, wY - 0.13, wY - 0.02, 0.16 - 0.06, 0.16 + 0.06, '#fff7d6');
      } else if (p.lampKind === 'table') {
        // 台灯：底座 + 灯杆 + 灯罩
        var tbr = Math.max(0.08, w * 0.35);
        var tshadeR = Math.max(0.11, w * 0.5);
        var tshadeH = Math.max(0.14, h * 0.38);
        P(1, -tbr, tbr, 0, 0.04, -tbr, tbr, legColor);
        P(1, -0.02, 0.02, 0.04, Math.max(0.18, h - tshadeH), -0.02, 0.02, legColor);
        P(1, -tshadeR, tshadeR, Math.max(0.18, h - tshadeH), h, -tshadeR, tshadeR, main, 0.66);
        P(1, -tshadeR * 0.62, tshadeR * 0.62, Math.max(0.18, h - tshadeH) - 0.02, Math.max(0.18, h - tshadeH) + 0.015, -tshadeR * 0.62, tshadeR * 0.62, second || '#f6e5c9');
      } else {
        // 落地灯
        var lbr = Math.max(0.1, Math.min(w * 0.45, 0.22));
        P(1, -lbr, lbr, 0, 0.05, -lbr, lbr, legColor);
        P(1, -0.025, 0.025, 0.05, Math.max(0.2, h - 0.28), -0.025, 0.025, legColor);
        var shadeR = Math.max(0.12, w * 0.55);
        var shadeH = Math.max(0.18, Math.min(0.34, h * 0.24));
        P(1, -shadeR, shadeR, h - shadeH, h, -shadeR, shadeR, second || '#f6e5c9', 0.62);
        P(1, -shadeR * 0.62, shadeR * 0.62, h - shadeH - 0.02, h - shadeH + 0.015, -shadeR * 0.62, shadeR * 0.62, '#fff7d6');
      }
    } else if (p.type === 'vase') {
      var vbR = Math.max(0.06, Math.min(0.13, w * 0.36));
      var vbH = Math.max(0.18, h * 0.62);
      P(1, -vbR, vbR, 0, vbH * 0.45, -vbR, vbR, main);
      P(2, -vbR * 1.2, vbR * 1.2, vbH * 0.22, vbH * 0.82, -vbR * 1.2, vbR * 1.2, main);
      P(1, -vbR * 0.48, vbR * 0.48, vbH * 0.62, vbH, -vbR * 0.48, vbR * 0.48, toneHex(main, 0.94));
      P(1, -0.012, 0.012, vbH, vbH + 0.22, -0.012, 0.012, '#6f8f67');
      P(2, -0.1, 0.1, vbH + 0.14, vbH + 0.36, -0.08, 0.08, second || '#f2b6c1');
      P(2, -0.02, 0.13, vbH + 0.08, vbH + 0.26, -0.11, 0.04, '#8fc1a8');
    } else if (p.type === 'mirror') {
      var mFrameT = Math.max(0.045, Math.min(0.075, w * 0.1));
      P(0, -w / 2, w / 2, 0.06, h, -d / 2, d / 2, main);                                  // 外框
      P(0, -w / 2 + mFrameT, w / 2 - mFrameT, 0.06 + mFrameT, h - mFrameT, d / 2 - 0.005, d / 2 + 0.02, second || '#d6eef2'); // 镜面
      P(0, -w * 0.42, -w * 0.2, h - mFrameT * 2.4, h - mFrameT * 0.6, d / 2 + 0.021, d / 2 + 0.024, '#f4fbfd'); // 高光条
      P(0, -w / 2 - 0.03, -w / 2 + 0.05, 0, 0.06, -d / 2 - 0.02, d / 2 + 0.02, toneHex(main, 0.8));
      P(0, w / 2 - 0.05, w / 2 + 0.03, 0, 0.06, -d / 2 - 0.02, d / 2 + 0.02, toneHex(main, 0.8));
    } else if (p.type === 'painting') {
      var pFrameT = Math.max(0.045, Math.min(0.08, w * 0.09));
      var isHang = /挂|壁/.test(text);
      var py0 = isHang ? Math.max(0.8, h * 0.75) : 0.06, py1 = py0 + h;
      P(0, -w / 2, w / 2, py0, py1, -0.03, 0.03, main);                                  // 画框
      P(0, -w / 2 + pFrameT, w / 2 - pFrameT, py0 + pFrameT, py1 - pFrameT, 0.03, 0.04, second || '#f6e5c9'); // 画布
      P(2, -w * 0.28, w * 0.28, py0 + pFrameT + (h - pFrameT * 2) * 0.2, py1 - pFrameT - (h - pFrameT * 2) * 0.42, 0.04, 0.045, third || '#e58d74');
      P(0, -w * 0.34, w * 0.34, py0 + pFrameT + (h - pFrameT * 2) * 0.72, py1 - pFrameT - (h - pFrameT * 2) * 0.18, 0.04, 0.045, third || '#7ab8b0');
      if (!isHang) P(0, -w * 0.3, w * 0.3, 0, 0.06, -0.14, 0.14, toneHex(main, 0.8));
    } else if (p.type === 'screen') {
      var panelW = Math.max(0.12, w / 3 - 0.015);
      var offs = [-w / 2 + panelW / 2, 0, w / 2 - panelW / 2];
      var cols3 = [main, second || toneHex(main, 0.92), third || toneHex(main, 0.82)];
      for (var si3 = 0; si3 < 3; si3++) {
        var zOff = (si3 - 1) * 0.05;
        P(0, offs[si3] - panelW / 2, offs[si3] + panelW / 2, 0.04, h, zOff - 0.03, zOff + 0.03, cols3[si3]);
        P(0, offs[si3] - panelW / 2 + 0.035, offs[si3] + panelW / 2 - 0.035, 0.1, h - 0.08, zOff + 0.03, zOff + 0.036, toneHex(cols3[si3], 0.9));
      }
      P(1, -w / 2 + 0.06, w / 2 - 0.06, 0, 0.04, -0.09, -0.03, legColor);
      P(1, -w / 2 + 0.06, w / 2 - 0.06, 0, 0.04, 0.03, 0.09, legColor);
    } else if (p.type === 'box') {
      var lidH = Math.max(0.04, Math.min(0.07, h * 0.18));
      P(0, -w / 2, w / 2, 0, h - lidH, -d / 2, d / 2, main);
      P(0, -w / 2 - 0.012, w / 2 + 0.012, h - lidH, h, -d / 2 - 0.012, d / 2 + 0.012, second || toneHex(main, 0.92));
      P(0, -w * 0.16, w * 0.16, h, h + 0.045, -d * 0.06, d * 0.06, legColor); // 提手
      P(0, -w * 0.02, w * 0.02, 0, h - lidH, d / 2 - 0.002, d / 2 + 0.012, toneHex(main, 0.85)); // 扣带
    } else if (p.type === 'clock') {
      var cr3 = aiClamp(Math.max(w, h) * 0.5, 0.14, 0.32);
      var cy3 = 1.42;
      P(2, -cr3, cr3, cy3 - cr3, cy3 + cr3, -0.035, 0.035, main);            // 外框
      P(2, -cr3 + 0.035, cr3 - 0.035, cy3 - cr3 + 0.035, cy3 + cr3 - 0.035, 0.02, 0.052, second || '#fbf3e4'); // 表盘
      P(0, -0.012, 0.012, cy3, cy3 + cr3 * 0.55, 0.052, 0.062, '#5b514a');   // 分针
      P(0, -0.012, cr3 * 0.42, cy3 - 0.012, cy3 + 0.012, 0.052, 0.062, '#5b514a'); // 时针
      P(2, -0.03, 0.03, cy3 - 0.03, cy3 + 0.03, 0.052, 0.072, '#e9826d');    // 中心轴
    } else if (p.type === 'cake') {
      var plateR = Math.max(w * 0.5, 0.16);
      P(1, -plateR, plateR, 0, 0.025, -plateR, plateR, '#fbf3e4');
      var tierH = Math.max(0.1, (h - 0.06) * 0.55);
      P(1, -w * 0.4, w * 0.4, 0.025, 0.025 + tierH, -d * 0.4, d * 0.4, main);
      P(1, -w * 0.29, w * 0.29, 0.025 + tierH, h, -d * 0.29, d * 0.29, second || '#fbf3e4');
      P(2, -0.04, 0.04, h, h + 0.08, -0.04, 0.04, '#e9826d');
      P(2, -w * 0.26, -w * 0.18, h - 0.03, h + 0.05, -0.02, 0.06, third || '#f3b55c');
      var cakeDots = [[-w * 0.2, d * 0.15], [w * 0.18, -d * 0.14], [w * 0.05, d * 0.2], [-w * 0.06, -d * 0.21]];
      for (var cd = 0; cd < cakeDots.length; cd++) {
        P(2, cakeDots[cd][0] - 0.03, cakeDots[cd][0] + 0.03, h - 0.03, h + 0.035, cakeDots[cd][1] - 0.03, cakeDots[cd][1] + 0.03, cd % 2 ? '#fbf3e4' : (third || '#e9826d'));
      }
    } else if (p.type === 'toy') {
      var isRobot = /机器人/.test(text);
      if (isRobot) {
        P(0, -w * 0.34, w * 0.34, 0.12, h * 0.62, -d * 0.28, d * 0.28, main);            // 身体
        P(0, -w * 0.28, w * 0.28, h * 0.62, h * 0.9, -d * 0.28, d * 0.28, second || toneHex(main, 1.08)); // 头
        P(2, -w * 0.17, -w * 0.07, h * 0.74, h * 0.84, d * 0.26, d * 0.33, '#5b514a');
        P(2, w * 0.07, w * 0.17, h * 0.74, h * 0.84, d * 0.26, d * 0.33, '#5b514a');
        P(1, -0.012, 0.012, h * 0.9, h + 0.08, -0.012, 0.012, '#5b514a');
        P(2, -0.035, 0.035, h + 0.06, h + 0.13, -0.035, 0.035, '#e9826d');
        P(0, -w * 0.48, -w * 0.34, 0.12, h * 0.52, -d * 0.16, d * 0.16, main);
        P(0, w * 0.34, w * 0.48, 0.12, h * 0.52, -d * 0.16, d * 0.16, main);
        P(0, -w * 0.3, -w * 0.06, 0, 0.14, -d * 0.18, d * 0.18, main);
        P(0, w * 0.06, w * 0.3, 0, 0.14, -d * 0.18, d * 0.18, main);
      } else {
        // 小熊 / 兔子玩偶：头、身体、耳朵、手、脚都用球体/椭球拼
        var bR = Math.max(0.12, Math.min(w * 0.38, 0.22));
        var headY = Math.max(h * 0.62, 0.38 + bR);
        var isBunny = /兔/.test(text);
        P(2, -bR * 1.1, bR * 1.1, 0.04, 0.04 + bR * 2.1, -bR * 0.85, bR * 0.85, main);       // 身体
        P(2, -bR * 0.62, bR * 0.62, 0.13, 0.04 + bR * 1.55, bR * 0.32, bR * 0.86, '#fbf3e4'); // 浅色肚皮
        P(2, -bR * 0.9, bR * 0.9, headY - bR * 0.85, headY + bR * 0.85, -bR * 0.8, bR * 0.8, main); // 头
        P(2, -bR * 0.82, -bR * 0.54, headY - bR * 0.36, headY - bR * 0.14, bR * 0.45, bR * 0.82, '#f2b6c1'); // 腮红
        P(2, bR * 0.54, bR * 0.82, headY - bR * 0.36, headY - bR * 0.14, bR * 0.45, bR * 0.82, '#f2b6c1');
        P(2, -bR * 0.6, bR * 0.6, headY - bR * 0.7, headY - bR * 0.05, bR * 0.55, bR * 0.92, second || '#fbf3e4'); // 嘴部
        P(2, -bR * 0.14, bR * 0.14, headY - bR * 0.32, headY - bR * 0.06, bR * 0.84, bR * 1.06, '#5b514a');
        P(2, -bR * 0.62, -bR * 0.36, headY + bR * 0.06, headY + bR * 0.28, bR * 0.72, bR * 0.9, '#5b514a');
        P(2, bR * 0.36, bR * 0.62, headY + bR * 0.06, headY + bR * 0.28, bR * 0.72, bR * 0.9, '#5b514a');
        if (isBunny) {
          P(2, -bR * 0.72, -bR * 0.28, headY + bR * 0.6, headY + bR * 1.9, -bR * 0.35, bR * 0.1, main);
          P(2, bR * 0.28, bR * 0.72, headY + bR * 0.6, headY + bR * 1.9, -bR * 0.35, bR * 0.1, main);
        } else {
          P(2, -bR * 0.98, -bR * 0.52, headY + bR * 0.45, headY + bR * 0.92, -bR * 0.3, bR * 0.2, main);
          P(2, bR * 0.52, bR * 0.98, headY + bR * 0.45, headY + bR * 0.92, -bR * 0.3, bR * 0.2, main);
        }
        P(2, -bR * 1.32, -bR * 0.86, headY - bR * 0.85, headY - bR * 0.25, -bR * 0.25, bR * 0.35, main); // 手
        P(2, bR * 0.86, bR * 1.32, headY - bR * 0.85, headY - bR * 0.25, -bR * 0.25, bR * 0.35, main);
        P(2, -bR * 0.9, -bR * 0.28, 0, bR * 0.5, bR * 0.2, bR * 0.95, main);  // 脚
        P(2, bR * 0.28, bR * 0.9, 0, bR * 0.5, bR * 0.2, bR * 0.95, main);
      }
    } else if (p.type === 'decor') {
      if (/月亮/.test(text)) {
        P(2, -w * 0.5, w * 0.5, 0.06, 0.06 + w, -w * 0.28, w * 0.28, main);
        P(2, w * 0.02, w * 0.56, 0.06 + w * 0.18, 0.06 + w * 1.02, -w * 0.4, w * 0.4, '#faf3e3'); // 咬出月牙
        P(0, -w * 0.08, w * 0.08, 0, 0.07, -w * 0.08, w * 0.08, legColor);
      } else if (/爱心|心/.test(text)) {
        P(2, -w * 0.45, 0.0, 0.16, 0.6, -w * 0.24, w * 0.24, main);
        P(2, 0.0, w * 0.45, 0.16, 0.6, -w * 0.24, w * 0.24, main);
        P(2, -w * 0.3, w * 0.3, 0.0, 0.42, -w * 0.24, w * 0.24, main);
        P(0, -w * 0.06, w * 0.06, 0, 0.06, -w * 0.06, w * 0.06, legColor);
      } else {
        // 星星 / 通用摆件：十字星 + 中心球
        var sr3 = Math.max(0.1, w * 0.45);
        P(0, -sr3, sr3, 0.18 + sr3 * 0.6, 0.18 + sr3 * 1.1, -0.04, 0.04, main);
        P(0, -0.04, 0.04, 0.06, 0.18 + sr3 * 1.7, -0.04, 0.04, main);
        P(2, -sr3 * 0.32, sr3 * 0.32, 0.18 + sr3 * 0.65, 0.18 + sr3 * 1.29, -0.09, 0.09, second || '#f3b55c');
        P(1, -0.06, 0.06, 0, 0.1, -0.06, 0.06, legColor);
      }
    } else if (p.type === 'plant') {
      var potH = Math.max(0.16, Math.min(0.32, h * 0.35));
      var potR = Math.max(0.1, Math.min(w * 0.45, 0.22));
      P(1, -potR, potR, 0, potH, -potR, potR, second || '#d9a474', 0.82);
      P(1, -potR * 1.08, potR * 1.08, potH - 0.045, potH, -potR * 1.08, potR * 1.08, second ? toneHex(second, 1.12) : '#f6e5c9', 0.94);
      var trunkH = Math.max(0.2, h - potH - 0.15);
      P(1, -0.025, 0.025, potH, potH + trunkH, -0.025, 0.025, '#8a6a52');
      var leafR = Math.max(0.12, Math.min(w * 0.36, 0.22));
      var leafTop = potH + trunkH;
      var leafCols = [main, toneHex(main, 0.86), second || '#8fc1a8'];
      var leafOff = [[0, 0, 0.1], [-0.18, 0.04, -0.06], [0.18, 0.02, -0.05], [0.03, 0.16, 0.16], [-0.05, 0.1, -0.18]];
      for (var li = 0; li < leafOff.length; li++) {
        var lx2 = leafOff[li][0], ly2 = leafTop + leafOff[li][1] + 0.02, lz2 = leafOff[li][2];
        var lr = leafR * (0.82 + (li % 2) * 0.18);
        P(2, lx2 - lr, lx2 + lr, ly2, ly2 + lr * 1.7, lz2 - lr, lz2 + lr, leafCols[li % leafCols.length]);
      }
    } else if (p.type === 'bathtub') {
      var tbLeg = 0.08;
      addLegs(4, w * 0.86, d * 0.8, 0, tbLeg, 0.06, 1, legColor);
      P(0, -w / 2, w / 2, tbLeg, h, -d / 2, d / 2, main);
      P(0, -w / 2 + 0.07, w / 2 - 0.07, h - 0.02, h + 0.015, -d / 2 + 0.07, d / 2 - 0.07, '#bfe3ea');
    } else if (p.type === 'toilet') {
      P(0, -w * 0.34, w * 0.34, 0, 0.36, -d * 0.28, d * 0.22, main);
      P(1, -w / 2, w / 2, 0.36, 0.42, -d * 0.26, d * 0.22, second || '#fffdf8');
      P(0, -w * 0.42, w * 0.42, 0.42, h, -d / 2, -d * 0.22, main);
    } else if (p.type === 'tv') {
      P(1, -w * 0.3, w * 0.3, 0, 0.04, -d * 0.5, d * 1.2, legColor);
      P(1, -0.025, 0.025, 0.04, 0.18, -0.025, 0.025, legColor);
      P(0, -w / 2, w / 2, 0.18, h, -0.04, 0.04, '#4f5b62');
      P(0, -w / 2 + 0.04, w / 2 - 0.04, 0.22, h - 0.04, 0.04, 0.05, '#bfe0e8');
    } else {
      P(0, -w / 2, w / 2, h * 0.88, h, -d / 2, d / 2, main);
      addLegs(4, w, d, 0, h * 0.88, 0.06, 0, legColor);
    }

    // 可叠加的小部件（不局限于固定模板）
    if (/轮子|滚轮|滑轮|带轮/.test(text) && p.type !== 'lamp') {
      var wr = aiClamp(Math.min(w, d) * 0.15, 0.05, 0.09);
      var wxp = Math.max(0.02, w / 2 - wr * 0.7), wzp = Math.max(0.02, d / 2 - wr * 0.7);
      var wCol = '#5b514a';
      P(2, -wxp - wr, -wxp + wr, 0, wr * 2, -wzp - wr, -wzp + wr, wCol);
      P(2, wxp - wr, wxp + wr, 0, wr * 2, -wzp - wr, -wzp + wr, wCol);
      P(2, -wxp - wr, -wxp + wr, 0, wr * 2, wzp - wr, wzp + wr, wCol);
      P(2, wxp - wr, wxp + wr, 0, wr * 2, wzp - wr, wzp + wr, wCol);
    }
    if (/耳朵|猫耳|兔耳/.test(text) && (p.type === 'chair' || p.type === 'sofa' || p.type === 'bed' || p.type === 'stool' || p.type === 'box')) {
      var er = aiClamp(Math.min(w, 0.5) * 0.12, 0.035, 0.07);
      P(2, -w * 0.32 - er, -w * 0.32 + er, h, h + er * 2.2, -er, er, main);
      P(2, w * 0.32 - er, w * 0.32 + er, h, h + er * 2.2, -er, er, main);
    }
    if (!parts.length) P(0, -0.25, 0.25, 0, 0.4, -0.25, 0.25, main);
    var norm = [];
    for (var ii = 0; ii < parts.length && ii < 80; ii++) {
      var nb = normalizeBoxes([parts[ii]])[0];
      if (!nb) continue;
      if (nb.length < 8) nb.push(0);
      nb[7] = norm.length;
      norm.push(nb);
    }
    var lampName = p.lampKind === 'pendant' ? '吊灯' : (p.lampKind === 'sconce' ? '壁灯' : (p.lampKind === 'table' ? '台灯' : '落地灯'));
    var typeNames = {
      table: p.isRound ? '小圆桌' : '小桌子', coffee: '茶几', desk: '书桌', chair: '椅子', stool: '小凳子',
      sofa: '沙发', bed: '床', wardrobe: '衣柜', bookshelf: '书架', cabinet: '小柜子', lamp: lampName,
      plant: '盆栽', bathtub: '浴缸', toilet: '马桶', vanity: '洗手台', fridge: '冰箱', tv: '电视',
      mirror: '镜子', painting: '装饰画', screen: '屏风', box: '收纳箱', clock: '挂钟', cake: '蛋糕',
      toy: /机器人/.test(text) ? '机器人' : (/兔/.test(text) ? '兔子玩偶' : '小熊玩偶'), vase: '花瓶',
      decor: /月亮/.test(text) ? '月亮摆件' : (/爱心|心/.test(text) ? '爱心摆件' : '星星摆件')
    };
    var nm = (p.colorWord || '') + (typeNames[p.type] || '自定义家具');
    if (nm.length > 20) nm = nm.slice(0, 20);
    return { name: nm, parts: norm };
  }

  function openAiModal() {
    if (!isOwner || !loaded) return;
    if (aiErr) aiErr.textContent = '';
    if (aiPrompt) aiPrompt.value = '';
    if (aiMask) aiMask.hidden = false;
    setTimeout(function () { try { aiPrompt.focus(); } catch (e) { /* 忽略 */ } }, 30);
  }
  function closeAiModal() { if (aiMask) aiMask.hidden = true; }
  function submitAiGenerate() {
    if (!isOwner || !loaded) return;
    var txt = String(aiPrompt && aiPrompt.value || '').trim();
    if (!txt) { if (aiErr) aiErr.textContent = '请输入你想要的家具描述，例如：奶油色小圆桌，四条圆柱腿'; return; }
    var gen = null;
    try { gen = generateAiFurniture(txt); } catch (e) { gen = null; }
    if (!gen || !gen.parts || !gen.parts.length) { if (aiErr) aiErr.textContent = '没有生成成功，换一种说法再试试'; return; }
    var id = 'my_' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    while (CUSTOM[id] || BASE_TYPES[id] || working[id]) id += 'x';
    CUSTOM[id] = { name: gen.name, parts: gen.parts };
    rebuildCatalog();
    buildWorkingType(id);
    curCat = 'custom';
    curType = id;
    expandedBox = 0;
    dirty[id] = true;
    closeAiModal();
    renderAll();
    updateViewHint();
    toast('已生成「' + gen.name + '」（' + gen.parts.length + ' 个部件），可以继续移动 / 旋转 / 改色 / 调尺寸，记得点保存');
  }
  if (aiBtn) aiBtn.addEventListener('click', openAiModal);
  if (aiCancel) aiCancel.addEventListener('click', closeAiModal);
  if (aiOk) aiOk.addEventListener('click', submitAiGenerate);
  if (aiMask) aiMask.addEventListener('click', function (ev) { if (ev.target === aiMask) closeAiModal(); });
  if (aiChips) aiChips.addEventListener('click', function (ev) {
    var chip = ev.target.closest ? ev.target.closest('.ai-chip') : null;
    if (!chip) return;
    if (aiPrompt) { aiPrompt.value = chip.getAttribute('data-p') || ''; aiPrompt.focus(); }
  });
  if (aiPrompt) aiPrompt.addEventListener('keydown', function (ev) { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') submitAiGenerate(); });

  /* ================================================================== 管理员解锁 */
  function applyModeLabels() {
    if (!IS_GITHUB) return;
    if (lockTitle) lockTitle.textContent = '同步到 GitHub（首次需 Token）';
    if (lockDesc) lockDesc.textContent = '编辑和拖动方块不需要任何验证。只有把修改保存到 GitHub 仓库时，才需要粘贴一次有写权限的 GitHub Token（Fine-grained，仅限该仓库 Contents 读写）。成功后本浏览器会记住，下次点保存直接提交；公共电脑可点右上角「GitHub 已连接」清除 Token。不想用 Token 也可以点取消，用下方「导出修复包」下载 repairs.json，去 GitHub 网页打开 repairs.json 粘贴提交（只需登录 GitHub）。';
    pinInput.placeholder = 'GitHub Token';
    try { pinInput.removeAttribute('inputmode'); } catch (e) { /* 忽略 */ }
    if (pinOk) pinOk.textContent = '确认并同步';
    if (unlockBtn) unlockBtn.textContent = '管理员解锁';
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
      toast(IS_GITHUB ? 'Token 验证成功，本机已记住，可随时保存同步' : '已解锁管理员编辑模式');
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
      toast('已清除本机保存的 Token，仍可继续本地编辑；保存时需重新粘贴一次');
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
        BASE_CATS = base.cats || [];
        BASE_TYPES = base.base || base.types || {};
        return loadRepairsGitHub(TOKEN);
      }).then(function (payload) {
        payload = payload || { repairs: {}, custom: {} };
        REPAIRS = payload.repairs || {};
        CUSTOM = payload.custom || {};
        rebuildCatalog();
        curCat = CATS.length ? CATS[0].id : '';
        curType = (CATS.length && CATS[0].types && CATS[0].types[0]) || '';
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
      BASE_CATS = data.cats || [];
      BASE_TYPES = data.base || {};
      REPAIRS = normalizeRepairsMap(data.repairs);
      CUSTOM = normalizeCustomMap(data.custom);
      rebuildCatalog();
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
