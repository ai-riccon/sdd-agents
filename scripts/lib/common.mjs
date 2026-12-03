/**
 * common.mjs — install/upgrade 共享逻辑（零依赖，Node 20+）
 *
 * 设计原则：
 *  - 只写「发布物」：agents / tools / templates / schema / docs / CHANGELOG。
 *  - **绝不写项目 authored 内容**：profile、testing-standards、事实源、state、specs、.specify。
 *  - 覆盖前一律备份；--dry-run 只打印计划，不写任何文件。
 *  - 幂等：重复执行结果一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PKG_ROOT = path.resolve(LIB_DIR, '..', '..');
export const HOST_DEFAULT = path.join(os.homedir(), '.qoder-cn');

/** 项目侧受保护路径前缀：install/upgrade 永不写入（G4） */
export const PROJECT_PROTECTED = [
  '.sdd/project-profile.json',
  '.sdd/testing-standards.md',
  '.sdd/requirements.md',
  '.sdd/architecture.md',
  '.sdd/lessons.md',
  '.sdd/adr/',
  '.sdd/state/',
  '.sdd/features/',
  '.sdd/bugs/',
  'specs/',
  '.specify/',
  '.qoder/',
  'apps/',
  'packages/',
  'src/',
];

export function readVersion(root = PKG_ROOT) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0.0.0'; }
  catch { return '0.0.0'; }
}

export function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function isoNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const s = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${s}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

/** 递归收集目录下文件，返回相对 srcRoot 的正斜杠路径 */
export function collect(srcRoot, { exts = null, skipDirs = ['node_modules', '.git', '.scratch'] } = {}) {
  const out = [];
  if (!fs.existsSync(srcRoot)) return out;
  const walk = (dir, rel) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (skipDirs.includes(ent.name)) continue;
        walk(path.join(dir, ent.name), rel ? `${rel}/${ent.name}` : ent.name);
      } else {
        if (exts && !exts.includes(path.extname(ent.name))) continue;
        out.push(rel ? `${rel}/${ent.name}` : ent.name);
      }
    }
  };
  walk(srcRoot, '');
  return out.sort();
}

export function isProtected(rel) {
  const r = rel.split(path.sep).join('/');
  return PROJECT_PROTECTED.some((p) => (p.endsWith('/') ? r.startsWith(p) : r === p));
}

const readBuf = (p) => { try { return fs.readFileSync(p); } catch { return null; } };

/**
 * 计算同步计划。
 * items: [{ src: 绝对源文件, rel: 目标相对路径 }]
 * 返回 [{ rel, src, dst, status: 'new'|'changed'|'identical'|'protected', bytes }]
 */
export function plan(items, dstRoot) {
  return items.map(({ src, rel }) => {
    const dst = path.join(dstRoot, rel);
    if (isProtected(rel)) return { rel, src, dst, status: 'protected' };
    const s = readBuf(src);
    const d = readBuf(dst);
    if (s === null) return { rel, src, dst, status: 'src-missing' };
    if (d === null) return { rel, src, dst, status: 'new', bytes: s.length };
    return { rel, src, dst, status: Buffer.compare(s, d) === 0 ? 'identical' : 'changed', bytes: s.length };
  });
}

/** 执行计划：changed/new 先备份再写。dryRun 时不写。 */
export function apply(entries, { dstRoot, backupRoot, dryRun = false, label = 'sync' }) {
  const todo = entries.filter((e) => e.status === 'new' || e.status === 'changed');
  const backupDir = path.join(backupRoot, `${label}-${stamp()}`);
  let backedUp = 0;
  let written = 0;
  for (const e of todo) {
    if (dryRun) continue;
    if (e.status === 'changed') {
      const b = path.join(backupDir, e.rel);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.copyFileSync(e.dst, b);
      backedUp++;
    }
    fs.mkdirSync(path.dirname(e.dst), { recursive: true });
    fs.copyFileSync(e.src, e.dst);
    written++;
  }
  return {
    dryRun,
    written,
    backedUp,
    backupDir: backedUp || (dryRun && todo.some((e) => e.status === 'changed')) ? backupDir : null,
    identical: entries.filter((e) => e.status === 'identical').length,
    protected: entries.filter((e) => e.status === 'protected').length,
    todo,
  };
}

export function summarize(entries) {
  const c = { new: 0, changed: 0, identical: 0, protected: 0, 'src-missing': 0 };
  for (const e of entries) c[e.status] = (c[e.status] || 0) + 1;
  return c;
}

export function printPlan(entries, title) {
  const c = summarize(entries);
  console.log(`\n=== ${title} ===`);
  console.log(`新增 ${c.new} ｜ 变更 ${c.changed} ｜ 已一致 ${c.identical} ｜ 受保护跳过 ${c.protected}${c['src-missing'] ? ` ｜ 源缺失 ${c['src-missing']}` : ''}`);
  for (const e of entries) {
    if (e.status === 'identical') continue;
    const tag = { new: 'NEW', changed: 'MOD', protected: 'PROTECTED(skip)', 'src-missing': 'SRC-MISSING' }[e.status] || e.status;
    console.log(`  [${tag}] ${e.rel}`);
  }
}

export function writeStamp(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
}

/** 构造 host 安装项 */
export function hostItems(hostDir) {
  const items = [];
  const push = (srcRel, dstRel) => items.push({ src: path.join(PKG_ROOT, srcRel), rel: dstRel });
  for (const f of collect(path.join(PKG_ROOT, 'agents'), { exts: ['.md'] })) push(`agents/${f}`, path.join('agents', f));
  for (const f of collect(path.join(PKG_ROOT, 'tools'))) push(`tools/${f}`, path.join('sdd-rules', 'rules', 'tools', f));
  for (const f of collect(path.join(PKG_ROOT, 'templates'), { exts: ['.md'] })) push(`templates/${f}`, path.join('sdd-rules', 'rules', 'templates', f));
  for (const f of collect(path.join(PKG_ROOT, 'schema'), { exts: ['.md'] })) push(`schema/${f}`, path.join('sdd-rules', 'schema', f));
  for (const f of collect(path.join(PKG_ROOT, 'docs'), { exts: ['.md'] })) push(`docs/${f}`, path.join('sdd-rules', 'docs', f));
  push('CHANGELOG.md', path.join('sdd-rules', 'CHANGELOG.md'));
  push('README.md', path.join('sdd-rules', 'README.md'));
  return { items, dstRoot: hostDir, stampPath: path.join(hostDir, 'sdd-rules', 'installed.json'), backupRoot: path.join(hostDir, 'sdd-rules', 'backups') };
}

/** 构造 project 安装项（只含发布物；profile 单独按「不存在才创建」处理） */
export function projectItems(projectDir) {
  const items = [];
  const push = (srcRel, dstRel) => items.push({ src: path.join(PKG_ROOT, srcRel), rel: dstRel });
  for (const f of collect(path.join(PKG_ROOT, 'tools'), { exts: ['.mjs'] })) {
    if (f.startsWith('attic/')) continue; // 退役件不入库到项目
    push(`tools/${f}`, path.join('scripts', 'sdd', f));
  }
  for (const f of collect(path.join(PKG_ROOT, 'templates'), { exts: ['.md'] })) push(`templates/${f}`, path.join('.sdd', 'templates', f));
  push('schema/project-profile.schema.md', path.join('.sdd', 'templates', 'project-profile.schema.md'));
  return {
    items,
    dstRoot: projectDir,
    stampPath: path.join(projectDir, '.sdd', '.sdd-agents.json'),
    backupRoot: path.join(projectDir, '.sdd', '.sdd-agents-backups'),
    profilePath: path.join(projectDir, '.sdd', 'project-profile.json'),
  };
}

export function profileSkeleton(name) {
  return {
    schema: 1,
    name,
    _TODO: '按 .sdd/templates/project-profile.schema.md 填写全部占位符；未填完时 check-test-closure 会拒绝判定（不会猜测）',
    runtime: '<electron|web|server|cli|library|mixed>',
    hasUI: true,
    ui: { framework: '<组件库名或 null>', surfaceNotes: '<表面清单说明>' },
    roots: { source: ['<源码根 glob>'], shared: [] },
    tests: {
      discover: ['<测试文件 glob>'],
      exclude: ['**/node_modules/**'],
      e2e: { dir: '<E2E spec 目录>', glob: '<spec 文件名模式>', runner: '<playwright|cypress|other>' },
    },
    closure: { proseHints: [], rules: [], namedSets: {}, directives: { 'all-e2e': 'tests.e2e.dir + tests.e2e.glob' } },
    tiers: {
      L0: { command: '<静态检查命令>' },
      L1: { command: '<单元全量命令>', reporter: 'vitest', reporterPath: '<unit json 路径>' },
      L2: { command: '<集成定向命令>', reporter: 'vitest' },
      L3: { command: '<全量回归命令>' },
      L4: { command: '<构建命令>' },
      L5: { command: '<E2E 命令>', reporter: 'playwright', reporterPath: '<e2e json 路径>' },
    },
    crossFeatureSpecs: [],
  };
}