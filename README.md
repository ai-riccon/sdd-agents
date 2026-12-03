# sdd-agents

**通用规格驱动开发（SDD）智能体团队与流程。** 三角色职责分离 + 分层测试 + 独立行为审计 + 机械化门禁。
**不绑定技术栈**：项目专属事实全部由接入项目自己的 `.sdd/project-profile.json` 与 `.sdd/testing-standards.md` 承载。

版本见 `package.json`；修订历史见 `CHANGELOG.md`。

---

## 它解决什么问题

让 AI 智能体做交付时，把时间与 token 花在**交付质量、交付效率、降低返工率**上，而不是花在自证文书上。

三条设计转向（v3）：

1. **强制力在产品侧，不在文书侧。** 产品闸是项目 CI（push/PR 自动跑静态检查/单元/构建）与 auditor 的独立行为审计。文书机检中**真实风险项**（状态文件缺失/损坏、状态枚举非法、闭包缺失、fsck corruption、可见性/远端 URL 声明与实测不符、未记录接受的 PII）为 FAIL，其余为咨询性 WARN；阻断口径见 `agents/spec-auditor.md`。
2. **检测左移到批次。** 闭包覆盖由脚本比对**真实测试报告**核验；UI 的 a11y/对比度自检在实现批次内做，不留到终局。
3. **规则有日落机制。** 凡被脚本/CI/测试机械化替代的规则，必须删除其规则文本；文书类规则占比不得上升。

**独立 = 不同观测量**（行为探针、几何探针、真实版本比对），不是把同一命令再跑一遍。

## 三角色

| 角色 | 职责 | 绝不做 |
|---|---|---|
| `spec-lead` | 澄清需求、维护事实源、风险分级路由、编排门禁、委派、核验、状态与度量 | 不实现、不跑 converge/终局全量/E2E、**不重跑 builder 已跑过的集合** |
| `spec-builder` | 按批实现、单元全量 + 闭包定向、闭包机械核验、UI a11y 自检、批次报告落盘 | 不审计自己、不改事实源与规格、不手改 spec-kit |
| `spec-auditor` | converge 行为审计（含几何/行为探针 + 设计维度）、终局全量一次、E2E 验收、三机检一次、bug 独立验证 | 不写产品代码、不改测试使其变绿、不代填用户裁决 |

## 包内容

```
AGENTS.md        **维护本项目的契约与优化方向**（改这个仓库前先读它）
agents/          三份角色定义（通用，不含项目事实）
tools/           机检与度量脚本（零依赖 Node ESM）
  state-lint.mjs          状态可恢复性（纯文件检查）
  doc-lint.mjs            事实源一致性 + 产物形状校验
  repo-audit.mjs          仓库实质安全：fsck / PII / 真实邮箱
  check-test-closure.mjs  闭包映射机械化 + 比对真实 reporter 输出
  effort-report.mjs       从既有记录派生成本度量（不需手填）
  sync-tools.mjs          副本同步与漂移核对
  attic/                  退役件（保留可追溯，不参与运行）
templates/       9 份生成种子（复制到项目 .sdd/templates/）
schema/          project-profile 契约（通用层与项目层的唯一机器可读接口）
examples/        已填好的参考 profile 与映射快照（**不被任何工具默认加载**）
scripts/         install.mjs / upgrade.mjs / check-contracts.mjs / check-genericity.mjs / lib/common.mjs
docs/            接入指南、通用性契约、设计依据
```

## 快速开始

### 1) 安装到宿主（Qoder Desktop）

```bash
node scripts/install.mjs --host
# 预览不写盘： --dry-run
# 自定义宿主目录： --host-dir <dir>（默认 ~/.qoder-cn）
```

写入 `<host>/agents/`（宿主加载的角色定义）、`<host>/sdd-rules/rules/tools/`（agent 的工具回落路径）、`<host>/sdd-rules/CHANGELOG.md`（版本头引用）。
**templates / schema / docs 不装到宿主**——它们由 `--project` 直接写入目标项目，宿主留副本只会制造漂移面。
**重启宿主**后用 `list_agents` 确认三个角色 `enabled/ready`。

### 2) 接入一个项目

```bash
node scripts/install.mjs --project <项目根>
```

生成：
- `<项目>/.sdd/tools/` — 工具入库（CI 才能调用；干净 clone 即可跑）
- `<项目>/.sdd/templates/` — 模板种子 + profile 契约
- `<项目>/.sdd/project-profile.json` — **骨架，仅当不存在时创建**

然后按 `docs/adoption.md` 填写 profile 与 testing-standards，并开启项目 CI。

### 3) 升级

```bash
node scripts/upgrade.mjs --host --project <项目根> --dry-run   # 先看计划
node scripts/upgrade.mjs --host --project <项目根>             # 执行（自动备份）
```

同版本也会核对文件漂移并指出本地修订；降级需 `--force`；输出含回滚命令。
`npm run install:project -- <项目根>`、`npm run upgrade:project -- <项目根>`、`npm run tools:check -- --project <项目根>` 用 npm 时须以 `--` 追加参数；不带目标直接运行会 exit 2。

### 4) 发布前双守卫（必跑，两者均须 exit 0）

```bash
npm run check          # = check-contracts + check-genericity
```

- `scripts/check-contracts.mjs` — 结构契约：字符预算、发布物齐全、项目 authored 保护清单、宿主安装精简、版本一致
- `scripts/check-genericity.mjs` — 通用性 G1/G2：发布物零项目专属事实

**任一非 0 即不得发布。** 维护本项目前请先读 **`AGENTS.md`**（优化方向、硬契约 C1–C12、禁止复活的反模式、必须用户裁决的事项）。

## 维护约定：唯一权威源

**本项目目录是这套流程的唯一权威源。** 所有修订在此进行、在此提交、在此发布。

| 位置 | 性质 | 可否手工编辑 |
|---|---|---|
| **本项目**（发布源） | 权威源，git 版本控制 | ✅ 唯一编辑入口 |
| `<host>/agents/`、`<host>/sdd-rules/rules/tools/`、`<host>/sdd-rules/CHANGELOG.md` | **安装产物**，由 `install.mjs --host` 生成 | ❌ 会被下次安装覆盖 |
| `<项目>/.sdd/tools/`、`<项目>/.sdd/templates/` | **安装产物**，由 `install.mjs --project` 生成 | ❌ 同上 |
| `<项目>/.sdd/project-profile.json`、`testing-standards.md`、事实源、`state/` | **项目 authored 内容** | ✅ 项目自己维护，install/upgrade 永不覆盖 |
| `<项目>/specs/NNN/`、`.specify/` | **spec-kit 自有位置** | 受「不改 spec-kit」约束，不迁移、不覆盖 |

**产出物归属**：该智能体团队的**全部产出物都在 `.sdd/` 下**——事实源、ADR、lessons、testing-standards、state、features/bugs 证据、templates、project-profile、映射快照、以及 `.sdd/tools/` 里的机检与度量脚本。唯一例外是 spec-kit 自己写入的 `specs/NNN/` 与 `.specify/`（改它们需修改 spec-kit，属硬红线）。

规矩：
- 改流程 → 改本项目 → `check-genericity` 通过 → 提交 → `install`/`upgrade` 分发。**禁止手工双写安装副本。**
- 项目侧若临时修订了工具，**在本项目（发布源）侧**运行 `node tools/sync-tools.mjs --project <项目根> --from project` 回收，再走正常发布，不要让修订只活在某个项目里。
- 安装副本与发布源的一致性用 `node tools/sync-tools.mjs --project <项目根> --check`（同样在发布源侧运行；从项目副本运行时须加 `--package <发布源 tools>`，否则源=目标会 UNVERIFIED）机械核对。
- 具体项目的评审/实施记录属**项目证据**，不放本项目（见 `docs/genericity-contract.md` G5）。

## 安全边界（install / upgrade 共同保证）

**绝不写入**项目 authored 内容：
`.sdd/project-profile.json`（已存在时）、`.sdd/testing-standards.md`、`requirements.md`、`architecture.md`、`lessons.md`、`adr/`、`state/`、`features/`、`bugs/`、`specs/`、`.specify/`、`.qoder/`、产品代码。

覆盖任何发布物前**一律备份**到 `backups/<scope>-<时间戳>/`，并打印逐文件回滚命令。`--dry-run` 不写任何文件。重复执行幂等。

## 依赖

- Node 20+（脚本零第三方依赖）
- Qoder Desktop（用户级 agents/skills）+ builtin MCP 独立会话（委派主路径）
- spec-kit CLI 与 `speckit-*` 技能（**本项目不修改它们**；需要上游能力走 issue/PR）
- 项目自己的测试运行器与 CI（产品闸的真正来源）
- 可选：Playwright / chrome-devtools MCP（浏览器面调试与验收）、context7、codegraph

## 明确不做

- 不绑定任何技术栈、框架、运行时或目录布局
- 不修改 spec-kit 的脚本、模板与 skill
- 不替用户做裁决（PII 残余接受、豁免、合并、push 一律须用户明确批准）
- 不用「再执行一遍同一命令」冒充独立验证
- 不新增需要智能体手工填写的台账字段（度量一律从既有记录派生）

## 文档

- **`AGENTS.md`** — 维护本项目的优化方向、硬契约 C1–C12、反模式清单、用户裁决边界、诚实义务
- `docs/adoption.md` — 新项目接入步骤（含 profile 填写与 CI 接线）
- `docs/genericity-contract.md` — G1–G5 通用性契约与守卫扩展方式
- `docs/design-rationale.md` — v3 设计依据与反模式清单
- `schema/project-profile.schema.md` — 适配层契约
- `CHANGELOG.md` — 修订历史