# 审计报告模板（spec-auditor converge + 终局验证）v3.0.0

> 路径：`.sdd/features/NNN/converge-report.md`（每轮 converge 更新或追加轮次段）；全量证据单独 `l3-evidence.md`；三机检结果单独 `process-audit.md`。
> 硬规则：本文件是唯一凭据；对话文本不算。门③复用条件：数字与原始输出一致、其后无产品/测试/构建变更。
> 记录本轮 `speckit_version`。
> **v3 变更**：新增探针数值与设计维度两节；三机检**只跑一次**（skill-audit 已退役）；**删除**「最终 state-only 提交后复跑 + state-lint 必须 0 WARN」与 waiver 计数沿用规则；触及表面的 MEDIUM 必须追加任务。

```
# converge 审计报告：<feature>

- 审计会话：sessionId <id>（轮次 R<n>，新开/接续：<依据>）
- 执行 HEAD：<sha>（开工时记录；结束时复核一致：是/否）
- 分支：<branch> ｜ speckit_version：<x.y.z>
- 任务范围：converge ｜ 终局全量 ｜ E2E 验收 ｜ 三机检 ｜ bug-test
- **本轮触发分类**：product / test-debt / bookkeeping（供 effort-report 统计返工构成）

## 1. converge 结果
- skill 真实执行：是（产物路径 / 降级说明）｜skill-runs 记录：第 N 行
- 终态：**Converged**（tasks.md 逐字节未变：是）｜**Tasks appended**（<count> 项）
- 行为复核摘要：<按 spec/plan/宪法逐域：已满足 / 未满足清单>

### 发现明细
| # | severity | 发现 | 证据（文件:行 / 命令输出 / 探针数值） | 追加任务 |
|---|---|---|---|---|
| 1 | CRITICAL/HIGH/MEDIUM | … | … | T0xx |

## 1b. 探针数值（R-VER-06，v3 必填）
> 独立 = 不同观测量。不以 builder 自测为独立证据。

### 几何探针（每个视觉项给数值 + 容差）
| 项 | 基准元素 | 实测 | 容差 | 判定 |
|---|---|---|---|---|
| <卡片外宽> | card ↔ wrap（**不是 hint ↔ wrap**） | <px> | ≤1px | PASS/FAIL |
| <居中偏移> | hint ↔ card | <px> | 0 | PASS/FAIL |

### 行为探针（断言最终可观察状态，非中间成功信号）
| 需求 | 探针 | 实测 | 判定 |
|---|---|---|---|
| <引擎更新> | 运行中版本 vs activeVersion | <2.4.3 vs 2.4.8> | PASS/FAIL |
| <连通性测试> | 对非法版本/非预期服务是否拒绝 | <结果> | PASS/FAIL |
| <中断/重连> | 最终 UI 状态与快照一致性 | <结果> | PASS/FAIL |

## 1c. 设计维度（R-VER-07，v3 必填；可为 0 项但须显式记「已审」）
- 耦合 / 重复实现 / 死代码 / 过度抽象：<无 / 发现 + 文件行号>
- 宪法 VIII（YAGNI）：新增复杂度是否有更简单替代 <对照 lead 门② 的独立判断>
- 宪法中关于上游绑定/薄业务层的条款：是否重复实现上游或框架已有能力 <无 / 发现>

## 2. 终局全量回归（l3-evidence.md 摘要）
- 命令：<cmd> ｜ 开始/结束：<ts> ｜ HEAD：<sha>
- 结果：<passed>/<total>（原始输出见 l3-evidence.md）
- flake 复跑：<无 / 现象 + 次数 + 结论>
- 资源清理：<容器/卷/临时文件 已清理：是>

## 3. E2E 验收（acceptance/ 摘要）
- L5a 套件：<journeys passed>/<total> ｜ 耗时 <t>
- L5b 智能体验收：检查点 <n> 个 ｜ 截图 <n> 张 ｜ 矩阵覆盖 FR <n>/<n>、SC <n>/<n>（空行：0）
- UX 评审：CRITICAL <n> / HIGH <n> / MEDIUM <n> / LOW <n>（详见 ux-review.md）
- 阻断判定：CRITICAL/HIGH 存在 → 阻断门③：是/否
- **触及表面的 MEDIUM（R-GAT-11）**：<n> 项 → 已追加任务 <T0xx…>（**不得进 backlog**）
- 未触及表面的 MEDIUM（可延后）：<n> 项，owner + 期限
- E2E 副作用核对：全套 L5 是否意外改写历史特性受跟踪证据 <无 / 清单与处置>

## 4. 证据路径
- .sdd/features/NNN/acceptance/acceptance-matrix.md
- .sdd/features/NNN/acceptance/ux-review.md
- .sdd/features/NNN/acceptance/screenshots/*.png（n 张）
- .sdd/features/NNN/l3-evidence.md
- .sdd/features/NNN/process-audit.md（三机检，标注执行 HEAD/阶段）

## 5. 自检
- 未修改产品/测试/事实源/spec/plan：是 ｜ 未手改 spec-kit 脚本/模板/skill：是
- 未执行修复：是
- 结论均区分实测/推断：是 ｜ 未夸大：是（partial/blocked 均标注）
- **三机检结论**：state-lint <PASS/FAIL> ｜ doc-lint <PASS/FAIL> ｜ repo-audit <PASS/FAIL>
  （只有 fsck corruption、可见性/远端 URL 声明与实测不符、未记录接受的 PII 为阻断；其余 WARN 咨询性。**未代填 `pii_residual`**：是）
- **final block：E2E→L3→L4/L5（同一 HEAD）；验收证据可在 L3 前/后，L3 后仅 `.sdd/` docs-only：是/否**
- **本轮之后不再提交产品/测试/构建文件：是**（交付后纯 `.sdd` 状态提交不触发机检复跑）
```