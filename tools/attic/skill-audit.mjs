#!/usr/bin/env node
/**
 * skill-audit.mjs — SDD Skill 执行通道机检（v2.1.10，无第三方依赖）
 *
 * v2.1.10：
 *   - 批次报告只匹配 builder skill（speckit-implement / speckit-bug-fix），
 *     且调用侧任务只取显式 scope=；禁止用 auditor converge 调用或正文 T0xx 顶替。
 *   - 结构化 waiver：自动读取 `.sdd/state/waivers/<feature>.json` 的 skill_audit 条目，
 *     命中 FAIL/WARN 转 WAIVED（用户书面豁免），不再阻断门③。
 *   - skill-runs 表格容错：未转义 `|` 导致 >8 列时，按“结果单元格起点”重建 args/result/product。
 *   - --batch <id>：批次核验时只审计指定批次（及其 skill-runs 行）。
 *
 * 用法：
 *   node skill-audit.mjs [--root <project>] [--feature <id>] [--batch <id>] [--waiver <file>]
 *                        [--sessions <dir>] [--out <file>] [--json]
 *
 * 退出码：0 = PASS/WARN/WAIVED；1 = FAIL；2 = UNVERIFIED（无会话日志/无法定位特性）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--feature') args.feature = argv[++i];
  else if (a === '--batch') args.batch = argv[++i];
  else if (a === '--waiver') args.waiver = argv[++i];
  else if (a === '--sessions') args.sessions = argv[++i];
  else if (a === '--out') args.out = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node skill-audit.mjs [--root <project>] [--feature <id>] [--batch <id>] [--waiver <file>] [--sessions <dir>] [--out <file>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);
const norm = (s) => String(s || '').replace(/^specs[\\/]/, '').replace(/[\\/]+$/, '');

const home = os.homedir();
function mask(value) {
  let out = String(value ?? '');
  if (!home) return out;
  for (const variant of new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])) {
    if (variant) out = out.split(variant).join('~');
  }
  return out;
}

function channelOf(text) {
  const s = String(text || '');
  const canonical = [];
  // 优先取以“通道”开头的结构化行，避免正文里的“IPC 通道”等词误命中
  for (const line of s.split(/\r?\n/)) {
    if (!/^\s*[-*]?\s*通道/.test(line)) continue;
    const m = line.match(/通道\s*(?:（[^）]*）)?\s*[：:]\s*([^；;|）)\n]+)/);
    if (m) canonical.push(m[1]);
  }
  const vals = [];
  if (canonical.length) vals.push(...canonical);
  else {
    for (const m of s.matchAll(/通道\s*[：:]?\s*([^；;|）)\n]+)/g)) vals.push(m[1]);
    for (const m of s.matchAll(/channel\s*[=:：]\s*([^；;|）)\n]+)/gi)) vals.push(m[1]);
  }
  let v = (vals.length ? vals[vals.length - 1] : '').replace(/[`"']/g, '').trim();
  // 批次报告常见“（由 dispatch_path+skill_invoked 推导）：Skill工具”
  v = v.replace(/^（[^）]*）\s*[：:]\s*/, '').trim();
  return v;
}

function findFeature() {
  if (args.feature) return norm(args.feature);
  const cur = read(path.join(root, '.sdd', 'state', 'current.json'));
  if (cur) {
    try {
      const o = JSON.parse(cur);
      if (o.active && o.active.id) return norm(o.active.id);
    } catch { /* ignore */ }
  }
  const fj = read(path.join(root, '.specify', 'feature.json'));
  if (fj) {
    try {
      const o = JSON.parse(fj);
      if (o.feature_directory) return norm(o.feature_directory);
    } catch { /* ignore */ }
  }
  return null;
}

function encodeWorkspace(p) {
  return path.resolve(p).replace(/[:\\/]/g, '-');
}

function findSessionDir() {
  if (args.sessions) return path.resolve(args.sessions);
  const projects = path.join(os.homedir(), '.qoder-cn', 'projects');
  if (!exists(projects)) return null;
  const enc = encodeWorkspace(root);
  const exact = path.join(projects, enc);
  if (exists(exact)) return exact;
  const lower = enc.toLowerCase();
  for (const d of fs.readdirSync(projects)) {
    if (d.toLowerCase() === lower) return path.join(projects, d);
  }
  return null;
}

const tasksOf = (text) => {
  const s = String(text || '');
  // 只取 scope= 段，避免把“T001–T048 已勾选/禁止”的端点误当本批任务
  const m = s.match(/scope\s*=\s*([^（(；;]+)/i);
  const source = m ? m[1] : s;
  return Array.from(new Set(source.match(/T\d{3}/g) || []));
};
// v2.1.10：调用侧任务只认显式 scope=；正文“复核 T044–T047”不得当任务交集
const scopeTasksOf = (text) => {
  const s = String(text || '');
  const m = s.match(/scope\s*=\s*([^（(；;]+)/i);
  return m ? Array.from(new Set(m[1].match(/T\d{3}/g) || [])) : [];
};
const featureOf = (text) => {
  const m = String(text || '').match(/feature\s*=\s*([^\s；;，,）)]+)/);
  return m ? norm(m[1]) : null;
};

function parseSkillRuns(file) {
  const rows = [];
  const text = read(file);
  if (!text) return rows;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').map((s) => s.trim()).slice(1, -1);
    if (!cells.length) continue;
    if (/^[-\s:]+$/.test(cells.join(''))) continue;
    if (/^(ts|时间)$/i.test(cells[0]) || cells[0].includes('<ts>')) continue;
    if (cells.length < 5) continue;
    const ts = cells[0];
    const role = cells[1];
    const skill = cells[2];
    if (!/speckit-/.test(skill)) continue;
    let dispatch = '';
    let invoked = '';
    let argsText = '';
    let resultText = '';
    let product = '';
    if (cells.length > 8) {
      // 未转义 `|` 容错：args 中的管道导致列膨胀；从“结果单元格”起点重建
      const resultIdx = cells.findIndex((c, idx) => idx >= 5 && /^(ok|success|完成|失败|error|degraded|skipped|pass|fail)/i.test(c));
      if (resultIdx > 5) {
        dispatch = cells[3]; invoked = cells[4];
        argsText = cells.slice(5, resultIdx).join('|');
        resultText = cells.slice(resultIdx, cells.length - 1).join('|');
        product = cells[cells.length - 1] || '';
      } else {
        dispatch = cells[3]; invoked = cells[4]; argsText = cells[5]; resultText = cells[6]; product = cells[7];
      }
    } else if (cells.length >= 8) {
      dispatch = cells[3]; invoked = cells[4]; argsText = cells[5]; resultText = cells[6]; product = cells[7];
    } else {
      argsText = cells[3]; resultText = cells[4]; product = cells[5] || '';
    }
    const inv = (resultText.match(/skill_invoked\s*[=:：]\s*(yes|no)/i) || [])[1] || '';
    const disp = (resultText.match(/dispatch_path\s*[=:：]\s*(MCP|AgentSubagent)/i) || [])[1] || '';
    rows.push({
      kind: 'skill-runs', source: file, ts, role, skill,
      dispatch: dispatch || disp, invoked: invoked || inv,
      argsText, resultText, product, channel: channelOf(resultText),
      feature: featureOf(argsText), tasks: tasksOf(argsText),
    });
  }
  return rows;
}

function scanSessions(dir) {
  const calls = [];
  if (!dir || !exists(dir)) return { calls, dir, error: 'session dir not found' };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
    const p = path.join(dir, f);
    let text = '';
    try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const m = o.message;
      if (!m || !Array.isArray(m.content)) continue;
      for (const c of m.content) {
        if (c.type !== 'tool_use' || c.name !== 'Skill') continue;
        const input = c.input || {};
        const skill = String(input.skill || '');
        if (!/speckit-/.test(skill)) continue;
        const a = String(input.args || '');
        calls.push({
          id: `${f}@${o.timestamp || ''}@${skill}@${a.slice(0, 80)}`,
          file: f, ts: o.timestamp || '', skill, args: a,
          feature: featureOf(a), tasks: tasksOf(a),
        });
      }
    }
  }
  return { calls, dir, error: null };
}

function parseRowTime(ts) {
  const m = String(ts || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime();
}

const WINDOW_MS = 90 * 60 * 1000;

function timeDistance(row, call) {
  const rowT = parseRowTime(row.ts);
  if (!rowT) return Number.MAX_SAFE_INTEGER;
  const t = Date.parse(call.ts);
  return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : Math.abs(t - rowT);
}

function assignSkillRuns(rows, calls) {
  const assignments = new Map();
  const used = new Set();
  // 按行时间升序分配，保证同一调用的最近行优先
  const ordered = rows
    .map((r, i) => ({ r, i, t: parseRowTime(r.ts) }))
    .sort((a, b) => (a.t ?? Number.MAX_SAFE_INTEGER) - (b.t ?? Number.MAX_SAFE_INTEGER) || a.i - b.i);

  for (const { r } of ordered) {
    let candidates = calls.filter((c) => c.skill === r.skill && !used.has(c.id));
    const rowT = parseRowTime(r.ts);
    if (rowT) candidates = candidates.filter((c) => {
      const t = Date.parse(c.ts);
      return Number.isNaN(t) || Math.abs(t - rowT) <= WINDOW_MS;
    });
    if (!candidates.length) { assignments.set(r, null); continue; }

    // 优先限定同一特性（001/002 的任务 ID 会重复，不能跨特性匹配）
    if (r.feature) {
      const byFeature = candidates.filter((c) => c.feature && (c.feature.includes(r.feature) || r.feature.includes(c.feature)));
      if (byFeature.length) candidates = byFeature;
      else { assignments.set(r, null); continue; }
    }

    const isImplementLike = /implement|converge/.test(r.skill);
    if (isImplementLike && r.tasks.length) {
      const byTasks = candidates.filter((c) => c.tasks.some((t) => r.tasks.includes(t)));
      if (byTasks.length) candidates = byTasks;
      else { assignments.set(r, null); continue; }
    }

    candidates.sort((a, b) => timeDistance(r, a) - timeDistance(r, b) || String(a.id).localeCompare(String(b.id)));
    const chosen = candidates[0];
    used.add(chosen.id);
    assignments.set(r, chosen);
  }
  return assignments;
}

function assignBatchRows(rows, calls, feature) {
  const used = new Set();
  for (const r of rows) {
    // 批次报告只由 builder 产出：只接受 implement/bug-fix；auditor converge 调用不得顶替
    let candidates = calls.filter((c) => /^speckit-(implement|bug-fix)$/.test(c.skill) && !used.has(c.id));
    const sameFeature = candidates.filter((c) => c.feature && (c.feature.includes(feature) || feature.includes(c.feature)));
    if (sameFeature.length) candidates = sameFeature;
    else { r.call = null; r.matchError = '无同特性 builder 调用'; continue; }
    if (!r.tasks.length) { r.call = null; r.matchError = '批次报告缺任务子集'; continue; }
    // 调用侧只认显式 scope=，不把正文“复核 T0xx”当任务
    const byTasks = candidates.filter((c) => {
      const scope = scopeTasksOf(c.args);
      return scope.some((t) => r.tasks.includes(t));
    });
    if (byTasks.length) candidates = byTasks;
    else { r.call = null; r.matchError = '无显式 scope 匹配'; continue; }
    const chosen = candidates[0] || null;
    if (chosen) used.add(chosen.id);
    r.call = chosen;
    if (!chosen) r.matchError = '无可用 builder 调用';
  }
}

function verdictFor(row, call) {
  const channel = row.channel || '';
  const invoked = (row.invoked || '').toLowerCase();
  if (invoked === 'no' && /Skill工具/.test(channel)) {
    return { verdict: 'FAIL', reason: 'skill_invoked=no 但通道写 Skill工具，自相矛盾' };
  }
  if (invoked === 'no') {
    return { verdict: call ? 'WARN' : 'PASS', reason: call ? '声明未调用但会话存在调用' : '声明未调用（如实）' };
  }
  if (/Skill工具/.test(channel)) {
    return call
      ? { verdict: 'PASS', reason: '声明 Skill工具且有真实调用' }
      : { verdict: 'FAIL', reason: '声明 Skill工具但会话无匹配调用' };
  }
  if (/degraded/i.test(channel)) {
    return call
      ? { verdict: 'WARN', reason: '声明 degraded 但会话存在匹配调用（channel 可能误标）' }
      : { verdict: 'PASS', reason: '声明 degraded 且无调用（须有宿主故障原文）' };
  }
  return { verdict: call ? 'WARN' : 'WARN', reason: call ? '缺通道字段但存在调用（请补正）' : '缺通道字段且无调用（请补正/说明）' };
}

// ---------- v2.1.10 结构化 waiver ----------
function loadWaivers(file) {
  if (!file || !exists(file)) return { waivers: [], file: null, error: null };
  let raw;
  try { raw = JSON.parse(read(file) || '{}'); } catch (e) {
    return { waivers: [], file, error: `waiver JSON 解析失败：${e.message}` };
  }
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw.skill_audit) ? raw.skill_audit : []);
  return { waivers: list.filter((w) => w && typeof w === 'object'), file, error: null };
}

function waiverForRow(row, waivers) {
  for (const w of waivers) {
    const id = String(w.id || '').trim();
    const batch = String(w.batch || '').trim();
    const ts = String(w.skill_run_ts || '').trim();
    if (row.kind === 'batch-report') {
      if (batch && (row.batch === batch || row.batch.includes(batch) || batch.includes(row.batch.replace(/\.md$/i, '')))) return w;
      if (!batch && id && row.batch.includes(id)) return w;
    }
    if (row.kind === 'skill-runs') {
      if (ts && row.ts === ts) return w;
      if (batch && row.product && row.product.includes(batch.replace(/\.md$/i, ''))) return w;
      if (!batch && id && (row.product || '').includes(id)) return w;
    }
  }
  return null;
}

function applyWaiver(row, waivers) {
  if (!['FAIL', 'WARN'].includes(row.verdict)) return false;
  const w = waiverForRow(row, waivers);
  if (!w) return false;
  row.verdict = 'WAIVED';
  row.waiver = {
    id: w.id || w.batch || w.skill_run_ts || 'waiver',
    approved_by: w.approved_by || 'user',
    approved_at: w.approved_at || '',
    reason: w.reason || '用户书面豁免',
    evidence: w.evidence || '',
  };
  row.reason = `用户书面豁免（${row.waiver.approved_by}${row.waiver.approved_at ? ' ' + row.waiver.approved_at : ''}）：${row.waiver.reason}`;
  return true;
}

// ---------- main ----------
const feature = findFeature();
const audit = {
  root, feature, sessionDir: null, rows: [], batchRows: [], summary: null, unverified: false,
  matchMode: 'one-to-one-nearest', duplicateMatches: 0,
};

if (!feature) {
  audit.unverified = true;
  audit.error = '无法定位特性（--feature / current.json / feature.json 均失败）';
} else {
  const sessions = findSessionDir();
  audit.sessionDir = sessions;
  const scan = scanSessions(sessions);
  const calls = scan.calls;

  const skillRunsPath = path.join(root, '.sdd', 'state', 'skill-runs', `${feature}.md`);
  let rows = parseSkillRuns(skillRunsPath);
  if (args.batch) {
    const b = String(args.batch);
    rows = rows.filter((r) => (r.argsText || '').includes(b) || (r.product || '').includes(b));
  }
  const rowMatches = assignSkillRuns(rows, calls);
  for (const row of rows) {
    const call = calls.length ? (rowMatches.get(row) || null) : null;
    const v = calls.length ? verdictFor(row, call) : { verdict: 'UNVERIFIED', reason: '无会话日志，无法核对' };
    audit.rows.push({ ...row, call, ...v });
  }

  // batch reports
  const dirs = [
    path.join(root, '.sdd', 'state', 'batches', feature),
    path.join(root, '.sdd', 'state', 'archive', feature),
  ];
  for (const dir of dirs) {
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /B\d+.*\.md$/i.test(x))) {
      const p = path.join(dir, f);
      const text = read(p) || '';
      const claimsYes = /Skill 工具\s*[：:]?\s*(是|调用成功)/.test(text) || /skill_invoked\s*[=:：]\s*yes/i.test(text);
      if (!claimsYes) continue;
      // 只取“本批任务子集”行，避免把“本批外 T011–T047 保持 [ ]”的端点误当任务
      const subsetLine = text.split(/\r?\n/).find((l) => /本批任务子集|任务子集/.test(l)) || '';
      const tasks = tasksOf(subsetLine);
      audit.batchRows.push({
        kind: 'batch-report', source: p, batch: f, tasks, channel: channelOf(text), call: null,
      });
    }
  }
  if (args.batch) {
    const b = String(args.batch);
    audit.batchRows = audit.batchRows.filter((r) => r.batch.includes(b));
    audit.batchFilter = b;
  }
  assignBatchRows(audit.batchRows, calls, feature);
  for (const r of audit.batchRows) {
    const anyCall = r.call;
    r.verdict = anyCall ? 'PASS' : 'FAIL';
    r.reason = anyCall
      ? '报告声称已调用且有匹配 builder 调用'
      : `报告声称 Skill 工具已调用但会话无匹配 builder 调用${r.matchError ? `（${r.matchError}）` : ''}`;
  }

  // v2.1.10 结构化 waiver（默认 .sdd/state/waivers/<feature>.json）
  const waiverFile = args.waiver
    ? path.resolve(args.waiver)
    : path.join(root, '.sdd', 'state', 'waivers', `${feature}.json`);
  const waiver = loadWaivers(waiverFile);
  audit.waiverFile = waiver.file ? mask(waiver.file) : null;
  audit.waiverError = waiver.error;
  let waivedCount = 0;
  for (const r of audit.rows) {
    if (applyWaiver(r, waiver.waivers)) waivedCount++;
  }
  for (const r of audit.batchRows) {
    if (applyWaiver(r, waiver.waivers)) waivedCount++;
  }
  audit.waived = waivedCount;
  audit.waiversDeclared = waiver.waivers.length;
  if (waiver.error) {
    audit.rows.push({ kind: 'waiver-error', verdict: 'WARN', reason: waiver.error, channel: '', ts: '', role: '', skill: '' });
  }

  // 防御性重复匹配统计（每个证据池内一调用一匹配；skill-runs 与批次报告各自独立取证）
  const duplicateCount = (list) => {
    const use = new Map();
    for (const r of list) {
      if (!r.call) continue;
      use.set(r.call.id, (use.get(r.call.id) || 0) + 1);
    }
    return [...use.values()].filter((n) => n > 1).length;
  };
  audit.duplicateMatches = duplicateCount(audit.rows) + duplicateCount(audit.batchRows);

  if (!rows.length && !audit.batchRows.length) {
    audit.unverified = true;
    audit.error = `未找到 ${feature} 的 skill-runs/批次报告`;
  } else if (!calls.length) {
    audit.unverified = true;
    audit.error = `会话目录 ${mask(sessions) || '(未找到)'} 中无 speckit Skill 调用记录`;
  }

  const fails = [...audit.rows, ...audit.batchRows].filter((r) => r.verdict === 'FAIL').length;
  const warns = [...audit.rows, ...audit.batchRows].filter((r) => r.verdict === 'WARN').length;
  const pass = [...audit.rows, ...audit.batchRows].filter((r) => r.verdict === 'PASS').length;
  const waived = [...audit.rows, ...audit.batchRows].filter((r) => r.verdict === 'WAIVED').length;
  const unv = [...audit.rows, ...audit.batchRows].filter((r) => r.verdict === 'UNVERIFIED').length;
  if (audit.duplicateMatches > 0) {
    audit.rows.push({
      kind: 'duplicate-match', verdict: 'FAIL',
      reason: `${audit.duplicateMatches} 个真实调用被多条声明重复匹配（一调用一匹配被破坏）`,
    });
  }
  const totalFails = fails + (audit.duplicateMatches > 0 ? 1 : 0);
  audit.summary = {
    fail: totalFails, warn: warns, pass, waived, unverified: unv,
    duplicateMatches: audit.duplicateMatches, waiversDeclared: audit.waiversDeclared,
    status: totalFails ? 'FAIL' : (audit.unverified ? 'UNVERIFIED' : 'PASS'),
  };
}

function toMarkdown() {
  const lines = [];
  lines.push('# 过程证据审计（skill-audit）');
  lines.push('');
  lines.push(`- 项目：\`${mask(root)}\``);
  lines.push(`- 特性：\`${feature || 'UNKNOWN'}\``);
  lines.push(`- 会话目录：\`${mask(audit.sessionDir) || '(未找到)'}\``);
  lines.push(`- 匹配模式：**${audit.matchMode}**（一行一调用；重复匹配 ${audit.duplicateMatches}）｜batch=${audit.batchFilter || '-'}`);
  lines.push(`- 结论：**${audit.summary ? audit.summary.status : 'UNVERIFIED'}**（FAIL ${audit.summary?.fail ?? 0} / WARN ${audit.summary?.warn ?? 0} / PASS ${audit.summary?.pass ?? 0} / WAIVED ${audit.summary?.waived ?? 0} / UNVERIFIED ${audit.summary?.unverified ?? 0}）`);
  if (audit.waiverFile) lines.push(`- Waiver：\`${audit.waiverFile}\`（声明 ${audit.waiversDeclared ?? 0} 条，命中 ${audit.summary?.waived ?? 0}）`);
  if (audit.waiverError) lines.push(`- Waiver 错误：${mask(audit.waiverError)}`);
  if (audit.error) lines.push(`- 说明：${mask(audit.error)}`);
  lines.push('');
  lines.push('## skill-runs 逐行');
  lines.push('| 时间 | 角色 | skill | 声明通道 | 匹配调用 | 判定 | 说明 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of audit.rows) {
    if (r.kind === 'duplicate-match' || r.kind === 'waiver-error') {
      lines.push(`| - | - | - | - | - | ${r.verdict} | ${r.reason} |`);
      continue;
    }
    const call = r.call ? `${r.call.file}@${r.call.ts}` : '-';
    lines.push(`| ${r.ts} | ${r.role} | ${r.skill} | ${(r.channel || '-').replace(/\|/g, '/')} | ${call} | ${r.verdict} | ${r.reason} |`);
  }
  lines.push('');
  lines.push('## 批次报告逐份');
  lines.push('| 批次 | 声明 | 匹配调用 | 判定 | 说明 |');
  lines.push('|---|---|---|---|---|');
  for (const r of audit.batchRows) {
    const call = r.call ? `${r.call.file}@${r.call.ts}` : '-';
    lines.push(`| ${r.batch} | ${(r.channel || '是').replace(/\|/g, '/')} | ${call} | ${r.verdict} | ${r.reason} |`);
  }
  lines.push('');
  lines.push('## 处置');
  lines.push('- FAIL：阻断门③；由 lead 追加更正/事故记录，或用户书面豁免。');
  lines.push('- WARN：channel 误标/缺字段；更正或在 process-audit 中登记。');
  lines.push('- UNVERIFIED：无会话日志，不得默认通过；须用户裁决。');
  return lines.join('\n') + '\n';
}

const md = toMarkdown();
if (args.out) {
  const outPath = path.resolve(args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, md, 'utf8');
  console.log(`已写入 ${mask(outPath)}`);
}
if (args.json) {
  console.log(JSON.stringify(audit, (k, v) => (typeof v === 'string' ? mask(v) : v), 2));
} else {
  console.log(md);
}
const status = audit.summary ? audit.summary.status : 'UNVERIFIED';
process.exit(status === 'FAIL' ? 1 : status === 'UNVERIFIED' ? 2 : 0);
