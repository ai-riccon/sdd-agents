#!/usr/bin/env node
/**
 * install.mjs — 安装 sdd-agents 到宿主与/或目标项目（零依赖，Node 20+）
 *
 * 用法：
 *   node scripts/install.mjs --host [--host-dir <dir>] [--dry-run]
 *   node scripts/install.mjs --project <项目根> [--dry-run] [--no-profile]
 *   node scripts/install.mjs --host --project <项目根> [--dry-run]
 *
 * 写入范围（只写发布物）：
 *   --host    → <host>/agents/、<host>/sdd-rules/{rules/tools,rules/templates,schema,docs,CHANGELOG.md,README.md}
 *   --project → <项目>/.sdd/tools/（工具）、<项目>/.sdd/templates/（模板种子）、
 *               <项目>/.sdd/project-profile.json（**仅当不存在时**创建骨架）
 *
 * 绝不写入：项目 profile（已存在时）、testing-standards.md、事实源、.sdd/state、specs、.specify、产品代码。
 * 覆盖前一律备份到 backups/<label>-<时间戳>/。--dry-run 只打印计划。
 *
 * 退出码：0 = 成功；2 = 参数/路径错误。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  PKG_ROOT, HOST_DEFAULT, readVersion, readJson, isoNow,
  hostItems, projectItems, profileSkeleton, migrateLegacyTools, plan, apply, printPlan, writeStamp,
} from './lib/common.mjs';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--host') args.host = true;
  else if (a === '--dry-run') args.dryRun = true;
  else if (a === '--no-profile') args.noProfile = true;
  else if (a === '--project') args.project = argv[++i];
  else if (a === '--host-dir') args.hostDir = argv[++i];
  else if (a === '--help' || a === '-h') {
    console.log('用法: node scripts/install.mjs [--host] [--host-dir <dir>] [--project <项目根>] [--dry-run] [--no-profile]');
    process.exit(0);
  } else { console.log(`未知参数：${a}`); process.exit(2); }
}

if (!args.host && !args.project) {
  console.log('INSTALL ERROR — 至少指定 --host 或 --project <项目根>（用 --help 看用法）');
  process.exit(2);
}

const version = readVersion();
const hostDir = path.resolve(args.hostDir || HOST_DEFAULT);
const results = [];

console.log(`SDD-AGENTS INSTALL v${version}${args.dryRun ? '（DRY-RUN，不写任何文件）' : ''}`);
console.log(`源：${PKG_ROOT}`);

// ---------- host ----------
if (args.host) {
  const cfg = hostItems(hostDir);
  if (!fs.existsSync(hostDir)) {
    console.log(`\n宿主目录不存在：${hostDir}`);
    if (!args.dryRun) fs.mkdirSync(hostDir, { recursive: true });
  }
  const entries = plan(cfg.items, cfg.dstRoot);
  printPlan(entries, `宿主安装 → ${hostDir}`);
  const r = apply(entries, { dstRoot: cfg.dstRoot, backupRoot: cfg.backupRoot, dryRun: args.dryRun, label: 'host' });
  if (!args.dryRun) {
    writeStamp(cfg.stampPath, { package: 'sdd-agents', version, installed_at: isoNow(), source: PKG_ROOT, scope: 'host' });
  }
  results.push({ scope: 'host', ...r });
}

// ---------- project ----------
if (args.project) {
  const projectDir = path.resolve(args.project);
  if (!fs.existsSync(projectDir)) {
    console.log(`\nINSTALL ERROR — 项目根不存在：${projectDir}`);
    process.exit(2);
  }
  const cfg = projectItems(projectDir);
  const entries = plan(cfg.items, cfg.dstRoot);
  printPlan(entries, `项目安装 → ${projectDir}`);
  const r = apply(entries, { dstRoot: cfg.dstRoot, backupRoot: cfg.backupRoot, dryRun: args.dryRun, label: 'project' });

  // 旧布局迁移：scripts/sdd/ → .sdd/tools/（团队产出物统一归 .sdd）
  const mig = migrateLegacyTools(projectDir, { dryRun: args.dryRun, backupRoot: cfg.backupRoot });
  if (mig) {
    console.log(`\n[MIGRATE] 旧工具目录 scripts/sdd/ → .sdd/tools/（${mig.files.length} 文件）`);
    if (!args.dryRun) {
      console.log(`  备份：${mig.backupDir}`);
      console.log(`  旧目录已移除：${mig.legacyRemoved ? '是' : '否（仍有非清单文件，保留未动，请自行核查）'}`);
      console.log('  记得把删除与新增一起 git commit（用 git mv 可保留历史）；并更新 CI 中的工具路径。');
    }
  }

  // profile：仅当不存在时创建骨架（G4：绝不覆盖项目已 authored 的 profile）
  let profileAction = 'skipped(--no-profile)';
  if (!args.noProfile) {
    if (fs.existsSync(cfg.profilePath)) {
      profileAction = 'preserved（已存在，未覆盖）';
      console.log(`\n[PROTECTED] .sdd/project-profile.json 已存在 → 保留项目自己的适配声明，未覆盖`);
    } else {
      profileAction = args.dryRun ? 'would-create' : 'created';
      console.log(`\n[NEW] .sdd/project-profile.json（骨架，含 _TODO；须按 schema 填写后闭包工具才会判定）`);
      if (!args.dryRun) {
        fs.mkdirSync(path.dirname(cfg.profilePath), { recursive: true });
        fs.writeFileSync(cfg.profilePath, JSON.stringify(profileSkeleton(path.basename(projectDir)), null, 2) + '\n', 'utf8');
      }
    }
  }

  if (!args.dryRun) {
    const prev = readJson(cfg.stampPath) || {};
    writeStamp(cfg.stampPath, {
      package: 'sdd-agents', version, installed_at: isoNow(), source: PKG_ROOT, scope: 'project',
      previous_version: prev.version || null, profile: profileAction,
    });
  }
  results.push({ scope: 'project', dir: projectDir, profile: profileAction, ...r });
}

// ---------- 汇总与后续 ----------
console.log('\n=== 汇总 ===');
for (const r of results) {
  console.log(`${r.scope}: 写入 ${r.written} ｜ 备份 ${r.backedUp} ｜ 已一致 ${r.identical} ｜ 受保护跳过 ${r.protected}${r.profile ? ` ｜ profile ${r.profile}` : ''}`);
  if (r.backupDir) console.log(`  备份：${r.backupDir}`);
}

if (!args.dryRun) {
  console.log('\n后续步骤：');
  if (args.host) console.log('  1) 重启宿主，使 agents 生效；用 list_agents 确认 spec-lead / spec-builder / spec-auditor 均 enabled/ready。');
  if (args.project) {
    console.log('  2) 填写 .sdd/project-profile.json（契约见 .sdd/templates/project-profile.schema.md）——未填完时 check-test-closure 会拒绝判定，不会猜测。');
    console.log('  3) 建立项目 .sdd/testing-standards.md（种子在 .sdd/templates/），其 §3 闭包映射表是闭包闸的人类权威源。');
    console.log('  4) 把 .sdd/tools/ 与 .sdd/templates/ 的新增/变更 git commit（工具入库才能被 CI 调用）。');
    console.log('  5) 确认项目 CI 在 push/PR 触发 typecheck/lint/unit/build —— 那是产品闸，机检脚本只是咨询性辅助。');
  }
  console.log('\n升级用 scripts/upgrade.mjs；回滚用备份目录逐文件覆盖回去。');
} else {
  console.log('\nDRY-RUN 结束，未写任何文件。去掉 --dry-run 执行。');
}
process.exit(0);