# sdd-agents 修订历史

本文件是**发布包**的修订历史。agent 本体只保留当前版本号一行，历史在此查阅。
具体项目的实施记录与评审证据不随包发布（含项目数据与本机路径）；可迁移的原则见 `docs/design-rationale.md`。

---

## v3.1.2 — C12 实测链收紧与发布物去案例化

**驱动**：v3.1.1 独立评审（静态 + 动态 55 项）。修复旧布局迁移覆盖新工具、可见性探测仍受自报 URL/404 影响、闭包闸可零 required 假绿、effort-report 硬编码项目布局，以及门禁口径与发布物案例残留。

### 修复（P1）

- **install/upgrade 迁移顺序**（`scripts/lib/common.mjs`、`install.mjs`、`upgrade.mjs`）：旧布局 `scripts/sdd/` **先迁移再 apply**；迁移只搬清单内工具与映射快照，**目标已存在时不覆盖**（保留较新者、旧文件备份并报告），项目自有脚本保留原处。动态复现的「首跑后 `.sdd/tools/` 是 LEGACY 旧内容」不再出现。
- **repo-audit 可见性实测**：探测目标只取 `git remote get-url origin`（自报 `remote.url` 仅作声明；指向不同仓库 → `repo.remote_url_mismatch` FAIL）；API 200 时 `private` 必须为布尔，否则 unverified；**404 不再落 private**，按 fail-safe 公开判（私有仓库的残余接受需真实 200/private 才能生效）；`git grep` 失败（非「无匹配」）→ UNVERIFIED；`git fsck` 只有 corruption 类 FAIL，dangling → WARN；PII 文本扫描从裸用户名子串收紧为真实 home 路径（Windows/macOS/Linux）。报告标题同步 v3.1.2；Markdown 证据列也做 home/邮箱掩码。
- **check-test-closure v2.1.0**：骨架占位符 profile（`<...>`/`_TODO`）→ UNVERIFIED exit 2；required/closure 单元格的 backtick 显式路径参与解析；**required 为空 + reporter → UNVERIFIED（exit 2）**，不再 PASS；映射快照按 `source_md5`/`profile.source_md5` 校验新鲜度，过期 → FAIL 并提示 `--gen-map`；reporter 中全部 skipped/pending/todo 的文件不计 executed；`--check-map` 遇不可解析快照 exit 1（不再 TypeError/假 0）。
- **effort-report v1.1.0**：删除硬编码 `apps/`/`packages/`/`scripts/` 与 TS/CSS 扩展名分类；提交/触发/merge 分类改读 **`profile.effort`**（productPaths / testPaths / processPaths）。该节缺失 → `unclassified`/null + WARN，**绝不回退内置布局**（C2/G3）。

### 文档与口径（P2）

- README / docs/adoption ：「文书机检一律 WARN」改为「真实风险项 FAIL、其余 WARN」；阻断口径以 `agents/spec-auditor.md` 为准，并补 `repo.visibility_mismatch` / `repo.remote_url_mismatch` 两项（均已实测 FAIL）。README 契约描述修正为 C1–C12；scripts 清单补 `check-contracts.mjs` / `lib/common.mjs`；npm project 脚本需 `-- <项目根>`。
- spec-lead R-GAT-09 / acceptance-matrix 模板 / current-state.schema / spec-auditor：未知可见性口径统一为「仅实测私有可降 WARN；公开或未知（404/探测失败）一律 FAIL」。
- docs/adoption：sync 命令改为从发布源运行（或 `--package`），CI 示例补 `fetch-depth: 0` + base fetch；特殊条目更正为 `@dynamic:sibling-tests` 等真实实现；profile 增加可选 `effort` 节说明。
- 发布物去案例化：移除项目特性名/实测数字/宪法条款号/L-IDs/具体栈示例；check-genericity token 表新增 15 项案例 token（`007-github-delivery-v2`、`434`、`宪法 IX`、`L026`/`L27` 等）。

### C9：删除/收窄的检查与替代覆盖

- **PII 裸用户名子串扫描 → 删除**：CI 用户名（runner/actions）会把 `profile.tests.e2e.runner` 等文本判成 PII，假阳性使闸门失效。替代覆盖：真实 home 路径（Windows/macOS/Linux）+ 真实邮箱扫描；无路径上下文的裸用户名不再算 PII，由 R-SEC-02 规则与评审兜底。
- **fsck「任何输出即 FAIL」→ 收窄为 corruption**：替代覆盖：error/fatal/missing/broken/corrupt 仍 FAIL；dangling 记 WARN（非损坏）。理由：amend/rebase/删分支的正常残留会让门③假红。
- **迁移所有旧文件 → 收窄为工具清单**：替代覆盖：清单外文件保留原处并逐项报告（不再搬走项目自有脚本）；映射快照仍按「目标存在不覆盖」处理。
- **effort 旧分类（内置目录/扩展名）→ 删除**：替代覆盖：`profile.effort` 精确 glob；缺失时输出 unclassified/null 且 WARN，错分类不再可能被当成事实。

### 实测（本仓库，Node v24.21.0，2026-12-03）

- `npm run check` exit 0：check-contracts 0 违反 / 11 通过；check-genericity 23 文件 / 0 泄漏。
- 字符预算：lead 16996/17000、builder 6923/7000、auditor 9483/9500、AGENTS.md 5257/9000。
- 负向：临时副本注入项目专属词 → genericity exit 1；追加 5000 字符 → contracts exit 1。
- 闭包金标准：假 reporter 漏必跑 → FAIL exit 1；完整 reporter → PASS exit 0；截断 JSON → UNABLE exit 2；骨架 profile（仅改 runtime）→ UNVERIFIED exit 2；空 required + reporter → UNVERIFIED exit 2；全 skipped → FAIL；过期快照 → FAIL；坏快照 `--check-map` → FAIL exit 1。
- install/upgrade 临时目录：旧布局首跑目标哈希=发布物；目标已存在不覆盖（KEPT-NEWER）；清单外脚本保留；dry-run 零写盘且备份路径标注「dry-run，尚未创建」；降级拒绝不迁移；二次运行幂等。
- repo-audit：dangling → WARN（exit 0）；真实邮箱、`C:\Users\<u>\`、`/home/<u>/`、`/Users/<u>/` 命中 FAIL；`renderer/home/__tests__` 与 `runner` 文本不误报；URL 不一致 FAIL；404 → unverified 按公开；损坏 index → `repo.pii_grep` UNVERIFIED + fsck FAIL。
- sync-tools：IN-SYNC 0 漂移；篡改 → DRIFT exit 1；同目录 → UNVERIFIED exit 2；`--package` 可核对。

### 已知限制（DECLARED）

- reporter 仍只内建 Vitest/Jest `testResults[]` 与 Playwright `suites[]` 两种形状；JUnit XML / Cypress 原生格式需先转换（本版不承诺）。
- Windows `cmd.exe`（GBK 代码页）中文/符号显示未实测（沿用 v3.1.1 动态报告的 UNVERIFIED）。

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