# sdd-agents 修订历史

本文件是**发布包**的修订历史。agent 本体只保留当前版本号一行，历史在此查阅。
具体项目的实施记录与评审证据不随包发布（含项目数据与本机路径）；可迁移的原则见 `docs/design-rationale.md`。

---

## v3.0.0 — 首个独立发布包：通用化 + 安装/升级

### 打包为独立项目

此前这套流程散落在用户级配置目录与某个项目的 vendored 副本里，无版本控制、无安装路径、且工具内硬编码了该项目的事实。
v3.0.0 将其收敛为一个可维护、可安装、可升级、**不绑定技术栈**的项目。

### 三层分离（通用化的核心设计）

| 层 | 内容 | 归属 |
|---|---|---|
| **通用层** | agents / tools / templates / schema / scripts / docs | 本发布包，**不含任何项目专属事实** |
| **项目适配层** | `.sdd/project-profile.json`（机器可读）+ `.sdd/testing-standards.md`（人类可读）+ 事实源 + 宪法 | 接入项目自己拥有与维护 |
| **案例层** | 参考 profile 与映射快照 | `examples/`，明确标注，**不被任何工具默认加载** |

### 新增

- **`schema/project-profile.schema.md`** — 通用层与项目层的唯一机器可读接口。定义 runtime / hasUI / ui.framework / roots（源码根与共享包）/ tests（发现 globs、exclude、E2E 目录与 runner）/ closure（proseHints、rules、namedSets、directives）/ tiers（L0–L5 命令）/ crossFeatureSpecs。
- **`scripts/install.mjs`** — `--host`（装到宿主）与 `--project`（vendor 工具与模板到项目、生成 profile 骨架）。`--dry-run` 只打印计划；覆盖前一律备份；重复执行幂等。
- **`scripts/upgrade.mjs`** — 读安装版本戳、报告版本迁移、同版本也核对文件漂移并指出本地修订、降级需 `--force`、输出逐文件回滚命令。
- **`scripts/lib/common.mjs`** — 共享的计划/备份/应用逻辑与 **`PROJECT_PROTECTED`** 保护清单。
- **`scripts/check-genericity.mjs`** — 通用性机械守卫（G1/G2）。扫描发布物中的项目专属 token；支持行内 `genericity-ok: <理由>` 豁免；跳过自身 token 表的自指误报。**退出码非 0 即不得发布。**
- **`docs/adoption.md`** — 新项目接入七步，含「核对 runner 真的会跑映射要求的文件」这一关键陷阱。
- **`docs/genericity-contract.md`** — G1–G5 契约、什么算项目专属、豁免机制、token 表扩展、发布前检查清单。
- **`docs/design-rationale.md`** — v3 设计依据与 12 条反模式（A1–A12），全部表述为可迁移原则。
- **`package.json`** — 版本、`type: module`、零依赖、`scripts` 与 `bin` 入口；`private: true` 防误发布。

### 通用化改造

- **`tools/check-test-closure.mjs`**：把硬编码的项目事实（prose 提示规则、命名集合、30+ 条 prose→文件解析规则、测试发现根、共享包名、E2E 目录、包管理命令）**全部外置到 profile**。工具只保留通用逻辑：glob、markdown §3 表格解析、reporter 形状识别（vitest / Playwright 两种通用格式）、闭包展开、sibling 匹配、漂移核对。
  新增 `--profile <path>`；缺 profile 时 **UNVERIFIED + exit 2，绝不回退到内置默认值**（G3）。
  映射快照改为**项目侧产物**（默认 `<root>/.sdd/test-closure-map.json`，`--map` 可覆盖），不再随包发布。
- **三份 agent 定义**：剥离具体运行时名、组件库名、共享包路径、架构约束工具名、案例编号与实测数字；改为引用 `profile.*` 与项目 `testing-standards.md`。保留全部操作性约束与 v3 规则语义。
- **9 份模板**：同样剥离；示例改占位符；具体技术栈名改为「项目迁移工具」「架构约束测试」等通用表述。
- **`tools/repo-audit.mjs`**：home 检测模式说明加 `genericity-ok` 标记（属通用 Windows 模式，非项目绑定）。
- **`tools/sync-tools.mjs`**：同步清单移除 `test-closure-map.json`（项目自生成），加入自身。

### 继承自 v3 流程 redesign 的实质变更

（这些是流程本身的改进，随包一并发布；设计依据见 `docs/design-rationale.md`）

- **执法方向**：产品闸由项目 CI 强制；文书机检降为咨询性 WARN。机检 FAIL 条件收窄到 8 个（状态文件缺失/损坏、事实源数据矛盾、fsck 错误、未记录接受的 PII×2、闭包缺失）。
- **`state-lint`**：删除 baseline 字符串匹配、行数轮换阈值、时间戳排序、表格列数、`updated_at` staleness、门禁时序、head 游标、`pushed_at`、risk_watch/decisions 计数。不再调用 git。
- **`doc-lint`**：修「已交付」判据死循环（活动特性只有 `phase=delivered` 才要求回写；`phase=gate3` 记预期项 WARN）；新增**产物形状校验**接管反造假职能。
- **`repo-audit`**：PII 判级不再依赖自报 visibility，须显式 `pii_residual` 接受记录；删与 state-lint 重复的检查；截图预算降 WARN；`current.json` 变可选。
- **`skill-audit` 退役**至 `tools/attic/`：会话取证不覆盖产品风险，且其取证对象（台账三列）已删除。
- **`effort-report`**：从既有日志时间戳 + git log 派生成本度量，**智能体不手工填写**。
- **agent 规则**：风险分级路由（快/标准/高风险车道）、指挥者不再重跑实现者已跑过的集合、几何/行为探针与设计维度写入审计本体、触及表面 MEDIUM 当批清、门② 独立复杂度判断（YAGNI 执法）、澄清去锚定、门③ ≤2KB 决策摘要、字符预算 + 日落机制。

### 安全边界（install / upgrade 共同保证，已实测）

**绝不写入**：项目 profile（已存在时）、`testing-standards.md`、`requirements.md`、`architecture.md`、`lessons.md`、`adr/`、`state/`、`features/`、`bugs/`、`specs/`、`.specify/`、`.qoder/`、产品代码。
覆盖发布物前一律备份到 `backups/<scope>-<时间戳>/` 并打印回滚命令。`--dry-run` 零写入。重复执行幂等。

### 已知限制

- `examples/` 中的参考 profile 面向一个 Electron + npm workspaces + Vitest + Playwright 栈的项目；其他栈需自行填写，工具不会猜。
- 闭包闸在 CI 中若尚未纳入集成/E2E，应暂设非阻断并写明解锁条件，否则会产生永久假红灯（见 `docs/adoption.md` 步骤 5）。
- 本包不修改 spec-kit 的脚本、模板与 skill；需要上游能力（如 implement 的批次参数）走 issue/PR。