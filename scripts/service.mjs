#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_DIR = path.resolve(__dirname, '..');
const DIST_ENTRY = path.join(PROJECT_DIR, 'dist', 'server.js');
const NODE_BIN = process.execPath;

const SYSTEMD_UNIT_NAME = 'navi-desk.service';
const SYSTEMD_USER_DIR = path.join(os.homedir(), '.config', 'systemd', 'user');
const SYSTEMD_UNIT_PATH = path.join(SYSTEMD_USER_DIR, SYSTEMD_UNIT_NAME);

const LAUNCHD_LABEL = 'dev.navidesk';
const LAUNCHD_DIR = path.join(os.homedir(), 'Library', 'LaunchAgents');
const LAUNCHD_PLIST_PATH = path.join(LAUNCHD_DIR, `${LAUNCHD_LABEL}.plist`);

function readConfiguredAddress() {
  const envPath = path.join(PROJECT_DIR, '.env');
  let host = '127.0.0.1';
  let port = '3030';
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf-8');
    const hostMatch = raw.match(/^\s*HOST\s*=\s*([^\s#]+)/m);
    const portMatch = raw.match(/^\s*PORT\s*=\s*([^\s#]+)/m);
    if (hostMatch?.[1]) host = hostMatch[1].replace(/^['"]|['"]$/g, '');
    if (portMatch?.[1]) port = portMatch[1].replace(/^['"]|['"]$/g, '');
  }
  return `http://${host}:${port}`;
}

function buildServicePath() {
  const dirs = [
    path.dirname(NODE_BIN),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/usr/bin',
    '/bin',
  ];
  return Array.from(new Set(dirs.filter(Boolean))).join(':');
}

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function ensureBuilt() {
  if (fs.existsSync(DIST_ENTRY)) return;
  console.log('[service] dist/server.js not found — running `npm run build`...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['run', 'build'], { cwd: PROJECT_DIR, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error('TypeScript build failed. Fix build errors before installing the service.');
  }
}

function hasSystemdUser() {
  const check = spawnSync('systemctl', ['--user', '--version'], { stdio: 'ignore' });
  if (check.error || check.status !== 0) return false;
  // Also verify user bus is reachable
  const bus = spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' });
  return !bus.error && bus.status === 0;
}

function renderSystemdUnit() {
  const servicePath = buildServicePath();
  return `[Unit]
Description=Navi Desk - Local Developer Control Plane
After=network.target

[Service]
Type=simple
WorkingDirectory=${PROJECT_DIR}
Environment="PATH=${servicePath}"
ExecStart="${NODE_BIN}" "${DIST_ENTRY}"
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
}

function renderLaunchdPlist() {
  const servicePath = buildServicePath();
  const dataDir = path.join(PROJECT_DIR, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const logOut = path.join(dataDir, 'navi-desk.out.log');
  const logErr = path.join(dataDir, 'navi-desk.err.log');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(NODE_BIN)}</string>
    <string>${escapeXml(DIST_ENTRY)}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(PROJECT_DIR)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(servicePath)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(logOut)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logErr)}</string>
</dict>
</plist>
`;
}

function printPm2Fallback(reason) {
  console.log(`\n[service] ${reason}`);
  console.log('You can run Navi Desk in the background using PM2 instead:\n');
  console.log('  npm install -g pm2');
  console.log(`  pm2 start "${DIST_ENTRY}" --name navi-desk --cwd "${PROJECT_DIR}"`);
  console.log('  pm2 save');
  console.log('  pm2 startup\n');
}

function runCmd(bin, args, opts = {}) {
  const res = spawnSync(bin, args, { stdio: 'inherit', ...opts });
  if (res.error) throw res.error;
  return res.status ?? 0;
}

// ============================================================================
// Linux (systemd --user)
// ============================================================================

function handleLinux(action, extraArgs) {
  if (!hasSystemdUser()) {
    printPm2Fallback('systemd --user is not available in this session (e.g. WSL without systemd or a container).');
    return 1;
  }

  switch (action) {
    case 'install': {
      ensureBuilt();
      fs.mkdirSync(SYSTEMD_USER_DIR, { recursive: true });
      fs.writeFileSync(SYSTEMD_UNIT_PATH, renderSystemdUnit(), 'utf-8');
      console.log(`[service] Wrote ${SYSTEMD_UNIT_PATH}`);
      runCmd('systemctl', ['--user', 'daemon-reload']);
      const code = runCmd('systemctl', ['--user', 'enable', '--now', SYSTEMD_UNIT_NAME]);
      if (code === 0) {
        console.log(`\n✓ Navi Desk service installed and running at ${readConfiguredAddress()}`);
        console.log('  Manage with: npm run service:status | service:restart | service:stop | service:logs | service:uninstall');
      }
      return code;
    }
    case 'uninstall': {
      spawnSync('systemctl', ['--user', 'disable', '--now', SYSTEMD_UNIT_NAME], { stdio: 'inherit' });
      if (fs.existsSync(SYSTEMD_UNIT_PATH)) {
        fs.unlinkSync(SYSTEMD_UNIT_PATH);
        console.log(`[service] Removed ${SYSTEMD_UNIT_PATH}`);
      }
      runCmd('systemctl', ['--user', 'daemon-reload']);
      console.log('✓ Navi Desk service uninstalled.');
      return 0;
    }
    case 'start':
      return runCmd('systemctl', ['--user', 'start', SYSTEMD_UNIT_NAME]);
    case 'stop':
      return runCmd('systemctl', ['--user', 'stop', SYSTEMD_UNIT_NAME]);
    case 'restart':
      ensureBuilt();
      return runCmd('systemctl', ['--user', 'restart', SYSTEMD_UNIT_NAME]);
    case 'status':
      return runCmd('systemctl', ['--user', 'status', SYSTEMD_UNIT_NAME, '--no-pager']);
    case 'logs': {
      const follow = extraArgs.includes('-f') || extraArgs.includes('--follow');
      const args = ['--user', '-u', SYSTEMD_UNIT_NAME, '-n', '50'];
      if (follow) args.push('-f');
      else args.push('--no-pager');
      return runCmd('journalctl', args);
    }
    default:
      printUsage();
      return 1;
  }
}

// ============================================================================
// macOS (launchd LaunchAgent)
// ============================================================================

function handleMacOS(action, extraArgs) {
  const uid = process.getuid ? process.getuid() : Number(execFileSync('id', ['-u'], { encoding: 'utf-8' }).trim());
  const domain = `gui/${uid}`;
  const target = `${domain}/${LAUNCHD_LABEL}`;

  switch (action) {
    case 'install': {
      ensureBuilt();
      fs.mkdirSync(LAUNCHD_DIR, { recursive: true });
      spawnSync('launchctl', ['bootout', target], { stdio: 'ignore' });
      fs.writeFileSync(LAUNCHD_PLIST_PATH, renderLaunchdPlist(), 'utf-8');
      console.log(`[service] Wrote ${LAUNCHD_PLIST_PATH}`);
      const code = runCmd('launchctl', ['bootstrap', domain, LAUNCHD_PLIST_PATH]);
      if (code === 0) {
        console.log(`\n✓ Navi Desk LaunchAgent installed and running at ${readConfiguredAddress()}`);
      }
      return code;
    }
    case 'uninstall': {
      spawnSync('launchctl', ['bootout', target], { stdio: 'inherit' });
      if (fs.existsSync(LAUNCHD_PLIST_PATH)) {
        fs.unlinkSync(LAUNCHD_PLIST_PATH);
        console.log(`[service] Removed ${LAUNCHD_PLIST_PATH}`);
      }
      console.log('✓ Navi Desk LaunchAgent uninstalled.');
      return 0;
    }
    case 'start':
      return runCmd('launchctl', ['bootstrap', domain, LAUNCHD_PLIST_PATH]);
    case 'stop':
      return runCmd('launchctl', ['bootout', target]);
    case 'restart':
      ensureBuilt();
      return runCmd('launchctl', ['kickstart', '-k', target]);
    case 'status':
      return runCmd('launchctl', ['print', target]);
    case 'logs': {
      const logOut = path.join(PROJECT_DIR, 'data', 'navi-desk.out.log');
      const logErr = path.join(PROJECT_DIR, 'data', 'navi-desk.err.log');
      const follow = extraArgs.includes('-f') || extraArgs.includes('--follow');
      const files = [logOut, logErr].filter((f) => fs.existsSync(f));
      if (files.length === 0) {
        console.log('No launchd log files found yet.');
        return 0;
      }
      const tailArgs = follow ? ['-n', '50', '-f', ...files] : ['-n', '50', ...files];
      return runCmd('tail', tailArgs);
    }
    default:
      printUsage();
      return 1;
  }
}

export function runServiceCommand(action, extraArgs = []) {
  if (!action || action === 'help' || action === '--help' || action === '-h') {
    printUsage();
    return 0;
  }

  if (process.platform === 'linux') {
    return handleLinux(action, extraArgs);
  }
  if (process.platform === 'darwin') {
    return handleMacOS(action, extraArgs);
  }

  printPm2Fallback(`Native background service installer is not supported on ${process.platform}.`);
  return 1;
}

function printUsage() {
  console.log(`
Navi Desk Background Service Manager

Usage:
  npm run service -- <command>
  npm run service:<command>

Commands:
  install      Install and start Navi Desk as a background user service (auto-starts on login)
  uninstall    Stop and remove the background user service
  start        Start the background service
  stop         Stop the background service
  restart      Restart the background service (rebuilds if dist/ is missing)
  status       Show current service status
  logs         Show recent service logs (pass -- -f to follow live)

Platform support:
  Linux        systemd --user (~/.config/systemd/user/navi-desk.service)
  macOS        launchd LaunchAgent (~/Library/LaunchAgents/dev.navidesk.plist)
  Windows/WSL  Prints PM2 setup commands
`);
}

// Run directly when invoked from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const [action, ...rest] = process.argv.slice(2);
  try {
    const code = runServiceCommand(action, rest);
    process.exit(code);
  } catch (err) {
    console.error(`[service] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
