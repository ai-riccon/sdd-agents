#!/usr/bin/env node
/**
 * upgrade.mjs — 升级已安装的 sdd-agents（零依赖，Node 20+）
 *
 * 用法：
 *   node scripts/upgrade.mjs --host [--host-dir <dir>] [--dry-run] [--force]
 *   node scripts/upgrade.mjs --project <项目根> [--dry-run] [--force]
 *   node scripts/upgrade.mjs --host --project <项目根> [--dry-run]
 *
 * 与 install 的区别：
 *   - 读取已安装版本戳，报告版本迁移（旧 → 新）；同版本时仍核对文件漂移（本地改动会被指出）。
 *   - 降级需 --force。
 *   - 输出明确的回滚指引（备份目录 + 逐文件覆盖命令）。
 *
 * 保护策略与 install 相同：**绝不覆盖**项目 profile / testing-standards / 事实源 / state / specs / .specify / 产品代码。
 * 覆盖前一律备份。--dry-run 只打印计划，不写任何文件。
 *
 * 退出码：0 = 成功/已最新；1 = 需 --force（降级）；2 = 参数/路径错误/未安装。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  PKG_ROOT, HOST_DEFAULT, readVersion, readJson, isoNow,
  hostItems, projectItems, migrateLegacyTools, plan, apply, printPlan, writeStamp,
} from './lib/common.mjs';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--host') args.host = true;
  else if (a === '--dry-run') args.dryRun = true;
  else if (a === '--force') args.force = true;
  else if (a === '--project') args.project = argv[++i];
  else if (a === '--host-dir') args.hostDir = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node scripts/upgrade.mjs [--host] [--host-dir <dir>] [--project <项目根>] [--dry-run] [--force]');
    process.exit(0);
  } else { console.log(`未知参数：${a}`); process.exit(2); }
}

if (!args.host && !args.project) {
  console.log('UPGRADE ERROR — 至少指定 --host 或 --project <项目根>');
  process.exit(2);
}

const version = readVersion();
const hostDir = path.resolve(args.hostDir || HOST_DEFAULT);

function cmpVer(a, b) {
  const pa = String(a || '0.0.0').split('.').map(Number);
  const pb = String(b || '0.0.0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

console.log(`SDD-AGENTS UPGRADE → v${version}${args.dryRun ? '（DRY-RUN，不写任何文件）' : ''}`);
console.log(`源：${PKG_ROOT}`);

const results = [];
let needForce = false;

function upgradeScope(scope, cfg, dir) {
  const prev = readJson(cfg.stampPath);
  if (!prev) {
    console.log(`\n[${scope}] 未找到安装版本戳（${cfg.stampPath}）——请先运行 install.mjs。`);
    console.log(`  仍可按文件差异继续（视为首次安装/修复）；如只要升级请先 install。`);
  }
  const from = prev && prev.version ? prev.version : '(未安装)';
  const cmp = prev && prev.version ? cmpVer(version, prev.version) : 1;
  console.log(`\n[${scope}] 版本：${from} → ${version}${cmp === 0 ? '（同版本，核对文件漂移）' : cmp < 0 ? '（**降级**）' : ''}`);
  if (cmp < 0 && !args.force) {
    console.log('  降级需显式 --force。已跳过该 scope。');
    needForce = true;
    return;
  }
  if (prev && prev.source && path.resolve(prev.source) !== PKG_ROOT) {
    console.log(`  注意：原安装源为 ${prev.source}，与当前源不同。`);
  }

  const entries = plan(cfg.items, cfg.dstRoot);
  printPlan(entries, `${scope} 升级 → ${dir}`);

  // 同版本却存在差异 → 本地改动，明确提示（不静默覆盖）
  if (cmp === 0) {
    const local = entries.filter((e) => e.status === 'changed');
    if (local.length) {
      console.log(`\n  ⚠ 同版本但 ${local.length} 个文件与发布物不同（可能是本地修订）。覆盖前会备份；若需保留本地修订，请先回收进发布源。`);
    }
  }

  const r = apply(entries, { dstRoot: cfg.dstRoot, backupRoot: cfg.backupRoot, dryRun: args.dryRun, label: scope });
  if (!args.dryRun && cmp !== 0) {
    writeStamp(cfg.stampPath, {
      package: 'sdd-agents', version, upgraded_at: isoNow(), source: PKG_ROOT, scope,
      previous_version: from, backup: r.backupDir,
    });
  } else if (!args.dryRun && prev) {
    writeStamp(cfg.stampPath, { ...prev, version, checked_at: isoNow(), source: PKG_ROOT, backup: r.backupDir || prev.backup || null });
  }
  results.push({ scope, dir, from, to: version, ...r });
}

if (args.host) upgradeScope('host', hostItems(hostDir), hostDir);
if (args.project) {
  const projectDir = path.resolve(args.project);
  if (!fs.existsSync(projectDir)) { console.log(`\nUPGRADE ERROR — 项目根不存在：${projectDir}`); process.exit(2); }
  const cfg = projectItems(projectDir);
  upgradeScope('project', cfg, projectDir);
  const mig = migrateLegacyTools(projectDir, { dryRun: args.dryRun, backupRoot: cfg.backupRoot });
  if (mig) {
    console.log(`\n[MIGRATE] 旧工具目录 scripts/sdd/ → .sdd/tools/（${mig.files.length} 文件）`);
    if (!args.dryRun) {
      console.log(`  备份：${mig.backupDir}`);
      console.log(`  旧目录已移除：${mig.legacyRemoved ? '是' : '否（仍有非清单文件，保留未动）'}`);
      console.log('  记得 git commit 删除与新增，并更新 CI 中的工具路径。');
    }
  }
  if (fs.existsSync(cfg.profilePath)) {
    console.log('\n[PROTECTED] .sdd/project-profile.json 保留未动（项目自己的适配声明）。');
    console.log('  若本次升级变更了 profile 契约（schema 版本），请对照 .sdd/templates/project-profile.schema.md 手动补齐新字段。');
  }
}

console.log('\n=== 汇总 ===');
for (const r of results) {
  console.log(`${r.scope}: ${r.from} → ${r.to} ｜ 写入 ${r.written} ｜ 备份 ${r.backedUp} ｜ 已一致 ${r.identical} ｜ 受保护跳过 ${r.protected}`);
  if (r.backupDir) console.log(`  备份：${r.backupDir}`);
}

const anyBackup = results.find((r) => r.backupDir);
if (anyBackup && !args.dryRun) {
  console.log('\n=== 回滚方式 ===');
  console.log(`备份目录保留了被覆盖文件的升级前版本。逐文件覆盖回去即可，例如（bash）：`);
  console.log(`  cp -r "${anyBackup.backupDir}/." "${anyBackup.dir}/"`);
  console.log('回滚后记得把版本戳改回旧版本，或重跑 upgrade 核对。');
}

if (!args.dryRun && results.length) {
  console.log('\n后续：宿主侧需重启使 agents 生效；项目侧把 .sdd/tools/ 与 .sdd/templates/ 的变更 git commit。');
  console.log('项目 authored 内容（profile / testing-standards / 事实源 / state / specs / .specify / 产品代码）本次一律未触碰。');
}
if (args.dryRun) console.log('\nDRY-RUN 结束，未写任何文件。');

process.exit(needForce ? 1 : 0);