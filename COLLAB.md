# COLLAB · 并行开发分工（Claude × ChatGPT）

两个AI助手同时在本目录开发。为避免互相覆盖，请在动手前先读本文件，并遵守下面的文件归属。

## 规则

1. **只改自己负责的文件。** 共享文件只做小范围的定点修改，不整文件重写。
2. **改之前先 `git status` / `git diff`。** 发现对方未提交的改动时，不回退、不覆盖。
3. **小步提交。** 每完成一个功能就提交一次，提交信息前缀标明作者：`(claude)` 或 `(chatgpt)`。
4. **测试必须保持全绿：** `npm test`、`npm run build`。

## 文件归属

| 负责方 | 文件 |
|---|---|
| **Claude** | `src/standards/**`、`src/domain.ts`、`src/db.ts`、`src/backup.ts`、`src/avatar.ts`、`src/types.ts`、`src/components/GrowthChart.vue`、`tests/core.test.ts`、`tests/db.test.ts`、`src/data/**`、`STANDARDS.md` |
| **ChatGPT** | `tests/e2e/**`、`playwright.config.ts`、`.github/**`、`index.html`、`vite.config.ts`、`start-*.cmd`、`public/**`、`README.md`、`USER_GUIDE.md`、`ACCEPTANCE.md` |
| **共享（只做定点修改）** | `src/App.vue`、`src/style.css`、`package.json`、`PRODUCT.md`、`ROADMAP.md`、`ARCHITECTURE.md`、`WIREFRAMES.md` |

## 已确定的产品决策（2026-12-07，用户确认）

- 标准可切换：**中国（默认）** = WS/T 423-2022（0–7岁）+ 李辉2009（7–18岁）；**日本** = 日本小儿内分泌学会2000年数据（0–18岁一段式）。不使用WHO/CDC。
- 未核实原文的标准只登记为“核实中”，**不评分、不编造数值**。
- 记录只存原始测量；百分位/Z按所选标准实时计算（LMS）。WS/T 423 的 LMS 由附录A+B逐行拟合。
- 每孩每天一条记录（不再是每月一条）；来源分“在家测量×3次”和“体检×1次”；双胞胎可同一页一起录入，原子保存。
- 不限两个孩子（上限12）；支持128px头像；不做早产儿矫正/Fenton；不做头围。

## 接口变化（2026-12-07，Claude）

- `Measurement` 不再有 `scores/standardId/algorithm/monthKey`，改为 `dayKey`、`source`。评分用 `score()`（`src/standards`）。
- `saveMeasurements(batch)` 原子批量保存；`updateChild()` 编辑档案。
- 备份 schema 2，可导入 schema 1。
- 测试统一用 vitest；`scripts/test-core.mjs`、`tests/core.node.test.mjs` 已删除。
- 录入页输入框的无障碍标签现为“`{昵称} 第N次身高厘米`”，e2e 用 `getByLabel('第1次身高厘米')` 仍可匹配。
