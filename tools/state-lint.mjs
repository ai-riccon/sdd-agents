#!/usr/bin/env node
/**
 * state-lint.mjs — SDD 状态机检（v3.0.0，无第三方依赖，纯文件系统检查）
 *
 * 用法：
 *   node state-lint.mjs [--root <project>] [--json]
 *
 * v3.0.0 变更（依据 2026-12-03 流程评审 D1/D2/D10）：
 *   删除全部「文书自证」类阻断检查——它们不覆盖任何产品风险，且历史上制造了
 *   每特性必发的返工循环（head 递归落后、时间戳排序、表格转义、行数轮换）。
 *   删除：baseline 字符串匹配（改由 CI 真实执行覆盖）、state-log/skill-runs 行数轮换、
 *         标题与行时间排序、markdown 列数/转义、updated_at staleness、
 *         gate3/merge/push 时序、head 游标 ancestry、pushed_at vs upstream、
 *         risk_watch/decisions 计数（该检查曾导致字段语义被玩坏）。
 *   保留：状态文件存在性与可解析性（续跑机制的真实前提）、active.next（恢复能力）、
 *         交付证据集与文档待批残留（降为 WARN）、会话压缩信号（有实际价值）。
 *   不再调用 git，因此可在无 git 环境/CI 中运行。
 *
 * 判定：只有「状态文件缺失/不可解析」为 FAIL（续跑会真的坏掉）；其余一律 WARN，不阻断交付。
 * 退出码：0 = PASS/WARN；1 = FAIL；2 = 无法检查。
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
    console.log('用法: node state-lint.mjs [--root <project>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const results = [];
const add = (level, id, msg, evidence) => results.push({ level, id, msg, evidence });
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);

// ---------- 1. 必需文件（续跑机制的真实前提）----------
const stateDir = path.join(root, '.sdd', 'state');
const currentPath = path.join(stateDir, 'current.json');
const stateLogPath = path.join(stateDir, 'state-log.md');
const skillRunsDir = path.join(stateDir, 'skill-runs');
const batchesDir = path.join(stateDir, 'batches');
const archiveDir = path.join(stateDir, 'archive');

if (!exists(currentPath)) add('FAIL', 'state.current', '.sdd/state/current.json 缺失（续跑无当前态可读）', currentPath);
if (!exists(stateLogPath)) add('FAIL', 'state.log', '.sdd/state/state-log.md 缺失', stateLogPath);
if (!exists(skillRunsDir)) add('WARN', 'state.skill-runs', '.sdd/state/skill-runs/ 缺失', skillRunsDir);
if (!exists(batchesDir)) add('WARN', 'state.batches', '.sdd/state/batches/ 缺失', batchesDir);
if (!exists(archiveDir)) add('WARN', 'state.archive', '.sdd/state/archive/ 缺失', archiveDir);

// ---------- 2. current.json 可解析性与恢复能力 ----------
let current = null;
if (exists(currentPath)) {
  try {
    current = JSON.parse(read(currentPath) || '{}');
  } catch (e) {
    add('FAIL', 'current.json.parse', `current.json 解析失败：${e.message}`, currentPath);
  }
}

if (current && typeof current === 'object') {
  const active = current.active || null;
  const phase = String((active && active.phase) || '');

  if (!active || !active.next) {
    add('WARN', 'current.next', 'active.next 缺失/为空；任意中断点恢复将无下一步可执行', currentPath);
  }
  if (!current.updated_at) {
    add('WARN', 'current.updated_at', 'current.json 缺 updated_at', currentPath);
  }

  // 交付证据集：存在性提示，不阻断（内容由 auditor 报告与 CI 覆盖）
  if (phase === 'delivered' && active && active.id) {
    const featDir = path.join(root, '.sdd', 'features', active.id);
    for (const rel of ['converge-report.md', 'l3-evidence.md', 'acceptance/acceptance-matrix.md']) {
      const p = path.join(featDir, rel);
      if (!exists(p)) add('WARN', 'delivery.evidence', `phase=delivered 但缺 ${rel}（${active.id}）`, p);
    }
  }

  // ---------- 3. 文档「待批/待批准」残留 ----------
  if (['gate3', 'delivered'].includes(phase)) {
    for (const p of [
      path.join(root, '.specify', 'memory', 'constitution.md'),
      path.join(root, '.sdd', 'testing-standards.md'),
      path.join(root, '.sdd', 'requirements.md'),
    ]) {
      const text = read(p);
      if (!text) continue;
      text.replace(/\r\n/g, '\n').split('\n').forEach((line, idx) => {
        if (/待批|待批准/.test(line)) {
          add('WARN', 'docs.pending', `${path.relative(root, p)}:${idx + 1} 仍含“待批/待批准”`, line.trim().slice(0, 160));
        }
      });
    }
  }

  // ---------- 4. 会话压缩信号（R-SES-04，有实际承载价值）----------
  if (phase !== 'delivered' && active && active.id) {
    const reports = [];
    for (const dir of [batchesDir, path.join(archiveDir, active.id)]) {
      if (!exists(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => /B\d+.*\.md$/i.test(x))) {
        const p = path.join(dir, f);
        const txt = read(p) || '';
        const b = Number((f.match(/B(\d+)/i) || [])[1] || 0);
        if (/是否紧张\/曾被压缩：\s*是|曾被压缩：\s*是/.test(txt)) reports.push({ b, f, p });
      }
    }
    if (reports.length) {
      reports.sort((a, b) => b.b - a.b);
      add('WARN', 'session.compression', `批次报告 ${reports[0].f} 标记“曾压缩”；下一批应新开会话并记录轮换`, reports[0].p);
    }
  }
}

// ---------- 输出 ----------
const fails = results.filter((r) => r.level === 'FAIL');
const warns = results.filter((r) => r.level === 'WARN');
if (args.json) {
  console.log(JSON.stringify({ root, status: fails.length ? 'FAIL' : 'PASS', fails: fails.length, warns: warns.length, results }, null, 2));
} else {
  console.log(`STATE-LINT ${fails.length ? 'FAIL' : 'PASS'} — ${fails.length} fail, ${warns.length} warn  (@${root})`);
  for (const r of results) console.log(`- [${r.level}] ${r.id}: ${r.msg}${r.evidence ? ` — ${r.evidence}` : ''}`);
  if (!results.length) console.log('- 所有检查通过');
}
process.exit(fails.length ? 1 : 0);