#!/usr/bin/env node
/**
 * sync-tools.mjs — SDD 工具副本同步与漂移核对（v3.0.0，无第三方依赖）
 *
 * 背景：v3 把机检/度量脚本入库到项目 `.sdd/tools/`（可移植、CI 可调用），
 *       工作流包 `rules/tools/` 仍是面向其他项目的分发源。两处副本必须机械同步，
 *       禁止手工双写（评审 D14：四处副本、漂移风险）。
 *
 * 用法：
 *   node sync-tools.mjs --project <项目根> --check              # 只核对漂移，不写任何文件
 *   node sync-tools.mjs --project <项目根>                      # 包 → 项目（安装/更新，默认）
 *   node sync-tools.mjs --project <项目根> --from project       # 项目 → 包（回收项目侧修订）
 *   node sync-tools.mjs --project <项目根> --package <dir> --check
 *       ↑ **从项目 vendored 副本运行时必须给 --package**，否则源与目标同目录，
 *         脚本会报 UNVERIFIED 并 exit 2（不给假 PASS）。
 *
 * 退出码：0 = 一致/同步完成；1 = --check 发现漂移；2 = 参数或路径错误。
 * 本脚本随包分发，也可入库到项目（用于就地核对漂移）。
 * 注意：`test-closure-map.json` 是**项目自己生成**的映射快照（源为项目 testing-standards.md + profile），
 *       不属发布物，故不在同步清单内。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = [
  'state-lint.mjs',
  'doc-lint.mjs',
  'repo-audit.mjs',
  'check-test-closure.mjs',
  'effort-report.mjs',
  'sync-tools.mjs',
];

const argv = process.argv.slice(2);
const args = { from: 'package' };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--check') args.check = true;
  else if (a === '--project') args.project = argv[++i];
  else if (a === '--from') args.from = argv[++i];
  else if (a === '--package') args.package = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node sync-tools.mjs --project <项目根> [--check] [--from package|project] [--package <发布源 tools 目录>]');
    process.exit(0);
  }
}

if (!args.project) {
  console.log('SYNC-TOOLS ERROR — 缺 --project <项目根>');
  process.exit(2);
}
if (!['package', 'project'].includes(args.from)) {
  console.log(`SYNC-TOOLS ERROR — --from 只能是 package|project（收到 ${args.from}）`);
  process.exit(2);
}

const projectDir = path.resolve(args.project);
const projectTools = path.join(projectDir, '.sdd', 'tools');
if (!fs.existsSync(projectDir)) {
  console.log(`SYNC-TOOLS ERROR — 项目根不存在：${projectDir}`);
  process.exit(2);
}

const pkgDir = args.package ? path.resolve(args.package) : HERE;
const srcDir = args.from === 'package' ? pkgDir : projectTools;
const dstDir = args.from === 'package' ? projectTools : pkgDir;

// 防止检查静默空转：从项目 vendored 副本运行时 HERE 就是项目工具目录，
// 源与目标相同会永远报「一致」。必须显式指出并拒绝，而不是给假 PASS。
if (path.resolve(srcDir) === path.resolve(dstDir)) {
  console.log('SYNC-TOOLS UNVERIFIED — 源与目标是同一目录，无法核对漂移。');
  console.log(`  目录：${srcDir}`);
  console.log('  原因：本脚本正从项目的 vendored 副本运行，其所在目录被当成了发布源。');
  console.log('  处置：用 --package <发布源 tools 目录> 指定权威源，或直接从宿主包/发布项目运行本脚本。');
  console.log('  例：node .sdd/tools/sync-tools.mjs --project . --package ~/.qoder-cn/sdd-rules/rules/tools --check');
  process.exit(2);
}
const read = (p) => { try { return fs.readFileSync(p); } catch { return null; } };

const drift = [];
const missing = [];
const same = [];

for (const f of FILES) {
  const s = read(path.join(srcDir, f));
  const d = read(path.join(dstDir, f));
  if (s === null) { missing.push(`${f}（源缺失：${path.join(srcDir, f)}）`); continue; }
  if (d === null) { drift.push({ f, kind: '目标缺失' }); continue; }
  if (Buffer.compare(s, d) === 0) same.push(f);
  else drift.push({ f, kind: '内容不同' });
}

if (args.check) {
  const ok = drift.length === 0 && missing.length === 0;
  console.log(`SYNC-TOOLS ${ok ? 'IN-SYNC' : 'DRIFT'} — ${same.length} 一致 / ${drift.length} 漂移 / ${missing.length} 源缺失`);
  console.log(`  方向：${args.from} → ${args.from === 'package' ? 'project' : 'package'}（--check 不写文件）`);
  for (const d of drift) console.log(`- [DRIFT] ${d.f}: ${d.kind}`);
  for (const m of missing) console.log(`- [MISSING-SRC] ${m}`);
  if (ok) console.log('- 两处副本逐字节一致');
  else console.log(`\n修复：node sync-tools.mjs --project ${projectDir}${args.from === 'project' ? ' --from project' : ''}`);
  process.exit(ok ? 0 : 1);
}

if (missing.length) {
  console.log('SYNC-TOOLS ERROR — 源文件缺失，未做任何写入：');
  for (const m of missing) console.log(`- ${m}`);
  process.exit(2);
}

fs.mkdirSync(dstDir, { recursive: true });
let copied = 0;
for (const d of drift) {
  fs.copyFileSync(path.join(srcDir, d.f), path.join(dstDir, d.f));
  console.log(`- copied ${d.f}（${d.kind}）`);
  copied++;
}
console.log(`SYNC-TOOLS DONE — ${copied} 个文件同步，${same.length} 个本已一致（${args.from} → ${args.from === 'package' ? 'project' : 'package'}）`);
console.log(`  目标：${dstDir}`);
if (copied) console.log('  提醒：项目侧副本入库后须 git commit；包侧副本不在版本控制内，改动须记 CHANGELOG。');
process.exit(0);