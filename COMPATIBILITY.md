# 设备和浏览器兼容性

## 支持目标

| 平台 | 主要浏览器 | 使用方式 | 当前验证边界 |
|---|---|---|---|
| iPhone / iPad | Safari / WebKit | 正式HTTPS网站，分享→添加到主屏幕 | 已做安装图标、底部安全区、表单字号、文件选择适配；WebKit和真机验收待完成 |
| 安卓 | Chrome / Chromium | HTTPS网页或安装PWA | Pixel 7模拟的两项完整流程已通过；不同厂商默认浏览器仍需真机检查 |
| PC Windows | Chrome、Edge | 本地HTTP开发/预览，正式HTTPS网页 | PC Chrome两项完整流程、TypeScript和生产构建已通过；Edge尚未单独验收 |
| Mac / Linux PC | 现代Chrome、Edge、Safari（Mac） | 正式HTTPS网页 | 同一前端代码；未在本轮取得对应实体设备验收 |

“安卓默认浏览器”不是统一产品。Samsung Internet等Chromium浏览器通常具备所需接口，但不能仅凭内核相近就宣称其所有版本通过。微信等应用内浏览器、旧版系统浏览器、隐私浏览模式不作为家庭长期记录的推荐入口。

## 已做的兼容处理

- 宽屏侧栏、手机底部导航、可横向滚动的数据表。
- viewport-fit=cover与底部safe-area，避免主屏Web App导航被系统手势条遮挡。
- 手机输入字号16px，减少iOS聚焦输入时自动放大页面。
- Apple touch icon、标准192/512 PNG图标、manifest的相对start_url和scope。
- 标准Web Crypto、IndexedDB和Service Worker，不依赖Chrome专有File System Access API。
- 备份通过普通下载和系统文件选择器完成。取消自定义扩展名的强过滤，避免 iOS 文件选择器无法选回 `.growup` 文件。应用读取后校验文件格式和加密内容。
- 持久化存储申请不支持或未批准时提示，不把persist批准当作永久保留保证。
- localStorage访问失败不阻止错误提示界面；数据库不可用时清楚告知不能保存。

## 使用条件

正式版必须HTTPS。localhost/127.0.0.1为电脑本地开发的安全上下文特例；file://源码入口、普通局域网HTTP不能作为完整PWA与加密功能的正式入口。首次联网完成资源缓存，才可离线重开。不同域名、协议、端口、浏览器及独立Web App之间不假定共享存储，迁移要用加密备份。

## 自动化复测

```powershell
npm ci
npx playwright install chromium webkit
npm run test:e2e
```

三个常规项目：`chromium`桌面、`android-chrome`（Pixel 7模拟）、`ios-webkit`（iPhone 13模拟）。主流程均覆盖引导/示例、曲线、深色、手机尺寸、离线重开/建档/录入/刷新，以及导出验证/全新浏览器恢复。

使用本机Chrome而非下载的Chromium：

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'
npm run test:e2e -- --project=chromium --project=android-chrome
Remove-Item Env:PLAYWRIGHT_CHANNEL
```

Windows可额外设置 `$env:TEST_EDGE='1'` 启用`desktop-edge`项目。WebKit自动化不等于真实iPhone Safari；Pixel模拟不等于真实安卓硬件。PDF、日历导入、下载保存位置和安装到主屏幕尤其需要真实设备确认。

本轮尝试安装WebKit时，命令环境无法解析下载域名，因此未把iOS WebKit或Safari真机标记为通过。可在自己的可联网终端安装后复测。

## 发布前真机清单

1. iOS Safari打开实际HTTPS网址，添加主屏，记录→备份保存到文件→选回验证→断网重开。
2. 安卓实际默认浏览器安装PWA，保存、下载、选回、离线刷新；如厂商浏览器不支持，改用Chrome。
3. 两端各在全新存储来源恢复一次，确认原始值完整；选择同一标准时结果一致，切换标准会重算分数。
4. 点击图表点、切换范围、深色、横竖屏、软键盘和底部导航。
5. PDF中文和图表可读；ICS导入系统日历后确实存在12次事件及提醒。

操作方法见 [USER_GUIDE.md](USER_GUIDE.md)，最终发布步骤见 [DEPLOYMENT.md](DEPLOYMENT.md)。
