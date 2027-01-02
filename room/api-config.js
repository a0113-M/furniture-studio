/* 暖屋日记 · 家具修复结果同步配置
 *
 * 已按你的 GitHub 仓库填好（纯 GitHub 模式）：
 *   仓库：https://github.com/a0113-M/furniture-studio
 *   修复台网页：https://a0113-m.github.io/furniture-studio/
 *   修复结果：仓库根目录 repairs.json
 *
 * 备注：
 * - 这里用的是 raw.githubusercontent.com 直链，管理员保存后几乎立即生效；
 *   如果国内网络访问 raw 不稳定，可以换成 jsDelivr 镜像（有几分钟缓存）：
 *   window.FURNI_REPAIRS_JSON_URL = 'https://cdn.jsdelivr.net/gh/a0113-M/furniture-studio@main/repairs.json';
 * - 如果以后改回阿里云独立后台，把下面这一行清空并改填 window.FURNI_API_BASE。
 */
window.FURNI_API_BASE = '';
window.FURNI_REPAIRS_JSON_URL = 'https://raw.githubusercontent.com/a0113-M/furniture-studio/main/repairs.json';
