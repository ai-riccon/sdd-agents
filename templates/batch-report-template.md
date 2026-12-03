# 批次报告模板（spec-builder → spec-lead）v3.0.0

> 路径：`.sdd/state/batches/<feature>/<feature>-builder-B<n>.md`（每条派发批次一份；提交入库）
> 硬规则：报告先落盘、后返回消息；返回消息只含 ≤10 行摘要 + 本文件路径。摘要不是证据，本文件是证据。
> **PII**：引用本机路径/SKILL.md/临时目录时用 `~` 或相对路径，不写用户名/home/真实邮箱；引用 home 检测模式用 `<home>`/转义，不写原始本机 home 前缀。<!-- genericity-ok: 指 home 检测模式字面量 -->
> **表格**：报告内 `|` 写 `\|` 或改用 `/`。（v3 删除 skill-runs 的 6/8 列约束——三列取证已取消。）
> **v3 变更**：删除 `dispatch_path`/`skill_invoked`/`通道` 三列取证；新增闭包机械核验与 UI a11y 自检两节。

```
# 批次报告：<feature> / builder / B<n>

- 批次幂等号：<feature>-B<n>-<简报哈希前8位>
- 执行会话：sessionId <id>（新开/接续：<依据>）
- 分支：<branch> ｜ 起始 HEAD：<sha> ｜ 结束 HEAD：<sha>
- 本批任务子集：T0xx, T0xy, …（与 tasks.md 勾选一一对应：是/否）
- [X] 跳过语义确认：是（本批外任务未触碰：是）

## 变更与提交
- commit 哈希：<sha(s)>
- 变更文件清单：
  - <path>（新增/修改/删除）
- 变更统计：+N/-M，文件 K 个

## 验证（档位必须标注）
- 档位：定向（选择集：<列出测试类/文件>）｜全量
- L1：命令 <cmd> → <passed>/<total>
- L2：命令 <cmd> → <passed>/<total>（选择集来源：闭包脚本 / 简报指定 / 补选依据：…）
- L4（如适用）：<无头加载/启动探针> → <结果>
- 新增测试明细：<文件:用例数>
- flake 复跑：<无 / 现象 + 复跑次数 + 结论>
- 残留清理：<容器/卷/临时文件已清理：是/否（说明）>

## 闭包机械核验（R-TST-02，v3 必填）
- 命令：node scripts/sdd/check-test-closure.mjs --root <项目> --base <批起始HEAD> --reporter <真实报告JSON>
- 必跑集：<脚本输出的测试文件/E2E spec 清单>
- 实际执行集：<reporter 中真实执行的文件>
- **缺失项：<无 / 清单>**（非空即本批未完成，须补跑或说明并经 lead 裁决）
- 跨特性旧 spec（如命中全局壳/主题/路由/主页/设置入口）：<已跑清单，来自脚本输出而非自报>
- 映射漂移（--check-map）：<无 / 说明>

## UI 批次 a11y 自检（R-TST-08，v3；非 UI 批次记 N/A + 理由）
- 覆盖表面：<本批改动涉及的全部路由/模态/状态清单>
- 对比度实测：<元素/前景/背景/比值>（须达 WCAG AA：正文 4.5:1、大字号 3:1）
- 组件库预设色覆盖：<profile.ui.framework 的预设色板是否纳入扫描>
- 可访问性：<焦点可见/标签/键盘路径/aria>
- **夹具覆盖缺口：<无 / 说明 + 已上报 lead>**（现有夹具覆盖面不足时不得静默跳过；扩容属产品变更）

## skill 执行证据（v3 简化）
- 执行的 skill：speckit-implement / speckit-bug-fix
- 产物路径：<spec/plan/tasks 勾选/代码/测试的实际落盘路径>
- skill-runs 记录：.sdd/state/skill-runs/<feature>.md 第 N 行（时间/角色/skill/参数摘要/结果/产物路径）
- 降级（如有）：<宿主故障原文 + SKILL.md 路径；无故障不得降级>
- hook 检查：hooks no-op / 已执行 <hook>

## 问题与风险
- 未决问题：<无 / 列表>
- 规格疑点：<无 / 描述 + 文件行号>
- 风险：<无 / 描述>

## 边界自检
- 事实源（.sdd）未修改：是 ｜ spec.md 未修改：是 ｜ plan.md 未修改：是 ｜ assessment.md 未修改：是/不适用 ｜ constitution 未修改：是
- **spec-kit 未手改**（`.specify/scripts`、`.specify/templates`、`.qoder/skills/speckit-*`）：是
- 本批外任务未触碰：是
- 发现他人在工作区的未提交改动：<无 / 说明（未代提交）>

## 上下文状态
- 是否紧张/曾被压缩：否 / 是（说明）
- 若是：建议 lead 下一批新开会话并交接（R-SES-04；state-lint 会提示核对轮换）
```