#!/usr/bin/env node
/**
 * check-contracts.mjs — 结构契约守卫（v1.0.0，无第三方依赖）
 *
 * 执法 AGENTS.md 中**可机械判定**的契约：
 *   C4  项目 authored 内容保护清单完整（install/upgrade 不得覆盖）
 *   C6  agent 字符预算（lead ≤17000 / builder ≤7000 / auditor ≤9500）
 *   §7  AGENTS.md 自身 ≤9000 字符
 *   结构 发布物齐全（agents/tools/templates/schema/scripts/docs/入口文档）
 *   版本 package.json 与三份 agent 版本头一致
 *
 * 通用性 G1/G2 由 check-genericity.mjs 执法，两者都须 exit 0 才可发布。
 *
 * 用法：node scripts/check-contracts.mjs [--root <仓库根>] [--json]
 * 退出码：0 = 全部通过；1 = 有违反；2 = 路径错误。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node scripts/check-contracts.mjs [--root <仓库根>] [--json]');
    process.exit(0);
  }
}
const root = path.resolve(args.root || path.join(HERE, '..'));
if (!fs.existsSync(root)) { console.log(`CHECK-CONTRACTS ERROR — 根不存在：${root}`); process.exit(2); }

const results = [];
const add = (level, id, msg) => results.push({ level, id, msg });
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const chars = (p) => { const t = read(p); return t === null ? null : [...t].length; };

// ---------- C6 + §7：字符预算 ----------
const BUDGETS = [
  ['agents/spec-lead.md', 17000, 'C6 lead'],
  ['agents/spec-builder.md', 7000, 'C6 builder'],
  ['agents/spec-auditor.md', 9500, 'C6 auditor'],
  ['AGENTS.md', 9000, '§7 AGENTS.md 自身'],
];
for (const [rel, limit, label] of BUDGETS) {
  const n = chars(path.join(root, rel));
  if (n === null) { add('FAIL', `budget.missing.${rel}`, `${label}：文件缺失 ${rel}`); continue; }
  if (n > limit) add('FAIL', `budget.${rel}`, `${label}：${n} 字符 > 上限 ${limit}（超 ${n - limit}）。先整理，禁止压进超长单行或抬预算绕过`);
  else add('PASS', `budget.${rel}`, `${label}：${n}/${limit}`);
}

// ---------- 结构：发布物齐全 ----------
const REQUIRED = [
  'AGENTS.md', 'README.md', 'CHANGELOG.md', 'package.json', '.gitignore',
  'agents/spec-lead.md', 'agents/spec-builder.md', 'agents/spec-auditor.md',
  'tools/state-lint.mjs', 'tools/doc-lint.mjs', 'tools/repo-audit.mjs',
  'tools/check-test-closure.mjs', 'tools/effort-report.mjs', 'tools/sync-tools.mjs',
  'schema/project-profile.schema.md',
  'scripts/install.mjs', 'scripts/upgrade.mjs', 'scripts/check-genericity.mjs',
  'scripts/check-contracts.mjs', 'scripts/lib/common.mjs',
  'docs/adoption.md', 'docs/genericity-contract.md', 'docs/design-rationale.md',
];
for (const rel of REQUIRED) {
  if (!fs.existsSync(path.join(root, rel))) add('FAIL', `structure.${rel}`, `缺发布物：${rel}`);
}
const templates = fs.existsSync(path.join(root, 'templates'))
  ? fs.readdirSync(path.join(root, 'templates')).filter((f) => f.endsWith('.md')) : [];
if (templates.length !== 9) add('FAIL', 'structure.templates', `模板种子应 9 份，实际 ${templates.length}`);
else add('PASS', 'structure.templates', '模板种子 9 份');

const examples = fs.existsSync(path.join(root, 'examples'))
  ? fs.readdirSync(path.join(root, 'examples')).filter((f) => f.endsWith('.profile.json')) : [];
if (!examples.length) add('FAIL', 'structure.examples', 'examples/ 缺参考 profile（接入者需要可复制的样例）');

// ---------- C4：保护清单 ----------
const common = read(path.join(root, 'scripts/lib/common.mjs'));
if (common === null) add('FAIL', 'C4.common', '缺 scripts/lib/common.mjs');
else {
  const MUST_PROTECT = [
    '.sdd/project-profile.json', '.sdd/testing-standards.md', '.sdd/requirements.md',
    '.sdd/architecture.md', '.sdd/lessons.md', '.sdd/state/', 'specs/', '.specify/',
  ];
  const block = (common.match(/PROJECT_PROTECTED\s*=\s*\[([\s\S]*?)\]/) || [])[1] || '';
  const missing = MUST_PROTECT.filter((p) => !block.includes(p));
  if (missing.length) add('FAIL', 'C4.protected', `保护清单缺项（install/upgrade 可能覆盖项目 authored 内容）：${missing.join(', ')}`);
  else add('PASS', 'C4.protected', `保护清单完整（${MUST_PROTECT.length} 项关键路径）`);
  // 宿主安装不得再写冗余副本（清理后不应被下次安装重建）
  if (/push\(`templates\/\$\{f\}`, path\.join\('sdd-rules'/.test(common) || /'sdd-rules', 'schema'/.test(common) || /'sdd-rules', 'docs'/.test(common)) {
    add('FAIL', 'C1.hostSlim', 'hostItems 仍在向宿主写 templates/schema/docs 冗余副本（制造漂移面）');
  } else add('PASS', 'C1.hostSlim', '宿主安装只写 agents/tools/CHANGELOG');
  // 团队产出物统一归 .sdd：项目侧工具必须在 .sdd/tools/，不得回到 scripts/sdd/
  if (/path\.join\('scripts', 'sdd'/.test(common) && !/LEGACY_TOOLS_REL/.test(common)) {
    add('FAIL', 'layout.projectTools', 'projectItems 仍把工具装到 scripts/sdd/（应统一到 .sdd/tools/）');
  } else if (!/path\.join\('\.sdd', 'tools'/.test(common)) {
    add('FAIL', 'layout.projectTools', 'projectItems 未把工具装到 .sdd/tools/');
  } else add('PASS', 'layout.projectTools', '项目侧工具统一在 .sdd/tools/');
}

// ---------- 版本一致 ----------
const pkg = read(path.join(root, 'package.json'));
let pkgVer = null;
try { pkgVer = JSON.parse(pkg).version; } catch { /* below */ }
if (!pkgVer) add('FAIL', 'version.pkg', 'package.json 缺失或无 version');
else {
  for (const f of ['spec-lead', 'spec-builder', 'spec-auditor']) {
    const t = read(path.join(root, 'agents', `${f}.md`)) || '';
    const m = t.match(/规则版本：v([0-9]+\.[0-9]+\.[0-9]+)/);
    if (!m) add('FAIL', `version.${f}`, `${f} 版本头缺失或格式不符`);
    else if (m[1] !== pkgVer) add('FAIL', `version.${f}`, `${f} 版本 v${m[1]} 与 package.json ${pkgVer} 不一致`);
    else add('PASS', `version.${f}`, `${f} v${m[1]} 一致`);
  }
}

// ---------- 输出 ----------
const fails = results.filter((r) => r.level === 'FAIL');
const passes = results.filter((r) => r.level === 'PASS');
if (args.json) {
  console.log(JSON.stringify({ root, status: fails.length ? 'FAIL' : 'PASS', fail: fails.length, pass: passes.length, results }, null, 2));
} else {
  console.log(`CHECK-CONTRACTS ${fails.length ? 'FAIL' : 'PASS'} — ${fails.length} 违反 / ${passes.length} 通过  (@${root})`);
  for (const r of fails) console.log(`- [FAIL] ${r.id}: ${r.msg}`);
  if (!fails.length) {
    for (const r of passes) console.log(`- [PASS] ${r.id}: ${r.msg}`);
    console.log('\n通用性另需：node scripts/check-genericity.mjs（两者均 exit 0 才可发布）');
  }
}
process.exit(fails.length ? 1 : 0);