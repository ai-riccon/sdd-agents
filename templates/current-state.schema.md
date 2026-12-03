# 状态双文件与回收规范（current-state.schema v2.0 / 规则 v3.0.0）

> 用途：项目编排状态的双文件规范。**当前态唯一、日志只追加、视图按特性回收**；续跑只读 current.json。
> 维护人：spec-lead（R-STA-04），不得委派。
> **机检（v3）**：`state-lint.mjs` / `doc-lint.mjs` / `repo-audit.mjs` 由 **auditor 在门③材料阶段跑一次**。
> **工具目录解析**：优先项目内 `.sdd/tools/`（入库、可移植、CI 可调用）；项目未内置时用 `~/.qoder-cn/sdd-rules/rules/tools/`。两处副本用 `sync-tools.mjs --check` 机械核对漂移，禁止手工双写。
> **删除**：「每次派发前跑 state-lint」、「最终 state-only 提交后以最终 HEAD 复跑四机检」、「state-lint 必须 0 WARN」、`skill-audit`（已退役至 `tools/attic/`）。
> 产品闸是 **CI**（push/PR 跑 typecheck/lint/unit/build），不是本目录脚本。

## 文件布局

```
.sdd/state/
├── current.json               # 唯一当前态（spec-lead 维护）
├── state-log.md               # 只追加事件归档（过长时按需摘要归档，无硬性行数阈值）
├── state-log-archive.md       # 归档层（按需合并为摘要，原文件另存不删）
├── skill-runs/
│   ├── <feature>.md           # 该特性的 skill 执行台账（6 列，见下）
│   └── <feature>-archive<n>.md# 按需归档（顶部留指针）
├── batches/
│   └── <feature>/             # 每特性独立；门③后整体移入 archive/
└── archive/
    └── <feature>/             # 门③通过后的批次报告归档（git 保留）
```

> **v3 删除 `waivers/`**：skill-audit 退役后无需结构化豁免。checklist 豁免与宪法豁免仍记入 `decisions`（须用户书面批准）。

## current.json 结构（示例）

```json
{
  "schema": 2,
  "updated_at": "2026-12-01T10:00:00+08:00",
  "active": {
    "kind": "feature",
    "id": "NNN-feature-slug",
    "feature_dir": "specs/NNN-feature-slug",
    "branch": "NNN-feature-slug",
    "phase": "implement",
    "lane": "standard",
    "gate": "门②已通过",
    "next": "派发 builder 批次 B2（任务 T012–T018）"
  },
  "head": "abc1234",
  "speckit_version": "1.4.7",
  "baseline": { "tier": "L1+L2", "passed": 120, "total": 120, "at": "2026-12-01T09:00:00+08:00", "head": "abc0001", "source": "<真实命令输出路径>" },
  "gate3": { "approved_at": "2026-12-01T15:00:00+08:00", "approved_by": "user" },
  "delivery": { "merged_at": "2026-12-01T15:02:00+08:00", "merge_commit": "abc1234" },
  "remote": {
    "name": "origin", "url": "https://github.com/<org>/<repo>.git", "visibility": "private",
    "pushed_at": "2026-12-01T15:05:00+08:00", "push_authorized_by": "user",
    "pii_residual": {
      "acknowledged_by": "user",
      "acknowledged_at": "2026-12-01T15:00:00+08:00",
      "plan_before_public": "公开前脱敏受跟踪文本并改写 author email 历史"
    }
  },
  "evidence": { "screenshot_width_exceptions": [
    { "feature": "NNN-...", "max_width": 1920, "reason": "SC-xxx 四栏证据", "approved_by": "user", "approved_at": "2026-12-01T15:00:00+08:00" }
  ] },
  "sessions": [
    { "role": "builder", "sessionId": "sess-xxx", "ref": null, "feature": "NNN-...", "phase": "implement", "batches": 1, "status": "idle", "last_batch": "B1" }
  ],
  "decisions": [
    { "date": "2026-12-01", "gate": "门②", "type": "waiver|routing|tradeoff|standing|user", "text": "checklist CX-003 豁免：原因…" }
  ],
  "risk_watch": [ "converge 必查：本特性含数据迁移/schema 变更" ]
}
```

字段说明：

| 字段 | 含义 | 更新时机 |
|---|---|---|
| active | 当前特性/bug、阶段、门状态、下一步（**`next` 必须是可执行动作：角色+动作+依据**） | 每步完成、门通过、派发/核验/审计回收后立即更新 |
| active.lane | **v3 新增**：`fast`｜`standard`｜`high-risk`（R-GAT-10 风险分级路由结果 + 判定依据） | 开工路由判定时 |
| head | 最近核验的 HEAD；L3/L5 执行 HEAD 放 `baseline.head`。**v3：不再机检 head 与 HEAD 的 ancestry/state-only 后代**（该检查曾造成递归非终止循环） | 核验后 |
| speckit_version | 当前 spec-kit 版本（`.specify/integration.json`）；官方升级后更新 | 开工/官方升级后 |
| baseline | 最近基线档位与分子/分母。**v3：须附 `source` 指向真实命令输出**；数字权威是 CI，不是自报标签 | 首批前、全量后 |
| gate3 | `approved_at`、`approved_by` | 门③批准时 |
| delivery | `merged_at`、`merge_commit` | 合并后 |
| remote | `name`/`url`/`visibility`/`pushed_at`/`push_authorized_by` | push/可见性变更时 |
| **remote.pii_residual** | **v3 新增**：私有仓库 PII/真实邮箱的**显式残余接受**（`acknowledged_by`/`acknowledged_at`/`plan_before_public`）。缺失时 repo-audit 判 **FAIL**，不再靠 `visibility=private` 自动降级。**属用户裁决，agent 不得代填。** | 用户裁决时 |
| evidence | `screenshot_width_exceptions[]`；超 1280 例外（v3 预算为 WARN 咨询性） | 验收/门③ |
| sessions | 会话台账（R-SES-01） | 派发/核验/终止时 |
| decisions | 用户裁决与豁免。**v3：不再要求「非 standing=0」**——该检查曾导致所有一次性记录被标 `standing`，字段语义被玩坏。按真实性质填 type，门③后旧条目移入 state-log | 裁决产生时 |
| risk_watch | converge 必查项与残余风险。**v3：无条数上限机检**；建议只留未解决项 | 批次核验后 |

## effort 段（v3 新增，R-STA-06）

**由 `effort-report.mjs` 从既有 `state-log.md` 时间戳 + `git log` 派生，智能体不得手工填写。**
门③材料阶段运行一次，输出作为门③附录（不写入 current.json 亦可，以脚本输出为准）。

派生项：`phases[]`（plan-pipeline / implement / audit-gate-delivery 起止与分钟）、`commits`（product/spec/state_only/other 分类计数；分类来自 `profile.effort`，缺失时为 unclassified）、`merge_payload`（产品行占比）、`converge`（轮次 + 每轮触发分类 product/test-debt/bookkeeping）、`gate_blocks[]`（阻断原因分类）、`artifacts`（文档数/字节/截图数）、`machine_checks`（运行次数 + md5 重复跑）。
`human_interventions` 无法从既有记录派生时输出 `null`，**不得编造**。

> 设计约束：度量本身不得变成新的文书工作。若发现需要智能体手填才能度量，说明度量设计错了。

## 回收规则（R-STA-05）

1. **skill-runs**：特性启动由 lead 建 `skill-runs/<feature>.md`；执行角色追加行。**v3：无 ≤120 行硬阈值与机检阻断**；过长时按需把最旧半段移入 `<feature>-archive<n>.md` 并留指针。
2. **batches**：builder 写 `batches/<feature>/`；门③通过后由 lead 整体移入 `archive/<feature>/`（git 保留）。
3. **decisions**：门③后旧条目移入 state-log 一行摘要，current.json 只留当前特性与常设指令。
4. **state-log**：**v3：无 >150 行硬阈值**；过长时按需生成摘要段移入 archive，原文件另存不删。
5. 回收由 lead 执行；执行角色只追加自己的台账，不移动历史文件。

## state-log.md 格式（只追加）

```
## <YYYY-MM-DD HH:MM> <event> — <一句话>
- 证据：<路径/命令/计数>
- 下一步：<动作>
```

事件类型：gate-pass、batch-dispatch、batch-verify、converge-round、decision、incident、mcp-degraded、rule-change、rotation。

> **标题时间戳是 `effort-report.mjs` 的派生输入**，请保持真实时间（不要写未来时间）。v3 不再机检排序，但乱序会让度量失真。

## skill-runs/<feature>.md 格式（v3：6 列）

```
| <ts> | <role> | <skill> | <args 摘要> | <结果> | <产物路径> |
```

- **v3 删除 `dispatch_path`、`skill_invoked`、`通道` 三列**。理由：是否点了 Skill 工具与交付质量无关；产物存在且形状正确才是证据（由 `doc-lint` 产物形状校验机检）。会话取证历史上自身误配制造返工。
- 无产物 = 未执行（R-SKL-01）。降级须附宿主故障原文，记在「结果」列。
- args/结果内的 `|` 写成 `\|` 或改用 `/`。每行建议 ≤200 字符，超出以产物路径指向详情。
- 追加时不插入历史段。

## state-lint 机检（v3）

运行：`node .sdd/tools/state-lint.mjs [--root <project>]`。**纯文件系统检查，不再调用 git。**

**FAIL（阻断，仅 2 类）**：
1. `current.json` 或 `state-log.md` 缺失（续跑机制真的坏掉）
2. `current.json` 解析失败

**WARN（咨询性，不阻断）**：
- `skill-runs/`、`batches/`、`archive/` 目录缺失
- `active.next` 缺失/为空；`updated_at` 缺失
- `phase=delivered` 时交付证据集缺失（converge-report / l3-evidence / acceptance-matrix）
- gate3/delivered 阶段 constitution / testing-standards / requirements 残留「待批/待批准」
- 最近批次报告「上下文状态=是」→ 提示核对会话轮换（R-SES-04）

**v3 已删除的检查**（不覆盖产品风险，且历史上制造返工）：
`baseline` 的 `/L3|L4|L5/` 字符串匹配（→ CI 真实执行覆盖）、行数轮换阈值、标题/行时间排序、6/8 列与未转义 `|`、`updated_at` staleness、gate3/merge/push 时序与 ±5m 容差、`head` ancestry 与 state-only 后代、`pushed_at` vs upstream、`risk_watch` ≤20/40、非 standing `decisions`=0。

## doc-lint 机检（v3）

- **FAIL 仅 2 类**：FR/SC/NFR 状态枚举非法；已交付但来源=待拆分。
- 其余（引用一致性、编号占用、产物形状）**全部 WARN**。
- **「已交付」判据（v3 修死循环）**：活动特性只有 `phase=delivered` 才要求 FR/SC 回写；`phase=gate3` 记「预期项，不阻断」WARN。**回写是门③批准后 lead 的职责，auditor 不代写、不因此初判 FAIL、不再需要复跑改签。**
- **产物形状校验**（接管 skill-audit 反造假职能）：spec 有非空 Clarifications、plan 有 Constitution Check、tasks 有可勾选任务、converge-report 有二值终态 + HEAD sha。

## repo-audit（v3，唯一保留阻断的机检）

运行：`node .sdd/tools/repo-audit.mjs --root <project>`。`current.json` 可选（缺失时仍跑 fsck/PII/邮箱）。

- **FAIL**：`git fsck --full` 的 corruption 类错误（dangling 对象只记 WARN）；声明与实测不符；PII/真实邮箱**未记录残余接受**。
- **PII 判级不再依赖自报 visibility**：仅**实测私有**且 `remote.pii_residual` 完整记录才降 WARN；实测 public 或可见性未知（404/探测失败按公开 fail-safe）一律 FAIL。
- 保留假阳性修复：Windows home 检测模式字面量不算 PII，只匹配真实用户段。输出自动掩码 home/邮箱。<!-- genericity-ok: 指通用检测模式 -->
- **已删除**：门禁时序、merge 时间容差、delivered 证据集（与 state-lint 重复）。**截图预算降为 WARN**。移除 `--strict`。
- agent 默认不 push；用户明确要求时记录 `push_authorized_by` 与 `pushed_at`。

## PII

- 报告/证据引用 home 模式用 `<home>`/转义，不写原始本机 home 前缀；真实路径须脱敏。<!-- genericity-ok: 指通用检测模式 -->
- 范围：截图、真实邮箱、用户名、home 路径、提交元数据、远端可见性。
- **v3：计数不再要求「从最终 HEAD raw 生成 + 标注阶段」的多轮更正工序**——机检只跑一次，输出即最终结论。

## 维护规则（R-STA-01..06）

1. current.json 是唯一当前态；过期信息删除而非保留（旧内容进 state-log）。
2. 续跑只读 current.json + 磁盘产物；与磁盘矛盾以磁盘为准并立即纠正。
3. 每步三件事：核验产物落盘 → 从磁盘推导下一步 → 复述并写回。
4. skill-runs/batches 由执行角色写、lead 核验；current.json/state-log/回收由 lead 执行。
5. **v3：删除「每次派发前查行数触线即轮换」的容量自检**——无硬阈值，按需回收即可。
6. **批准状态回写**：门通过时同步更新 constitution 批准日期、testing-standards/requirements 变更记录的「待批→通过（日期）」。
7. **终局回写**：L3/L4/L5 完成后更新 `baseline`（含 `source`）与 `updated_at`。
8. **度量（R-STA-06）**：门③材料阶段跑 `effort-report.mjs`；**不得手工填写 effort 字段**。