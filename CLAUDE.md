# CLAUDE.md

先读 [COLLAB.md](COLLAB.md)（文件归属、提交前缀、测试必须全绿）。

## 发布流程（用户 2026-12-08 明确要求的长期规则）

每个修改任务完成后一步做到底，不需要用户操作，也不必事先请示，最后直接告诉用户结果：

1. `npm test`、`npm run build` 全绿；界面改动用 Playwright 截图自查（手机 Pixel 7 + 电脑宽度）。
2. 提交到当前开发分支并推送。
3. 先 `git fetch origin main` 合并 main 上的新提交（PC 端可能同时在推送），解决冲突后重测。
4. 建 PR 并合并到 main。
5. 等 GitHub Actions 的「Publish GitHub Pages」完成，告诉用户做了什么、验证情况、是否已发布。

遇到无法自行解决的阻碍（推送/合并被拒、测试修不好）时停下来说明。
