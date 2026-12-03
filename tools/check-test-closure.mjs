#!/usr/bin/env node
/**
 * check-test-closure.mjs — 跨特性测试闭包机检（v2.1.0，无第三方依赖，profile 驱动，技术栈无关）
 *
 * 目的：把项目 `.sdd/testing-standards.md` §3「闭包映射表」变成**真实门禁**——
 *       “受影响旧特性的测试到底跑没跑”由机器判定，而不是自述。
 *
 * ── 设计：通用层 / 项目层严格分离 ─────────────────────────────────────────────
 * 本文件是**通用层**：只包含与任何具体项目无关的机制（glob、markdown 表格解析、
 * prose→选择集解析、闭包展开、sibling 匹配、reporter 归一化、漂移检测、输出/退出码）。
 * 一切**项目专属事实**（源码根、测试发现 glob、共享包名与路径、E2E 目录与 spec 模式、
 * prose 提示、prose→文件规则、命名集合、档位命令、跨特性 spec 清单、UI 框架）
 * 一律从 **project-profile** 读取，契约见 `schema/project-profile.schema.md`。
 *
 * 本工具**不含任何内置项目默认值**：缺 profile 时显式输出 `UNVERIFIED` 并 exit 2，
 * 绝不猜测、绝不回退（契约 G3）。因此同一份工具可用于桌面 / Web / CLI /
 * Python / Go / Java 等任意栈——差异全部落在 profile 里。
 *
 * 从 profile 派生（而非硬编码）的事实：
 *   - 测试全集 universe   ← `tests.discover`（支持 `{a,b}` 花括号）− `tests.exclude`
 *   - 源码扫描根          ← `roots.source` 各 glob 的字面前缀目录
 *   - 源码文件扩展名      ← `tests.discover` 各 glob 的末端扩展名（任何语言均适用）
 *   - sibling 测试目录名  ← `tests.discover` 中的字面目录段（任何命名约定均适用）
 *   - `@all-e2e` 展开     ← `tests.e2e.dir` + `tests.e2e.glob`（`hasUI=false` → 空集）
 *   - `@shared-importers` ← `roots.shared[].name` / `.path` 的直接 + 传递引用闭包
 *   - prose 解析          ← `closure.proseHints` / `closure.rules` / `closure.namedSets`
 *   - 仓库根级目录判定    ← 实际 readdir(root)，不写死任何布局名
 *
 * ── 用法 ────────────────────────────────────────────────────────────────────
 *   node check-test-closure.mjs --root <project> (--base <gitRev> | --files <a,b,c>)
 *                               [--profile <path>] [--reporter <JSON>] [--map <path>]
 *                               [--check-map] [--gen-map] [--out <path>] [--json]
 *
 *   --root       项目根（默认 cwd）；工具对项目**只读**，唯一例外是 --gen-map 写项目自有快照
 *   --profile    project-profile.json 路径（默认 `<root>/.sdd/project-profile.json`）。
 *                可指向项目外，便于在不写入目标项目的前提下核验它。
 *                缺失/不可解析/缺必填字段 → `UNVERIFIED`，exit 2（不猜测）
 *   --base       git diff --name-only <base>...HEAD 计算变更文件
 *   --files      显式变更文件清单（逗号分隔；历史 golden 测试用）
 *   --reporter   实际执行报告 JSON。形状按**通用 reporter 格式**识别，与项目无关：
 *                  · `testResults[].name`（Vitest/Jest 系 JSON 格式）
 *                  · `suites[].specs[].file`（Playwright 系 JSON 格式，递归 suites）
 *                可重复传或逗号分隔多个（多档位 reporter 合并判定）
 *                **skipped/pending/todo 不计为 executed**（全部跳过的文件不算跑过）。
 *                JUnit XML / Cypress 原生格式**未内建**，需先转换为上述两种形状（本版不承诺）。
 *                给了 reporter → missing = required − executed，非空即 FAIL(exit 1)；
 *                required 为空时记 UNVERIFIED（空集不可证，exit 2），绝不给 PASS。
 *                不给 reporter → 只输出 required 集合，exit 0，并明确标注“执行未验证”
 *   --map        闭包映射快照 JSON（默认 `<root>/.sdd/test-closure-map.json`）。
 *                快照是**项目自有产物**，不随通用包发布；本工具绝不默认加载任何示例快照。
 *   --gen-map    由 markdown §3 + profile 重新生成快照并写到 --map（或默认位置）
 *   --check-map  漂移检测：重解析 markdown/profile 与快照对比，drift = WARN（不阻断，exit 0）
 *   --out        报告输出文件（**不得**位于 --root 内）
 *   --json       机器可读输出
 *
 * 防假绿（v2.1.0）：
 *   - 骨架占位符 profile（`<...>` / `_TODO`）→ UNVERIFIED，不得当作可校验；
 *   - required/closure 单元格里的 backtick 显式路径参与解析（不只在 pattern 列）；
 *   - 已有映射快照时校验 source/profile md5 新鲜度与生成工具版本：不一致 → FAIL，提示 --gen-map。
 *
 * 语义保真：
 *   - markdown 仍是人写的事实源，本工具**不修改** testing-standards.md；
 *   - 表格 prose 通过 profile 的显式规则解析为真实文件（E2E 文件名由扫描测试树得到，不臆造）；
 *   - 无法机械解析的 prose 片段记入 unresolved / directives（非文件义务），不静默丢弃；
 *   - `closure.rules` 为空时只解析 backtick 显式路径，prose 单元格记 unresolved WARN；
 *   - 全局壳/主题/路由类变更的旧特性定向 spec 由 profile 的 rules + `crossFeatureSpecs` 表达，
 *     工具本身不认识任何特性编号或 spec 文件名。
 *
 * 退出码：0 = PASS / 未验证执行 / drift 检查完成；1 = FAIL（missing 非空、缺变更输入、快照过期）；
 *         2 = 无法检查（UNVERIFIED：profile 缺失/非法/占位符、required 空集有 reporter；
 *             UNABLE：reporter 不可解析、markdown 缺失）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { execFileSync } from 'node:child_process';

const TOOL = 'check-test-closure';
const VERSION = '2.1.0';

// 方法论自有目录（所有接入项目共有，非项目专属事实）
const SDD_DIR = '.sdd';
const PROFILE_REL = `${SDD_DIR}/project-profile.json`;
const MAP_REL = `${SDD_DIR}/test-closure-map.json`;
const STANDARDS_REL = `${SDD_DIR}/testing-standards.md`;
// 文档/状态/证据类前缀：不产生测试义务（方法论与常见 VCS/CI 布局，非项目专属）
const NON_PRODUCT_RE = /^(\.sdd\/|specs\/|\.github\/|\.specify\/|\.qoder\/|\.codegraph\/)/;
const DOC_EXT_RE = /\.(md|txt|png|json|ya?ml)$/i;

// ---------- args ----------
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--check-map') args.checkMap = true;
  else if (a === '--gen-map') args.genMap = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--profile') args.profile = argv[++i];
  else if (a === '--base') args.base = argv[++i];
  else if (a === '--files') args.files = argv[++i];
  else if (a === '--reporter') args.reporter = [...(args.reporter || []), ...String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean)];
  else if (a === '--map') args.map = argv[++i];
  else if (a === '--out') args.out = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node check-test-closure.mjs --root <project> (--base <gitRev> | --files <a,b,c>) [--profile <path>] [--reporter <json>] [--map <path>] [--check-map] [--gen-map] [--out <path>] [--json]');
    console.log('项目事实一律来自 project-profile（默认 <root>/.sdd/project-profile.json）；缺失则 UNVERIFIED / exit 2，不猜测。');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const profilePath = path.resolve(args.profile || path.join(root, PROFILE_REL));
const mapPath = path.resolve(args.map || path.join(root, MAP_REL));
const standardsPath = path.join(root, STANDARDS_REL);
const results = [];
const add = (level, id, msg, evidence) => results.push({ level, id, msg, evidence: evidence || null });

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);
const toSlash = (p) => String(p).split(path.sep).join('/').replace(/\\/g, '/');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

function git(gitArgs) {
  try {
    return execFileSync('git', gitArgs, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch { return null; }
}

function emit(text) {
  if (args.out) {
    const outPath = path.resolve(args.out);
    if (outPath === root || outPath.startsWith(root + path.sep)) {
      console.error(`TEST-CLOSURE FAIL — --out 不得位于项目内（项目只读）：${outPath}`);
      process.exit(1);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, text, 'utf8');
    console.log(`TEST-CLOSURE 已写入 ${outPath}`);
  } else process.stdout.write(text);
}

// ---------- glob（自实现，支持 ** 与 * 与 ? 与 {a,b}） ----------
function globToRegExp(glob) {
  const g = toSlash(glob);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        // '**/' → 任意层目录（含 0 层）；'**' → 任意字符
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
        else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$');
}
// 花括号展开：`**/*.test.{ts,tsx}` → 两条 glob（profile 契约允许花括号）
function expandBraces(glob) {
  const g = toSlash(glob);
  const m = g.match(/\{([^{}]*)\}/);
  if (!m) return [g];
  return m[1].split(',').flatMap((alt) => expandBraces(g.slice(0, m.index) + alt + g.slice(m.index + m[0].length)));
}
const globCache = new Map();
function globRegexes(glob) {
  let arr = globCache.get(glob);
  if (!arr) { arr = expandBraces(glob).map(globToRegExp); globCache.set(glob, arr); }
  return arr;
}
function matchGlob(glob, file) {
  const f = toSlash(file);
  return globRegexes(glob).some((re) => re.test(f));
}
const matchAny = (globs, file) => (globs || []).some((g) => matchGlob(g, file));

// ---------- 目录遍历（只读；排除项来自 profile） ----------
function walkRel(baseRel, cfg, out = []) {
  const abs = baseRel === '.' ? root : path.join(root, baseRel);
  let ents; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name === '.git') continue; // VCS 元数据，非产品文件
    const rel = baseRel === '.' ? e.name : `${baseRel}/${e.name}`;
    if (e.isDirectory()) {
      if (cfg.excluded(rel) || cfg.excluded(`${rel}/`)) continue;
      walkRel(rel, cfg, out);
    } else if (!cfg.excluded(rel)) out.push(rel);
  }
  return out;
}

// ---------- profile 加载与校验（契约 G3：缺失即 UNVERIFIED，绝不回退） ----------
const RUNTIMES = ['electron', 'web', 'server', 'cli', 'library', 'mixed'];
const E2E_RUNNERS = ['playwright', 'cypress', 'other'];

// 骨架占位符（install 生成的 `<...>` / `_TODO` 哨兵）不是可校验事实 → 必须 UNVERIFIED
const PLACEHOLDER_RES = [/^\s*<[^<>]*>\s*$/, /_TODO/, /^\s*TODO\b/];
function findPlaceholders(v, label, out) {
  if (typeof v === 'string') {
    if (PLACEHOLDER_RES.some((re) => re.test(v))) out.push(label);
  } else if (Array.isArray(v)) {
    v.forEach((x, i) => findPlaceholders(x, `${label}[${i}]`, out));
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) findPlaceholders(x, label ? `${label}.${k}` : k, out);
  }
  return out;
}

function validateProfile(p) {
  const bad = [];
  const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
  const isArr = (v) => Array.isArray(v);
  const strArr = (v) => isArr(v) && v.every(isStr);
  if (p.schema !== 1) bad.push('schema(=1)');
  if (!isStr(p.name)) bad.push('name');
  if (!RUNTIMES.includes(p.runtime)) bad.push(`runtime(${RUNTIMES.join('|')})`);
  if (typeof p.hasUI !== 'boolean') bad.push('hasUI(boolean)');
  if (p.hasUI === true && !(p.ui && isStr(p.ui.framework))) bad.push('ui.framework(hasUI=true 时必填)');
  if (!(p.roots && strArr(p.roots.source) && p.roots.source.length)) bad.push('roots.source(非空字符串数组)');
  if (p.roots && p.roots.shared !== undefined) {
    if (!isArr(p.roots.shared)) bad.push('roots.shared(数组)');
    else p.roots.shared.forEach((s, i) => { if (!(s && isStr(s.name) && isStr(s.path))) bad.push(`roots.shared[${i}].{name,path}`); });
  }
  if (!(p.tests && strArr(p.tests.discover) && p.tests.discover.length)) bad.push('tests.discover(非空字符串数组)');
  if (!(p.tests && isArr(p.tests.exclude))) bad.push('tests.exclude(数组)');
  if (p.tests && p.tests.e2e !== undefined) {
    const e = p.tests.e2e;
    if (!(e && isStr(e.dir) && isStr(e.glob))) bad.push('tests.e2e.{dir,glob}');
    if (e && e.runner !== undefined && !E2E_RUNNERS.includes(e.runner)) bad.push(`tests.e2e.runner(${E2E_RUNNERS.join('|')})`);
  }
  if (p.hasUI === true && !(p.tests && p.tests.e2e)) bad.push('tests.e2e(hasUI=true 时必填)');
  if (!(p.closure && isArr(p.closure.rules))) bad.push('closure.rules(数组，可为空)');
  if (p.closure && p.closure.rules) {
    p.closure.rules.forEach((r, i) => {
      if (!(r && isStr(r.id) && isStr(r.match) && strArr(r.out))) bad.push(`closure.rules[${i}].{id,match,out}`);
    });
    if (p.closure.proseHints !== undefined) {
      if (!isArr(p.closure.proseHints)) bad.push('closure.proseHints(数组)');
      else p.closure.proseHints.forEach((h, i) => { if (!(h && isStr(h.match) && strArr(h.patterns))) bad.push(`closure.proseHints[${i}].{match,patterns}`); });
    }
    if (p.closure.namedSets !== undefined) {
      if (typeof p.closure.namedSets !== 'object' || p.closure.namedSets === null || Array.isArray(p.closure.namedSets)) bad.push('closure.namedSets(对象)');
      else for (const [k, v] of Object.entries(p.closure.namedSets)) if (!strArr(v)) bad.push(`closure.namedSets.${k}(字符串数组)`);
    }
  }
  if (!(p.tiers && typeof p.tiers === 'object' && !Array.isArray(p.tiers) && Object.keys(p.tiers).length)) bad.push('tiers(非空对象)');
  else for (const [k, v] of Object.entries(p.tiers)) if (!(v && isStr(v.command))) bad.push(`tiers.${k}.command`);
  if (p.crossFeatureSpecs !== undefined && !strArr(p.crossFeatureSpecs)) bad.push('crossFeatureSpecs(字符串数组)');
  const placeholders = findPlaceholders(p, '', []).slice(0, 8);
  if (placeholders.length) bad.push(`占位符未填(${placeholders.join(', ')})`);
  return bad;
}

const profileText = read(profilePath);
if (profileText === null) {
  add('FAIL', 'profile.missing',
    `UNVERIFIED — 缺 ${args.profile ? '--profile 指定的 profile' : PROFILE_REL}：${toSlash(profilePath)}。` +
    `通用工具不内置任何项目事实，禁止猜测或回退到默认值；请由项目提供 profile（契约见 schema/project-profile.schema.md）`,
    profilePath);
  finish(2, 'UNVERIFIED');
}
let profile;
try { profile = JSON.parse(profileText); } catch (e) {
  add('FAIL', 'profile.parse', `UNVERIFIED — project-profile.json 解析失败：${e.message}`, profilePath);
  finish(2, 'UNVERIFIED');
}
const profileBad = validateProfile(profile);
if (profileBad.length) {
  add('FAIL', 'profile.invalid', `UNVERIFIED — profile 缺必填/非法字段（${profileBad.length}）：${profileBad.join(', ')}`, profilePath);
  finish(2, 'UNVERIFIED');
}

// ---------- 从 profile 派生通用机制所需的事实 ----------
function deriveConfig(p) {
  const discover = p.tests.discover.flatMap(expandBraces);
  const exclude = (p.tests.exclude || []).flatMap(expandBraces);
  const excluded = (rel) => matchAny(exclude, rel);

  // 源码扩展名：取测试发现 glob 的末端扩展名（.test.ts → ts；test_*.py → py；*_test.go → go）
  const sourceExts = [...new Set(discover.map((g) => (g.match(/\.([A-Za-z0-9]+)$/) || [])[1]).filter(Boolean))];

  // 源码扫描根：roots.source 各 glob 的字面前缀目录（`<dir>/*/src` → `<dir>`；`**/*.<ext>` → 仓库根）
  const walkRoots = [...new Set(p.roots.source.map((g) => {
    const segs = [];
    for (const s of toSlash(g).split('/')) { if (/[*?{}]/.test(s)) break; segs.push(s); }
    if (segs.length && /\.[A-Za-z0-9]+$/.test(segs[segs.length - 1])) segs.pop(); // 末段是文件名 → 取父目录
    return segs.join('/') || '.';
  }))];

  // sibling 测试目录名：discover glob 中的字面目录段（`**/<testdir>/**/*.<ext>` → `<testdir>`）
  const siblingDirs = [...new Set(discover.flatMap((g) => g.split('/').slice(0, -1).filter((s) => s && !/[*?{}]/.test(s))))];

  // @all-e2e 展开源：默认 tests.e2e.dir + tests.e2e.glob；hasUI=false → 空集（E2E 记 N/A）
  const e2eDecl = (p.closure && p.closure.directives && p.closure.directives['all-e2e']) || 'tests.e2e.dir + tests.e2e.glob';
  let e2eGlobs = [];
  let e2eNote = null;
  if (p.hasUI === false) e2eNote = 'hasUI=false → E2E 必跑集为空（N/A）；FR/SC 命令级证据不豁免';
  else if (Array.isArray(e2eDecl)) e2eGlobs = e2eDecl.flatMap(expandBraces);
  else if (p.tests.e2e) e2eGlobs = expandBraces(`${toSlash(p.tests.e2e.dir).replace(/\/+$/, '')}/${p.tests.e2e.glob}`);
  if (typeof e2eDecl === 'string' && e2eDecl !== 'tests.e2e.dir + tests.e2e.glob' && p.hasUI !== false) {
    e2eNote = `closure.directives["all-e2e"] 取值无法识别（${e2eDecl}）；回退到 tests.e2e.dir + tests.e2e.glob`;
  }

  const compile = (src, flags) => { try { return new RegExp(src, flags); } catch { return null; } };
  const rules = [];
  const badRegex = [];
  for (const r of p.closure.rules) {
    const re = compile(r.match, 'g');
    if (!re) { badRegex.push(`rules:${r.id}`); continue; }
    rules.push({ id: r.id, re, out: r.out });
  }
  const proseHints = [];
  for (const h of (p.closure && p.closure.proseHints) || []) {
    const re = compile(h.match, '');
    if (!re) { badRegex.push(`proseHints:${h.match}`); continue; }
    proseHints.push({ re, patterns: h.patterns, note: h.note || `prose 命中「${h.match}」→ profile 声明的变更路径` });
  }

  // 仓库根级条目：判定 backtick 模式是仓库根相对还是局部相对（不写死任何布局名）
  let rootEntries = new Set();
  try { rootEntries = new Set(fs.readdirSync(root)); } catch { /* 不可读 → 全部按字面保留 */ }

  return {
    discover, exclude, excluded, sourceExts, walkRoots, siblingDirs, e2eGlobs, e2eNote,
    rules, proseHints, badRegex, rootEntries,
    namedSets: (p.closure && p.closure.namedSets) || {},
    shared: p.roots.shared || [],
    crossFeatureSpecs: p.crossFeatureSpecs || [],
    directives: (p.closure && p.closure.directives) || {},
  };
}
const cfg = deriveConfig(profile);
for (const b of cfg.badRegex) add('WARN', 'profile.regex', `profile 中的 match 不是合法正则，已跳过：${b}`, profilePath);
if (!cfg.sourceExts.length) add('WARN', 'profile.exts', '无法从 tests.discover 推断源码扩展名 → 共享包引用闭包扫描将为空', profilePath);
if (cfg.e2eNote) add('INFO', 'profile.e2e', cfg.e2eNote, profilePath);
if (!cfg.rules.length) add('WARN', 'profile.rules-empty', 'closure.rules 为空：只解析 backtick 显式路径，prose 单元格将记 unresolved（不静默丢弃）', profilePath);

// 共享包命中：包名本身、其子路径（`name/sub`）或点分模块命名空间（`name.sub`，Python/Java 等）
const isSharedSpec = (s) => cfg.shared.some((sh) => s === sh.name || s.startsWith(`${sh.name}/`) || s.startsWith(`${sh.name}.`) || (sh.path && s.includes(sh.path)));
const isSharedPath = (f) => cfg.shared.some((sh) => sh.path && toSlash(f).startsWith(toSlash(sh.path)));

// ---------- 测试文件全集（只读；发现/排除均来自 profile） ----------
function testUniverse() {
  let files = [];
  const ls = git(['ls-files']);
  // git 可用且列出文件 → 用 tracked 清单；否则（非 git 仓库 / 空清单）回退到文件系统遍历
  if (ls !== null && ls.trim()) files = ls.split(/\r?\n/).filter(Boolean);
  else files = walkRel('.', cfg);
  // .sdd/ 下是审计证据工装（probe spec），不属产品测试树（方法论约定）
  return files.map(toSlash)
    .filter((f) => matchAny(cfg.discover, f))
    .filter((f) => !cfg.excluded(f) && !f.startsWith(`${SDD_DIR}/`))
    .sort();
}

// ---------- 共享包引用闭包（直接 + 传递；包名/路径来自 profile） ----------
function sharedImporters(universe) {
  const sourceFiles = [];
  for (const r of cfg.walkRoots) {
    for (const f of walkRel(r, cfg)) {
      const ext = (f.match(/\.([A-Za-z0-9]+)$/) || [])[1];
      if (ext && cfg.sourceExts.includes(ext)) sourceFiles.push(f);
    }
  }
  sourceFiles.sort();
  const fileSet = new Set(sourceFiles);
  const importersOf = new Map(); // target → Set(source)
  const direct = new Set();
  const resolveRel = (spec, fromFile) => {
    const base = path.posix.dirname(fromFile);
    const p = path.posix.normalize(path.posix.join(base, spec));
    const cands = [p,
      ...cfg.sourceExts.map((e) => `${p}.${e}`),
      ...cfg.sourceExts.map((e) => `${p}/index.${e}`),
      ...cfg.sourceExts.map((e) => `${p}/__init__.${e}`)];
    for (const cand of cands) if (fileSet.has(cand)) return cand;
    return null;
  };
  // 点分相对模块（Python `from ..pkg.mod import x`）→ 相对路径规格；JS 的 './x'/'../x' 不受影响
  const dottedRel = (s) => {
    const m = s.match(/^(\.+)([A-Za-z_][\w.]*)$/);
    if (!m) return null;
    const ups = m[1].length - 1;
    return (ups ? '../'.repeat(ups) : './') + m[2].replace(/\./g, '/');
  };
  // 导入语法识别（通用机制，不含任何项目事实）：
  //   1) JS/TS `import … from 'x'` / `require('x')`  2) JS/TS 副作用 import 与 Go `import "x"`
  //   3) Python `from x import …` / `from .x import …`
  const IMPORT_RES = [
    /(?:from|require)\s*\(?\s*['"]([^'"]+)['"]/g,
    /import\s*['"]([^'"]+)['"]/g,
    /^\s*from\s+(\.+[A-Za-z_][\w.]*|[A-Za-z_][\w.]*)\s+import\s/gm,
  ];
  for (const f of sourceFiles) {
    const text = read(path.join(root, f));
    if (!text) continue;
    const specs = new Set();
    for (const re of IMPORT_RES) {
      for (const m of text.matchAll(re)) specs.add(m[1]);
    }
    for (const s of specs) {
      if (isSharedSpec(s)) { direct.add(f); continue; }
      const rel = dottedRel(s) || (s.startsWith('.') ? s : null);
      if (!rel) continue;
      const target = resolveRel(rel, f);
      if (!target) continue;
      if (isSharedPath(target)) direct.add(f);
      if (!importersOf.has(target)) importersOf.set(target, new Set());
      importersOf.get(target).add(f);
    }
  }
  // 反向传播：引用了共享包依赖者的文件也算引用者
  const reach = new Set(direct);
  const queue = [...direct];
  while (queue.length) {
    const cur = queue.shift();
    for (const src of importersOf.get(cur) || []) {
      if (!reach.has(src)) { reach.add(src); queue.push(src); }
    }
  }
  const set = new Set(universe);
  return {
    importers: universe.filter((f) => reach.has(f)).sort(),
    direct_count: [...direct].filter((f) => set.has(f)).length,
    source_files_scanned: sourceFiles.length,
  };
}

// ---------- markdown §3 表格解析 ----------
function parseSection3(text) {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*3[.、]/.test(lines[i]) && /闭包映射表/.test(lines[i])) { start = i; break; }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) { end = i; break; }
  }
  const rows = [];
  let headerLine = null;
  for (let i = start; i < end; i++) {
    const line = lines[i];
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').map((s) => s.trim()).slice(1, -1);
    if (cells.length < 3) continue;
    if (headerLine === null) { headerLine = i + 1; continue; } // 表头
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;     // 分隔行
    rows.push({ line: i + 1, pattern_cell: cells[0], required_text: cells[1], closure_text: cells[2] });
  }
  const version = (text.match(/^#\s*[^\n]*?(v\d+\.\d+\.\d+)/m) || [])[1] || null;
  return { section_start_line: start + 1, table_header_line: headerLine, rows, standards_version: version };
}

// ---------- 模式提取（backtick + profile 的 prose 提示） ----------
function extractPatterns(cell) {
  const notes = [];
  const out = [];
  const ticks = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  let lastAbsBase = null;
  for (const t of ticks) {
    if (!/[*?]/.test(t) && !/\.[a-z*]+$/i.test(t)) continue;
    const firstSeg = t.split('/')[0];
    // 仓库根相对：首段是真实存在的根级条目，或 `**/` 前缀，或无目录分隔符
    if (t.startsWith('**/') || !t.includes('/') || cfg.rootEntries.has(firstSeg)) {
      out.push(t);
      if (t.includes('/')) lastAbsBase = t.endsWith('/**') ? t.slice(0, -3) : path.posix.dirname(t);
    } else if (lastAbsBase) {
      // 相对模式（如 `sub/**` 跟在 `parent/theme/**` 之后）→ 用前一条的父目录补全
      const parent = path.posix.dirname(lastAbsBase);
      const resolved = `${parent}/${t}`;
      out.push(resolved);
      notes.push(`相对模式 \`${t}\` 按前一条模式父目录补全为 \`${resolved}\``);
    } else {
      out.push(t);
      notes.push(`相对模式 \`${t}\` 无上下文，按字面保留`);
    }
  }
  for (const hint of cfg.proseHints) {
    if (hint.re.test(cell)) { out.push(...hint.patterns); notes.push(hint.note); }
  }
  const source = ticks.length ? (notes.some((n) => n.startsWith('prose')) ? 'backtick+prose-hint' : 'backtick') : 'prose-hint';
  return { patterns: [...new Set(out)], pattern_source: source, pattern_notes: notes };
}

// ---------- prose → 真实测试选择集（规则全部来自 profile，可审计） ----------
const unknownSets = new Set();
function resolveCell(cell) {
  const selectors = new Set();
  const directives = new Set();
  const matched = [];
  let residual = cell;
  for (const rule of cfg.rules) {
    rule.re.lastIndex = 0;
    const ms = [...cell.matchAll(rule.re)];
    if (!ms.length) continue;
    matched.push(rule.id);
    for (const o of rule.out) {
      if (o.startsWith('@directive:')) directives.add(o.slice('@directive:'.length));
      else if (o.startsWith('@set:')) {
        const name = o.slice('@set:'.length);
        const members = cfg.namedSets[name];
        if (Array.isArray(members)) members.forEach((m) => selectors.add(m));
        else unknownSets.add(name);
      } else selectors.add(o);
    }
    residual = residual.replace(rule.re, ' ');
  }
  // backtick 显式路径：required/closure 单元格同样解析（不只有 pattern 列）
  for (const t of [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim())) {
    if (!t || /\s/.test(t)) continue;
    if (!/[*?{}]/.test(t) && !/[\\/]/.test(t) && !/\.[A-Za-z0-9]+$/.test(t)) continue;
    selectors.add(t);
  }
  residual = residual.replace(/`[^`]*`/g, ' ');
  // 残留 prose：去掉标点/括注噪声后仍有实词 → 记为 unresolved（不静默丢弃、不臆造映射）
  const unresolved = residual
    .split(/[+＋；;、，,]|→/)
    .map((s) => s.replace(/[（(][^）)]*[）)]/g, ' ').replace(/[*`*\s]/g, ' ').trim())
    .filter((s) => s.length > 1 && /[\u4e00-\u9fa5A-Za-z]{2,}/.test(s));
  return { selectors: [...selectors].sort(), directives: [...directives].sort(), matched_rules: matched, unresolved: [...new Set(unresolved)] };
}

// ---------- E2E 集合（展开源来自 profile） ----------
const e2eOf = (universe) => (cfg.e2eGlobs.length ? universe.filter((f) => matchAny(cfg.e2eGlobs, f)) : []);

// ---------- 生成映射 ----------
function buildMap() {
  const text = read(standardsPath);
  const parsed = parseSection3(text);
  if (!parsed) return null;
  const universe = testUniverse();
  const shared = sharedImporters(universe);
  const e2e = e2eOf(universe);
  const rows = parsed.rows.map((r) => {
    const pat = extractPatterns(r.pattern_cell);
    const req = resolveCell(r.required_text);
    const clo = resolveCell(r.closure_text);
    return {
      line: r.line,
      pattern_cell: r.pattern_cell,
      patterns: pat.patterns,
      pattern_source: pat.pattern_source,
      pattern_notes: pat.pattern_notes,
      required_text: r.required_text,
      closure_text: r.closure_text,
      required: req.selectors,
      closure: clo.selectors,
      directives: [...new Set([...req.directives, ...clo.directives])].sort(),
      matched_rules: { required: req.matched_rules, closure: clo.matched_rules },
      unresolved: { required: req.unresolved, closure: clo.unresolved },
    };
  });
  return {
    tool: TOOL,
    version: VERSION,
    profile: {
      file: toSlash(profilePath),
      name: profile.name,
      runtime: profile.runtime,
      hasUI: profile.hasUI,
      schema: profile.schema,
      source_md5: md5(profileText.replace(/\r\n/g, '\n')),
    },
    source: {
      file: STANDARDS_REL,
      section: 3,
      section_start_line: parsed.section_start_line,
      table_header_line: parsed.table_header_line,
      row_count: rows.length,
      standards_version: parsed.standards_version,
      source_md5: md5(text.replace(/\r\n/g, '\n')),
    },
    repo: {
      test_universe_count: universe.length,
      e2e_specs: e2e,
      shared_importers: shared.importers,
      shared_importers_direct: shared.direct_count,
      source_files_scanned: shared.source_files_scanned,
    },
    special_sets: {
      '@all-e2e': e2e,
      '@shared-importers': shared.importers,
      ...cfg.namedSets,
    },
    rows,
  };
}

// ---------- 运行时选择集展开 ----------
function siblingTests(changedFile, universe) {
  const out = new Set();
  const f = toSlash(changedFile);
  if (universe.includes(f)) out.add(f);
  let dir = path.posix.dirname(f);
  for (let i = 0; i < 6 && dir && dir !== '.'; i++) {
    for (const sd of cfg.siblingDirs) {
      const prefix = `${dir}/${sd}/`;
      for (const t of universe) if (t.startsWith(prefix)) out.add(t);
    }
    if (out.size) break;
    dir = path.posix.dirname(dir);
  }
  return [...out];
}

function expandEntry(entry, ctx) {
  const { universe, universeSet, changedFiles, row, shared, e2e } = ctx;
  if (entry === '@dynamic:sibling-tests') {
    const out = new Set();
    for (const f of changedFiles) {
      if (row.patterns.some((p) => matchGlob(p, f))) siblingTests(f, universe).forEach((t) => out.add(t));
    }
    return { files: [...out], directives: [] };
  }
  if (entry === '@shared-importers') return { files: shared.importers, directives: [] };
  if (entry === '@all-e2e') return { files: e2e, directives: [] };
  if (entry.startsWith('@directive:')) return { files: [], directives: [entry.slice('@directive:'.length)] };
  if (entry.includes('*') || entry.includes('?') || entry.includes('{')) {
    return { files: universe.filter((t) => matchGlob(entry, t)), directives: [] };
  }
  if (universeSet.has(entry)) return { files: [entry], directives: [] };
  // 非测试文件义务（如打包/冒烟脚本）：存在则保留为文件义务
  if (exists(path.join(root, entry))) return { files: [entry], directives: [] };
  return { files: [], directives: [], stale: entry };
}

// ---------- reporter 解析（形状是通用格式名，不是项目命令） ----------
function normalizeReported(raw, universe, universeSet) {
  if (!raw) return null;
  let p = toSlash(String(raw).trim());
  if (!p) return null;
  if (path.isAbsolute(p)) {
    const r = toSlash(path.relative(root, p));
    if (!r.startsWith('..') && universeSet.has(r)) return r;
  }
  p = p.replace(/^\.\//, '');
  if (universeSet.has(p)) return p;
  // 相对 rootDir 的文件名（Playwright suite.file）：只在**唯一**命中时归一化，多义不猜
  const dirs = [...new Set(universe.map((f) => path.posix.dirname(f)))];
  const dirHits = dirs.map((d) => `${d}/${p}`).filter((c) => universeSet.has(c));
  if (dirHits.length === 1) return dirHits[0];
  if (dirHits.length > 1) return { ambiguous: p, candidates: dirHits };
  const base = path.posix.basename(p);
  const byBase = universe.filter((f) => path.posix.basename(f) === base);
  if (byBase.length === 1) return byBase[0];
  const suffix = universe.filter((f) => f.endsWith('/' + p));
  if (suffix.length === 1) return suffix[0];
  return null;
}

const SKIPPED_STATUS = new Set(['skipped', 'pending', 'todo', 'disabled', 'skipped-by-filter']);
function parseReporter(json, universe, universeSet) {
  const byFile = new Map(); // 归一化文件 → { total, active }
  const unrecognized = [];
  const ambiguous = [];
  let shape = null;
  let fileLevel = 0; // 只有文件级状态、无逐用例状态的条目数
  const note = (raw, status) => {
    const n = normalizeReported(raw, universe, universeSet);
    if (typeof n === 'string') {
      const e = byFile.get(n) || { total: 0, active: 0 };
      e.total++;
      if (!status) fileLevel++;
      else if (!SKIPPED_STATUS.has(String(status).toLowerCase())) e.active++;
      byFile.set(n, e);
    } else if (n && n.ambiguous) ambiguous.push(n);
    else if (raw) unrecognized.push(String(raw));
  };
  if (Array.isArray(json.testResults)) {
    shape = 'vitest';
    for (const tr of json.testResults) {
      if (!tr || typeof tr !== 'object') continue;
      const file = tr.name || tr.filepath || tr.file;
      const ars = Array.isArray(tr.assertionResults) ? tr.assertionResults : null;
      if (ars) {
        if (!ars.length) note(file, tr.status || null); // 空断言数组 → 按文件级状态
        else for (const a of ars) note(file, (a && a.status) || null);
      } else {
        note(file, tr.status || null);
      }
    }
  } else if (Array.isArray(json.suites)) {
    shape = 'playwright';
    const walkSuite = (s) => {
      if (!s || typeof s !== 'object') return;
      const pushSpec = (sp) => {
        if (!sp || typeof sp !== 'object') return;
        const file = sp.file || s.file;
        if (Array.isArray(sp.tests) && sp.tests.length) {
          for (const t of sp.tests) note((t && t.file) || file, (t && t.status) || null);
        } else if (Array.isArray(sp.tests)) {
          note(file, null);
        } else {
          note(file, sp.ok === false ? 'unexpected' : null);
        }
      };
      if (s.file && !(s.specs && s.specs.length) && !(s.suites && s.suites.length)) note(s.file, null);
      for (const sp of s.specs || []) pushSpec(sp);
      for (const child of s.suites || []) walkSuite(child);
    };
    for (const s of json.suites) walkSuite(s);
    // 兜底：某些 reporter 顶层直接给 tests/results 数组
    if (!byFile.size && Array.isArray(json.tests)) for (const t of json.tests) note(t && (t.file || t.name), (t && t.status) || null);
  } else if (Array.isArray(json.numTotalTests) || typeof json.numTotalTests === 'number') {
    shape = 'vitest-empty';
  }
  const executed = [];
  const allSkipped = [];
  for (const [file, e] of byFile) {
    if (e.active > 0) executed.push(file);
    else allSkipped.push(file);
  }
  return { shape, executed: executed.sort(), allSkipped: allSkipped.sort(), fileLevel, unrecognized, ambiguous };
}

// ---------- 主流程 ----------
const standardsText = read(standardsPath);
if (!standardsText) {
  add('FAIL', 'standards.missing', `${STANDARDS_REL} 缺失（闭包映射事实源）`, standardsPath);
  finish(2);
}

let map = null;
let mapParseFailed = false;
const mapText = read(mapPath);
if (mapText) {
  try { map = JSON.parse(mapText); } catch (e) { mapParseFailed = true; add('FAIL', 'map.parse', `映射 JSON 解析失败：${e.message}`, mapPath); }
}

// --gen-map：重新生成并写到项目自有快照位置（默认 <root>/.sdd/test-closure-map.json，或 --map）
if (args.genMap) {
  const fresh = buildMap();
  if (!fresh) {
    add('FAIL', 'map.section', `${STANDARDS_REL} 中找不到 §3 闭包映射表`, standardsPath);
    finish(2);
  }
  const target = mapPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(fresh, null, 2) + '\n', 'utf8');
  console.log(`TEST-CLOSURE map 已生成 ${target}（${fresh.source.row_count} 行 / e2e ${fresh.repo.e2e_specs.length} / 共享包引用 ${fresh.repo.shared_importers.length}）`);
  if (!args.checkMap && !args.base && !args.files) process.exit(0);
  map = fresh;
}

if (!map) {
  map = buildMap();
  if (!map) {
    add('FAIL', 'map.section', `${STANDARDS_REL} 中找不到 §3 闭包映射表`, standardsPath);
    finish(2);
  }
  if (!mapText) add('WARN', 'map.missing', `映射快照不存在（${toSlash(mapPath)}）：本次由 markdown + profile 即时解析；建议运行 --gen-map 固化到项目`, mapPath);
}

// 快照新鲜度：正常判定不得按过期映射放行（--gen-map 刚写入的快照天然一致）。
// 只比 md5（O(1)），不重跑 buildMap（避免每次门禁都全树扫描）。
if (!args.genMap && !args.checkMap && mapText && map) {
  const curSourceMd5 = md5(standardsText.replace(/\r\n/g, '\n'));
  const curProfileMd5 = md5(profileText.replace(/\r\n/g, '\n'));
  if (map.version !== VERSION) {
    add('FAIL', 'map.tool_version', `映射快照由 ${map.version || '未知版本'} 生成，当前工具 v${VERSION}：解析语义可能不同，请运行 --gen-map 重生成`, mapPath);
  }
  if (!map.source || !map.source.source_md5) {
    add('WARN', 'map.unverifiable', '映射快照缺 source_md5：无法校验新鲜度（旧格式），请运行 --gen-map 重生成', mapPath);
  } else if (map.source.source_md5 !== curSourceMd5) {
    add('FAIL', 'map.freshness', `${STANDARDS_REL} 已变化但映射快照未重生成：请运行 --gen-map 后再判定（否则按旧映射放行）`, mapPath);
  }
  if (map.profile === undefined || !map.profile.source_md5) {
    add('WARN', 'map.unverifiable', '映射快照缺 profile.source_md5：无法校验 profile 新鲜度（旧格式），请运行 --gen-map 重生成', mapPath);
  } else if (map.profile.source_md5 !== curProfileMd5) {
    add('FAIL', 'map.freshness', 'project-profile 已变化但映射快照未重生成：请运行 --gen-map 后再判定', mapPath);
  }
}

const universe = testUniverse();
const universeSet = new Set(universe);
const shared = sharedImporters(universe);
const e2e = e2eOf(universe);

for (const n of unknownSets) add('WARN', 'profile.namedSet', `closure.rules 引用了未定义的 namedSets.${n}（该部分义务无法解析）`, profilePath);
// crossFeatureSpecs：项目声明的跨特性定向 spec，机械校验其是否仍存在于测试树
const staleCross = cfg.crossFeatureSpecs.filter((f) => !universeSet.has(toSlash(f)));
for (const f of staleCross) add('WARN', 'profile.crossFeatureSpecs', `crossFeatureSpecs 声明的 spec 不在测试树中：${f}`, profilePath);

// ---------- --check-map：漂移检测（WARN，不阻断） ----------
if (args.checkMap && mapParseFailed) {
  // 快照存在但不可解析：map.parse 已记 FAIL，直接以 FAIL 退出（不静默 0、不崩溃）
  finish(1);
}
if (args.checkMap) {
  const fresh = buildMap();
  const drift = [];
  if (!fresh) drift.push({ kind: 'source', msg: 'markdown §3 不可解析' });
  else {
    if (!mapText) drift.push({ kind: 'map-missing', msg: `映射快照不存在：${toSlash(mapPath)}` });
    else {
      if (fresh.source.source_md5 !== map.source?.source_md5) drift.push({ kind: 'source-changed', msg: `${STANDARDS_REL} 内容变化（md5 ${map.source?.source_md5} → ${fresh.source.source_md5}）` });
      if (map.profile?.source_md5 !== undefined && map.profile.source_md5 !== fresh.profile.source_md5) {
        drift.push({ kind: 'profile-changed', msg: `project-profile 内容变化（md5 ${map.profile.source_md5} → ${fresh.profile.source_md5}）` });
      }
      if (fresh.source.row_count !== map.source?.row_count) drift.push({ kind: 'row-count', msg: `行数 ${map.source?.row_count} → ${fresh.source.row_count}` });
      const oldRows = map.rows || [];
      const newRows = fresh.rows;
      for (const nr of newRows) {
        const or = oldRows.find((x) => x.line === nr.line);
        if (!or) { drift.push({ kind: 'row-added', msg: `新增行 ${nr.line}: ${nr.pattern_cell}` }); continue; }
        for (const k of ['pattern_cell', 'required_text', 'closure_text']) {
          if (or[k] !== nr[k]) drift.push({ kind: 'row-text', msg: `行 ${nr.line} ${k} 变化` });
        }
        for (const k of ['patterns', 'required', 'closure', 'directives']) {
          const a = JSON.stringify(or[k] || []); const b = JSON.stringify(nr[k] || []);
          if (a !== b) drift.push({ kind: 'resolution', msg: `行 ${nr.line} ${k} 解析结果变化（markdown / profile / 测试树漂移）` });
        }
      }
      for (const or of oldRows) if (!newRows.find((x) => x.line === or.line)) drift.push({ kind: 'row-removed', msg: `删除行 ${or.line}: ${or.pattern_cell}` });
      const oldShared = JSON.stringify(map.repo?.shared_importers || []);
      const newShared = JSON.stringify(fresh.repo.shared_importers);
      if (oldShared !== newShared) drift.push({ kind: 'shared-closure', msg: `共享包引用闭包变化（${(map.repo?.shared_importers || []).length} → ${fresh.repo.shared_importers.length} 文件）` });
      const oldE2e = JSON.stringify(map.repo?.e2e_specs || []);
      if (oldE2e !== JSON.stringify(fresh.repo.e2e_specs)) drift.push({ kind: 'e2e-set', msg: 'E2E spec 文件集合变化' });
    }
  }
  for (const d of drift) add('WARN', `map.drift.${d.kind}`, d.msg, standardsPath);
  if (!drift.length) add('INFO', 'map.drift', '映射与 markdown §3 + profile 一致：0 drift', mapPath);
  const payload = {
    tool: TOOL, version: VERSION, root: toSlash(root), mode: 'check-map',
    profile: { path: toSlash(profilePath), name: profile.name, runtime: profile.runtime, hasUI: profile.hasUI },
    map_path: toSlash(mapPath), standards: toSlash(standardsPath),
    drift_count: drift.length, drift, status: drift.length ? 'DRIFT' : 'IN-SYNC', results,
  };
  if (args.json) emit(JSON.stringify(payload, null, 2) + '\n');
  else {
    const L = [`TEST-CLOSURE ${drift.length ? 'DRIFT' : 'IN-SYNC'} — ${drift.length} drift  (@${toSlash(root)})`];
    for (const r of results) L.push(`- [${r.level}] ${r.id}: ${r.msg}`);
    L.push('');
    L.push('说明：markdown 是人写事实源，profile 是机读事实源，本工具不修改它们；drift 为 WARN（不阻断），请由 spec-lead 决定重生成映射或更正表格/profile。');
    emit(L.join('\n') + '\n');
  }
  process.exit(0);
}

// ---------- 变更文件 ----------
let changedFiles = [];
let changeSource = null;
if (args.files) {
  changedFiles = args.files.split(',').map((s) => toSlash(s.trim().replace(/^\.\//, ''))).filter(Boolean);
  changeSource = 'explicit-files';
} else if (args.base) {
  const out = git(['diff', '--name-only', `${args.base}...HEAD`]);
  if (out === null) {
    add('FAIL', 'base.invalid', `git diff --name-only ${args.base}...HEAD 失败（rev 不存在？）`, null);
    finish(1);
  }
  changedFiles = out.split(/\r?\n/).map((s) => toSlash(s.trim())).filter(Boolean);
  changeSource = `git diff --name-only ${args.base}...HEAD`;
} else {
  add('FAIL', 'changes.required', '需要 --base <gitRev> 或 --files <a,b,c> 之一（不猜测变更面）', null);
  finish(1);
}
if (!changedFiles.length) add('WARN', 'changes.empty', '变更文件清单为空（无命中 → required 为空）', null);

// ---------- 匹配 + 展开 ----------
const ctx = { universe, universeSet, changedFiles, shared, e2e };
const matchedRows = [];
const requiredSet = new Set();
const directives = new Set();
const stale = [];
const perFile = {};
for (const row of map.rows || []) {
  const hits = changedFiles.filter((f) => (row.patterns || []).some((p) => matchGlob(p, f)));
  if (!hits.length) continue;
  const entries = [...(row.required || []), ...(row.closure || [])];
  const rowFiles = new Set();
  for (const entry of entries) {
    const r = expandEntry(entry, { ...ctx, row });
    r.files.forEach((f) => { requiredSet.add(f); rowFiles.add(f); });
    (r.directives || []).forEach((d) => directives.add(d));
    if (r.stale) stale.push({ line: row.line, entry: r.stale });
  }
  for (const d of row.directives || []) directives.add(d);
  matchedRows.push({ line: row.line, pattern_cell: row.pattern_cell, patterns: row.patterns, matched_files: hits, required_union: [...rowFiles].sort() });
  for (const f of hits) {
    if (!perFile[f]) perFile[f] = [];
    perFile[f].push({ line: row.line, pattern_cell: row.pattern_cell });
  }
}
for (const s of stale) add('WARN', 'map.stale', `映射条目在测试树中不存在：${s.entry}（行 ${s.line}）`, mapPath);

// 兜底（testing-standards §3 末句“映射缺失时按模块级保守选择”）：
// 变更文件本身就是测试文件 → 它必须跑。表格通常不含测试树自身的行，此为显式兜底而非新增表行。
const selfTests = changedFiles.filter((f) => universeSet.has(f));
for (const t of selfTests) requiredSet.add(t);
if (selfTests.length) add('INFO', 'closure.self-tests', `兜底：${selfTests.length} 个变更文件本身是测试 → 纳入必跑（${selfTests.join(', ')}）`, standardsPath);

const required = [...requiredSet].sort();
const unmatchedAll = changedFiles.filter((f) => !perFile[f] && !universeSet.has(f));
const unmatched = unmatchedAll.filter((f) => !NON_PRODUCT_RE.test(f) && !DOC_EXT_RE.test(f));
const unmatchedDocs = unmatchedAll.filter((f) => !unmatched.includes(f));
if (unmatchedDocs.length) add('INFO', 'closure.docs-only', `${unmatchedDocs.length} 个变更文件为文档/状态/证据类（${SDD_DIR}/specs/.github/*.md 等），映射表无对应行 → 不产生测试义务`, standardsPath);
if (unmatched.length) add('WARN', 'closure.unmatched', `${unmatched.length} 个产品变更文件未命中任何映射行 → 按 §3 兜底“模块级保守选择”人工补全：${unmatched.slice(0, 12).join(', ')}`, standardsPath);
// rules 为空时，prose 单元格无法机械解析 → 显式 WARN（契约 §5）
// 用当前 profile 即时重解析：磁盘快照可能由「含 rules 的旧 profile」生成，会掩盖 unresolved
if (!cfg.rules.length) {
  const fresh = parseSection3(standardsText);
  for (const r of (fresh && fresh.rows) || []) {
    const u = [...resolveCell(r.required_text).unresolved, ...resolveCell(r.closure_text).unresolved];
    if (u.length) add('WARN', 'closure.unresolved', `行 ${r.line} prose 无法解析（closure.rules 为空）：${u.slice(0, 6).join(' | ')}`, standardsPath);
  }
}

// ---------- reporter ----------
let execution = { verified: false };
if (args.reporter && args.reporter.length) {
  // 支持多个 reporter（可重复 --reporter 或逗号分隔）：多档位合并判定
  const executedSet = new Set();
  const shapes = [];
  const reporters = [];
  const unrecognized = [];
  const ambiguous = [];
  for (const raw of args.reporter) {
    const rp = path.resolve(raw);
    const text = read(rp);
    if (text === null) {
      add('FAIL', 'reporter.missing', `--reporter 文件不可读：${rp}`, rp);
      finish(2);
    }
    let json;
    try { json = JSON.parse(text); } catch (e) {
      add('FAIL', 'reporter.parse', `--reporter JSON 解析失败：${e.message}`, rp);
      finish(2);
    }
    const parsed = parseReporter(json, universe, universeSet);
    if (!parsed.shape) {
      add('FAIL', 'reporter.shape', 'reporter 既非 testResults[] 形状也非 suites[] 形状；无法验证执行', rp);
      finish(2);
    }
    for (const f of parsed.executed) executedSet.add(f);
    shapes.push(parsed.shape);
    reporters.push({ path: toSlash(rp), shape: parsed.shape, executed: parsed.executed.length, all_skipped: parsed.allSkipped.length });
    for (const f of parsed.allSkipped) add('WARN', 'reporter.skipped', `reporter 中该文件全部为 skipped/pending/todo → 不计为 executed：${f}`, rp);
    if (parsed.fileLevel) add('WARN', 'reporter.file_level', `${parsed.fileLevel} 条报告无逐用例状态（按文件级计为已执行；无法证明未 skip）`, rp);
    for (const u of parsed.unrecognized) { unrecognized.push(u); add('WARN', 'reporter.unrecognized', `reporter 中的文件无法归一化到仓库测试树：${u}`, rp); }
    for (const a of parsed.ambiguous) { ambiguous.push(a); add('WARN', 'reporter.ambiguous', `reporter 文件名多义（不猜归属）：${a.ambiguous} → ${a.candidates.join(' | ')}`, rp); }
  }
  const executed = [...executedSet].sort();
  const missing = required.filter((f) => !executedSet.has(f));
  const extra = executed.filter((f) => !requiredSet.has(f));
  execution = {
    verified: true,
    reporter: reporters.map((r) => r.path).join(', '),
    reporters,
    shape: shapes.join('+'),
    executed_count: executed.length,
    executed,
    missing,
    missing_count: missing.length,
    executed_not_required: extra,
    unrecognized,
    ambiguous,
  };
  if (missing.length) add('FAIL', 'closure.missing', `${missing.length} 个必跑测试未在 reporter 中出现（required − executed）：${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ' …' : ''}`, execution.reporter);
  else if (!required.length) add('UNVERIFIED', 'closure.empty-required', 'required 为空：reporter 无法证明任何必跑测试被执行（空集不可证）。请核对 §3 映射行、profile.tests.discover 与变更文件；确无测试义务时应在门禁记录中说明', standardsPath);
  else add('INFO', 'closure.executed', `required ${required.length} 全部在 reporter 中命中（executed ${executed.length}）`, execution.reporter);
} else {
  add('INFO', 'closure.unverified', '未提供 --reporter：仅输出 required 集合，**执行未验证**（不构成“已跑”证据）', null);
}

// ---------- 输出 ----------
const missingCount = execution.verified ? execution.missing_count : 0;
const fails = results.filter((r) => r.level === 'FAIL').length;
const warns = results.filter((r) => r.level === 'WARN').length;
const unverCount = results.filter((r) => r.level === 'UNVERIFIED').length;
const status = fails ? 'FAIL' : (unverCount ? 'UNVERIFIED' : (execution.verified ? 'PASS' : 'UNVERIFIED'));
const payload = {
  tool: TOOL, version: VERSION, root: toSlash(root), status,
  profile: { path: toSlash(profilePath), name: profile.name, runtime: profile.runtime, hasUI: profile.hasUI },
  change_source: changeSource, changed_files: changedFiles,
  map_path: toSlash(mapPath),
  map_source: map.source,
  cross_feature_specs: cfg.crossFeatureSpecs,
  matched_rows: matchedRows,
  per_file: perFile,
  required, required_count: required.length,
  self_test_fallback: selfTests,
  directives: [...directives].sort(),
  unmatched_files: unmatched,
  unmatched_doc_files: unmatchedDocs,
  execution,
  fails, warns, unverified: unverCount, results,
};

function markdown(p) {
  const L = [];
  L.push(`TEST-CLOSURE ${p.status} — required ${p.required_count}, ${p.execution.verified ? `executed ${p.execution.executed_count}, missing ${p.execution.missing_count}` : '执行未验证'}  (@${p.root})`);
  L.push('');
  L.push(`- profile：${p.profile.path}（${p.profile.name} / ${p.profile.runtime} / hasUI=${p.profile.hasUI}）`);
  L.push(`- 变更来源：${p.change_source}`);
  L.push(`- 变更文件（${p.changed_files.length}）：${p.changed_files.join(', ') || '（空）'}`);
  L.push(`- 映射：${p.map_path}（源 ${p.map_source.file} §${p.map_source.section}，${p.map_source.row_count} 行，${p.map_source.standards_version || '?'}）`);
  L.push(`- 命中映射行：${p.matched_rows.map((r) => r.line).join(', ') || '无'}`);
  L.push('');
  L.push('## 命中行');
  L.push('');
  for (const r of p.matched_rows) {
    L.push(`- L${r.line} \`${r.pattern_cell}\` ← ${r.matched_files.join(', ')}`);
    L.push(`  - 选择集 ${r.required_union.length}：${r.required_union.slice(0, 8).join(', ')}${r.required_union.length > 8 ? ' …' : ''}`);
  }
  if (!p.matched_rows.length) L.push('- 无');
  L.push('');
  L.push(`## 必跑集合（required ∪ closure，${p.required_count}）`);
  L.push('');
  for (const f of p.required) L.push(`- ${f}`);
  if (!p.required.length) L.push('- （空）');
  L.push('');
  if (p.directives.length) {
    L.push('## 非文件义务（directives，需人工/命令证据）');
    L.push('');
    for (const d of p.directives) L.push(`- ${d}`);
    L.push('');
  }
  if (p.execution.verified) {
    L.push(`## 执行核验（${p.execution.shape} reporter）`);
    L.push('');
    L.push(`- reporter：${p.execution.reporter}`);
    L.push(`- 实际执行文件：${p.execution.executed_count}`);
    L.push(`- **missing（required − executed）：${p.execution.missing_count}**`);
    for (const f of p.execution.missing) L.push(`  - MISSING ${f}`);
    if (p.execution.executed_not_required.length) L.push(`- 额外执行（不在 required 内， informational）：${p.execution.executed_not_required.length}`);
    L.push('');
  } else {
    L.push('## 执行核验');
    L.push('');
    L.push('- **未提供 --reporter：执行未验证。** 本输出只是“应跑清单”，不是“已跑证据”。');
    L.push('');
  }
  L.push('## 说明 / 告警');
  L.push('');
  for (const r of p.results) L.push(`- [${r.level}] ${r.id}: ${r.msg}`);
  if (!p.results.length) L.push('- 无');
  L.push('');
  return L.join('\n');
}

function finish(code, statusOverride) {
  const f = results.filter((x) => x.level === 'FAIL').length;
  const w = results.filter((x) => x.level === 'WARN').length;
  const u = results.filter((x) => x.level === 'UNVERIFIED').length;
  if (code === 2 || code === 1) {
    const label = statusOverride || (code === 2 ? 'UNABLE' : 'FAIL');
    if (args.json) emit(JSON.stringify({ tool: TOOL, version: VERSION, root: toSlash(root), status: label, fails: f, warns: w, unverified: u, results }, null, 2) + '\n');
    else {
      const L = [`TEST-CLOSURE ${label} — ${f} fail, ${w} warn  (@${toSlash(root)})`];
      for (const r of results) L.push(`- [${r.level}] ${r.id}: ${r.msg}${r.evidence ? ` — ${r.evidence}` : ''}`);
      emit(L.join('\n') + '\n');
    }
    process.exit(code);
  }
  if (args.json) emit(JSON.stringify(payload, null, 2) + '\n');
  else emit(markdown(payload));
  process.exit(fails ? 1 : (u ? 2 : 0));
}

finish(0);