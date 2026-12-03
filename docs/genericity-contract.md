# 通用性契约（G1–G5）

**核心命题**：这套流程适用于任意技术栈的项目。因此发布物里**不能有任何项目专属事实**——
否则换一个项目就要改通用层，而改通用层又会把上一个项目的事实带进来，最终退化成「为某个项目定制的工具」。

项目专属事实的唯一合法住所是**接入项目自己的**：
- `.sdd/project-profile.json`（机器可读：路径、包名、runner、命令、prose 解析规则）
- `.sdd/testing-standards.md`（人类可读：档位、时机、横切清单、闭包映射表）
- `.sdd/requirements.md` / `architecture.md` / `adr/`（业务与架构事实）
- `.specify/memory/constitution.md`（项目原则）

---

## 契约条款

| # | 条款 | 执法 |
|---|---|---|
| **G1** | 发布的 `tools/*.mjs` 不得含项目专属路径、包名、spec 文件名、框架名、命令 | `scripts/check-genericity.mjs` |
| **G2** | 发布的 `agents/*.md`、`templates/*.md`、`schema/*.md` 不得含项目专属事实；举例须用占位符 | 同上 |
| **G3** | 工具缺 profile 时必须显式 `UNVERIFIED` + exit 2，**不得回退到内置项目默认值** | 无 profile 实跑 |
| **G4** | install/upgrade **绝不覆盖**项目 authored 内容（profile / testing-standards / 事实源 / state / specs / .specify / 产品代码） | `scripts/lib/common.mjs` 的 `PROJECT_PROTECTED` + 实测 |
| **G5** | `examples/`、`docs/`、`CHANGELOG.md` 中的具体项目引用须明确标注为示例/案例，不算违反 G1/G2 | 扫描时排除这些路径 |

## 什么算「项目专属」

**算**（必须外置）：
- 目录布局：`apps/desktop`、`packages/shared`、`src/main/...`
- 包名：`@scope/shared`
- 测试/spec 文件名：`us1-shell-engine.spec.ts`、`neutral-ui.spec.ts`
- 框架与运行时：具体组件库名、具体桌面运行时名
- 命令：`npm run test:unit` 之类**假定某个包管理器/脚本名**的写法
- 案例编号与实测数字：`005 R3`、`2.76:1`、`34 提交 / 117 分钟`
- 本机绝对路径

**不算**（可以留在通用层）：
- 通用**报告格式**名：`vitest`（`testResults[].name`）、`playwright`（`suites[].specs[].file`）——这是数据形状，不是项目命令。工具按形状自动识别，不假定项目用哪个 runner。
- 通用**标准**名：WCAG AA、4.5:1、ISO8601
- 通用**概念**：L0–L5 档位语义、闭包、横切、探针、事实源、评审门
- 宿主能力名：Qoder MCP、`list_agents`、`design-review:*` skill —— 这是**智能体宿主**的能力，不是被开发项目的技术栈
- Windows home 检测模式字面量（PII 规则需要描述它）→ 加 `genericity-ok` 标记说明

## 豁免机制

确属合法提及但命中 token 时，在**同一行**加标记并附理由：

```markdown
> ...不写原始本机 home 前缀。<!-- genericity-ok: 指 home 检测模式字面量，非项目绑定 -->
```
```js
// genericity-ok: 以下为通用 Windows home 检测模式，非项目绑定
```

**豁免须给理由，不得空标。** 评审时逐条看理由是否成立。

## 扩展 token 表

发现新的泄漏类型时，把 token 加进 `scripts/check-genericity.mjs` 的 `DEFAULT_TOKENS`（或 `--tokens <json>` 外部覆盖）：

```json
[{ "token": "<新泄漏词>", "why": "<为什么它属项目专属>" }]
```

**只增不减**：token 表是累积的泄漏知识库。删 token 等于放弃对该类泄漏的检测。

守卫自身的 token 表必然包含这些词，属自指误报，脚本已跳过自己。

## 发布前检查清单

```bash
node scripts/check-genericity.mjs          # 必须 CLEAN（exit 0）
node scripts/install.mjs --host --host-dir <临时目录> --dry-run    # 无 SRC-MISSING
node scripts/install.mjs --project <临时项目> --dry-run            # 保护项正确
node tools/state-lint.mjs --help           # 各工具可运行
```

任何一项不过 → 不发布。

## 为什么用机械守卫而不是「注意保持通用」

因为「注意保持通用」是提示词约束，而提示词约束会被违反且无人发现。
本项目的历史教训正是：**同一根因复发三次，每次只加一条提示词规则，从未止住**；改成机械闸后才止住。
通用性同理——所以它必须是一个 exit code，不是一句叮嘱。