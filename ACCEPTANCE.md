# ACCEPTANCE · 验收清单

日期：2026-12-07。状态：本地可体验，未推送GitHub或部署；iOS/WebKit及真机尚未通过验收。以实际运行结果勾选，不把模拟器当作真机。

## 实际通过

| 检查 | 结果 | 范围 |
|---|---|---|
| npm test | **48/48通过** | Vitest：38项核心/标准/加密、10项IndexedDB/事务测试 |
| TypeScript与Vite生产构建 | **通过** | 生成manifest、Service Worker、13项离线预缓存 |
| PC Chrome端到端 | **2/2通过** | 示例/曲线/主题/390px布局/离线重开/建档/录入/刷新；加密下载回读与新浏览器恢复 |
| Pixel 7安卓模拟端到端 | **2/2通过** | 同上，移动设备设置与触摸环境；不是实际安卓硬件 |
| GitHub Pages项目路径 | **2/2通过** | /growupZZZ/ 下资源加载、曲线懒加载、离线导航/录入、备份验证/新浏览器恢复 |
| file://入口提示 | **1/1通过** | 直接打开源码文件时显示启动说明和正确本地网址 |

浏览器使用本机Chrome 158。测试服务器由Vite API启动与关闭，避免Windows外部npm进程树导致清理挂起。每轮测试使用独立输出、报告和构建目录，避免并行开发时临时文件互相影响，也不覆盖本地预览dist。

报告为 .offline-run/e2e-results-*.json，临时文件在 test-results/<运行标识>/，均不提交家庭数据。测试输入全部是虚构档案。

## 当前实现范围

以 [COLLAB.md](COLLAB.md) 确认的当前产品规则为准：最多12档案、可编辑头像、家庭三次/体检单次、每孩每日一条、同页多孩原子保存、原始测量和实时LMS评分、schema 2兼容schema 1。

中国0–7岁WS/T 423—2022段可评分，LMS为公开表拟合值；中国7–18岁和日本标准仍核实中，不能评分。详情与来源见 [STANDARDS.md](STANDARDS.md)。不得以测试通过替代临床有效性或标准原文复核。

## 已验证的主要行为

- [x] 中位数、BMI、测量来源、年龄/体位、输入边界和标准接口的核心套件。
- [x] IndexedDB重开持久化、每日唯一、批量原子保存、备份门槛和恢复套件。
- [x] AES-GCM往返、随机盐/IV、错口令/篡改拒绝、备份结构校验。
- [x] 生产资源首次缓存后，断网刷新仍能打开、建档、录入，刷新后记录仍在。
- [x] 实际下载加密文件、选回验证，再在全新浏览器上下文恢复。
- [x] 桌面与390px页面无横向整体溢出；深色切换与ECharts渲染正常。
- [x] 实测GitHub Pages仓库子路径的资源和SW，不只检查配置文本。
- [x] 中文README、使用手册、兼容说明、GitHub发布文档和两个Windows启动脚本。

## 尚未完成的发布门槛

- [ ] **iOS WebKit自动化与真实Safari验收。**命令环境无法解析WebKit下载域名，安装尝试失败；不能用Chrome模拟替代Safari结论。
- [ ] iPhone添加主屏、文件保存/选回、断网关闭重开、系统键盘/安全区实测。
- [ ] 安卓实际默认浏览器安装PWA、下载/选回与离线启动；不同厂商浏览器不能一概保证。
- [ ] PC Edge、Mac Safari、其他浏览器独立验收。
- [ ] PDF中文/图表完整性和手机端输出方式的人工检查。
- [ ] ICS导入真实系统日历，确认12次事件及提醒权限。
- [ ] 标准源表独立复核与未来待核实年龄段/日本标准的发布评审。
- [ ] 服务工作线程实际跨版本更新、持久化批准/拒绝和真实设备存储清理场景。
- [ ] 用户本地体验通过；按最终要求再推送GitHub并部署实际HTTPS地址。

## 入口

- 双击 D:\workspace\growupZZZ\start-local.cmd → 默认 http://127.0.0.1:5173/，保持启动窗口打开。
- 双击 start-preview.cmd → 构建并打开 http://127.0.0.1:4173/，用于离线体验。
- file:///.../index.html 不能运行Vue源码。文件入口有专门启动说明，不作为PWA入口。
- 正式手机入口为未来部署的HTTPS网站；当前没有已发布网址。详情见 [USER_GUIDE.md](USER_GUIDE.md)。

## 复测

```powershell
npm ci
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

现有Chrome复测：设置 PLAYWRIGHT_CHANNEL=chrome 后运行 npm run test:e2e -- --project=chromium --project=android-chrome。

子路径复测：额外设置 BASE_PATH=/growupZZZ/、TEST_PORT=4276 后运行相同命令，测试结束移除这两个进程环境变量。使用手册中对不同origin的数据隔离和备份迁移有明确说明。
