#!/usr/bin/env node
/**
 * effort-report.mjs — SDD 特性工作量/开销度量（v1.1.0，无第三方依赖，只读）
 *
 * 目的：从**已存在的记录**推导每个特性的 effort 指标，让流程能看见自己的开销；
 *       不要求 agent 手填任何新字段（手填只会制造更多 paperwork）。
 *
 * 用法：
 *   node effort-report.mjs [--root <project>] [--feature <id>] [--range <gitRevRange>]
 *                          [--out <path>] [--json]
 *
 *   --root     项目根（默认 cwd）
 *   --feature  特性 id（默认读 .sdd/state/current.json 的 active.id）
 *   --range    显式提交范围（如 c39f2d4~1..c5aa225）；缺省时由 current.json
 *              delivery.merge_commit 推导：<merge>^1..<merge> + 其后到 HEAD 的 state-only 提交
 *   --out      输出文件（唯一允许写入的路径；不得位于 --root 内）
 *   --json     输出纯 JSON（默认 markdown 摘要表 + JSON blob）
 *
 * 数据来源（全部只读）：
 *   .sdd/state/state-log.md (+ state-log-archive.md)  → phases / elapsed
 *   git rev-list / show / diff --numstat              → commits / merge_payload
 *   .sdd/project-profile.json 的 profile.effort       → 产品/测试/过程路径分类
 *   .sdd/features/<id>/converge-report.md             → converge rounds / appended / trigger
 *   .sdd/features/<id>/process-audit.md               → gate_blocks（FAIL 分类）
 *   specs/<id>/**\/*.md, .sdd/features/<id>/**        → artifacts / screenshots / machine_checks
 *
 * 诚实性约束：
 *   - human_interventions 恒为 null（现有记录不可推导，不编造）
 *   - **提交/触发/merge 分类只来自 `profile.effort`（productPaths/testPaths/processPaths）**；
 *     该节缺失或非法 → 分类输出 `unclassified`/null 并 WARN，绝不回退内置目录布局或扩展名猜测（C2）
 *   - converge trigger 无显式证据时 = unknown（不猜）；判定依据优先“证据引用文件归属”
 *     （按 profile.effort 的 globs 判 product / test；过程记录按方法学路径名），无 locus 时用显式短语，仍竞争 → unknown
 *   - 阶段边界 slug 缺失时 = null + WARN（不猜）；历史 state-log 可能未使用 gate1/baseline/dispatch 约定
 *   - 同一特性多次交付循环（如主特性 + backlog 迭代）按 gate1 锚点切分 cycles，
 *     摘要取最后一个循环，全部循环见 phases.cycles
 *   - 范围无法推导时明确报 FAIL 并要求 --range（不猜范围）
 *   - bookkeeping 两种口径同时给出：路径口径 state_only（仅 .sdd/）与提交前缀口径 chore+docs
 *
 * 退出码：0 = 报告已产出（含 WARN）；1 = FAIL（关键输入缺失/范围不可推导）；2 = 无法检查（状态文件缺失）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import process from 'node:process';
import { execFileSync } from 'node:child_process';

const TOOL = 'effort-report';
const VERSION = '1.1.0';

// ---------- args ----------
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--feature') args.feature = argv[++i];
  else if (a === '--range') args.range = argv[++i];
  else if (a === '--out') args.out = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node effort-report.mjs [--root <project>] [--feature <id>] [--range <gitRevRange>] [--out <path>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const results = [];
const add = (level, id, msg, evidence) => results.push({ level, id, msg, evidence: evidence || null });

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
const toSlash = (p) => String(p).split(path.sep).join('/').replace(/\\/g, '/');

// 自实现最小 glob（** / * / ? / {a,b}），供 profile.effort 的路径分类使用
function globToRegExp(glob) {
  const g = toSlash(glob);
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if ('\\^$.|+()[]{}'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp('^' + re + '$');
}
function expandBraces(glob) {
  const g = toSlash(glob);
  const m = g.match(/\{([^{}]*)\}/);
  if (!m) return [g];
  return m[1].split(',').flatMap((alt) => expandBraces(g.slice(0, m.index) + alt + g.slice(m.index + m[0].length)));
}
function matchAny(globs, file) {
  const f = toSlash(file);
  return (globs || []).some((g) => expandBraces(g).some((x) => globToRegExp(x).test(f)));
}

function git(gitArgs) {
  try {
    return execFileSync('git', gitArgs, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).toString();
  } catch { return null; }
}

function walk(dir, out = []) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

// ---------- 输出守卫：项目只读 ----------
function emit(text) {
  if (args.out) {
    const outPath = path.resolve(args.out);
    const insideRepo = outPath === root || outPath.startsWith(root + path.sep);
    if (insideRepo) {
      console.error(`EFFORT-REPORT FAIL — --out 不得位于项目内（项目只读）：${outPath}`);
      process.exit(1);
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, text, 'utf8');
    console.log(`EFFORT-REPORT 已写入 ${outPath}`);
  } else {
    process.stdout.write(text);
  }
}

// ---------- 1. 特性 id ----------
const stateDir = path.join(root, '.sdd', 'state');
const currentPath = path.join(stateDir, 'current.json');
let current = null;
if (exists(currentPath)) {
  try { current = JSON.parse(read(currentPath) || '{}'); } catch (e) {
    add('FAIL', 'current.json.parse', `current.json 解析失败：${e.message}`, currentPath);
  }
} else {
  add('FAIL', 'state.current', '.sdd/state/current.json 缺失', currentPath);
}

const feature = args.feature || (current && current.active && current.active.id) || null;
if (!feature) {
  add('FAIL', 'feature.required', '无法确定特性 id：请传 --feature（current.json.active.id 缺失）', currentPath);
  finish(2);
}
const featureNum = (String(feature).match(/^(\d{3})/) || [])[1] || null;
const featDir = path.join(root, '.sdd', 'features', feature);
const specDir = path.join(root, 'specs', feature);
if (!exists(featDir)) add('WARN', 'feature.dir', `.sdd/features/${feature}/ 缺失（converge/gate/machine_checks 将为空）`, featDir);
if (!exists(specDir)) add('WARN', 'spec.dir', `specs/${feature}/ 缺失（specs artifacts 将为空）`, specDir);

// ---------- 2. state-log → phases ----------
// 标题形式：## YYYY-MM-DD HH:MM <slug> — <title>
// slug 容错：历史 state-log 可能有中文/带空格 slug（如「B13 核验」「converge R2」），一律纳入窗口，
// 但其阶段边界可能不存在 → 由 computePhases 报 WARN + null（不猜）
const HEADING_RE = /^##[ \t]+(\d{4}-\d{2}-\d{2}[ \t]+\d{2}:\d{2})[ \t]+(.+?)[ \t]+[—–-][ \t]+(.*)$/gm;

function parseLog(text, source) {
  if (!text) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const marks = [];
  let m;
  HEADING_RE.lastIndex = 0;
  while ((m = HEADING_RE.exec(normalized)) !== null) {
    marks.push({ raw: m[1], slug: m[2], title: m[3].trim(), index: m.index, end: m.index + m[0].length });
  }
  return marks.map((mk, i) => {
    const stop = i + 1 < marks.length ? marks[i + 1].index : normalized.length;
    const t = new Date(mk.raw.replace(/\s+/, 'T') + ':00').getTime();
    return {
      time: Number.isNaN(t) ? null : t,
      raw: mk.raw,
      slug: mk.slug,
      title: mk.title,
      body: normalized.slice(mk.end, stop).trim(),
      source,
      line: normalized.slice(0, mk.index).split('\n').length,
    };
  }).filter((e) => e.time !== null);
}

const activeLogPath = path.join(stateDir, 'state-log.md');
const archiveLogPath = path.join(stateDir, 'state-log-archive.md');
const activeEntries = parseLog(read(activeLogPath), '.sdd/state/state-log.md');
const archiveEntries = parseLog(read(archiveLogPath), '.sdd/state/state-log-archive.md');
if (!activeEntries.length) add('FAIL', 'state.log', 'state-log.md 无可解析标题（## YYYY-MM-DD HH:MM <slug> — <title>）', activeLogPath);

// 合并归档 + 活动（按时间排序；同时间同 slug 去重）
const allEntries = [];
const seen = new Set();
for (const e of [...archiveEntries, ...activeEntries]) {
  const k = `${e.raw}|${e.slug}`;
  if (seen.has(k)) continue;
  seen.add(k);
  allEntries.push(e);
}
allEntries.sort((a, b) => a.time - b.time);

const mentionsFeature = (e) => {
  const hay = `${e.title}`;
  if (hay.includes(feature)) return true;
  if (featureNum && new RegExp(`(^|[^0-9])${featureNum}([^0-9]|$)`).test(hay)) return true;
  return false;
};
// 标题中出现“别的特性”标识（全 id 或 3 位编号）→ 窗口边界
const otherFeatureToken = (e) => {
  const ids = [...e.title.matchAll(/\b(\d{3}-[a-z0-9][a-z0-9-]*)\b/g)].map((m) => m[1]);
  const other = ids.find((id) => id !== feature);
  if (other) return other;
  if (featureNum) {
    const nums = [...e.title.matchAll(/(^|[^0-9])(\d{3})([^0-9]|$)/g)].map((m) => m[2]);
    const otherNum = nums.find((n) => n !== featureNum);
    if (otherNum) return otherNum;
  }
  return null;
};

const ANCHOR_RE = /^(gate1-submit|gate1-pass|gate1-approved|gate1-draft|feature-start|entry-A-scoping)$/;
const DELIVERY_RE = /^(delivered|delivered-merged|final-state|push-complete)$/;

// 特性窗口：从本特性的 gate1/立项锚点起，连续到 final-state（或下一个别的特性锚点前）
function selectWindow(entries) {
  let start = entries.findIndex((e) => /^(gate1-submit|gate1-pass|gate1-approved)$/.test(e.slug) && mentionsFeature(e));
  if (start < 0) start = entries.findIndex((e) => ANCHOR_RE.test(e.slug) && mentionsFeature(e));
  if (start < 0) start = entries.findIndex((e) => mentionsFeature(e));
  if (start < 0) return { window: [], anchor: null, reason: 'no-feature-anchor' };
  const anchor = entries[start];
  const win = [anchor];
  for (let i = start + 1; i < entries.length; i++) {
    const e = entries[i];
    if (ANCHOR_RE.test(e.slug) && !mentionsFeature(e) && otherFeatureToken(e)) break;
    win.push(e);
    if (e.slug === 'final-state' && mentionsFeature(e)) break;
    if (e.slug === 'final-state') break;
  }
  return { window: win, anchor, reason: 'ok' };
}

// 同一特性可能有多次交付循环（如主特性 + backlog 迭代）：按 gate1 锚点切分
function splitCycles(entries) {
  const cycles = [];
  let cur = [];
  let sawDelivery = false;
  for (const e of entries) {
    if (ANCHOR_RE.test(e.slug) && mentionsFeature(e) && sawDelivery && cur.length) {
      cycles.push(cur); cur = []; sawDelivery = false;
    }
    cur.push(e);
    if (DELIVERY_RE.test(e.slug)) sawDelivery = true;
  }
  if (cur.length) cycles.push(cur);
  return cycles;
}

const { window: featureWindow, anchor, reason: winReason } = selectWindow(allEntries);
if (!featureWindow.length) {
  add('FAIL', 'phases.window', `state-log 中找不到 ${feature} 的条目（归档+活动共 ${allEntries.length} 条）`, activeLogPath);
} else {
  if (!anchor || !/^(gate1-submit|gate1-pass|gate1-approved)$/.test(anchor.slug)) {
    add('WARN', 'phases.anchor', `特性窗口锚点非 gate1-submit/gate1-pass/gate1-approved（实际 ${anchor ? anchor.slug : 'none'}）`, activeLogPath);
  }
  if (winReason !== 'ok') add('WARN', 'phases.window', `特性窗口选择降级：${winReason}`, activeLogPath);
  const rotated = featureWindow.some((e) => e.source.endsWith('state-log-archive.md'));
  if (rotated) add('INFO', 'phases.rotated', `特性窗口跨 state-log 轮换：归档命中 ${featureWindow.filter((e) => e.source.endsWith('archive.md')).length} 条`, archiveLogPath);
}

// slug 别名兼容：dispatch-b*/b*-verified，以及 batch-dispatch/batch-verify/verify 等历史写法
const RE_DISPATCH = /^(dispatch-b\d+|batch-dispatch|implement-dispatch|b\d+-dispatch)/;
const RE_VERIFIED = /^(b\d+-verified|batch-verify|converge-fix-verify|converge-verify|verify)|核验$|复验$/;
const RE_AUDIT_START = /^(auditor-created|converge-complete|converge-r\d+|converge-dispatch|converge-round)/;

function computePhases(entries, label) {
  const firstSlug = (re) => entries.find((e) => re.test(e.slug)) || null;
  const lastSlug = (re) => [...entries].reverse().find((e) => re.test(e.slug)) || null;
  const phase = (name, startEntry, endEntry, startRe, endRe) => {
    if (!startEntry || !endEntry) {
      add('WARN', `phases.${name}`, `${label} 阶段 ${name} 边界缺失（start=${startEntry ? startEntry.slug : 'null'} end=${endEntry ? endEntry.slug : 'null'}；期望 ${startRe} → ${endRe}）`, activeLogPath);
      return { name, start: null, end: null, minutes: null, start_slug: startEntry ? startEntry.slug : null, end_slug: endEntry ? endEntry.slug : null };
    }
    const minutes = Math.round((endEntry.time - startEntry.time) / 60000);
    if (minutes < 0) add('WARN', `phases.${name}`, `${label} 阶段 ${name} 时长为负（${minutes}m）：标题时间乱序`, activeLogPath);
    return { name, start: startEntry.raw, end: endEntry.raw, start_slug: startEntry.slug, end_slug: endEntry.slug, minutes };
  };
  const plan = phase('plan-pipeline', firstSlug(/^(gate1-submit|gate1-pass|gate1-approved)$/), firstSlug(/^baseline/), 'gate1-submit|gate1-pass', 'baseline');
  const impl = phase('implement', firstSlug(RE_DISPATCH), lastSlug(RE_VERIFIED), 'dispatch-b*', 'b*-verified');
  const audit = phase('audit-gate-delivery', firstSlug(RE_AUDIT_START), firstSlug(/^final-state$/) || entries[entries.length - 1] || null, 'auditor-created|converge-complete', 'final-state|last');
  const elapsed = entries.length ? Math.round((entries[entries.length - 1].time - entries[0].time) / 60000) : null;
  const sum = [plan, impl, audit].reduce((s, p) => s + (p.minutes || 0), 0);
  return {
    cycle: label,
    plan_pipeline: plan,
    implement: impl,
    audit_gate_delivery: audit,
    total_elapsed_minutes: elapsed,
    phase_sum_minutes: sum,
    unassigned_gap_minutes: elapsed === null ? null : elapsed - sum,
    window: {
      entries: entries.length,
      first: entries.length ? entries[0].raw : null,
      last: entries.length ? entries[entries.length - 1].raw : null,
      sources: [...new Set(entries.map((e) => e.source))],
      slugs: entries.map((e) => `${e.raw} ${e.slug}`),
    },
  };
}

const cycles = splitCycles(featureWindow);
const cycleReports = cycles.map((c, i) => computePhases(c, cycles.length > 1 ? `cycle-${i + 1}` : 'single'));
// headline = 最后一个交付循环（历史特性可能含主特性 + backlog 迭代两轮）
const headline = cycleReports[cycleReports.length - 1] || computePhases([], 'empty');
if (cycles.length > 1) {
  add('INFO', 'phases.cycles', `${feature} 在 state-log 中有 ${cycles.length} 个交付循环（${cycleReports.map((c) => `${c.cycle}: ${c.window.first}→${c.window.last} ${c.total_elapsed_minutes}m`).join('；')}）；摘要表取最后一个循环，全部见 phases.cycles`, activeLogPath);
}
const win = headline.window.slugs.length ? cycles[cycles.length - 1] : [];
const phases = {
  ...headline,
  cycles: cycleReports,
  feature_window: {
    entries: featureWindow.length,
    first: featureWindow.length ? featureWindow[0].raw : null,
    last: featureWindow.length ? featureWindow[featureWindow.length - 1].raw : null,
    elapsed_minutes: featureWindow.length ? Math.round((featureWindow[featureWindow.length - 1].time - featureWindow[0].time) / 60000) : null,
  },
};

// ---------- 3. commits（分类输入来自 profile.effort；缺失即 UNVERIFIED，不回退内置布局） ----------
const profilePath = path.join(root, '.sdd', 'project-profile.json');
const effortCfg = (() => {
  const text = read(profilePath);
  if (text === null) return { available: false, reason: '缺 .sdd/project-profile.json' };
  let p;
  try { p = JSON.parse(text); } catch (e) { return { available: false, reason: `profile 不可解析：${e.message}` }; }
  const e = p && p.effort;
  if (!e || typeof e !== 'object') return { available: false, reason: 'profile.effort 节缺失' };
  const strArr = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.trim());
  if (!strArr(e.productPaths)) return { available: false, reason: 'profile.effort.productPaths 缺失/为空' };
  if (e.testPaths !== undefined && !strArr(e.testPaths)) return { available: false, reason: 'profile.effort.testPaths 非法' };
  if (e.processPaths !== undefined && !strArr(e.processPaths)) return { available: false, reason: 'profile.effort.processPaths 非法' };
  return { available: true, reason: null, product: e.productPaths, test: e.testPaths || [], process: e.processPaths || [] };
})();
if (!effortCfg.available) {
  add('WARN', 'effort.profile', `提交/触发/merge 分类为 unclassified（${effortCfg.reason}）：不由工具猜测项目布局；请在 .sdd/project-profile.json 的 effort.productPaths（可选 testPaths/processPaths）声明`, profilePath);
}
const isProductPath = (f) => effortCfg.available && matchAny(effortCfg.product, f);
const isTestPath = (f) => effortCfg.available && matchAny(effortCfg.test, f);
const isStatePath = (f) => f.startsWith('.sdd/');
const isSpecPath = (f) => f.startsWith('specs/');

function classifyFiles(files) {
  if (!files.length) return 'empty';
  if (files.every(isStatePath)) return 'state_only';
  // specs/ 是 spec-kit 自有位置（方法学约定），与项目布局无关，可在无 profile 时照常归类
  if (!effortCfg.available) return files.every((f) => isSpecPath(f) || isStatePath(f)) ? 'spec' : 'unclassified';
  if (files.some(isProductPath)) return 'product';
  if (files.some(isSpecPath)) return 'spec';
  return 'other';
}

function commitFiles(sha) {
  const parents = (git(['rev-list', '--parents', '-n', '1', sha]) || '').trim().split(/\s+/).filter(Boolean);
  const isMerge = parents.length > 2;
  let out;
  if (isMerge) out = git(['diff', '--name-only', `${sha}^1`, sha]);
  else out = git(['show', '--pretty=format:', '--name-only', sha]);
  const files = (out || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return { files, isMerge };
}

function commitMeta(sha) {
  const raw = git(['show', '-s', '--format=%h%x09%s%x09%cI', sha]);
  if (!raw) return null;
  const [short, subject, date] = raw.trim().split('\t');
  return { sha: short, subject, committed_at: date };
}

// 范围解析
let rangeInfo = { requested: args.range || null, expression: null, source: null, base: null, head: null, post_merge_state_only: null };
let commitShas = [];
const mergeCommitRaw = current && current.delivery && current.delivery.merge_commit ? String(current.delivery.merge_commit) : null;
// current.json 只描述活动特性；非活动特性不得借用其 merge_commit
const mergeApplies = !!(current && current.active && current.active.id && String(current.active.id) === String(feature));
const mergeCommit = mergeApplies ? mergeCommitRaw : null;
if (mergeCommitRaw && !mergeApplies) {
  add('INFO', 'merge_payload.foreign', `current.json.delivery.merge_commit=${mergeCommitRaw} 属活动特性 ${current.active.id}，不适用于 ${feature}；merge_payload 不可得（如需请用 --range 并自行指定 merge）`, currentPath);
}

if (args.range) {
  rangeInfo.expression = args.range;
  rangeInfo.source = 'explicit';
  const listed = git(['rev-list', args.range]);
  if (listed === null) {
    add('FAIL', 'range.invalid', `--range 无法解析：${args.range}`, null);
  } else {
    commitShas = listed.split(/\r?\n/).filter(Boolean).reverse(); // 旧→新
    const parts = args.range.split('..');
    rangeInfo.base = parts[0] || null;
    rangeInfo.head = parts[1] || 'HEAD';
  }
} else if (current && current.active && current.active.id && String(current.active.id) !== String(feature)) {
  add('FAIL', 'range.required', `--feature ${feature} 非 current.json 活动特性（${current.active.id}）：delivery.merge_commit 属活动特性，不可用于本特性；请显式传 --range <gitRevRange>（不猜测范围）`, currentPath);
} else if (mergeCommit && git(['rev-parse', '--verify', `${mergeCommit}^{commit}`])) {
  const base = `${mergeCommit}^1`;
  const inMerge = (git(['rev-list', `${base}..${mergeCommit}`]) || '').split(/\r?\n/).filter(Boolean);
  const after = (git(['rev-list', `${mergeCommit}..HEAD`]) || '').split(/\r?\n/).filter(Boolean).reverse();
  const tail = [];
  for (const sha of after) {
    const { files } = commitFiles(sha);
    if (files.length && files.every(isStatePath)) tail.push(sha);
    else break; // 遇到非 state-only 提交即停止（不猜）
  }
  commitShas = [...inMerge.reverse(), ...tail];
  rangeInfo = {
    requested: null,
    expression: tail.length ? `${base}..HEAD` : `${base}..${mergeCommit}`,
    source: 'derived-from-merge_commit',
    base,
    head: tail.length ? 'HEAD' : mergeCommit,
    merge_commit: mergeCommit,
    post_merge_state_only: tail.length,
    post_merge_non_state_only_skipped: after.length - tail.length,
  };
  add('INFO', 'range.derived', `范围由 current.json.delivery.merge_commit=${mergeCommit} 推导：${rangeInfo.expression}（merge 内 ${inMerge.length} + 其后 state-only ${tail.length}）`, currentPath);
  if (after.length - tail.length > 0) add('WARN', 'range.tail', `merge 之后有 ${after.length - tail.length} 个非 state-only 提交未纳入（需 --range 显式指定）`, null);
} else {
  add('FAIL', 'range.required', '未提供 --range 且 current.json.delivery.merge_commit 缺失/不可解析；请显式传 --range <gitRevRange>（不猜测范围）', currentPath);
}

const commitItems = [];
const byClass = { product: 0, spec: 0, state_only: 0, other: 0, unclassified: 0, empty: 0 };
const bySubject = {};
for (const sha of commitShas) {
  const meta = commitMeta(sha);
  if (!meta) { add('WARN', 'commits.meta', `提交元数据读取失败：${sha}`, null); continue; }
  const { files, isMerge } = commitFiles(sha);
  const cls = classifyFiles(files);
  byClass[cls] = (byClass[cls] || 0) + 1;
  const prefix = (meta.subject.match(/^([a-z]+)(\([^)]*\))?[!:]/) || [])[1] || (isMerge ? 'merge' : 'other');
  bySubject[prefix] = (bySubject[prefix] || 0) + 1;
  commitItems.push({
    sha: meta.sha,
    subject: meta.subject,
    committed_at: meta.committed_at,
    class: cls,
    subject_prefix: prefix,
    is_merge: isMerge,
    files: files.length,
    product_files: effortCfg.available ? files.filter(isProductPath).length : null,
    spec_files: files.filter(isSpecPath).length,
    sdd_files: files.filter(isStatePath).length,
  });
}
const commits = {
  total: commitItems.length,
  classification: effortCfg.available ? 'profile.effort' : 'unverified',
  classification_reason: effortCfg.reason,
  by_class: byClass,
  by_subject_prefix: bySubject,
  // 独立复核口径：chore/docs 前缀（含 specs-only 的文档提交），与纯路径口径 state_only 可能不同
  bookkeeping_by_subject: (bySubject.chore || 0) + (bySubject.docs || 0),
  state_only_by_path: byClass.state_only || 0,
  items: commitItems,
};
if (commits.total && commits.bookkeeping_by_subject !== commits.state_only_by_path) {
  add('INFO', 'commits.bookkeeping', `bookkeeping 两种口径不同：路径口径 state_only=${commits.state_only_by_path}，提交前缀口径 chore+docs=${commits.bookkeeping_by_subject}（差额为仅改 specs/ 的文档提交）`, null);
}

// ---------- 4. merge_payload ----------
function numstat(base, head) {
  const out = git(['diff', '--numstat', base, head]);
  if (out === null) return null;
  const rows = [];
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [a, d, ...rest] = line.split('\t');
    const file = rest.join('\t');
    if (!file) continue;
    rows.push({ file, insertions: a === '-' ? null : Number(a), deletions: d === '-' ? null : Number(d), binary: a === '-' });
  }
  return rows;
}

let mergePayload = { merge_commit: mergeCommit, available: false, classification: effortCfg.available ? 'profile.effort' : 'unverified' };
const payloadMerge = mergeCommit && git(['rev-parse', '--verify', `${mergeCommit}^{commit}`]) ? mergeCommit : null;
if (payloadMerge) {
  const rows = numstat(`${payloadMerge}^1`, payloadMerge);
  if (rows) {
    const prod = effortCfg.available ? rows.filter((r) => isProductPath(r.file)) : null;
    const sum = (arr, k) => arr.reduce((s, r) => s + (r[k] || 0), 0);
    mergePayload = {
      merge_commit: payloadMerge,
      available: true,
      classification: effortCfg.available ? 'profile.effort' : 'unverified',
      diff: `${payloadMerge}^1..${payloadMerge}`,
      files: rows.length,
      insertions: sum(rows, 'insertions'),
      deletions: sum(rows, 'deletions'),
      binary_files: rows.filter((r) => r.binary).length,
      product: prod ? { files: prod.length, insertions: sum(prod, 'insertions'), deletions: sum(prod, 'deletions') } : null,
      product_files: prod ? prod.map((r) => ({ file: r.file, insertions: r.insertions, deletions: r.deletions })) : null,
      non_product_files: prod ? rows.length - prod.length : null,
    };
  } else add('WARN', 'merge_payload.diff', `git diff --numstat ${payloadMerge}^1 ${payloadMerge} 失败`, null);
} else {
  add('WARN', 'merge_payload.missing', 'current.json.delivery.merge_commit 缺失/不可解析；merge_payload 不可得', currentPath);
}

// ---------- 5. converge ----------
function expandTIds(text) {
  const ids = new Set();
  const rangeRe = /T(\d{3})\s*[–—\-~]\s*T(\d{3})/g;
  let m;
  while ((m = rangeRe.exec(text)) !== null) {
    const a = Number(m[1]); const b = Number(m[2]);
    if (b >= a && b - a < 200) for (let i = a; i <= b; i++) ids.add(`T${String(i).padStart(3, '0')}`);
  }
  const stripped = text.replace(rangeRe, ' ');
  for (const t of stripped.match(/T\d{3}/g) || []) ids.add(t);
  return [...ids].sort();
}

function tableRows(segment) {
  const lines = segment.split('\n');
  const tables = [];
  let cur = null;
  for (const line of lines) {
    if (line.trim().startsWith('|')) {
      const cells = line.split('|').map((s) => s.trim()).slice(1, -1);
      if (!cur) { cur = { header: cells, rows: [] }; tables.push(cur); }
      else if (cells.every((c) => /^:?-{2,}:?$/.test(c))) { /* separator */ }
      else cur.rows.push(cells);
    } else cur = null;
  }
  return tables;
}

// 触发类别：优先用“证据里引用的文件归属”（客观 locus，product/test 由 profile.effort 判定），
// 无 locus 时用显式短语；仍不确定 → unknown（不猜）
const LOCUS_PROCESS_RE = /(skill-runs|state-log|current\.json|process-audit|converge-report|requirements\.md|testing-standards|constitution)/i;
const isProcessPath = (f) => LOCUS_PROCESS_RE.test(f) || (effortCfg.available && matchAny(effortCfg.process, f));
const PHRASE_RULES = [
  { cls: 'test-debt', re: /(旧\s*spec|spec\/flake|flake|测试覆盖缺口|test 覆盖缺口|测试修复|测试债|选择器(更新|适配)|E2E (失败|回归)|测试变更)/gi },
  { cls: 'product', re: /(产品变更|产品行为|产品代码|实现差距|视觉破版|AA (违规|未达标)|横向溢出|行为复核)/gi },
  { cls: 'bookkeeping', re: /(回写|虚报|证据造假|机检|状态文件|规格措辞|文档澄清)/gi },
];

function classifyTrigger(evidence) {
  if (!evidence || !evidence.trim()) return { trigger: 'unknown', evidence: null, hits: {}, loci: {} };
  // 1) locus：证据中引用的文件路径归属（product/test 只看 profile.effort 的 globs）
  const loci = { product: new Set(), 'test-debt': new Set(), bookkeeping: new Set() };
  for (const m of evidence.matchAll(/([A-Za-z0-9_@./-]+\.[A-Za-z0-9]+)/g)) {
    const f = m[1];
    if (/tasks\.md$/i.test(f)) continue; // 追加机制本身，不是触发原因
    if (isTestPath(f)) loci['test-debt'].add(f);
    else if (isProcessPath(f)) loci.bookkeeping.add(f);
    else if (isProductPath(f)) loci.product.add(f);
  }
  const lociCounts = Object.fromEntries(Object.entries(loci).map(([k, v]) => [k, v.size]));
  const nonZero = Object.entries(lociCounts).filter(([, n]) => n > 0);
  const lociOut = Object.fromEntries(Object.entries(loci).map(([k, v]) => [k, [...v].sort()]));
  if (nonZero.length === 1) {
    return { trigger: nonZero[0][0], evidence: evidence.slice(0, 1200), hits: lociCounts, loci: lociOut, basis: 'file-locus' };
  }
  // 2) 显式短语（locus 缺失或多类竞争时）
  const hits = {};
  const snippets = {};
  for (const rule of PHRASE_RULES) {
    const ms = [...evidence.matchAll(rule.re)];
    hits[rule.cls] = ms.length;
    if (ms.length) snippets[rule.cls] = [...new Set(ms.map((m) => m[0]))].slice(0, 8);
  }
  const best = Object.entries(hits).sort((a, b) => b[1] - a[1])[0];
  const tied = Object.entries(hits).filter(([, n]) => n === best[1]).length > 1;
  if (best[1] && !tied) {
    return { trigger: best[0], evidence: evidence.slice(0, 1200), hits, snippets, loci: lociOut, basis: 'explicit-phrase' };
  }
  return { trigger: 'unknown', evidence: evidence.slice(0, 1200), hits, snippets, loci: lociOut, basis: nonZero.length > 1 ? 'locus-ambiguous' : 'no-evidence' };
}

function roundLabel(title) {
  let m = title.match(/converge-(iteration-)?R(\d+)/);
  if (m) return (m[1] ? 'iteration-R' : 'R') + m[2];
  m = title.match(/迭代\s*R(\d+)/);
  if (m) return `iteration-R${m[1]}`;
  m = title.match(/\bR(\d+)\b/);
  if (m) return `R${m[1]}`;
  return null;
}

function parseConverge(text) {
  if (!text) return { available: false, rounds: 0, appended_tasks: 0, rounds_detail: [] };
  const norm = text.replace(/\r\n/g, '\n');
  // 一级标题分段（含“迭代 Rn”）；二级标题（如 ## R4 终局块）不作为新段
  const segMarks = [...norm.matchAll(/^#[ \t]+([^\n]*)$/gm)]
    .map((m) => ({ label: roundLabel(m[1]), index: m.index, title: m[1] }))
    .filter((m) => m.label);
  const segments = [];
  if (segMarks.length) {
    segments.push({ round: roundLabel(norm.slice(0, segMarks[0].index).split('\n').slice(0, 12).join('\n')) || 'R1', text: norm.slice(0, segMarks[0].index) });
    segMarks.forEach((mk, i) => {
      const stop = i + 1 < segMarks.length ? segMarks[i + 1].index : norm.length;
      segments.push({ round: mk.label, text: norm.slice(mk.index, stop) });
    });
  } else {
    const head = norm.split('\n').slice(0, 12).join('\n');
    segments.push({ round: roundLabel(head) || 'R1', text: norm });
  }

  const detail = segments.map((seg) => {
    const ids = new Set();
    let declaredCount = 0;
    const evidenceParts = [];
    for (const m of seg.text.matchAll(/Tasks appended（(\d+)\s*项[^）]*）/g)) {
      declaredCount += Number(m[1]);
      evidenceParts.push(m[0]);
      for (const id of expandTIds(m[0])) ids.add(id);
    }
    // 发现明细表：追加任务列（主证据）
    for (const tb of tableRows(seg.text)) {
      const col = tb.header.findIndex((h) => /追加任务/.test(h));
      if (col < 0) continue;
      for (const row of tb.rows) {
        const cell = row[col] || '';
        const got = expandTIds(cell);
        if (got.length) {
          got.forEach((id) => ids.add(id));
          evidenceParts.push(row.join(' | '));
        }
      }
    }
    // “追加 Phase N（Txxx–Tyyy）” 类叙述：只取紧跟“追加”之后的 id（避免误收同句其它任务引用）
    for (const line of seg.text.split('\n')) {
      for (const m of line.matchAll(/追加[^。；\n]{0,12}?(T\d{3}(?:\s*[–—\-~]\s*T\d{3})?)/g)) {
        expandTIds(m[1]).forEach((id) => ids.add(id));
        evidenceParts.push(line.trim());
      }
    }
    const appended = ids.size || declaredCount;
    const converged = /Converged/.test(seg.text) && !/Tasks appended/.test(seg.text);
    const terminal = /Tasks appended/.test(seg.text) ? 'tasks-appended' : (converged ? 'converged' : 'unknown');
    let trig;
    if (appended === 0 && terminal === 'converged') {
      trig = { trigger: 'none', evidence: '终态 Converged 且 0 追加任务：本轮无再触发（无追加证据可分类）', hits: {}, basis: 'converged-no-append' };
    } else {
      trig = classifyTrigger(evidenceParts.join('\n'));
    }
    return {
      round: seg.round,
      terminal,
      appended_tasks: appended,
      appended_task_ids: [...ids].sort(),
      declared_appended_count: declaredCount,
      trigger: trig.trigger,
      trigger_basis: trig.basis || null,
      trigger_evidence: trig.evidence,
      trigger_hits: trig.hits || {},
      trigger_loci: trig.loci || {},
    };
  });

  // 同一 round 多段合并
  const merged = [];
  for (const d of detail) {
    const prev = merged.find((x) => x.round === d.round);
    if (!prev) { merged.push({ ...d }); continue; }
    prev.appended_task_ids = [...new Set([...prev.appended_task_ids, ...d.appended_task_ids])].sort();
    prev.appended_tasks = prev.appended_task_ids.length || Math.max(prev.appended_tasks, d.appended_tasks);
    if (prev.trigger === 'none' || prev.trigger === 'unknown') { prev.trigger = d.trigger; prev.trigger_evidence = d.trigger_evidence; prev.trigger_basis = d.trigger_basis; }
    if (d.terminal === 'tasks-appended') prev.terminal = 'tasks-appended';
  }
  const rank = (r) => (r.startsWith('iteration-') ? 1000 : 0) + Number(r.replace(/\D/g, '') || 0);
  merged.sort((a, b) => rank(a.round) - rank(b.round));
  return {
    available: true,
    rounds: merged.length,
    round_ids: merged.map((m) => m.round),
    appended_tasks: merged.reduce((s, m) => s + m.appended_tasks, 0),
    rounds_detail: merged,
  };
}

const convergePath = path.join(featDir, 'converge-report.md');
const converge = parseConverge(read(convergePath));
if (!converge.available) add('WARN', 'converge.missing', `converge-report.md 缺失/为空：${rel(convergePath)}`, convergePath);
for (const r of converge.rounds_detail || []) {
  if (r.trigger === 'unknown') add('WARN', 'converge.trigger', `${r.round} 追加 ${r.appended_tasks} 项但触发类别无显式证据 → unknown（不猜）`, convergePath);
}

// ---------- 6. gate_blocks ----------
const BOOKKEEPING_RE = /(skill-runs|skill-audit|doc-lint|state-lint|repo-audit|process-audit|回写|虚报|证据造假|FR-\d|SC-\d|状态文件|台账|文档|规格措辞|机检|Skill 调用|skill\b|批次报告|时间回填|匹配伪差异|会话 JSONL|豁免)/i;
const PRODUCT_RE_BLOCK = /(产品|E2E|L5|测试失败|实现|源码|断言|构建失败|typecheck|lint 失败)/i;
// 计数汇总单元格（如 “FAIL 1 / WARN 3 / PASS 31”）不是 FAIL 明细项
const COUNT_SUMMARY_RE = /^(?:\*\*)?FAIL(?:\*\*)?\s*\d+\s*\//;

function parseProcessAudit(text) {
  if (!text) return { available: false, fail_items: 0, bookkeeping: 0, product: 0, unknown: 0, items: [], declared_fail_counts: [] };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const items = [];
  const declared = [];
  lines.forEach((line, i) => {
    const ln = i + 1;
    const tool = line.match(/^\s*[-*]\s*\[FAIL\]\s*([^:：]+)[:：]\s*(.*)$/);
    if (tool) items.push({ line: ln, id: tool[1].trim(), text: tool[2].trim(), source: 'tool-line' });
    if (line.trim().startsWith('|')) {
      const cells = line.split('|').map((s) => s.trim()).slice(1, -1);
      const idx = cells.findIndex((c) => /^(?:\*\*)?FAIL(?:\*\*)?(?:[「（(:：\s]|$)/.test(c) && !COUNT_SUMMARY_RE.test(c));
      if (idx >= 0) items.push({ line: ln, id: cells[0] || '', text: cells.filter((_, j) => j !== idx).join(' | '), source: 'table-row' });
    }
    for (const m of line.matchAll(/FAIL\s*(\d+)/g)) declared.push({ line: ln, value: Number(m[1]), form: 'FAIL n' });
    for (const m of line.matchAll(/(\d+)\s*FAIL\b/g)) declared.push({ line: ln, value: Number(m[1]), form: 'n FAIL' });
    if (/总判定：\s*\*?\*?FAIL/.test(line)) declared.push({ line: ln, value: null, form: '总判定 FAIL' });
  });
  for (const it of items) {
    const bk = BOOKKEEPING_RE.test(it.text) || BOOKKEEPING_RE.test(it.id);
    const pd = PRODUCT_RE_BLOCK.test(it.text);
    it.class = bk && !pd ? 'bookkeeping' : (pd && !bk ? 'product' : (bk && pd ? 'unknown' : 'unknown'));
    if (bk && pd) it.class_reason = '同时命中 bookkeeping 与 product 关键词 → unknown';
    else if (!bk && !pd) it.class_reason = '无显式类别证据 → unknown';
  }
  return {
    available: true,
    fail_items: items.length,
    bookkeeping: items.filter((i) => i.class === 'bookkeeping').length,
    product: items.filter((i) => i.class === 'product').length,
    unknown: items.filter((i) => i.class === 'unknown').length,
    items,
    declared_fail_counts: declared,
  };
}

const auditPath = path.join(featDir, 'process-audit.md');
const gateBlocks = parseProcessAudit(read(auditPath));
if (!gateBlocks.available) add('WARN', 'gate_blocks.missing', `process-audit.md 缺失/为空：${rel(auditPath)}`, auditPath);
for (const it of gateBlocks.items) {
  if (it.class === 'unknown') add('WARN', 'gate_blocks.class', `FAIL 项类别不可判定（line ${it.line}）→ unknown`, auditPath);
}

// ---------- 7. artifacts ----------
function collect(dir, re) {
  if (!exists(dir)) return { files: 0, bytes: 0, list: [] };
  const list = walk(dir).filter((p) => re.test(path.basename(p)));
  let bytes = 0;
  const items = list.map((p) => {
    let sz = 0;
    try { sz = fs.statSync(p).size; } catch { /* ignore */ }
    bytes += sz;
    return { file: rel(p), bytes: sz };
  }).sort((a, b) => a.file.localeCompare(b.file));
  return { files: items.length, bytes, list: items };
}

const specsMd = collect(specDir, /\.md$/i);
const sddMd = collect(featDir, /\.md$/i);
const shotA = collect(specDir, /\.png$/i);
const shotB = collect(featDir, /\.png$/i);
const shotMap = new Map();
for (const s of [...shotA.list, ...shotB.list]) shotMap.set(s.file, s.bytes);
const screenshots = { files: shotMap.size, bytes: [...shotMap.values()].reduce((a, b) => a + b, 0), list: [...shotMap.entries()].map(([file, bytes]) => ({ file, bytes })).sort((a, b) => a.file.localeCompare(b.file)) };
const artifacts = {
  specs_md: { files: specsMd.files, bytes: specsMd.bytes, dir: `specs/${feature}`, list: specsMd.list },
  sdd_features_md: { files: sddMd.files, bytes: sddMd.bytes, dir: `.sdd/features/${feature}`, list: sddMd.list },
  screenshots,
  total_md_files: specsMd.files + sddMd.files,
  total_md_bytes: specsMd.bytes + sddMd.bytes,
};

// ---------- 8. machine_checks ----------
const MC_RE = /(state-lint|doc-lint|skill-audit|repo-audit|machine-checks)/i;
const mcFiles = exists(featDir) ? walk(featDir).filter((p) => MC_RE.test(path.basename(p))) : [];
const byTool = {};
const byHash = new Map();
for (const p of mcFiles) {
  const base = path.basename(p);
  const tool = (base.match(MC_RE) || [])[1].toLowerCase();
  byTool[tool] = (byTool[tool] || 0) + 1;
  let buf;
  try { buf = fs.readFileSync(p); } catch { continue; }
  const h = md5(buf);
  if (!byHash.has(h)) byHash.set(h, []);
  byHash.get(h).push(rel(p));
}
const dupGroups = [...byHash.entries()].filter(([, files]) => files.length > 1).map(([h, files]) => ({ md5: h, copies: files.length, files: files.sort() }));
const machineChecks = {
  files: mcFiles.length,
  unique_contents: byHash.size,
  duplicate_copies: mcFiles.length - byHash.size,
  duplicate_groups: dupGroups.length,
  by_tool: byTool,
  duplicates: dupGroups,
  list: mcFiles.map((p) => rel(p)).sort(),
};
if (machineChecks.duplicate_copies > 0) {
  add('INFO', 'machine_checks.duplicates', `${machineChecks.files} 份机检输出中 ${machineChecks.duplicate_copies} 份为逐字节重复（${machineChecks.unique_contents} 个唯一内容 / ${dupGroups.length} 组）`, featDir);
}

// ---------- 9. human_interventions（不可推导） ----------
const humanInterventions = null;
add('INFO', 'human_interventions', 'human_interventions=null：现有记录（state-log/current.json/converge/process-audit）不含可机械推导的人工介入计数；不编造。如需该指标须新增记录源（本工具不要求手填）。', null);

// ---------- 汇总 ----------
const report = {
  tool: TOOL,
  version: VERSION,
  root: root.split(path.sep).join('/'),
  feature,
  range: rangeInfo,
  phases,
  commits,
  merge_payload: mergePayload,
  converge,
  gate_blocks: gateBlocks,
  artifacts,
  machine_checks: machineChecks,
  human_interventions: humanInterventions,
  results,
};

function markdown(r) {
  const L = [];
  const fails = r.results.filter((x) => x.level === 'FAIL').length;
  const warns = r.results.filter((x) => x.level === 'WARN').length;
  L.push(`# EFFORT-REPORT ${fails ? 'FAIL' : 'OK'} — ${r.feature} (@${r.root})`);
  L.push('');
  L.push(`> ${TOOL} v${VERSION}｜只读推导，无新增手填字段｜${fails} fail / ${warns} warn`);
  L.push('');
  L.push('## 摘要');
  L.push('');
  L.push('| 指标 | 值 |');
  L.push('|---|---|');
  L.push(`| 范围 | ${r.range.expression || '（不可得）'}（来源 ${r.range.source || 'n/a'}） |`);
  L.push(`| 总耗时 | ${r.phases.total_elapsed_minutes ?? 'n/a'} min（${r.phases.window.first || '?'} → ${r.phases.window.last || '?'}） |`);
  L.push(`| plan-pipeline | ${r.phases.plan_pipeline.minutes ?? 'n/a'} min |`);
  L.push(`| implement | ${r.phases.implement.minutes ?? 'n/a'} min |`);
  L.push(`| audit-gate-delivery | ${r.phases.audit_gate_delivery.minutes ?? 'n/a'} min |`);
  L.push(`| 阶段间未分配间隙 | ${r.phases.unassigned_gap_minutes ?? 'n/a'} min |`);
  L.push(`| 提交总数 | ${r.commits.total} |`);
  L.push(`| 提交分类（路径口径 / ${r.commits.classification}） | product ${r.commits.by_class.product || 0} / spec ${r.commits.by_class.spec || 0} / state_only ${r.commits.by_class.state_only || 0} / other ${r.commits.by_class.other || 0} / unclassified ${r.commits.by_class.unclassified || 0} |`);
  L.push(`| bookkeeping（chore+docs 前缀口径） | ${r.commits.bookkeeping_by_subject} |`);
  L.push(`| merge payload | ${r.merge_payload.available ? `${r.merge_payload.files} files / +${r.merge_payload.insertions} −${r.merge_payload.deletions}` : 'n/a'} |`);
  L.push(`| merge 产品部分 | ${r.merge_payload.available ? (r.merge_payload.product ? `${r.merge_payload.product.files} files / +${r.merge_payload.product.insertions} −${r.merge_payload.product.deletions}` : 'n/a（profile.effort 缺失，不猜）') : 'n/a'} |`);
  L.push(`| converge | ${r.converge.available ? `${r.converge.rounds} 轮（${(r.converge.round_ids || []).join(', ')}）/ 追加 ${r.converge.appended_tasks} 任务` : 'n/a'} |`);
  L.push(`| gate FAIL 项 | ${r.gate_blocks.available ? `${r.gate_blocks.fail_items}（bookkeeping ${r.gate_blocks.bookkeeping} / product ${r.gate_blocks.product} / unknown ${r.gate_blocks.unknown}）` : 'n/a'} |`);
  L.push(`| specs md | ${r.artifacts.specs_md.files} files / ${r.artifacts.specs_md.bytes} B |`);
  L.push(`| .sdd/features md | ${r.artifacts.sdd_features_md.files} files / ${r.artifacts.sdd_features_md.bytes} B |`);
  L.push(`| 截图 | ${r.artifacts.screenshots.files} 张 / ${r.artifacts.screenshots.bytes} B |`);
  L.push(`| 机检输出 | ${r.machine_checks.files} 份（唯一内容 ${r.machine_checks.unique_contents}，重复 ${r.machine_checks.duplicate_copies}） |`);
  L.push(`| human_interventions | null（不可从现有记录推导） |`);
  L.push('');
  if (r.converge.available && r.converge.rounds_detail.length) {
    L.push('## converge 轮次');
    L.push('');
    L.push('| 轮次 | 终态 | 追加任务 | 触发类别 | 判定依据 | 证据 |');
    L.push('|---|---|---|---|---|---|');
    for (const x of r.converge.rounds_detail) {
      L.push(`| ${x.round} | ${x.terminal} | ${x.appended_tasks}${x.appended_task_ids.length ? `（${x.appended_task_ids.join(', ')}）` : ''} | ${x.trigger} | ${x.trigger_basis || 'n/a'} | ${(x.trigger_evidence || '').replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 160)} |`);
    }
    L.push('');
  }
  if (r.gate_blocks.available && r.gate_blocks.items.length) {
    L.push('## gate FAIL 明细');
    L.push('');
    for (const it of r.gate_blocks.items) L.push(`- [${it.class}] ${rel(auditPath)}:${it.line} ${it.id} — ${it.text.slice(0, 200)}`);
    L.push('');
  }
  if (r.machine_checks.duplicates.length) {
    L.push('## 机检重复运行（md5 相同）');
    L.push('');
    for (const g of r.machine_checks.duplicates) L.push(`- ${g.md5} ×${g.copies}: ${g.files.join(', ')}`);
    L.push('');
  }
  L.push('## 说明 / 告警');
  L.push('');
  for (const x of r.results) L.push(`- [${x.level}] ${x.id}: ${x.msg}${x.evidence ? ` — ${typeof x.evidence === 'string' ? x.evidence : ''}` : ''}`);
  if (!r.results.length) L.push('- 无');
  L.push('');
  L.push('## JSON');
  L.push('');
  L.push('```json');
  L.push(JSON.stringify(r, null, 2));
  L.push('```');
  L.push('');
  return L.join('\n');
}

function finish(code) {
  const fails = results.filter((x) => x.level === 'FAIL').length;
  const warns = results.filter((x) => x.level === 'WARN').length;
  if (args.json) {
    const payload = code === 2
      ? { tool: TOOL, version: VERSION, root: root.split(path.sep).join('/'), feature, status: 'UNABLE', results }
      : { ...report, status: fails ? 'FAIL' : 'OK' };
    emit(JSON.stringify(payload, null, 2) + '\n');
  } else if (code === 2) {
    const L = [`EFFORT-REPORT UNABLE — ${fails} fail, ${warns} warn  (@${root})`];
    for (const x of results) L.push(`- [${x.level}] ${x.id}: ${x.msg}${x.evidence ? ` — ${x.evidence}` : ''}`);
    emit(L.join('\n') + '\n');
  } else {
    emit(markdown(report));
  }
  process.exit(code === 2 ? 2 : (fails ? 1 : 0));
}

finish(0);