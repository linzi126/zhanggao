# ARCHITECTURE

> 当前实现说明（2026-12-07）：产品已迭代为最多12档案、每孩每日一条、家庭三次/体检单次、原始测量与实时LMS评分、schema 2兼容旧备份。当前未核实标准不评分。最新接口与分工见[COLLAB.md](COLLAB.md)，实际操作与验收见[USER_GUIDE.md](USER_GUIDE.md)和[ACCEPTANCE.md](ACCEPTANCE.md)。以下早期规划细节以该更新为准。

## 运行与数据流

```mermaid
flowchart TD
  H["HTTPS 静态站点"] -->|首次加载 / 版本更新| P["PWA 资源缓存"]
  P --> V["Vue 3 界面"]
  V --> C["纯函数计算 / 版本化标准"]
  C --> D["Dexie / IndexedDB"]
  D --> B["Web Crypto 加密备份"]
  B --> F["用户持有的本地文件"]
  F -->|解密 / 校验 / 预览| R["原子恢复事务"]
  R --> D
```

没有后端、分析埋点、第三方字体或运行期远程API。查看标准原文是用户主动打开外部链接。SW仅缓存应用静态资源，不处理或上传孩子数据。

## 模块

| 文件 | 职责 |
|---|---|
| src/domain.ts | 日期/整月龄、中位数、BMI、校验、分段分数、记录构造 |
| src/data/wst423-2022.json | 官方表的不可变本地快照 |
| src/backup.ts | 严格schema校验、加密/解密、备份数据内容核对、下载 |
| src/db.ts | 表、事务、版本号、双孩和每月唯一约束、备份门槛 |
| src/components/GrowthChart.vue | 本地ECharts、阶梯参考、实测、缩放和点选 |
| src/App.vue | 引导、概览、趋势、录入、设置、对话框和用户反馈 |
| src/reminder.ts | 不含儿童资料的ICS文件 |
| vite.config.ts | 路径基址、PWA manifest、预缓存、更新提示 |

## IndexedDB v1

- children: 主键UUID `id`，索引 `birthDate`。昵称、生理性别、出生日期、创建时间。
- measurements: UUID `id`，索引childId/date，唯一索引monthKey=`childId:YYYY-MM`。原始三次、设备、体位、时间、中位数、BMI、来源/算法及评分快照。
- settings: key/value。revision每次数据变化在同一事务里+1；verifiedRevision为最后一次通过回读核对的版本；verifiedAt为验证时间。
- 同步多个标签页用Dexie liveQuery。最大双孩、重复月份和备份门槛均在数据库写事务内检查，不能仅依赖按钮禁用。

建档与第一条测量允许连续完成；有测量数据之后，下次测量必须先验证当前完整备份。更正删除也必须先验证备份。恢复时先解密校验全部数据，再进入一次读写事务clear+bulkAdd；任一失败全部回滚。恢复仅替换档案/测量和revision，不更改外观设置。

## 备份协议v1

文件后缀`.growup`，外层JSON：format/version/cipher/kdf/iterations/salt/iv/data。密文内包含schema/exportedAt/revision/children/measurements。

PBKDF2-SHA256，310000次；随机16字节盐；AES-256-GCM，随机12字节IV；附加认证数据`growup:1`，默认128位认证标签。口令12–256字符，不存储，不记录日志。导入限制10MiB，拒绝任意KDF/迭代次数，避免恶意备份强制超高耗时。没有自制密码学算法。

数据解密后核对孩子上限、ID唯一、引用完整、月唯一、合法日期、三次读数、体位、中位数、BMI、标准/算法和评分。未知版本拒绝导入。验证当前备份采用递归字段排序后的数据内容比较，忽略exportedAt但包含revision与所有业务字段；不依赖JSON键顺序。

## 隐私与恢复边界

本机数据依赖操作系统和浏览器用户隔离，IndexedDB未额外加密。Web Crypto仅保护导出文件，弱口令仍可能被离线猜测。网站来源（域名、协议、端口）改变即为独立数据库，不能通过移动项目文件自动搬迁儿童数据；必须用加密备份恢复。

无浏览器后台定时/推送，ICS导入系统日历后由日历执行。浏览器打印PDF会包含当前显示的资料，用户自行决定保管和分享。离线依赖首次成功缓存资源；开发服务器模式不能代表PWA生产验收。

## 多人架构的未来演进

家庭本地版不直接加一个云数据库就共享。另行设计身份、家庭成员权限、端到端加密、设备密钥、同步冲突、审计和删除策略。保留版本化导出协议作为迁移边界，先经用户显式选择再上传。现有P0不预留隐式遥测或上传行为。
