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
| **Claude** | `src/standards/**`、`src/domain.ts`、`src/db.ts`、`src/backup.ts`、`src/avatar.ts`、`src/types.ts`、`src/components/GrowthChart.vue`、`src/components/WeightHeightChart.vue`、`src/components/GrowthReport.vue`、`src/csv.ts`、`tests/core.test.ts`、`tests/db.test.ts`、`src/data/**`、`STANDARDS.md` |
| **ChatGPT** | `tests/e2e/**`、`playwright.config.ts`、`.github/**`、`index.html`、`vite.config.ts`、`start-*.cmd`、`public/**`、`README.md`、`USER_GUIDE.md`、`ACCEPTANCE.md` |
| **共享（只做定点修改）** | `src/App.vue`、`src/style.css`、`package.json`、`PRODUCT.md`、`ROADMAP.md`、`ARCHITECTURE.md`、`WIREFRAMES.md` |

## 已确定的产品决策（2026-12-07，用户确认）

- 标准可切换：**中国（默认）** = WS/T 423-2022（0–7岁）+ WS/T 612-2018（7–18岁，仅身高；用户 2026-12-07 指定，替代原计划的李辉2009）；**日本** = 日本小儿内分泌学会2000年数据（0–18岁一段式）。不使用WHO/CDC。
- 未核实原文的标准只登记为“核实中”，**不评分、不编造数值**。
- 记录只存原始测量；百分位/Z按所选标准实时计算（LMS）。WS/T 423 的 LMS 由附录A+B逐行拟合。
- 每孩每天一条记录（不再是每月一条）；来源分“在家测量×3次”和“体检×1次”；双胞胎可同一页一起录入，原子保存。
- 不限两个孩子（上限12）；支持128px头像；不做早产儿矫正/Fenton。
- 头围：用户在功能清单中要求后加入，为可选字段（`Measurement.head`），中国标准 0–3岁评分，日本2000年数据无头围不评分。
- 曲线页：中国 / 日本 / 中日对比；百分位或Z值；体重/身高/头围/BMI/身高别体重五个图；生长预测（12个月/至成年）；遗传靶身高；单位 cm/in、kg/lb 可混用；CSV 导入导出；PDF 报告。

## 接口变化（2026-12-07，Claude）

- `Measurement` 不再有 `scores/standardId/algorithm/monthKey`，改为 `dayKey`、`source`。评分用 `score()`（`src/standards`）。
- `saveMeasurements(batch)` 原子批量保存；`updateChild()` 编辑档案。
- 备份 schema 2，可导入 schema 1。
- 测试统一用 vitest；`scripts/test-core.mjs`、`tests/core.node.test.mjs` 已删除。
- 录入页输入框的无障碍标签现为“`{昵称} 第N次身高厘米`”，e2e 用 `getByLabel('第1次身高厘米')` 仍可匹配。

## 接口变化（2026-12-07 晚，Claude）

- `Metric` 增加 `'head'`；`Measurement.head?: number`（cm，可选）。用 `valueOf(record, metric)` 取值（头围可能为 undefined）。`metrics` 仍为必有的三项，`allMetrics` 含头围。
- `Segment` 新增 `lms`、`completedMonths`、`onlyMetrics`、`breakMetrics`、`metricToMonth`。
- CSV 列：`child, sex, birth_date, date, time, source, device, height_cm|height_in, weight_kg|weight_lb, bmi, head_cm|head_in, h1_cm…w3_kg, notes`。
- 录入页新增头围输入框，无障碍标签“`{昵称} 头围厘米`”；3岁以上默认收起为“＋ 头围（选填）”按钮。
- “PDF 报告”按钮现在挂载 `GrowthReport.vue`（打印时 `html.report-mode` 隐藏 `#app`）。e2e 若断言打印内容需相应调整。

## 接口变化（2026-12-07 夜，Claude）

- 新增 `src/sync.ts`（Claude 负责）：GitHub 私有仓库云同步。数据加密后存为 `growup-data.json`；`syncNow()` 拉取、合并、写回，并调用 `applySynced()`（db.ts）。配置存 localStorage `growup-sync`，已删除记录 ID 存 `growup-sync-deleted`。
- `Child.updatedAt`（可选），`updateChild` 自动写入；合并时取较新的档案。
- App.vue：设置页新增「云同步」面板；顶栏新增同步状态按钮 `.sync-chip`；`revision` 与 `verified` 不一致时自动同步。同步成功即视为已验证备份。
