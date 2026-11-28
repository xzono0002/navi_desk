#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { PROJECT_DIR, runServiceCommand } from './service.mjs';

const args = new Set(process.argv.slice(2));
const skipInstall = args.has('--skip-install');
const autoService = args.has('--service');
const noService = args.has('--no-service');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function runStep(label, cmd, cmdArgs) {
  console.log(`\n→ ${label}...`);
  const res = spawnSync(cmd, cmdArgs, { cwd: PROJECT_DIR, stdio: 'inherit' });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

function copyIfMissing(sampleName, targetName) {
  const samplePath = path.join(PROJECT_DIR, sampleName);
  const targetPath = path.join(PROJECT_DIR, targetName);
  if (fs.existsSync(targetPath)) {
    console.log(`  • ${targetName} already exists (kept unchanged)`);
    return false;
  }
  if (!fs.existsSync(samplePath)) {
    console.warn(`  ! Missing template file: ${sampleName}`);
    return false;
  }
  fs.copyFileSync(samplePath, targetPath);
  console.log(`  ✓ Created ${targetName} from ${sampleName}`);
  return true;
}

async function main() {
  console.log('==============================================');
  console.log('  Navi Desk — Local Developer Control Plane');
  console.log('  Interactive Setup');
  console.log('==============================================');

  // 1. Check Node.js version
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (!Number.isFinite(major) || major < 24) {
    console.error(`\n✖ Node.js v24+ (LTS) is required (detected v${process.versions.node}).`);
    process.exit(1);
  }
  console.log(`\n✓ Node.js v${process.versions.node} detected`);

  // 2. Install npm dependencies
  if (!skipInstall) {
    runStep('Installing dependencies', npmCmd, ['install']);
  } else {
    console.log('\n→ Skipping npm install (--skip-install)');
  }

  // 3. Build TypeScript
  runStep('Building TypeScript', npmCmd, ['run', 'build']);

  // 4. Scaffold local config files (gitignored)
  console.log('\n→ Checking local configuration files...');
  const createdEnv = copyIfMissing('.env.sample', '.env');
  const createdCfg = copyIfMissing('workspace.config.example.yaml', 'workspace.config.yaml');

  // 5. Optional background service installation
  let installBgService = autoService;
  if (!autoService && !noService && process.stdin.isTTY) {
    const rl = readline.createInterface({ input, output });
    try {
      const answer = await rl.question(
        '\nInstall & start Navi Desk as a background user service on login? (y/N): ',
      );
      installBgService = /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  }

  if (installBgService) {
    console.log('\n→ Installing background service...');
    const code = runServiceCommand('install');
    if (code !== 0) {
      console.warn('\n! Background service installation did not complete. You can still run Navi Desk manually with `npm start`.');
    }
  }

  // 6. Summary
  console.log('\n==============================================');
  console.log('  Setup Complete!');
  console.log('==============================================');
  if (createdEnv || createdCfg) {
    console.log('\nCustomize your local config (both files are gitignored):');
    console.log('  1. Edit .env                  (tokens, private URLs, SSH defaults, workspace paths)');
    console.log('  2. Edit workspace.config.yaml (links, containers, services, scripts, logs, GitLab projects)');
    console.log('  3. Click "Reload Config" in the sidebar to apply edits without restarting.');
  }
  if (!installBgService) {
    console.log('\nRun Navi Desk:');
    console.log('  npm run dev              # Development mode with watch');
    console.log('  npm start                # Production server');
    console.log('  npm run service:install  # Install background service (auto-start on login)');
  } else {
    console.log('\nUseful background service commands:');
    console.log('  npm run service:status');
    console.log('  npm run service:restart');
    console.log('  npm run service:logs -- -f');
    console.log('  npm run service:uninstall');
  }
  console.log('');
}

main().catch((err) => {
  console.error(`\n✖ Setup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
