# 新项目接入指南

目标：让任意技术栈的项目用上这套流程，且**通用层不需要为该项目改一行代码**。

---

## 步骤 0：前置

- Node 20+
- Qoder Desktop，已安装 spec-kit CLI 与 `speckit-*` 技能
- 项目已完成 spec-kit 初始化（`specify init --ai qodercli`），存在 `.specify/`
- 项目已有可运行的测试与构建命令（没有就先建立，否则产品闸无从强制）

## 步骤 1：安装

```bash
# 宿主（一次即可，多项目共用）
node scripts/install.mjs --host

# 项目
node scripts/install.mjs --project <项目根>
```

重启宿主，`list_agents` 确认 `spec-lead` / `spec-builder` / `spec-auditor` 均 `enabled/ready`。

## 步骤 2：填写 `.sdd/project-profile.json`

安装只生成**骨架**（含 `_TODO`）。按 `.sdd/templates/project-profile.schema.md` 填写。必填项：

| 字段 | 填什么 | 怎么确定 |
|---|---|---|
| `runtime` | electron / web / server / cli / library / mixed | 项目实际形态 |
| `hasUI` | 是否有用户界面 | 无 UI 时 E2E 与 UX 评审记 N/A，但 FR/SC 命令级证据不豁免 |
| `ui.framework` | 组件库名 | a11y 扫描须覆盖其**预设色板**（常见漏扫面） |
| `roots.source` | 源码根 globs | 测试发现与 sibling 匹配用 |
| `roots.shared` | 共享包名与路径 | 变更时触发广义引用闭包；无共享包填 `[]` |
| `tests.discover` / `exclude` | 测试文件 globs | **必须与真实 runner 的 include/exclude 一致**，见步骤 4 的陷阱 |
| `tests.e2e` | spec 目录 / 文件名模式 / runner | `@all-e2e` 展开源 |
| `closure.rules` | prose → 真实测试文件 的解析规则 | 见步骤 3 |
| `tiers` | L0–L5 各档命令 | 与 `testing-standards.md` §0 保持一致 |
| `effort`（可选） | `productPaths` / `testPaths` / `processPaths` | `effort-report` 的分类输入；缺失时分类记 unclassified，不猜 |

**未填完或仍是骨架占位符（`<...>` / `_TODO`）时，`check-test-closure` 会拒绝判定（exit 2），不会猜测。** 这是有意的。

## 步骤 3：建立 `.sdd/testing-standards.md`

以 `.sdd/templates/testing-standards-template.md` 为起点，填写：

- **§0 档位定义**：L0 静态 / L1 单元全量 / L2 集成定向 / L3 全量回归 / L4 构建与运行时加载 / L5 E2E。命令按项目栈替换，**三时刻不变式不可变**（批次 = L1 全量 + L2 闭包定向；终局 = L3 一次 + E2E 一次）。
- **§1 时机矩阵**：谁在什么时候跑哪一档。
- **§2 横切变更清单**：命中即加宽闭包。按项目实际填（数据迁移、安全配置、错误契约、依赖构建、架构约束、共享基座、跨模块接口、全局 UI 壳…）。
- **§3 闭包映射表**：`变更路径/模式 | 必选测试 | 闭包追加`。**这是闭包闸的人类权威源。**

### §3 的 prose 单元格如何被机器解析

表格里可以写人类语言（如「IPC 契约全集」「基座自检」「全部引用该包的测试」）。工具靠 `profile.closure.rules` 把这些 prose 解析成真实文件：

```jsonc
{ "id": "ipc-full", "match": "IPC 契约全集", "out": ["<真实测试文件 glob>"] }
```

- 未匹配的 prose 会记 `unresolved` WARN，**不静默丢弃**。
- 特殊条目（写在 `rules[].out`）：`@all-e2e`（展开为 `tests.e2e` 下全部 spec）、`@dynamic:sibling-tests`（变更文件同目录测试目录）、`@shared-importers`、`@set:<namedSet>`。
- 必选/闭包单元格里的 backtick 显式路径也会被解析（不只在 pattern 列）。
- 生成映射快照：`node .sdd/tools/check-test-closure.mjs --root . --gen-map`
- 快照新鲜度：正常判定会比对 markdown/profile 的 md5，过期即 FAIL（提示 `--gen-map`）；`--check-map` 为只读诊断（drift → WARN）。

## 步骤 4：核对 runner 真的会跑这些文件（**关键陷阱**）

> 实战缺陷类型：测试文件存在、`testing-standards.md` 也要求跑，但**没有任何 runner 执行它**——
> 单元 runner 的 `exclude` 排除了该目录、集成 runner 的 `include` 不含它、E2E runner 的文件名模式又不匹配。
> 结果：闭包闸对该变更面**永久 FAIL**，而没人知道为什么。

建立 §3 映射后，逐条核对：

```bash
# 例：确认某测试文件真的会被某个 runner 收集
npx vitest list --config <config>            # 或项目等价命令
npx playwright test --list --config <config>
```

映射里要求的每个文件，都必须能在至少一个 runner 的收集结果里找到。**找不到就先修 runner 配置，别改映射去迁就。**

## 步骤 5：开启项目 CI（产品闸的真正来源）

这是**最重要的一步**。机检脚本只在真实风险项上阻断（状态文件缺失/损坏、状态枚举非法、闭包缺失、fsck corruption、可见性/URL 声明不符、未记录接受的 PII），其余为咨询性；真正强制产品正确的是 CI。

最小可用配置（按项目栈替换命令；`--base` 需要完整历史与 base 分支引用，故 `fetch-depth: 0` + 显式 fetch）：

```yaml
on:
  push: { branches: [main] }
  pull_request:
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: git fetch origin ${{ github.base_ref }}:refs/remotes/origin/${{ github.base_ref }}
        if: github.event_name == 'pull_request'
      - run: npm ci
      - run: <L0 静态检查命令>
      - run: <L1 单元全量命令，产出 JSON reporter>
      - run: <L4 构建命令>
      # 闭包闸：比对必跑集与真实执行集
      - name: Test closure check
        if: github.event_name == 'pull_request'
        run: node .sdd/tools/check-test-closure.mjs --base origin/${{ github.base_ref }} --reporter <unit json>
```

**注意**：若 CI 尚未纳入集成/E2E，必跑集中的那些文件必然缺失 → 该步骤应暂设 `continue-on-error: true` 并在注释写明解锁条件，否则每个 PR 都会假红灯。
**但缺失项若包含单元测试文件，那是真实缺陷**，这一半判定力立即有效。

需要真实运行时/二进制的档位（如桌面 E2E、依赖外部服务的集成测试），先把版本与校验值钉进入库清单，再在 CI 里获取——**不要猜校验值，也不要跳过校验**。

## 步骤 6：建立事实源与宪法

用 `spec-lead` 开一个新会话，提出需求。它会按启动检测引导补齐：

- `.sdd/requirements.md`（全局 FR/SC/NFR，唯一事实源）
- `.sdd/architecture.md` + `.sdd/adr/`
- `.specify/memory/constitution.md`（以 `templates/constitution-template.md` 为起点，按项目事实具体化）
- `.sdd/state/`（current.json + state-log）

**spec-kit 的脚本、模板、skill 一律不手改**；需要上游能力走 issue/PR。

## 步骤 7：日常运行

- 新需求 / bug → 找 `spec-lead`，自然语言描述。
- 中断后说「继续」→ 它读 `.sdd/state/current.json` 的 `next` 恢复，不重做不跳跃。
- 门①/门②/门③ 由你裁决；机检门禁由 lead/auditor 自动执行。
- 门③材料是 **≤2KB 决策摘要 + 按需展开的附录**，不需要通读几十 KB。

## 升级与漂移

```bash
node scripts/upgrade.mjs --host --project <项目根> --dry-run
node scripts/upgrade.mjs --host --project <项目根>
```

项目内工具副本与发布源的一致性（**从发布源/宿主侧运行**；从项目副本运行会因源=目标而 UNVERIFIED）：

```bash
node <发布源>/tools/sync-tools.mjs --project <项目根> --check
# 或从项目副本运行并显式指定发布源：
node .sdd/tools/sync-tools.mjs --project . --package <发布源>/tools --check
```

**禁止手工双写。** 项目侧若有修订，在发布源侧用 `--from project` 回收，再走正常发布。

## 常见问题

| 现象 | 原因 | 处置 |
|---|---|---|
| `check-test-closure` exit 2 UNVERIFIED | 缺 profile 或必填字段未填 | 按 schema 补齐；工具不会猜 |
| 闭包闸对某变更面永久 FAIL | 映射要求的文件没有 runner 执行 | 步骤 4：修 runner 配置 |
| `repo-audit` FAIL on PII | 真实邮箱/home 路径未记录残余接受，或仓库实际公开/可见性未知 | 脱敏；**仅实测私有**时可由**用户**在 `current.json.remote.pii_residual` 记录接受与公开前处置计划（404/探测失败按公开，不接受降级） |
| 升级后 agent 行为没变 | 宿主未重启 | 重启宿主 |
| 发布前 `check-genericity` LEAK | 发布物里泄漏了项目事实 | 移入项目 profile；确属合法提及加 `genericity-ok: <理由>` |