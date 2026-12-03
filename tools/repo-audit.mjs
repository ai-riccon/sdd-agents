#!/usr/bin/env node
/**
 * repo-audit.mjs — SDD 交付仓库审计（v3.1.1，无第三方依赖）
 *
 * 用法：
 *   node repo-audit.mjs [--root <project>] [--visibility private|public|unknown] [--out <file>] [--json]
 *
 * v3.1.1 变更（真实事故驱动）：
 *   **可见性改为实测，不再信任 current.json 自报声明。** 曾发生声明 private、远端实际
 *   public，导致真实邮箱与 home 路径被当作「私有残余」降级放行并公开暴露。
 *   现匿名探测 GitHub API 判定实际可见性；声明与实测不符 → FAIL；
 *   探测失败 → UNVERIFIED 并**按公开处理（fail-safe）**，绝不因探测失败放宽判级。
 *   残余接受记录**只在实测为私有时**才降级；公开仓库一律 FAIL。
 *   `--visibility` 仅作为「声明值」参与不符校验，不再决定判级。
 *
 * v3.0.0 变更（依据 2026-12-03 流程评审 D1/D2）：
 *   本脚本是四机检中唯一含实质检查的一个，予以保留并收紧：
 *   1. PII/真实邮箱判级不再依赖「自报 visibility」。声明 private 不再自动降级为 WARN；
 *      必须有显式记录的残余风险接受（current.remote.pii_residual：acknowledged_by/at +
 *      plan_before_public）才降为 WARN，否则 FAIL。→ 防止用一个标签掩盖真实泄露。
 *   2. 删除与 state-lint 重复的检查：gate3/merge/push 时序、merge 时间容差、交付证据集。
 *   3. 截图预算由 FAIL 降为 WARN（证据体积不构成交付风险）。
 *   4. current.json 变为可选：缺失时仍执行 fsck/PII/邮箱检查，便于在 CI 或裸仓库中运行。
 *   保留假阳性修复：Windows home 检测模式字面量不算 PII，只匹配真实用户段。
 *   genericity-ok: 本文件提及的 home 前缀是通用 Windows 检测模式，非项目绑定。
 *
 * 判定：git fsck 错误 = FAIL；PII/真实邮箱未记录接受 = FAIL；其余 WARN。
 * 退出码：0 = PASS/WARN；1 = FAIL；2 = UNVERIFIED（非 git 仓库）。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') args.json = true;
  else if (a === '--root') args.root = argv[++i];
  else if (a === '--visibility') args.visibility = argv[++i];
  else if (a === '--out') args.out = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node repo-audit.mjs [--root <project>] [--visibility private|public|unknown] [--out <file>] [--json]');
    process.exit(0);
  }
}

const root = path.resolve(args.root || process.cwd());
const results = [];
const add = (level, id, msg, evidence) => results.push({ level, id, msg, evidence });
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => fs.existsSync(p);

const home = os.homedir();
const username = (() => { try { return os.userInfo().username; } catch { return ''; } })();
function mask(value) {
  let out = String(value ?? '');
  if (home) {
    for (const variant of new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])) {
      if (variant) out = out.split(variant).join('~');
    }
  }
  if (username && username.length >= 3) out = out.split(username).join('<user>');
  return out;
}
const maskEmail = (e) => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');
const rel = (p) => { try { return path.relative(root, p); } catch { return p; } };
const git = (gitArgs, allowFail = false) => {
  try {
    return { ok: true, out: execFileSync('git', gitArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(), err: '' };
  } catch (e) {
    if (allowFail) return { ok: false, out: String(e.stdout || '').trim(), err: String(e.stderr || e.message || '').trim() };
    return { ok: false, out: '', err: String(e.stderr || e.message || '').trim() };
  }
};

function walkFiles(dir, out = []) {
  if (!exists(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

function pngWidth(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length < 24 || b.toString('ascii', 1, 4) !== 'PNG') return null;
    return b.readUInt32BE(16);
  } catch { return null; }
}

// ---------- 0. 前置（current.json 可选）----------
const inside = git(['rev-parse', '--is-inside-work-tree'], true);
if (!inside.ok || inside.out !== 'true') {
  console.log('REPO-AUDIT UNVERIFIED — 不是 git 仓库');
  process.exit(2);
}

const currentPath = path.join(root, '.sdd', 'state', 'current.json');
let current = {};
if (exists(currentPath)) {
  try { current = JSON.parse(read(currentPath) || '{}') || {}; } catch { current = {}; }
}
const hasState = exists(currentPath);
const phase = String((current.active && current.active.phase) || '');
const remoteCfg = current.remote || {};
const declaredVisibility = String(args.visibility || remoteCfg.visibility || 'unknown').toLowerCase();

// ── 可见性必须实测，不得信任自报声明 ─────────────────────────────────────────
// 教训：曾发生 current.json 声明 private、远端实际 public，导致真实邮箱与 home 路径
// 被当作「私有残余」降级放行。自报字段不是证据。
// 匿名访问 GitHub API：200 → 按 private 字段判定；404 → 私有或不存在；失败 → UNVERIFIED。
// UNVERIFIED 时按公开处理（fail-safe），绝不因探测失败而放宽判级。
function remoteSlug() {
  const url = remoteCfg.url || git(['remote', 'get-url', 'origin'], true).out || '';
  const m = String(url).match(/github\.com[:/]([^/\s]+)\/([^/\s.]+?)(?:\.git)?\/?$/i);
  return m ? { owner: m[1], repo: m[2] } : null;
}
const slug = remoteSlug();
let actualVisibility = 'unverified';
let visibilityEvidence = '无可解析的 GitHub 远端 URL';
if (slug) {
  const api = `https://api.github.com/repos/${slug.owner}/${slug.repo}`;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    const res = await fetch(api, { signal: ctl.signal, headers: { 'User-Agent': 'sdd-repo-audit', Accept: 'application/vnd.github+json' } });
    clearTimeout(timer);
    if (res.status === 200) {
      const j = await res.json();
      actualVisibility = j.private === false ? 'public' : 'private';
      visibilityEvidence = `匿名 API 200，private=${j.private}`;
    } else if (res.status === 404) {
      actualVisibility = 'private';
      visibilityEvidence = '匿名 API 404（私有或不存在）';
    } else {
      visibilityEvidence = `匿名 API HTTP ${res.status}`;
    }
  } catch (e) {
    visibilityEvidence = `探测失败：${e && e.message ? e.message : e}`;
  }
}
const visibility = actualVisibility === 'unverified' ? 'unknown' : actualVisibility;
// fail-safe：实测公开或无法实测，都按公开对待
const isPublic = actualVisibility !== 'private';

if (actualVisibility === 'unverified') {
  add('WARN', 'repo.visibility_unverified', `无法实测远端可见性（${visibilityEvidence}）；PII 判级按公开处理（fail-safe）`, currentPath);
} else if (declaredVisibility !== 'unknown' && declaredVisibility !== actualVisibility) {
  add('FAIL', 'repo.visibility_mismatch', `声明 visibility=${declaredVisibility} 与实测 ${actualVisibility} 不符（${visibilityEvidence}）。自报声明不得作为判级依据，请更正 current.json.remote.visibility`, currentPath);
}

// 残余风险接受：必须是显式记录，且**只在实测为私有时**才降级。
// 公开仓库一律 FAIL——接受记录的前提是私有，公开即触发 plan_before_public 的处置义务。
const residual = remoteCfg.pii_residual || null;
const residualAccepted = Boolean(
  residual && residual.acknowledged_by && residual.acknowledged_at && residual.plan_before_public
);
const piiLevel = actualVisibility === 'private' && residualAccepted ? 'WARN' : 'FAIL';
const piiSuffix = actualVisibility === 'private'
  ? (residualAccepted
    ? `已记录残余接受（${residual.acknowledged_by} @ ${residual.acknowledged_at}）；公开前须执行：${residual.plan_before_public}`
    : '未记录残余接受；请在 current.json.remote.pii_residual 记 acknowledged_by/acknowledged_at/plan_before_public，或脱敏')
  : `实测远端为${actualVisibility === 'public' ? '公开' : '可见性未确认（按公开处理）'}（${visibilityEvidence}）；公开暴露真实邮箱/home 路径必须脱敏并改写历史，接受记录不适用于公开仓库`;

// ---------- 1. fsck（实质检查，保留 FAIL）----------
const fsck = git(['fsck', '--full', '--no-progress'], true);
const fsckLines = `${fsck.out}\n${fsck.err}`.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
if (!fsck.ok || fsckLines.length) {
  add('FAIL', 'repo.fsck', `git fsck --full 失败/有错误：${mask(fsckLines.slice(0, 3).join(' | '))}`, 'git fsck --full');
}

// ---------- 2. remote / upstream（信息性 WARN）----------
const remotes = git(['remote', '-v'], true);
const remoteNames = [...new Set(String(remotes.out || '').split(/\r?\n/).filter(Boolean).map((l) => l.split(/\s+/)[0]).filter(Boolean))];
if (remoteNames.length) {
  if (visibility === 'unknown') add('WARN', 'remote.visibility', `远端存在（${remoteNames.join(', ')}）但未记录 visibility`, currentPath);
  if (isPublic) add('WARN', 'remote.public', '远端声明为 public；确认这是有意公开，且 PII/提交邮箱已处置', currentPath);
  if (hasState && !remoteCfg.push_authorized_by) add('WARN', 'remote.push_auth', '远端存在但未记录 push 授权（remote.push_authorized_by）', currentPath);

  if (remoteCfg.url) {
    const originUrl = git(['remote', 'get-url', remoteNames[0]], true);
    if (originUrl.ok && originUrl.out && originUrl.out !== remoteCfg.url) {
      add('WARN', 'remote.url', `current.json remote.url 与 git remote 不一致：${mask(remoteCfg.url)} vs ${mask(originUrl.out)}`, currentPath);
    }
  }

  const upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], true);
  if (upstream.ok && upstream.out) {
    const head = git(['rev-parse', 'HEAD'], true);
    const up = git(['rev-parse', '@{u}'], true);
    if (head.ok && up.ok && head.out !== up.out) {
      const diff = git(['diff', '--name-only', up.out, head.out], true);
      const files = diff.ok ? String(diff.out || '').split(/\r?\n/).filter(Boolean) : null;
      const nonProduct = Array.isArray(files) && files.length > 0
        && files.every((f) => f.startsWith('.sdd/') || f.startsWith('.codegraph/'));
      if (!nonProduct) {
        add('WARN', 'remote.upstream', `本地 HEAD ${head.out.slice(0, 8)} 与 upstream ${upstream.out} ${up.out.slice(0, 8)} 不一致（存在未推送/未拉取的非 state 变更）`, currentPath);
      }
    }
  }
}

// ---------- 3. author email（实质检查）----------
const emails = [...new Set(String(git(['log', '--all', '--format=%ae'], true).out || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))];
const allowedEmail = /(@users\.noreply\.github\.com|@example\.(com|org|net)|^spec-lead@local$|^actions@github\.com$|^github-actions\[bot\]@users\.noreply\.github\.com$)/i;
const realEmails = emails.filter((e) => !allowedEmail.test(e));
if (realEmails.length) {
  const masked = realEmails.map(maskEmail).join(', ');
  add(piiLevel, 'repo.author_email', `提交 author email 含真实邮箱（${masked}）；${piiSuffix}`, 'git log --format=%ae');
}

// ---------- 4. PII text（实质检查）----------
const piiPatterns = ['C:\\Users\\'];
if (username && username.length >= 4) {
  piiPatterns.push(username, `/Users/${username}`, `C:/Users/${username}`);
}
const realHomePath = /C:\\Users\\[^\\\s`"'<>()|]+\\/;
const fileHasRealHomePath = (relFile) => {
  const text = read(path.join(root, relFile));
  return text ? text.split(/\r?\n/).some((line) => realHomePath.test(line)) : false;
};
const piiFiles = new Set();
for (const pattern of piiPatterns) {
  const r = git(['grep', '-I', '-l', '-F', pattern], true);
  if (!r.ok) continue;
  for (const f of String(r.out || '').split(/\r?\n/).filter(Boolean)) {
    // genericity-ok: 以下为通用 Windows home 检测模式，非项目绑定；仅当后续有真实用户段+反斜杠时算 PII，排除模式字面量
    if (pattern === 'C:\\Users\\' && !fileHasRealHomePath(f)) continue;
    piiFiles.add(f);
  }
}
if (piiFiles.size) {
  const list = [...piiFiles].sort();
  const msg = `受跟踪文本含 home 路径/用户名（${list.length} 文件，如 ${list.slice(0, 3).join(', ')}${list.length > 3 ? ' …' : ''}）`;
  add(piiLevel, 'repo.pii_text', `${msg}；${piiSuffix}`, list.join('\n'));
}

// ---------- 5. 验收截图预算（降为 WARN）----------
if (['gate3', 'delivered'].includes(phase) && current.active && current.active.id) {
  const accDir = path.join(root, '.sdd', 'features', current.active.id, 'acceptance');
  const pngs = walkFiles(accDir).filter((f) => /\.png$/i.test(f));
  if (pngs.length) {
    const bytes = pngs.reduce((n, f) => { try { return n + fs.statSync(f).size; } catch { return n; } }, 0);
    const widths = pngs.map(pngWidth).filter((w) => Number.isFinite(w));
    const maxWidth = widths.length ? Math.max(...widths) : 0;
    if (pngs.length > 100) add('WARN', 'evidence.count', `验收截图 ${pngs.length} 张 >100`, rel(accDir));
    if (bytes > 20 * 1024 * 1024) add('WARN', 'evidence.size', `验收截图 ${(bytes / 1048576).toFixed(2)}MB >20MB`, rel(accDir));
    if (maxWidth > 1280) {
      const exceptions = (current.evidence && Array.isArray(current.evidence.screenshot_width_exceptions))
        ? current.evidence.screenshot_width_exceptions : [];
      const ex = exceptions.find((x) => x && x.feature === current.active.id && Number(x.max_width) >= maxWidth);
      if (!ex) {
        add('WARN', 'evidence.width', `验收截图最大宽 ${maxWidth}px >1280；如需保留请在 current.json.evidence.screenshot_width_exceptions 记录用户批准例外`, rel(accDir));
      }
    }
  }
}

// ---------- 输出 ----------
const fails = results.filter((r) => r.level === 'FAIL');
const warns = results.filter((r) => r.level === 'WARN');
const status = fails.length ? 'FAIL' : 'PASS';

function toMarkdown() {
  const lines = [];
  lines.push('# 交付仓库审计（repo-audit v3.0.0）');
  lines.push('');
  lines.push(`- 项目：\`${mask(root)}\``);
  lines.push(`- 阶段：\`${phase || 'UNKNOWN'}\`｜远端：\`${remoteNames.join(', ') || '无'}\`｜visibility：\`${visibility}\``);
  lines.push(`- 结论：**${status}**（FAIL ${fails.length} / WARN ${warns.length}）`);
  lines.push('');
  lines.push('## 检查结果');
  lines.push('| 级别 | ID | 说明 | 证据 |');
  lines.push('|---|---|---|---|');
  for (const r of results) {
    lines.push(`| ${r.level} | ${r.id} | ${r.msg.replace(/\|/g, '/')} | ${String(r.evidence || '').replace(/\|/g, '/').slice(0, 160)} |`);
  }
  if (!results.length) lines.push('| PASS | - | 所有检查通过 | - |');
  lines.push('');
  lines.push('## 处置');
  lines.push('- FAIL：fsck 错误须修复；PII/真实邮箱须脱敏，或在 current.json.remote.pii_residual 显式记录残余接受（acknowledged_by / acknowledged_at / plan_before_public）。');
  lines.push('- WARN：信息性提示与证据预算，不阻断交付。');
  lines.push('- 本脚本不检查门禁时序/交付证据集（已移除，与 state-lint 重复）；产品正确性由 CI 与 converge 行为审计覆盖。');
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
  console.log(JSON.stringify({
    root: mask(root), phase, visibility, remotes: remoteNames, status,
    fail: fails.length, warn: warns.length, results,
  }, (k, v) => (typeof v === 'string' ? mask(v) : v), 2));
} else {
  console.log(md);
}
process.exit(fails.length ? 1 : 0);