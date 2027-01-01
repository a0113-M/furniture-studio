# 暖屋家具修复台 · 独立网站（前端 + 后台）

把原来的「家具修复台」拆成了一个可以独立部署的小网站：

- **前端**：`frontend/` —— 家具 3D 预览、线稿检查、部件坐标 / 颜色编辑、保存 / 还原 / 导入导出
- **后台**：`backend/server.py` —— 零依赖 Python 3 服务，负责管理员登录、校验和保存家具修复结果，同时托管前端页面
- **数据**：`backend/data/furniture-base.json`（家具基础数据）、`backend/data/repairs.json`（运行时生成，保存管理员修复结果）

其他玩家只能**只读预览**，只有管理员才能编辑和保存；保存后所有接入的游戏房间都会同步读取最新修复。

> **想完全不用服务器 / 不花月租？** 这套前端同时支持「**纯 GitHub 模式**」：前端放 GitHub Pages，修复结果直接提交到 GitHub 仓库的 `repairs.json`，管理员用只有该仓库写权限的 Fine-grained Token 解锁，游戏房间从 GitHub raw 地址同步。
> 纯 GitHub 模式的详细步骤见 **`GITHUB_PAGES.md`**（零费用、免备案）。下面的内容是阿里云 ECS + 后台模式（更稳定、可自定义密码登录）。

---

## 一、本地先跑起来看看

需要 Python 3.8+（Windows / macOS / Linux 都可以，不需要安装任何第三方库）。

### Windows

```powershell
cd D:\00-手机\furniture-studio
# 可选：先修改管理员密码（PowerShell 写法）
$env:ADMIN_PASSWORD='你的强密码'
D:\APP\Miniconda3\python.exe backend\server.py
```

### macOS / Linux

```bash
cd furniture-studio
ADMIN_PASSWORD='你的强密码' python3 backend/server.py
```

打开浏览器访问 <http://127.0.0.1:8080/>。

- 默认管理员密码是 **246813**，正式部署前一定要用环境变量 `ADMIN_PASSWORD` 改掉。
- 页面右上角显示「只读 · 浏览中」；点「管理员解锁」输入密码后变成「管理员 · 可编辑」。
- 编辑完点「保存并投入游戏」，写入 `backend/data/repairs.json`。

接口自测：

```bash
curl http://127.0.0.1:8080/api/health
curl http://127.0.0.1:8080/api/repairs
```

---

## 二、把代码放到 GitHub

1. 在 GitHub 新建一个空仓库，例如 `furniture-studio`（不要勾选 README，避免冲突）。
2. 在本机 `furniture-studio` 目录执行：

```bash
git init
git add .
git commit -m "init furniture studio"
git branch -M main
git remote add origin https://github.com/你的GitHub用户名/furniture-studio.git
git push -u origin main
```

> 推送时 GitHub 密码已经不能直接用：
> - 推荐用 **SSH**：`ssh-keygen -t ed25519` 生成密钥，把 `~/.ssh/id_ed25519.pub` 填到 GitHub → Settings → SSH and GPG keys，然后把 remote 改成 `git@github.com:你的用户名/furniture-studio.git`；
> - 或者用 **Personal Access Token (PAT)** 当作推送密码：GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens，勾选该仓库的 Contents 读写。

`.gitignore` 已排除 `backend/data/repairs.json`、`backend/data/secret.key` 等运行时文件；**不要把管理员密码、`secret.key` 提交进仓库**。

---

## 三、部署到阿里云（推荐方案：一台 ECS 同时跑前端 + 后台）

适合一开始使用：购买阿里云 ECS 或轻量应用服务器，选择 **Ubuntu 22.04 / 24.04**，1 核 2G 就够。

### 1. 安全组 / 防火墙放行端口

在阿里云控制台 → 服务器 → 安全组 / 防火墙，放行：

- `22`（SSH，最好只允许自己的 IP）
- `80`（HTTP，用于申请 HTTPS 证书和跳转）
- `443`（HTTPS）
- 测试阶段可临时放行 `8080`，正式使用建议关闭，只让 Nginx 反代访问。

### 2. 登录服务器并安装基础软件

```bash
ssh ubuntu@你的服务器公网IP
sudo apt update
sudo apt install -y git python3 nginx
```

### 3. 拉取代码

```bash
sudo mkdir -p /opt/furniture-studio
sudo chown -R $USER:$USER /opt/furniture-studio
git clone https://github.com/你的GitHub用户名/furniture-studio.git /opt/furniture-studio
```

如果仓库是私有的，可以在服务器上配置 SSH Deploy Key，或者先用 PAT 克隆。

### 4. 配置管理员密码等环境变量

```bash
sudo tee /etc/furni-studio.env > /dev/null <<'EOF'
HOST=127.0.0.1
PORT=8080
ADMIN_PASSWORD=换成你自己的强密码
TOKEN_SECRET=换成一长串随机字符建议32位以上
EOF
sudo chmod 600 /etc/furni-studio.env
```

`TOKEN_SECRET` 可以用 `openssl rand -hex 32` 生成。修改了这个文件后需要重启服务生效。

### 5. 配置 systemd 开机自启

```bash
sudo cp /opt/furniture-studio/deploy/furni-studio.service /etc/systemd/system/furni-studio.service
# 如果你的 SSH 用户名不是 ubuntu，把 service 文件里的 User / Group 改成你的用户名
sudo systemctl daemon-reload
sudo systemctl enable --now furni-studio
sudo systemctl status furni-studio
```

启动失败时看日志：

```bash
journalctl -u furni-studio -n 100 --no-pager
```

本机验证：

```bash
curl http://127.0.0.1:8080/api/health
# 应返回 {"ok": true, ...}
```

### 6. 配置 Nginx 反向代理

```bash
sudo cp /opt/furniture-studio/deploy/nginx.conf.example /etc/nginx/sites-available/furni-studio
sudo nano /etc/nginx/sites-available/furni-studio
# 把 server_name 改成你的域名，例如 furni.example.com
sudo ln -sf /etc/nginx/sites-available/furni-studio /etc/nginx/sites-enabled/furni-studio
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

此时用域名访问 `http://你的域名/` 应该就能打开修复台。

> **关于域名和备案**：
> - 阿里云**中国大陆**地域的服务器，域名绑定 80/443 需要先完成 **ICP 备案**（阿里云备案系统按提示提交，通常需要几天到两周）。
> - 如果暂时不想备案：可先用 `http://服务器公网IP:8080` 测试（记得安全组临时放行 8080）；或者购买阿里云**香港 / 新加坡等非大陆地域**的轻量服务器，绑定域名无需备案。
> - 没有域名时也可以先用 IP 访问，但申请 HTTPS 证书通常需要域名。

### 7. 开启 HTTPS（强烈建议）

backend 登录接口会传输管理员密码，正式使用请务必启用 HTTPS。

方式 A：Let's Encrypt 免费证书（域名已解析到服务器 IP 后执行）：

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d 你的域名
```

方式 B：在阿里云「数字证书管理服务」申请免费 SSL 证书，下载 Nginx 版本的 `.pem` / `.key`，上传到服务器后在 Nginx 配置里加上 `listen 443 ssl; ssl_certificate ...; ssl_certificate_key ...;` 并做 80 → 443 跳转。可参考 `deploy/nginx.conf.example` 里的注释。

### 8. 以后更新代码

```bash
cd /opt/furniture-studio
git pull
sudo systemctl restart furni-studio
```

> 如果后台依赖没变，通常只需要 `git pull`。`frontend/` 是静态文件，刷新浏览器即可生效。
> 需要定期备份 `backend/data/repairs.json`（修复结果）和 `backend/data/secret.key`（登录密钥）。

---

## 四、把游戏房间接入这个后台（让所有玩家看到修复后的家具）

原来的空房间 `prototype/room/` 已经预留了远程同步接口：

1. 打开 `prototype/room/api-config.js`：
   - 用纯 GitHub：填 `window.FURNI_REPAIRS_JSON_URL = 'https://raw.githubusercontent.com/你的用户名/furniture-studio/main/repairs.json';`
   - 用阿里云后台：填 `window.FURNI_API_BASE = 'https://furni.example.com';`（末尾不要斜杠，正式站必须是 `https://`）

2. 把 `prototype/room/` 重新部署到你的游戏网页空间（例如 GitHub Pages / 阿里云 OSS / 同一台 ECS 的 Nginx 子目录）。
3. 玩家打开房间页时，会自动拉取管理员保存的修复结果并覆盖本地缓存；之后管理员在修复台点「保存并投入游戏」，玩家刷新 / 切回页面就会看到最新效果。
4. 两项都不填时，房间页保持离线模式，只读取浏览器本地存档。

临时测试也可以直接在地址后加参数：`index.html?api=http://127.0.0.1:8080` 或 `index.html?repairs=https://.../repairs.json`。

> 注意：如果房间页是 `https://` 部署的，后台地址也必须是 `https://`，否则浏览器会拦截混合内容。

---

## 五、可选：前端放 GitHub Pages，后台放阿里云

如果想把修复台网页本身托管在 GitHub Pages：

1. 新建一个仓库（或使用当前仓库的 `gh-pages` 分支 / GitHub Actions），把 `furniture-studio/frontend/` 里的 `index.html`、`app.js` 发布上去。
2. 修改前端 `window.FURNI_API_BASE`（在 `frontend/index.html` 顶部脚本里），或访问时加 `?api=https://你的后台域名`。
3. 后台已自带 CORS（`Access-Control-Allow-Origin: *`），ECS 上按上面第三节部署并开启 HTTPS 即可。
4. GitHub Pages 只负责静态前端，登录校验和数据保存仍然在阿里云后台完成。

> 推荐顺序：先用「第三节：单台 ECS」跑通；熟悉后再拆成 GitHub Pages 前端 + 阿里云后台。

---

## 六、后台 API 一览

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 公开 | 健康检查 |
| GET | `/api/furniture` | 公开 | 家具基础数据 + 当前修复（编辑器初始化用） |
| GET | `/api/repairs` | 公开 | 当前修复结果（游戏房间同步用） |
| POST | `/api/login` | 公开 | `{ "password": "..." }` → 返回管理员 token（默认 7 天有效） |
| GET | `/api/me` | 管理员 | 校验 token 是否有效 |
| PUT | `/api/repairs` | 管理员 | `{ "repairs": { "bed": { "boxes": [...] }, ... } }` 整体覆盖保存 |
| PUT | `/api/repairs/:type` | 管理员 | `{ "boxes": [...] }` 保存单件家具 |
| DELETE | `/api/repairs/:type` | 管理员 | 还原单件家具为官方模型 |

---

## 七、目录结构

```
furniture-studio/
├─ README.md                       本教程（阿里云后台模式）
├─ GITHUB_PAGES.md                 纯 GitHub Pages 模式教程（零服务器、零费用）
├─ .gitignore
├─ frontend/
│  ├─ index.html                   修复台页面
│  ├─ app.js                       修复台逻辑（自动适配 GitHub / 后台两种模式）
│  ├─ github-config.js             GitHub 直连模式配置（owner / repo 留空则用后台模式）
│  ├─ furniture-base.json          GitHub 模式用的家具基础数据
│  └─ repairs.json                 GitHub 模式用的初始修复文件
├─ backend/
│  ├─ server.py                    零依赖 Python 后台
│  └─ data/
│     └─ furniture-base.json       20 种家具基础数据
└─ deploy/
   ├─ furni-studio.service         systemd 服务模板
   ├─ furni-studio.env.example     环境变量示例
   └─ nginx.conf.example           Nginx 反向代理示例
```

---

## 八、安全提醒

- **务必修改默认密码 `246813`**，并且不要提交到 GitHub。
- 生产环境务必启用 HTTPS，`TOKEN_SECRET` 使用随机长字符串并妥善保存。
- `backend/data/secret.key`、`backend/data/repairs.json` 和 `/etc/furni-studio.env` 属于敏感 / 运行数据，不要公开。
- 这是一个单管理员的小型后台，没有内置防爆破限流；如果站点公开，建议在 Nginx 或阿里云 WAF 上对 `/api/login` 做限流 / IP 限制。
- 修复结果只保存在 `backend/data/repairs.json`，建议定期备份（也可以在修复台里用「导出修复包」备份）。
