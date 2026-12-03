#!/usr/bin/env node
/**
 * doc-lint.mjs — SDD 事实源与产物形状机检（v3.0.0，无第三方依赖）
 *
 * 用法：
 *   node doc-lint.mjs [--root <project>] [--json]
 *
 * v3.0.0 变更（依据 2026-12-03 流程评审 D2/D11，教训 L026）：
 *   1. 修死循环：「已交付」判据不再用 l3-evidence.md 存在 + phase=gate3。
 *      活动特性只有 phase=delivered 才要求 FR/SC 回写；phase=gate3 时回写尚未发生
 *      属预期项，记 INFO 级 WARN 且不阻断。历史特性仍以 l3-evidence 存在为判据。
 *      → 消除「auditor 初判必 FAIL → lead 回写 → auditor 复跑改签」的每特性固定返工。
 *   2. 引用一致性/编号占用/产物形状全部降为 WARN（咨询性，不阻断交付）。
 *      事实源一致性由 lead 回写职责保证；产品正确性由 CI 与 converge 行为审计保证。
 *   3. 新增产物形状校验，接管原 skill-audit 的反造假职能：
 *      产物存在且结构正确即证明该步骤跑过，无需对会话日志做取证。
 *   仅保留两处 FAIL：状态枚举非法、已交付但来源仍为「待拆分」（数据自相矛盾）。
 *
 * 退出码：0 = PASS/WARN；1 = FAIL；2 = 无法检查（缺 requirements）。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node doc-lint.mjs [--root <project>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const results = [];
const add = (level, id, msg, evidence) => results.push({ level, id, msg, evidence });
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);

const reqPath = path.join(root, '.sdd', 'requirements.md');
if (!exists(reqPath)) {
  console.log(`DOC-LINT UNVERIFIED — .sdd/requirements.md 缺失（${reqPath}）`);
  process.exit(2);
}

const reqText = read(reqPath) || '';
const allowed = new Set(['规划', '进行中', '已交付']);

function parseTable(prefix) {
  const map = new Map();
  const rowRe = new RegExp(`^\\|\\s*(${prefix}-\\d{3})\\s*\\|`);
  for (const line of reqText.split(/\r?\n/)) {
    if (!rowRe.test(line)) continue;
    const cells = line.split('|').map((s) => s.trim());
    if (cells.length < 8) continue;
    const id = (cells[1].match(new RegExp(`${prefix}-\\d{3}`)) || [])[0];
    if (!id) continue;
    map.set(id, { source: cells[5], status: cells[6], line: line.trim().slice(0, 160) });
  }
  return map;
}

const frs = parseTable('FR');
const scs = parseTable('SC');
const nfrs = parseTable('NFR');

function checkRows(map, prefix, label) {
  for (const [id, row] of map) {
    if (!allowed.has(row.status)) {
      add('FAIL', `${prefix.toLowerCase()}.status.${id}`, `${label} ${id} 状态非法：${row.status}（允许 规划/进行中/已交付）`, row.line);
    }
    if (row.status === '已交付' && row.source === '待拆分') {
      add('FAIL', `${prefix.toLowerCase()}.source.${id}`, `${label} ${id} 已交付但来源特性仍为“待拆分”`, row.line);
    }
    if (row.status === '规划' && row.source !== '待拆分' && row.source !== '') {
      add('WARN', `${prefix.toLowerCase()}.consistency.${id}`, `${label} ${id} 状态=规划 但来源特性=${row.source}`, row.line);
    }
    if (row.status === '进行中' && row.source === '待拆分') {
      add('WARN', `${prefix.toLowerCase()}.consistency.${id}`, `${label} ${id} 状态=进行中 但来源特性=待拆分`, row.line);
    }
  }
}
checkRows(frs, 'FR', 'FR');
checkRows(scs, 'SC', 'SC');
checkRows(nfrs, 'NFR', 'NFR');

function parseReferencedFRs(text) {
  const ids = new Set();
  for (const m of text.matchAll(/\bFR-(\d{3})\s*~\s*(\d{3})/g)) {
    const from = Number(m[1]);
    const to = Number(m[2]);
    if (to >= from && to - from <= 100) {
      for (let n = from; n <= to; n++) ids.add(`FR-${String(n).padStart(3, '0')}`);
    }
  }
  for (const m of text.matchAll(/\bFR-(\d{3})/g)) ids.add(`FR-${m[1]}`);
  return Array.from(ids).sort();
}

function parseReferencedShorthand(text, prefix) {
  const ids = new Set();
  const re = new RegExp(`${prefix}-(\\d{3})((?:\\s*~\\s*\\d{3})?)((?:\\s*\\/\\s*\\d{3})*)`, 'g');
  for (const m of text.matchAll(re)) {
    const first = Number(m[1]);
    ids.add(`${prefix}-${String(first).padStart(3, '0')}`);
    if (m[2]) {
      const r = m[2].match(/~(\d{3})/);
      if (r) {
        const to = Number(r[1]);
        if (to >= first && to - first <= 100) {
          for (let n = first; n <= to; n++) ids.add(`${prefix}-${String(n).padStart(3, '0')}`);
        }
      }
    }
    if (m[3]) {
      for (const n of m[3].matchAll(/(\d{3})/g)) ids.add(`${prefix}-${n[1]}`);
    }
  }
  return Array.from(ids).sort();
}

function parseSpecDefs(text, prefix) {
  const defs = new Map();
  const re = new RegExp(`^\\s*-\\s*\\*\\*(${prefix}-\\d{3})(?:（[^）]*）)?\\*\\*`);
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(re);
    if (!m) continue;
    defs.set(m[1], { line, local: /spec-local/i.test(line) });
  }
  return defs;
}

// ---------- 产物形状校验（接管 skill-audit 的反造假职能）----------
function sectionBody(text, headingRe) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => headingRe.test(l));
  if (start < 0) return null;
  const level = (lines[start].match(/^#+/) || ['#'])[0].length;
  const body = [];
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(#+)\s/);
    if (h && h[1].length <= level) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

function checkShape(feat) {
  const specDir = path.join(root, 'specs', feat);
  const featDir = path.join(root, '.sdd', 'features', feat);
  const out = [];

  const specPath = path.join(specDir, 'spec.md');
  const specText = read(specPath);
  if (specText === null) {
    out.push(['WARN', `shape.spec.${feat}`, `缺 specs/${feat}/spec.md`, specPath]);
  } else {
    const cl = sectionBody(specText, /^#+\s*(Clarifications|澄清)/i);
    if (cl === null) out.push(['WARN', `shape.clarify.${feat}`, 'spec.md 无 Clarifications 段（快车道可跳过 clarify，须记录理由）', specPath]);
    else if (!cl) out.push(['WARN', `shape.clarify.${feat}`, 'spec.md Clarifications 段为空', specPath]);
  }

  const planPath = path.join(specDir, 'plan.md');
  const planText = read(planPath);
  if (planText === null) {
    out.push(['WARN', `shape.plan.${feat}`, `缺 specs/${feat}/plan.md`, planPath]);
  } else if (!/Constitution Check|宪法核对/i.test(planText)) {
    out.push(['WARN', `shape.constitution.${feat}`, 'plan.md 无 Constitution Check 段', planPath]);
  }

  const tasksPath = path.join(specDir, 'tasks.md');
  const tasksText = read(tasksPath);
  if (tasksText === null) {
    out.push(['WARN', `shape.tasks.${feat}`, `缺 specs/${feat}/tasks.md`, tasksPath]);
  } else if (!/^\s*-\s*\[[ Xx]\]/m.test(tasksText)) {
    out.push(['WARN', `shape.tasks.${feat}`, 'tasks.md 无可勾选任务行', tasksPath]);
  }

  const crPath = path.join(featDir, 'converge-report.md');
  const crText = read(crPath);
  if (crText !== null) {
    if (!/终态[^\n]*(Converged|Tasks appended)/.test(crText)) {
      out.push(['WARN', `shape.verdict.${feat}`, 'converge-report.md 缺二值终态（Converged / Tasks appended）', crPath]);
    }
    if (!/\b[0-9a-f]{7,40}\b/.test(crText)) {
      out.push(['WARN', `shape.head.${feat}`, 'converge-report.md 未记录执行 HEAD sha', crPath]);
    }
  }
  return out;
}

// ---------- 已交付特性引用一致性 ----------
const featuresDir = path.join(root, '.sdd', 'features');
const features = [];
let active = null;
let gate3 = null;
try {
  const cur = JSON.parse(read(path.join(root, '.sdd', 'state', 'current.json')) || '{}');
  active = cur && cur.active ? cur.active : null;
  gate3 = cur && cur.gate3 ? cur.gate3 : null;
} catch { /* current.json 缺失/损坏时按历史特性处理 */ }

const activePhase = String((active && active.phase) || '');
// v3.0.0：活动特性只有 phase=delivered 才算已交付。
// phase=gate3 表示等待用户批准，FR/SC 回写是批准后的职责 → 不在此要求回写（L026 死循环根因）。
const activeDelivered = activePhase === 'delivered';

if (exists(featuresDir)) {
  for (const d of fs.readdirSync(featuresDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const feat = d.name;
    const isActive = active && active.id === feat;

    for (const [lvl, id, msg, ev] of checkShape(feat)) add(lvl, id, msg, ev);

    if (isActive && !activeDelivered) {
      if (activePhase === 'gate3') {
        add('WARN', `feature.pendingWriteback.${feat}`, `${feat} phase=gate3：FR/SC 回写属门③批准后职责，本轮不检查（预期项，不阻断）`, path.join(featuresDir, feat));
      }
      continue;
    }

    const l3 = path.join(featuresDir, feat, 'l3-evidence.md');
    const hasL3 = exists(l3);
    if (!hasL3 && !isActive) continue;
    if (!hasL3 && isActive) {
      add('WARN', `feature.l3.${feat}`, `${feat} phase=delivered 但缺 l3-evidence.md`, l3);
    }
    if (isActive && !(gate3 && gate3.approved_at)) {
      add('WARN', `feature.gate3.${feat}`, `${feat} phase=delivered 但 current.json 缺 gate3.approved_at`, path.join(root, '.sdd', 'state', 'current.json'));
    }

    const specPath = path.join(root, 'specs', feat, 'spec.md');
    const specText = read(specPath);
    if (specText === null) {
      add('WARN', `feature.spec.${feat}`, `${feat} 缺 specs/${feat}/spec.md`, specPath);
      continue;
    }
    const refLine = specText.split(/\r?\n/).find((l) => /事实源引用/.test(l)) || '';
    const refsFR = parseReferencedFRs(refLine);
    const refsSC = parseReferencedShorthand(refLine, 'SC');
    const refsNFR = parseReferencedShorthand(refLine, 'NFR');
    const defsFR = parseSpecDefs(specText, 'FR');
    const defsSC = parseSpecDefs(specText, 'SC');

    if (!refsFR.length && !refsSC.length && !refsNFR.length) {
      // 保留为 WARN：若引用行不可解析，下面的检查会静默空转，必须显式暴露
      add('WARN', `feature.refs.${feat}`, `${feat} 的 spec 未找到可解析的“事实源引用” FR/SC/NFR（引用检查本轮空转）`, specPath);
      continue;
    }

    const missingFR = [];
    const notDeliveredFR = [];
    for (const id of refsFR) {
      const row = frs.get(id);
      if (!row) { missingFR.push(id); continue; }
      if (row.status !== '已交付' || row.source === '待拆分') notDeliveredFR.push(`${id}(${row.status}/${row.source})`);
    }
    if (missingFR.length) add('WARN', `feature.missingFR.${feat}`, `${feat} 引用但 requirements 缺失 FR：${missingFR.join(', ')}`, specPath);
    if (notDeliveredFR.length) add('WARN', `feature.statusFR.${feat}`, `${feat} 已交付但引用的全局 FR 未回写为已交付：${notDeliveredFR.join(', ')}`, specPath);

    const localFR = [];
    for (const [id, def] of defsFR) {
      if (frs.has(id) && !refsFR.includes(id) && !def.local) localFR.push(id);
    }
    if (localFR.length) add('WARN', `feature.localFR.${feat}`, `${feat} 定义了全局 FR 但未列入事实源引用（spec-local 未标注）：${localFR.join(', ')}`, specPath);

    const missingSC = [];
    const notDeliveredSC = [];
    const undefinedSC = [];
    for (const id of refsSC) {
      const row = scs.get(id);
      if (!row) { missingSC.push(id); continue; }
      if (row.status !== '已交付' || row.source === '待拆分') notDeliveredSC.push(`${id}(${row.status}/${row.source})`);
      if (!defsSC.has(id)) undefinedSC.push(id);
    }
    if (missingSC.length) add('WARN', `feature.missingSC.${feat}`, `${feat} 引用但 requirements 缺失 SC：${missingSC.join(', ')}`, specPath);
    if (notDeliveredSC.length) add('WARN', `feature.statusSC.${feat}`, `${feat} 已交付但引用的全局 SC 未回写为已交付：${notDeliveredSC.join(', ')}`, specPath);
    if (undefinedSC.length) add('WARN', `feature.undefSC.${feat}`, `${feat} 引用但 spec 未定义 SC：${undefinedSC.join(', ')}`, specPath);

    const localSC = [];
    for (const [id, def] of defsSC) {
      if (scs.has(id) && !refsSC.includes(id) && !def.local) localSC.push(id);
    }
    if (localSC.length) add('WARN', `feature.localSC.${feat}`, `${feat} 定义了全局 SC 但未列入事实源引用（spec-local 未标注）：${localSC.join(', ')}`, specPath);

    const missingNFR = [];
    const plannedNFR = [];
    let inProgressNFR = 0;
    for (const id of refsNFR) {
      const row = nfrs.get(id);
      if (!row) { missingNFR.push(id); continue; }
      if (row.status === '进行中') inProgressNFR++;
      if (row.status === '规划' || row.source === '待拆分') plannedNFR.push(`${id}(${row.status}/${row.source})`);
    }
    if (missingNFR.length) add('WARN', `feature.missingNFR.${feat}`, `${feat} 引用但 requirements 缺失 NFR：${missingNFR.join(', ')}`, specPath);
    if (plannedNFR.length) add('WARN', `feature.statusNFR.${feat}`, `${feat} 已交付但引用的 NFR 仍为规划/待拆分：${plannedNFR.join(', ')}`, specPath);

    features.push({
      feat,
      refsFR: refsFR.length, refsSC: refsSC.length, refsNFR: refsNFR.length,
      missingFR: missingFR.length, notDeliveredFR: notDeliveredFR.length, localFR: localFR.length,
      missingSC: missingSC.length, notDeliveredSC: notDeliveredSC.length, localSC: localSC.length,
      missingNFR: missingNFR.length, plannedNFR: plannedNFR.length, inProgressNFR,
      specPath,
    });
  }
}

const fails = results.filter((r) => r.level === 'FAIL');
const warns = results.filter((r) => r.level === 'WARN');
const totalFR = features.reduce((n, f) => n + f.refsFR, 0);
const totalSC = features.reduce((n, f) => n + f.refsSC, 0);
const totalNFR = features.reduce((n, f) => n + f.refsNFR, 0);

if (args.json) {
  console.log(JSON.stringify({
    root, status: fails.length ? 'FAIL' : 'PASS', fail: fails.length, warn: warns.length,
    features, results,
  }, null, 2));
} else {
  console.log(`DOC-LINT ${fails.length ? 'FAIL' : 'PASS'} — ${features.length} 个已交付特性 / ${totalFR} FR / ${totalSC} SC / ${totalNFR} NFR 引用 ｜ ${fails.length} fail, ${warns.length} warn  (@${root})`);
  for (const f of features) {
    console.log(`- ${f.feat}: FR ${f.refsFR}（未交付 ${f.notDeliveredFR}，缺失 ${f.missingFR}，本地占用 ${f.localFR}）｜ SC ${f.refsSC}（未交付 ${f.notDeliveredSC}，缺失 ${f.missingSC}，本地占用 ${f.localSC}）｜ NFR ${f.refsNFR}（规划 ${f.plannedNFR}，缺失 ${f.missingNFR}，进行中 ${f.inProgressNFR}）`);
  }
  for (const r of results) console.log(`- [${r.level}] ${r.id}: ${r.msg}${r.evidence ? ` — ${r.evidence}` : ''}`);
  if (!results.length) console.log('- 所有检查通过');
}
process.exit(fails.length ? 1 : 0);