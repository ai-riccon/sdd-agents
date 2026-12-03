# project-profile 契约（v1）

> **这是通用层与项目层的唯一机器可读接口。**
> 位置：接入项目的 `.sdd/project-profile.json`（入库，由项目自己拥有与维护）。
> 通用层（sdd-agents 发布的 agents / tools / templates）**不得包含任何项目专属事实**——
> 路径、包名、spec 文件名、框架名、命令、案例编号一律从本文件读取。

## 1. 为什么需要它

`testing-standards.md` 已经是项目专属事实的**人类可读**载体（档位命令、横切清单、闭包映射表）。
但工具还需要**机器可读**的事实才能不硬编码：测试文件如何发现、共享包叫什么、E2E spec 在哪个目录、
prose 单元格（如「IPC 契约全集」「基座自检」）如何解析成真实文件。

没有本文件时，工具只能猜或硬编码 —— 那正是 v3 评审批评的「通用工具里藏着项目绑定」。

## 2. 字段规范

```jsonc
{
  "schema": 1,                          // 必填，契约版本
  "name": "my-project",                 // 必填，项目名（仅用于输出标识）
  "runtime": "<electron|web|server|cli|library|mixed>",  // 必填
  "hasUI": true,                        // 必填：false 时 E2E 套件与 UX 评审记 N/A，但 FR/SC 命令级证据不豁免

  "ui": {                               // hasUI=true 时必填
    "framework": "<组件库名>",           // a11y/对比度扫描须覆盖其预设色
    "surfaceNotes": "<表面清单说明>"      // 可选：供 a11y 自检覆盖面判定
  },

  "roots": {
    "source": ["<源码根 glob>"],          // 必填：测试发现与 sibling 匹配用
    "shared": [                          // 可选：共享包；变更时触发广义引用闭包
      { "name": "<包名>", "path": "<共享包源码路径>" }
    ]
  },

  "tests": {
    "discover": [                        // 必填：全部测试文件 globs（构成 universe）
      "<测试文件 glob>"
    ],
    "exclude": ["**/node_modules/**"],   // 必填
    "e2e": {                             // hasUI 或有 E2E 时必填
      "dir": "<E2E spec 目录>",           // @all-e2e 展开源
      "glob": "<spec 文件名模式>",
      "runner": "<playwright|cypress|other>"  // 决定 reporter 形状预期
    }
  },

  "closure": {
    "proseHints": [                      // 可选：从 §3 表格 prose 单元格提取变更路径 globs
      { "match": "<prose 正则>", "patterns": ["<路径 glob>"], "note": "<说明>" }
    ],
    "rules": [                           // 必填（可为空数组）：prose → 真实测试文件 的解析规则
      { "id": "<规则 id>", "match": "<prose 正则>", "out": ["<真实测试文件 glob>"] }
      // out 可含特殊条目：@set:<namedSet> | @all-e2e | @shared-importers | @dynamic:sibling-tests | @directive:<文本>
    ],
    "namedSets": {                       // 可选：被 rules 引用的命名集合，避免重复
      "<集合名>": ["<文件>"]
    },
    "directives": {                      // 可选：目前唯一被消费的键是 all-e2e
      "all-e2e": "tests.e2e.dir + tests.e2e.glob"
    }
  },

  "tiers": {                             // 必填：档位命令（与 testing-standards.md §0 一致）
    "L0": { "command": "<静态检查命令>" },
    "L1": { "command": "<单元全量命令>", "reporter": "vitest", "reporterPath": "<unit json 路径>" },
    "L2": { "command": "<集成定向命令>", "reporter": "vitest" },
    "L3": { "command": "<全量回归命令>" },
    "L4": { "command": "<构建命令>" },
    "L5": { "command": "<E2E 命令>", "reporter": "playwright", "reporterPath": "<e2e json 路径>" }
  },

  "effort": {                            // 可选：effort-report 的路径分类输入（缺失即 unclassified，不猜）
    "productPaths": ["<产品源码 glob>"],  // 该节存在时必填
    "testPaths": ["<测试文件 glob>"],     // 可选：converge 触发分类的 test-debt locus
    "processPaths": ["<过程记录 glob>"]   // 可选：bookkeeping locus
  },

  "crossFeatureSpecs": [                 // 可选：项目声明的跨特性定向 spec 清单（用途见 §4）
    "<旧特性 spec 文件>"
  ]
}
```

> 上面全部是占位符。**填好的真实示例见 `examples/` 下的参考 profile**。<!-- genericity-ok: G5 案例引用 -->
> `reporter` 取值 `vitest` / `playwright` 指**通用报告格式**（`testResults[].name` / `suites[].specs[].file`），不绑定项目运行器。

## 3. 硬约束（通用性契约）

| # | 约束 | 机械校验 |
|---|---|---|
| G1 | 发布的 `tools/*.mjs` 中**不得出现**任何项目专属路径、包名、spec 文件名、框架名、命令 | `scripts/check-genericity.mjs` 扫描 |
| G2 | 发布的 `agents/*.md` 与 `templates/*.md` 中不得出现项目专属事实；举例须用占位符或明确标注为示例 | 同上 |
| G3 | 工具缺少 profile 时**必须显式报错或降级为 UNVERIFIED**，不得回退到内置的项目默认值 | 无 profile 跑一次，检查输出 |
| G4 | profile 由项目拥有；install/upgrade **绝不覆盖**已存在的 profile 与 `testing-standards.md` 等 authored 文件 | upgrade 实测 |
| G5 | `examples/` 与 `docs/` 中的具体项目引用须明确标注为示例/案例，不算违反 G1/G2 | 扫描时排除这两个目录 |

## 4. 工具如何消费

- `check-test-closure.mjs`：读 profile 的 `roots` / `tests` / `closure`；
  读项目 `testing-standards.md` §3 表格；用 `closure.rules` + `proseHints` 解析 prose 单元格；
  用 `tests.discover` 构建 universe；用 `tests.e2e` 展开 `@all-e2e`；用 `roots.shared` 做引用闭包。
  **生成的映射快照仍写 `test-closure-map.json`，但其中不得含工具内置的项目事实。**
  - **`crossFeatureSpecs` 的实际用途**：① **陈旧声明校验**——声明的 spec 若已不在测试树中，报 WARN（防止清单腐烂）；② 输出元数据。
    **它不会被注入 `required` 集合**：必跑集的唯一来源是 §3 映射表经 `closure.rules` 解析的结果。
    要让全局壳变更真的强制跑某些旧 spec，**必须在 §3 建立对应映射行**（并用 `closure.rules` 把 prose 解析到这些文件），而不是只填 `crossFeatureSpecs`。
  - **`tiers` 的实际用途**：字段校验 + 输出标识。闭包判定本身不需要命令（它比对的是 reporter 里实际执行的文件）。
- `effort-report.mjs`：读 `tiers` 仅用于输出标识；提交/触发/merge 的产品归属读取 `effort.productPaths/testPaths/processPaths`。**`effort` 缺失即输出 `unclassified`/null 并 WARN，不回退内置目录布局或扩展名猜测**（C2）。
- `state-lint` / `doc-lint` / `repo-audit`：本身已通用（只读 `.sdd/` 与 git），无需 profile。
- agents：命令与路径一律表述为「按 `.sdd/project-profile.json` 的 `tiers` / `tests.e2e`」，不写死。

## 5. 缺失与降级

| 情形 | 行为 |
|---|---|
| 无 profile | `check-test-closure` 输出 `UNVERIFIED — 缺 .sdd/project-profile.json`，exit 2；**不得猜测** |
| profile 缺必填字段 | 列出缺失字段，exit 2 |
| `closure.rules` 为空 | 只解析 backtick 中的显式路径（pattern 列与 required/closure 单元格均解析）；prose 单元格记 `unresolved` WARN，不静默丢弃 |
| `hasUI=false` | E2E 相关必跑集为空；FR/SC 命令级证据仍要求 |
| `effort` 缺失 | `effort-report` 的 product/test/merge 分类记 `unclassified`/null + WARN；不猜测项目布局 |
| profile 仍是骨架占位符（`<...>`/`_TODO`） | 同上视为缺必填字段，exit 2 |

## 6. 参考实现

`examples/riccon-studio.profile.json` 是一个**已填好的真实项目示例**。 <!-- genericity-ok: 指向 examples/ 的案例引用，符合 G5 -->
它只作为示例存在，**不被任何工具默认加载**。接入新项目时复制它并按自己的事实改写。