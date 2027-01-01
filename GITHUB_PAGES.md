# 只用 GitHub 部署「暖屋家具修复台」（零服务器、零月租）

不想买阿里云服务器也可以：**GitHub Pages 负责放修复台网页，GitHub 仓库负责存家具修复结果**。管理员用自己的 GitHub Token 解锁编辑，其他人没有 Token 只能只读预览；保存时前端直接调用 GitHub API 更新仓库里的 `repairs.json`，游戏的空房间页再从 GitHub 读取这份文件，所有玩家都能同步看到。

- 费用：**0 元**（公开仓库 + GitHub Pages 免费）
- HTTPS：GitHub Pages 自动提供
- 不需要：备案、Nginx、服务器、Python 后台
- 需要：一个 GitHub 账号 + 一个只有该仓库写权限的 Fine-grained Token

> 注意：GitHub 的 `raw.githubusercontent.com` 和 GitHub Pages 在中国大陆部分网络下可能较慢或不稳定；如果主要玩家都在大陆且访问不稳定，可以改用阿里云后台方案（见 `README.md`），或者把游戏里的 JSON 地址换成下方「加速」小节的 CDN 镜像。

---

## 一、准备 GitHub 仓库

1. 在 GitHub 新建一个**公开（Public）**仓库，例如 `furniture-studio`（不要勾选初始化 README，避免和本地文件冲突）。
2. 在电脑上新建一个文件夹，把 `furniture-studio/frontend/` 里的全部文件复制进去：

```
index.html
app.js
github-config.js
furniture-base.json
repairs.json
```

3. 打开 `github-config.js`，把你的 GitHub 用户名和仓库名填进去：

```js
window.STUDIO_GITHUB = {
  owner: '你的GitHub用户名',
  repo: 'furniture-studio',
  branch: 'main',
  path: 'repairs.json'
};
```

> `repairs.json` 是初始空修复文件，保留它，后面编辑保存时 GitHub API 会自动更新这个文件。

4. 推送代码到 GitHub：

```bash
git init
git add .
git commit -m "init furniture studio"
git branch -M main
git remote add origin https://github.com/你的用户名/furniture-studio.git
git push -u origin main
```

推送认证用 SSH Key 或 Personal Access Token，和普通 GitHub 仓库一样。

---

## 二、开启 GitHub Pages

1. 打开仓库页面 → **Settings** → **Pages**。
2. **Build and deployment** → **Source** 选 **Deploy from a branch**。
3. **Branch** 选 `main`，目录选 `/ (root)`，点 **Save**。
4. 等 1～3 分钟，页面上方会出现访问地址：

```
https://你的用户名.github.io/furniture-studio/
```

打开它应该能看到「暖屋家具修复台」，右上角是「只读 · 浏览中」。

---

## 三、创建管理员专用的 GitHub Token

修复台需要用它来验证你是不是管理员，以及调用 GitHub API 更新 `repairs.json`。

1. 登录 GitHub → 右上角头像 → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**。
2. 填写：
   - **Token name**：例如 `furni-studio-editor`
   - **Expiration**：建议 90 天或 1 年（到期后重新生成）
   - **Resource owner**：你的账号
   - **Repository access**：选 **Only select repositories**，只勾选 `furniture-studio`
3. **Repository permissions** 里设置：
   - **Contents** → **Read and write**（必须）
   - **Metadata** → **Read-only**（默认自动勾选，必须）
   - 其他权限全部保持 No access 即可
4. 点 **Generate token**，复制生成的一串 `github_pat_...` 开头的 Token（只显示一次）。

> 这个 Token 就是管理员凭证：
> - 不要写进代码、不要提交到仓库、不要发给别人；
> - 修复台只把它保存在当前标签页的 `sessionStorage`，关闭标签页就失效，下次重新粘贴；
> - 如果怀疑泄露，到 GitHub 该 Token 页面点 **Revoke** 即可作废；
> - 其他用户没有 Token，最多只能点开仓库页面（公开），在修复台里也只能只读预览，改不了任何东西。

---

## 四、使用修复台

1. 打开 `https://你的用户名.github.io/furniture-studio/`。
2. 点页面上方「**管理员验证**」，粘贴刚创建的 GitHub Token，点「解锁编辑」。
3. 验证通过后右上角变成「管理员 · 可编辑」，左侧/下方选择家具和部件，修改坐标 / 颜色 / 添加 / 删除部件。
4. 点「**保存并投入游戏**」：修复台会调用 GitHub API 把新的 `repairs.json` 提交到你的仓库（每次保存生成一条 commit，可在仓库历史里回滚）。
5. 其他玩家刷新游戏房间页，就会读取到最新的 `repairs.json`。

> 说明：保存时前端实际提交的是 `{ version, updatedAt, repairs: { 家具类型: { boxes: [...] } } }` 格式的 JSON，仓库里能直接看到改动。

---

## 五、让游戏里的空房间读取修复结果

在游戏房间目录 `prototype/room/` 里打开 `api-config.js`：

```js
// 推荐：raw 地址，保存后几乎立即生效
window.FURNI_REPAIRS_JSON_URL = 'https://raw.githubusercontent.com/你的用户名/furniture-studio/main/repairs.json';
```

或者用 GitHub Pages 地址（有 1 分钟左右的缓存延迟）：

```js
window.FURNI_REPAIRS_JSON_URL = 'https://你的用户名.github.io/furniture-studio/repairs.json';
```

然后重新部署 `prototype/room/` 的静态页面即可。房间页打开或切回前台时会自动拉取这份 JSON，并覆盖浏览器本地缓存的修复结果；如果拉取失败，继续使用本地缓存，不影响离线使用。

### 可选：国内访问加速

如果 `raw.githubusercontent.com` 在你的网络下很慢，可以试试 jsDelivr 的 GitHub 镜像（公开仓库）：

```js
window.FURNI_REPAIRS_JSON_URL = 'https://cdn.jsdelivr.net/gh/你的用户名/furniture-studio@main/repairs.json';
```

jsDelivr 有 CDN 缓存，刚保存后可能要等几分钟才更新。是否可用、速度如何取决于你的网络环境，建议自己实测；如果长期不稳定，还是推荐用阿里云后台方案。

---

## 六、常见问题

**Q：为什么不登录 GitHub 账号？**
修复台不接入 GitHub OAuth（那样需要再维护一个 OAuth 回调服务），而是直接用 Fine-grained Token 调 GitHub API。Token 权限只限这一个仓库的 Contents 读写，安全性比账号密码高，且可随时撤销。

**Q：仓库必须是公开的吗？**
免费 GitHub 账号的 GitHub Pages 只支持公开仓库；如果仓库设为私有，GitHub Pages 需要付费套餐，而且修复台读 raw 文件也需要带 Token。个人使用公开仓库没问题，`repairs.json` 里只有家具几何数据，不含隐私信息。

**Q：为什么点保存后 GitHub Pages 没立刻更新？**
GitHub Pages 有构建和 CDN 缓存时间（一般 30 秒～几分钟）。游戏房间如果读取的是 `raw.githubusercontent.com` 地址，通常在 commit 完成后几秒内就能拿到新文件。如果读取 Pages 地址，请稍等片刻再刷新。

**Q：Token 每次都要输入吗？**
在同一个浏览器标签页会话里只需要输入一次（刷新页面仍保持）；关闭标签页或换浏览器/设备需要重新输入。这样即使别人临时用你的电脑，也不容易直接拿到管理员权限。

**Q：我可以用自定义域名吗？**
可以。在仓库 Settings → Pages → Custom domain 填你的域名，并按 GitHub 提示配置 DNS（CNAME / A 记录）。使用自定义域名后，`api-config.js` 里的 `repairs.json` 地址也要换成新域名下的地址；也可以继续用 raw 地址。

**Q：后悔了，想换回阿里云后台？**
把 `github-config.js` 里的 `owner` 和 `repo` 改回空字符串，按 `README.md` 部署 `backend/server.py` 即可；前端会自动切换到后台模式。
