# E2E 验收矩阵模板（spec-auditor）v3.0.0

> 路径：`.sdd/features/NNN/acceptance/acceptance-matrix.md`（入库提交）
> 硬规则：spec 中**全部 FR 与 SC 必须各至少一行**；UI 类走浏览器真实操作 + 截图，非 UI 类走命令证据；**空行 = 未完成**；BLOCKED 必须写明原因与风险。
> **PII**：截图与文本证据不得含 home 路径/用户名/真实邮箱；引用的工作空间用临时目录（如 `D:\<acceptance-tmp>`）。**v3：公开仓库 + PII = FAIL；私有/未知仓库 + PII 须 `current.json.remote.pii_residual` 显式记录接受（acknowledged_by/at + plan_before_public）才降 WARN，否则 FAIL**——不再靠自报 visibility 自动降级。该记录属用户裁决，agent 不得代填。
> **截图宽度**：默认 ≤1280；1920×1080 四栏证据仅当 spec SC 明确要求且用户书面批准（每特性最多 1 张），并写入 `current.json.evidence.screenshot_width_exceptions`；其余 ≤1280。**v3：预算为 WARN 咨询性。**
> **PII 模式**：引用 home 检测模式用 `<home>`/转义写法，不写原始本机 home 前缀；repo-audit 只把真实路径算 PII。<!-- genericity-ok: 指 home 检测模式字面量 -->

```
# 验收矩阵：<feature>
- 执行 HEAD：<sha> ｜ 环境：<真实栈描述 / 启动命令> ｜ 日期：<date>
- 执行人：spec-auditor（sessionId <id>）

| ID | 来源 | 类型 | 操作步骤（真实用户动作） | 期望结果 | 证据 | 判定 |
|---|---|---|---|---|---|---|
| FR-001 | spec | UI | 打开 /xxx → 点击「新建」→ 输入「示例」→ 提交 | 列表出现新条目，提示成功 | screenshots/FR-001-1.png, FR-001-2.png | PASS |
| FR-002 | spec | API | curl POST /api/xxx（body…） | 201 + body 字段齐全 | cmd-output/FR-002.txt | PASS |
| SC-001 | spec | UI | 全流程：A→B→C | 3 步内完成且数据一致 | screenshots/SC-001-1..3.png | FAIL（见 converge 发现 #2） |
| … | … | … | … | … | … | BLOCKED（原因：环境依赖 X 不可用；风险：…） |

## 汇总
- FR 覆盖：<n>/<n>（空行数必须为 0）｜SC 覆盖：<n>/<n>
- PASS / FAIL / BLOCKED：<n>/<n>/<n>
- 截图：<n> 张（screenshots/）
- 备注：失败项已按 converge 流程追加任务：T0xx…
```

## 截图命名规范

`<ID>-<步骤序号>.png`（例：`FR-001-2.png`）；同一步骤重跑保留历史：`<ID>-<步骤>-r<轮次>.png`。截图必须能看出判定所依据的界面状态（必要时附局部放大图）。**统一放在 `acceptance/screenshots/`；L5a 套件原始输出放 `acceptance/suite-output/` 或在套件配置用 `scale:'css'`（宽度 ≤1280px），不得散落在 acceptance 根目录。**

## 体积与预算（R-E2E-08）

单图宽度 ≤1280px、PNG 优化；整页与关键局部各一张即可，避免冗余重复截图。**每特性预算：截图 ≤100 张且 ≤20MB**；**v3：超限为 WARN（咨询性），在报告说明理由即可，不再 FAIL 阻断门③**。trace/playwright-report 等临时产物永不入库。

> **v3 提醒**：全套 L5 会重写既有受跟踪证据文件。运行前记录受影响文件清单，运行后核对，只提交本特性证据，不得把历史特性证据的意外改写混入提交。

## 无 UI 项目

UI 类行改为命令级证据并标注 N/A 理由；UX 评审整体 N/A（记录原因）。**不得借此豁免 FR/SC 覆盖**——每个 FR/SC 仍须有检查点。

## 验收口径拆分（跨进程类验收）

浏览器刷新持久化 = E2E；关库重开 = 集成测试；进程重启手演 = 门③人工验收演示（记录命令与截图）。**不要在 E2E 中试图重启由 webServer 管理的进程**（实战教训：重启放 E2E 不可行，需按此拆分）。
