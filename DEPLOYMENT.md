# GitHub Pages 发布说明

目标架构：Vue/Vite构建后的静态文件部署到GitHub Pages，经HTTPS访问。Node.js只在构建/本地开发时使用，正式访问不需要Node服务器、后端、数据库服务或账号。

## 发布前

1. 本地完成 `npm ci`、`npm test`、`npm run build` 和浏览器测试。
2. 查阅 [ACCEPTANCE.md](ACCEPTANCE.md) 与 [COMPATIBILITY.md](COMPATIBILITY.md)，保留真实设备未验收项。
3. 检查待提交列表只包含代码、公开标准表和虚构测试；不含真实儿童资料、加密备份、PDF、口令、密钥或环境文件。
4. 将 `package-lock.json` 一起提交，使安装可复现。
5. 此项目尚未创建远程仓库或推送；按用户要求，本地测试完成后再发布。

## 发布流程

1. 创建或选择用户自己的GitHub仓库。下例仓库名为 `growupZZZ`，实际名称可不同。
2. 将本地源码推送到仓库。无需上传node_modules，发布产物由Actions构建。
3. 仓库 Settings → Pages → Build and deployment → Source 选择 **GitHub Actions**。
4. 在Actions中选择 **Publish GitHub Pages (manual)**，手动Run workflow。
5. 工作流安装依赖、测试、按仓库名设置 `BASE_PATH=/<仓库名>/`、构建并发布dist。
6. 使用工作流实际返回的HTTPS网址，检查首屏、图标、主屏安装、刷新与离线；不要把仓库文件的raw/index.html链接当作使用入口。

预期项目站点格式：`https://<用户名>.github.io/<仓库名>/`。当前并无已部署站点；不要把这个格式示例误认为发布结果。部署官方依据：[Vite GitHub Pages说明](https://vite.dev/guide/static-deploy.html#github-pages)。

## 子路径、缓存和路由

- Vite base由BASE_PATH配置；图标、Apple touch icon、JS/CSS和SW使用此基址。
- 界面使用hash导航（例如`/#trend`），刷新不需要后端路由重写。
- Manifest的start_url与scope为相对路径，SW在仓库路径作用域内预缓存资源。
- 更新使用提示模式；用户保存输入、验证备份后再点击更新，不清空IndexedDB。
- `dist/`是唯一站点产物，不部署源码目录，不把Vite开发服务器当作生产服务器。

如果使用 `用户名.github.io` 用户站点或自定义域名根路径，应改为 `BASE_PATH=/`；当前手动工作流按普通项目仓库路径生成，不能原样用于根站点。

## 本地模拟仓库子路径

```powershell
cd D:\workspace\growupZZZ
$env:BASE_PATH = '/growupZZZ/'
npm run build
npm run preview -- --port 4173
```

打开 `http://127.0.0.1:4173/growupZZZ/`。测试后停止预览、移除该环境变量并重新构建根路径本地版：

```powershell
Remove-Item Env:BASE_PATH
npm run build
```

自动化子路径测试支持BASE_PATH与TEST_PORT；测试里的页面跳转均使用相对地址，以覆盖真实项目路径。

## 家庭数据的迁移

GitHub只托管静态代码，儿童资料不会提交或上传。发布域名与本地127.0.0.1/localhost/端口是独立存储来源。正式使用前，在旧入口导出并验证加密备份，再到新HTTPS入口恢复。换仓库路径或域名之前也应备份；代码升级与数据迁移不能混为一谈。

以后多人/多设备共享再单独设计云端身份、权限和同步，现有版本不做隐式上传。
