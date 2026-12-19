// Control the resident loopback OSDK server.
//
//   pnpm osdk:start  [--port 8788] [--data-dir <dir>] [--criteria-overlay <file>] [--seed-synthetic]
//   pnpm osdk:stop   [--port 8788] [--data-dir <dir>]
//   pnpm osdk:status [--port 8788] [--data-dir <dir>]
//   pnpm osdk:logs   [--data-dir <dir>] [--lines 100] [--follow]
//   pnpm osdk:plist  [--port 8788] [--data-dir <dir>]   (prints a launchd template; never loads it)
//   pnpm osdk:check  [--data-dir <dir>]                 (placement check only; writes nothing)
//
// Data and logs live under the data directory, by default
// ~/Library/Application Support/yataverse/osdk on the internal APFS volume.
// Start refuses other internal paths unless --allow-internal-disk is passed,
// refuses a disk image (sparsebundle), and refuses to run when a /Volumes
// path's volume is missing. A new data directory starts empty unless
// --seed-synthetic is passed. For the resident launchd service see
// ops/launchd/README.md.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkDataDir, describeVolume, DEFAULT_DATA_DIR } from '../../src/osdk/placement.mts';
import { account, clientToken, deleteKeychainToken, generateToken, KEYCHAIN_SERVICE, storeKeychainToken } from '../../src/osdk/token.mts';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const SERVE = path.join(root, 'scripts/osdk/serve.mts');
const FALLBACK = path.join(root, 'scripts/osdk/deps-fallback.mts');

// pnpm 10 forwards a literal `--` from `pnpm osdk:x -- --flag`; ignore it.
const [command = 'status', ...rest] = process.argv.slice(2).filter((arg) => arg !== '--');
const { values } = parseArgs({
  args: rest,
  options: {
    port: { type: 'string', default: process.env.YATAVERSE_OSDK_PORT ?? '8788' },
    'data-dir': { type: 'string', default: process.env.YATAVERSE_OSDK_DATA_DIR ?? DEFAULT_DATA_DIR },
    'criteria-overlay': { type: 'string' },
    'allow-internal-disk': { type: 'boolean', default: false },
    'seed-synthetic': { type: 'boolean', default: false },
    lines: { type: 'string', default: '100' },
    follow: { type: 'boolean', default: false },
  },
});
const port = Number(values.port);
const dataDir = path.resolve(values['data-dir']!);
const pidFile = path.join(dataDir, 'run', `server-${port}.json`);
const logFile = path.join(dataDir, 'logs', `server-${port}.log`);

const checkPlacement = () => checkDataDir(dataDir, values['allow-internal-disk']);
const volumeOf = describeVolume;

function readPid(): { pid: number; port: number; startedAt: string } | undefined {
  try { return JSON.parse(readFileSync(pidFile, 'utf8')); } catch { return undefined; }
}

/** The pid is ours only if it is alive and runs serve.mts for this port. */
function ownProcess(pid: number): boolean {
  try {
    const cmd = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return cmd.includes(SERVE) && cmd.includes(`--port ${port}`);
  } catch {
    return false;
  }
}

async function health(): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
    return response.ok ? await response.json() as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

async function start() {
  const volume = checkPlacement();
  const current = readPid();
  if (current && ownProcess(current.pid)) {
    console.log(JSON.stringify({ state: 'already-running', pid: current.pid, url: `http://127.0.0.1:${port}/` }));
    return;
  }
  if (await health()) throw new Error(`port ${port} already serves something else; stop it or pick --port`);
  mkdirSync(path.dirname(pidFile), { recursive: true });
  mkdirSync(path.dirname(logFile), { recursive: true });
  const token = process.env.YATAVERSE_OSDK_TOKEN || generateToken();
  if (!process.env.YATAVERSE_OSDK_TOKEN) storeKeychainToken(port, token);
  const out = openSync(logFile, 'a');
  const args = [...(process.env.YATAVERSE_OSDK_DEPS_FROM ? ['--import', FALLBACK] : []), SERVE,
    '--port', String(port), '--data-dir', dataDir, '--token-stdin',
    ...(values['criteria-overlay'] ? ['--criteria-overlay', path.resolve(values['criteria-overlay'])] : []),
    ...(values['seed-synthetic'] ? ['--seed-synthetic'] : [])];
  const child = spawn(process.execPath, args, { cwd: root, detached: true, stdio: ['pipe', out, out], env: { ...process.env, YATAVERSE_OSDK_TOKEN: '' } });
  closeSync(out);
  child.stdin!.end(`${token}\n`);
  child.unref();
  writeFileSync(pidFile, JSON.stringify({ pid: child.pid, port, startedAt: new Date().toISOString() }) + '\n');
  for (let i = 0; i < 100; i++) {
    const status = await health();
    if (status) {
      console.log(JSON.stringify({ state: 'running', pid: child.pid, url: `http://127.0.0.1:${port}/`, dataDir, log: logFile, volume: { mountPoint: volume.mountPoint, fsType: volume.fsType }, token: process.env.YATAVERSE_OSDK_TOKEN ? 'from YATAVERSE_OSDK_TOKEN' : `Keychain ${KEYCHAIN_SERVICE}/${account(port)}`, ontologies: status.ontologies }, null, 2));
      return;
    }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`server did not become healthy; see ${logFile}`);
}

async function stop() {
  const current = readPid();
  if (!current) { console.log(JSON.stringify({ state: 'not-running' })); return; }
  if (!ownProcess(current.pid)) {
    rmSync(pidFile, { force: true });
    deleteKeychainToken(port);
    console.log(JSON.stringify({ state: 'stale-pid-file-removed', pid: current.pid }));
    return;
  }
  process.kill(current.pid, 'SIGTERM');
  for (let i = 0; i < 100 && ownProcess(current.pid); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  if (ownProcess(current.pid)) throw new Error(`pid ${current.pid} did not exit after SIGTERM; not escalating`);
  rmSync(pidFile, { force: true });
  deleteKeychainToken(port);
  console.log(JSON.stringify({ state: 'stopped', pid: current.pid }));
}

async function status() {
  const current = readPid();
  const alive = current ? ownProcess(current.pid) : false;
  const healthz = await health();
  let volume;
  try { volume = volumeOf(dataDir); } catch { volume = undefined; }
  let authenticated: boolean | undefined;
  if (healthz) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v2/ontologies`, { headers: { authorization: `Bearer ${clientToken(port)}` } });
      authenticated = response.ok;
    } catch { authenticated = false; }
  }
  console.log(JSON.stringify({ state: alive && healthz ? 'running' : alive ? 'unhealthy' : healthz ? 'foreign-listener' : 'stopped', pid: current?.pid ?? null, startedAt: current?.startedAt ?? null, url: `http://127.0.0.1:${port}/`, dataDir, log: logFile, volume, authenticated, healthz }, null, 2));
}

function logs() {
  if (!existsSync(logFile)) throw new Error(`no log at ${logFile}`);
  const lines = Number(values.lines);
  const args = ['-n', String(Number.isInteger(lines) && lines > 0 ? lines : 100), ...(values.follow ? ['-f'] : []), logFile];
  spawn('/usr/bin/tail', args, { stdio: 'inherit' });
}

function plist() {
  const label = `com.yataverse.osdk-loopback.${port}`;
  const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const args = [process.execPath, ...(process.env.YATAVERSE_OSDK_DEPS_FROM ? ['--import', FALLBACK] : []), SERVE, '--port', String(port), '--data-dir', dataDir, '--token-keychain'];
  process.stdout.write(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Template only. Loading it spawns a resident process: run the bot-execution gate
     (op process-spawn) first, then: launchctl bootstrap gui/$(id -u) <this file>.
     The server generates its own token per start into the login Keychain
     (${KEYCHAIN_SERVICE} / ${account(port)}); no token is stored in this file. -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((arg) => `    <string>${esc(arg)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
${process.env.YATAVERSE_OSDK_DEPS_FROM ? `  <key>EnvironmentVariables</key><dict><key>YATAVERSE_OSDK_DEPS_FROM</key><string>${esc(process.env.YATAVERSE_OSDK_DEPS_FROM)}</string></dict>\n` : ''}  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${esc(logFile)}</string>
  <key>StandardErrorPath</key><string>${esc(logFile)}</string>
</dict>
</plist>
`);
}

const check = () => console.log(JSON.stringify({ dataDir, ...checkPlacement() }));
const commands: Record<string, () => unknown> = { start, stop, status, logs, plist, check };
if (!commands[command]) {
  console.error(`usage: ctl.mts <${Object.keys(commands).join('|')}> [options]`);
  process.exit(2);
}
try {
  await commands[command]();
} catch (error) {
  console.error(`osdk ${command}: ${(error as Error).message}`);
  process.exit(1);
}
