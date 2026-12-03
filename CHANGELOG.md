# sdd-agents 修订历史

本文件是**发布包**的修订历史。agent 本体只保留当前版本号一行，历史在此查阅。
具体项目的实施记录与评审证据不随包发布（含项目数据与本机路径）；可迁移的原则见 `docs/design-rationale.md`。

---

## v3.1.1 — 可见性改为实测（真实事故驱动）

**事故**：某接入项目的 `current.json.remote.visibility` 声明 `private`，远端实际为 **public**（匿名访问仓库页与 API 均 HTTP 200）。
基于「私有」前提给出的 PII 残余接受记录，使真实个人邮箱（345/369 提交）与 18–25 个含 home 路径的证据文件被降级为 WARN 放行，**实际已公开暴露**。

**根因**：v3.0.0 只修了一半——要求了显式接受记录，却仍让**可见性本身**来自自报字段。这正是本项目 `docs/design-rationale.md` A1「靠自报而非实测」的同一反模式，出现在自己的工具里。

**修复**（`tools/repo-audit.mjs`）：
- 匿名探测 GitHub API 判定**实际**可见性：200 → 按 `private` 字段判定；404 → 私有或不存在；失败 → UNVERIFIED。
- **声明与实测不符 → FAIL**（`repo.visibility_mismatch`），自报声明不得作为判级依据。
- **探测失败按公开处理（fail-safe）**，绝不因探测失败放宽判级。
- 残余接受记录**只在实测为私有时**才降级；公开仓库一律 FAIL（接受记录的前提是私有，公开即触发 `plan_before_public` 的处置义务）。
- `--visibility` 语义收窄为「声明值」，仅参与不符校验，不再决定判级。

**实测**：私有仓库测得 private；故意声明 public → `visibility_mismatch` FAIL exit 1；对事故仓库独立探测确认 `private=false`。双守卫 PASS。

**教训写入契约**：凡是能实测的事实，不得以自报字段作为门禁依据——可见性、测试是否真跑、文件是否真被执行，同理。

---

## v3.1.0 — 团队产出物统一归 `.sdd/`

**布局变更（接入路径改变，故升次版本）**：项目侧工具从 `<项目>/scripts/sdd/` 迁到 **`<项目>/.sdd/tools/`**。
理由：该智能体团队的**全部产出物**都应在 `.sdd/` 下，工具不应例外散落在项目 `scripts/`。

- `scripts/lib/common.mjs`：`projectItems` 目标改为 `.sdd/tools/`；新增 `migrateLegacyTools()`——
  install/upgrade **自动迁移**旧布局：逐文件先备份再搬运，只 pruning 空目录（`scripts/` 本身若有项目其他脚本则保留不动）。
  **边界处理**：旧目录里的 `test-closure-map.json` 搬到规范位置 `.sdd/test-closure-map.json`（不留在 tools/ 成游离副本）；
  若规范位置已有快照，**只备份旧副本、不覆盖项目现行快照**。
- `tools/sync-tools.mjs`：项目侧路径同步改为 `.sdd/tools/`。
- 三份 agent、`templates/{batch-report,current-state.schema}`、`docs/adoption.md`、`README.md`、install/upgrade 提示语：路径引用全部更新。
- `scripts/check-contracts.mjs`：新增 `layout.projectTools` 判定——工具必须装到 `.sdd/tools/`，回到 `scripts/sdd/` 即 FAIL。

**实测**：旧布局 scratch 项目迁移 → 6 工具落 `.sdd/tools/`、map 落 `.sdd/test-closure-map.json`、旧目录移除、项目 authored 内容（testing-standards）逐字保住；
规范位置已有快照时不被覆盖；双守卫 PASS（contracts 0 违反 / 11 通过，genericity CLEAN 23 文件）。

**接入者须做**：升级后把删除与新增一起提交（`git mv` 可保留历史），并**更新 CI 中的工具路径**。

### 产出物归属边界（明确）

| 位置 | 内容 | 归属 |
|---|---|---|
| `.sdd/` | 事实源、ADR、lessons、testing-standards、state、features、bugs 证据、templates、project-profile、映射快照、**tools** | **本团队全部产出物** |
| `specs/NNN/`、`.specify/` | spec/plan/tasks/checklists、bugs assessment、constitution、spec-kit 脚本与模板 | **spec-kit 自有位置**，受「不改 spec-kit」硬约束，不迁移 |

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

### 维护契约与结构守卫（AGENTS.md）

- **`AGENTS.md`** — 约束「如何改进这套流程」的治理文件，与发布物 `agents/spec-*.md`（约束「如何用这套流程做交付」）明确区分。内容：
  - **北极星**：把时间与 token、人工注意力聚焦在交付质量/交付效率/降低返工率；任何提案须回答 5 个可判定问题（降低哪类返工、由什么机械手段保证、收益如何度量、删什么抵消新增、不做的最坏后果）。
  - **优先级**：产品侧强制力 > 检测左移 > 机械化既有规则 > 削减文书 > 措辞优化。
  - **明确禁止新增的低收效工作**：手填台账/度量、重跑同一命令冒充独立、时间戳与 head 对齐类文书机检、同一机检多轮复跑多份存档、为过检扭曲字段语义、派生文档复述、只「跑通了」的新闸验收。
  - **硬契约 C1–C10**：唯一权威源 / 通用性 G1–G5 / spec-kit 不可改 / 项目 authored 不可覆盖 / 日落机制 / 字符预算 / 独立=不同观测量 / 度量必须派生 / 每删检查须写替代覆盖 / 新闸用历史缺陷做金标准。
  - **禁止复活的反模式 A1–A12**、维护工作流、**必须用户裁决的事项**（PII 残余接受、豁免、push/合并/历史重写、删历史证据、抬预算或放宽契约、接入项目的产品变更）。
  - **诚实义务**：区分实测与推断、报告偏差、**发现自己先前陈述不准确必须显式纠正**、不编造校验值/路径/URL、不伪造用户裁决、子代理自述不是证据。
  - **本文件自身约束**：≤9,000 字符；新增约束优先机械化；每条须可判定；只增不减是缺陷。
- **`scripts/check-contracts.mjs`** — 把上述可机械判定的部分变成 exit code：字符预算（含 AGENTS.md 自身）、发布物齐全（含模板 9 份与参考 profile）、`PROJECT_PROTECTED` 关键项完整、宿主安装不得再写冗余副本、package 与三份 agent 版本一致。
  **负向测试实测**：人为制造超预算 / 缺发布物 / 保护清单缺项 / 版本不一致 → 四类全部 FAIL、exit 1（证明非空转）。
- `package.json`：`npm run check` 改为串联双守卫；新增 `check:contracts` / `check:genericity` 与对应 bin。
- `README.md`：新增 AGENTS.md 指引与「维护约定：唯一权威源」；发布前检查改为双守卫。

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