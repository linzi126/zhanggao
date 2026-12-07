# 小树生长 · GrowUp ZZZ

给家里两个孩子的生长手账。Vue 3 + TypeScript + Vite + ECharts + Dexie/IndexedDB，纯前端 PWA，无账号、后端、云数据库、追踪统计或大模型。儿童数据仅保存在当前浏览器；发布到 GitHub 的只有代码和公开标准表。

## 本地运行

**不要双击index.html，不能使用file://路径运行。** Windows可双击 [start-local.cmd](start-local.cmd) 自动打开开发入口；离线版体验双击 [start-preview.cmd](start-preview.cmd)。完整操作见 [中文使用手册](USER_GUIDE.md)，手机/PC支持状态见 [COMPATIBILITY.md](COMPATIBILITY.md)。

需要 Node.js 22.18+（建议24 LTS）及 npm。首次安装依赖需要网络：

```powershell
npm install
npm run dev
```

打开终端显示的 http://127.0.0.1:5173/ 。开发模式不注册离线缓存；验收离线功能应运行生产构建：

```powershell
npm test
npm run build
npm run preview
```

浏览器打开 http://127.0.0.1:4173/ ，等待“已可离线”，刷新以让 Service Worker 接管后再断网重开。localhost/127.0.0.1 是安全上下文特例；局域网普通 HTTP 不具备完整 PWA / Web Crypto 能力。正式部署必须 HTTPS。

## 面包英雄皮肤

默认界面采用面包超人风格的红黄配色、原创矢量面包英雄插画、奶油色圆角卡片和彩色指标卡；支持手机布局与深色模式。皮肤、插画和图标全部随静态站点离线缓存，不加载外部图片。已运行的生产预览请重新构建后刷新，如提示新版本请点击更新。

## 功能

- 独立孩子档案：昵称、生理性别、出生日期与可选头像，可编辑；最多12个，建档范围出生至未满18周岁。家庭常用两孩档案。
- 建议每月规范测量；每孩每天最多一条记录。在家测量读三组并各取中位数，体检记录可单次录入。可同页为多个孩子录入并原子保存，保留日期、时间、设备、体位、来源和备注。
- 中国标准默认：0–7岁使用WS/T 423—2022公开表拟合的LMS模型，按所选标准实时计算分数。中国7–18岁李辉2009、日本JSPE 2000已登记为核实中，未核实数据不评分；当前日本标准不能启用。模型来源与精度见 [STANDARDS.md](STANDARDS.md)。
- 仪表盘、趋势详情与记录明细；3月/6月/1年/全部；按月龄叠加双孩、缩放、点选明细；自动/浅色/深色。
- IndexedDB持久化、PWA预缓存；可申请持久化存储，不能保证浏览器不清理数据。
- AES-256-GCM 加密备份、PBKDF2-SHA256 310,000次派生；选回文件解密验证才标记完成；覆盖前强制验证现有数据的备份；事务原子恢复。
- 浏览器打印/另存为PDF（包括当前图表和数据表）；导出12次月度ICS日历提醒，不需要网页后台运行。

首屏“先看看示例”使用虚构记录，仅在内存中展示，不写入真实数据库。退出即可返回真实档案。

## 验证命令

```powershell
npm run test:core    # Vitest：计算、标准、备份密码学、ICS
npm run test:db      # Vitest + fake-indexeddb：事务、存储、备份门槛、恢复
npx playwright install chromium
npm run test:e2e     # 生产构建：离线重开/录入/下载验证/新浏览器恢复
```

测试统一使用Vitest。当前核心/数据库套件共48项通过；浏览器和真机状态以 [ACCEPTANCE.md](ACCEPTANCE.md) 为准。

跨设备自动化覆盖桌面Chromium、Pixel 7安卓模拟和iPhone 13 WebKit模拟，首次需 `npx playwright install chromium webkit`。如使用电脑现有Chrome，可设置 `$env:PLAYWRIGHT_CHANNEL = 'chrome'` 后执行 `npm run test:e2e -- --project=chromium --project=android-chrome`；这不等于iOS Safari真机通过。

专项验证GitHub Pages子路径：设置 `$env:BASE_PATH = '/growupZZZ/'` 和 `$env:TEST_PORT = '4274'` 后运行测试，完成后用 `Remove-Item Env:BASE_PATH,Env:TEST_PORT` 清理这两个进程环境变量。按原仓库名构建，不使用站点根路径的绝对资源地址。

## 数据安全与边界

本地 IndexedDB 未额外加密。备份文件加密但口令无法找回，请独立保存。每次写入后要导出并验证最新备份，下一次测量前强制检查；仅发起下载不算完成。备份至少另存到一个独立设备。PWA安装、持久化授权不能代替备份。备份格式schema 2保存原始值，并兼容导入schema 1原始测量；旧评分快照不保留，评分按当前所选标准实时计算。

每孩每天只保留一条测量，同日重复录入会拒绝覆盖。更正：先验证包含原记录的备份，打开历史详情删除错误记录，备份删除后的状态，再录入正确数据；未来可升级带审计轨迹的原位更正。

家庭预警不是诊断。三次读数质控阈值是本应用规则，不宣称为国家标准。没有早产校正、疾病/特殊人群标准、成年身高预测。任何持续异常请带规范测量记录咨询专业人员。

## GitHub / HTTPS 静态托管（本轮尚不发布）

依用户要求先本地开发，最后再推送。建议公开仓库 `growupZZZ`，不要上传任何家庭备份、真实儿童资料或测试报告中的真实数据。

GitHub Pages项目路径需使用 `BASE_PATH=/growupZZZ/` 构建；例如 PowerShell：

```powershell
$env:BASE_PATH = '/growupZZZ/'
npm run build
Remove-Item Env:BASE_PATH
```

`dist/` 可部署到任意HTTPS静态站点。提供手动触发的 [.github/workflows/pages.yml](.github/workflows/pages.yml)，仓库设置 Pages 来源为 GitHub Actions 后才能部署。CI在锁文件存在时使用 `npm ci`，否则首次用 `npm install`；成功安装后应提交 `package-lock.json` 并固定依赖。

## 文档

[USER_GUIDE.md](USER_GUIDE.md) · [COMPATIBILITY.md](COMPATIBILITY.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [PRODUCT.md](PRODUCT.md) · [ROADMAP.md](ROADMAP.md) · [WIREFRAMES.md](WIREFRAMES.md) · [ACCEPTANCE.md](ACCEPTANCE.md) · [STANDARDS.md](STANDARDS.md) · [ARCHITECTURE.md](ARCHITECTURE.md)

本项目参考 Child Growth Tracker 的功能组织，图形、界面与代码独立实现；不复用其素材、数据库或LMS参数。
