#!/usr/bin/env node
/**
 * check-genericity.mjs — 通用性守卫（v1.0.0，无第三方依赖）
 *
 * 目的：机械校验发布物中不含项目专属事实，防止「通用工具里藏着项目绑定」再次发生。
 *       这是 sdd-agents 的 G1/G2 契约（见 schema/project-profile.schema.md）的执法者。
 *
 * 用法：
 *   node scripts/check-genericity.mjs [--root <sdd-agents 根>] [--tokens <json>] [--json]
 *
 * 扫描范围：agents/ tools/ templates/ schema/ scripts/
 * 排除：examples/ docs/ .scratch/ CHANGELOG.md（案例与历史记录合法引用具体项目）
 *
 * 豁免：行内出现 `genericity-ok` 标记（须附理由）则跳过该行。
 *       用于合法提及，例如 reporter 格式名 vitest/playwright 属通用格式而非项目命令。
 *
 * 退出码：0 = 无泄漏；1 = 发现泄漏；2 = 路径错误。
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
  else if (a === '--tokens') args.tokens = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node scripts/check-genericity.mjs [--root <根>] [--tokens <json>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || path.join(HERE, '..'));
if (!fs.existsSync(root)) { console.log(`CHECK-GENERICITY ERROR — 根不存在：${root}`); process.exit(2); }

// 已观察到的项目专属 token。接入新项目时若发现新泄漏，把 token 加进来（或 --tokens 覆盖）。
const DEFAULT_TOKENS = [
  { token: 'riccon', why: '项目名' },
  { token: 'apps/desktop', why: '项目路径' },
  { token: 'packages/shared', why: '项目路径' },
  { token: 'opencode', why: '项目绑定的上游引擎' },
  { token: 'antd', why: '项目 UI 框架（大小写不敏感）' },
  { token: 'AntD', why: '项目 UI 框架' },
  { token: 'neutral-ui', why: '项目 spec 名' },
  { token: 'us1-shell', why: '项目 spec 名' },
  { token: 'us1-workspace', why: '项目 spec 名' },
  { token: 'us2-chat', why: '项目 spec 名' },
  { token: 'us2-update', why: '项目 spec 名' },
  { token: 'us3-update', why: '项目 spec 名' },
  { token: 'us4-perm', why: '项目 spec 名' },
  { token: 'us7-ui', why: '项目 spec 名' },
  { token: 'us8-models', why: '项目 spec 名' },
  { token: 'file-panel.spec', why: '项目 spec 名' },
  { token: 'electron-builder', why: '项目打包工具' },
  { token: 'Electron', why: '项目运行时（通用层应表述为「真实栈/真实运行时」）' },
  { token: 'Flyway', why: '示例中的项目技术栈' },
  { token: 'ArchUnit', why: '示例中的项目技术栈' },
  { token: 'Testcontainers', why: '示例中的项目技术栈' },
  { token: '005 R3', why: '项目案例编号' },
  { token: '003/004', why: '项目案例编号' },
  { token: '006 特性', why: '项目案例编号' },
  { token: '003 era', why: '项目案例编号' },
  { token: '005 主特性', why: '项目案例编号' },
  { token: '007-github-delivery-v2', why: '项目特性名' },
  { token: '434', why: '项目案例实测数字' },
  { token: '宪法 IX', why: '项目宪法条款编号（通用模板只有 I–VIII）' },
  { token: 'L026', why: '项目教训编号' },
  { token: 'L027', why: '项目教训编号' },
  { token: 'L028', why: '项目教训编号' },
  { token: 'L035', why: '项目教训编号' },
  { token: 'L036', why: '项目教训编号' },
  { token: 'L051', why: '项目教训编号' },
  { token: 'L052', why: '项目教训编号' },
  { token: 'L27', why: '项目教训编号' },
  { token: 'L06', why: '项目教训编号' },
  { token: 'L26', why: '项目教训编号' },
  { token: 'C:\\Users\\', why: '本机绝对路径' },
  { token: 'D:/Development', why: '本机绝对路径' },
  { token: 'D:\\Development', why: '本机绝对路径' },
];

let tokens = DEFAULT_TOKENS;
if (args.tokens) {
  try { tokens = JSON.parse(fs.readFileSync(path.resolve(args.tokens), 'utf8')); }
  catch (e) { console.log(`CHECK-GENERICITY ERROR — tokens 文件不可解析：${e.message}`); process.exit(2); }
}

const SCAN_DIRS = ['agents', 'tools', 'templates', 'schema', 'scripts'];
const SKIP_FILES = new Set(['CHANGELOG.md']);
const EXTS = new Set(['.md', '.mjs', '.js', '.json', '.yml', '.yaml']);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'attic' || ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(ent.name)) && !SKIP_FILES.has(ent.name)) out.push(p);
  }
  return out;
}

const hits = [];
let scanned = 0;
// 自指误报排除：同时认「正在运行的脚本」与「被扫描树内自己的副本」，
// 这样 --root 指向另一份发布树时，那份树里的守卫也不会把自己的 token 表当作泄漏。
const SELF_CANDIDATES = new Set([
  path.resolve(HERE, 'check-genericity.mjs'),
  path.resolve(root, 'scripts', 'check-genericity.mjs'),
]);
for (const d of SCAN_DIRS) {
  for (const file of walk(path.join(root, d))) {
    // 守卫自身的 token 表必然包含这些词，属自指误报，跳过
    if (SELF_CANDIDATES.has(path.resolve(file))) continue;
    scanned++;
    const rel = path.relative(root, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/genericity-ok/.test(line)) return;
      for (const t of tokens) {
        const needle = t.token;
        const found = needle === 'antd' ? /antd/i.test(line) : line.includes(needle);
        if (found) hits.push({ file: rel, line: idx + 1, token: needle, why: t.why, text: line.trim().slice(0, 180) });
      }
    });
  }
}

const byFile = new Map();
for (const h of hits) {
  if (!byFile.has(h.file)) byFile.set(h.file, []);
  byFile.get(h.file).push(h);
}

if (args.json) {
  console.log(JSON.stringify({ root, scanned, hits: hits.length, files: byFile.size, results: hits }, null, 2));
} else {
  console.log(`CHECK-GENERICITY ${hits.length ? 'LEAK' : 'CLEAN'} — 扫描 ${scanned} 文件 / ${hits.length} 处泄漏 / ${byFile.size} 文件`);
  for (const [f, list] of byFile) {
    console.log(`\n${f}（${list.length}）`);
    for (const h of list) console.log(`  :${h.line} [${h.token}] ${h.why}\n      ${h.text}`);
  }
  if (!hits.length) console.log('- 发布物不含项目专属事实（G1/G2 通过）');
  else console.log('\n处置：把项目事实移入接入项目的 .sdd/project-profile.json；确属合法提及（如通用 reporter 格式名）加 `genericity-ok: <理由>` 标记。');
}
process.exit(hits.length ? 1 : 0);