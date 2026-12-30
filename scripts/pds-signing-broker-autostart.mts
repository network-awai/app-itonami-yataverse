// Starts the PDS signing broker after the owner logs in to the 21mbp host (AWAI-4783, ADR-0093).
//
// launchd opens a Terminal window at login, and the broker runs in that window. The broker's
// "Approve? [y/N]" question needs a terminal with a person at it: without one it answers "no".
// Nothing here answers, hides or records that question. What the broker is started with is fixed in
// APPROVED below; changing any of it needs a new decision by the owner.
//
//   node scripts/pds-signing-broker-autostart.mts install    pack merged main, start at every login
//   node scripts/pds-signing-broker-autostart.mts status     what is installed and which broker runs
//   node scripts/pds-signing-broker-autostart.mts start      open the window now (no effect while a broker runs)
//   node scripts/pds-signing-broker-autostart.mts rehearse   the same window with a made-up question; signs nothing
//   node scripts/pds-signing-broker-autostart.mts off        no start at the next login; a running broker goes on
//   node scripts/pds-signing-broker-autostart.mts remove     off, and delete the installed copies
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** Exactly what the owner approved on 2026-12-30 (AWAI-4783). */
export const APPROVED = Object.freeze({
  pds: 'https://pds.yataverse.com',
  keyRef: 'yataverse-pds-prod',
  dids: Object.freeze(['', 'gishi.', 'honne.', 'dokushinjutsu.', 'hyoka.', 'chikyukukan.', 'angoshisan.', 'mangaka.'].map((n) => `did:web:${n}pds.yataverse.com`)),
  approve: 'prompt',
});
export const brokerArgs = (script: string): string[] => [script, 'run', '--pds', APPROVED.pds, '--key-ref', APPROVED.keyRef, '--dids', APPROVED.dids.join(','), '--approve', APPROVED.approve];

export const LABEL = 'network.awai.yataverse-pds.signing-broker';
const NODE = '/opt/homebrew/bin/node', HOME = homedir();
const ROOT = join(HOME, '.local/share/yataverse-pds-broker'), CURRENT = join(ROOT, 'current'), STATE = join(HOME, '.local/state/yataverse-pds-broker');
const PLIST = join(HOME, 'Library/LaunchAgents', `${LABEL}.plist`), HELPER = join(HOME, 'Library/Caches/network.awai.yataverse-pds/se-p256');
const SELF = 'scripts/pds-signing-broker-autostart.mts', BROKER = 'scripts/pds-signing-broker.mts', SWIFT = 'ops/keystore/se-p256.swift';
const domain = `gui/${process.getuid?.()}`;

export function plist(home: string): string {
  const s = (v: string) => `<string>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`, log = join(home, '.local/state/yataverse-pds-broker/autostart.log');
  // Once per login and no KeepAlive: a broker that somebody stops on purpose stays stopped.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${s(LABEL)}
<key>ProgramArguments</key><array>${[NODE, join(home, '.local/share/yataverse-pds-broker/current', SELF), 'start'].map(s).join('')}</array>
<key>RunAtLoad</key><true/>
<key>LimitLoadToSessionType</key>${s('Aqua')}
<key>StandardOutPath</key>${s(log)}<key>StandardErrorPath</key>${s(log)}
</dict></plist>
`;
}
/** The program Terminal runs. It holds no settings: they come from APPROVED in the same copy. */
export const windowProgram = (what: 'broker' | 'rehearsal') => `#!${NODE}\nimport { inWindow } from '../${SELF}';\nawait inWindow('${what}');\n`;

/** Process ids of brokers in the output of `pgrep -fl`. Shells and editors that only mention the file do not count. */
export function brokersIn(pgrep: string): number[] {
  return pgrep.split('\n').map((l) => /^(\d+) (?:\S*\/)?node(?: .*)? ?(?:.*\/)?pds-signing-broker\.mts run(?: |$)/.exec(l)).filter((m) => m !== null).map((m) => Number(m[1]));
}
function brokers(): number[] {
  // pgrep exits 1 when nothing matches. Anything else means we do not know, and then nothing is started.
  try { return brokersIn(execFileSync('/usr/bin/pgrep', ['-fl', 'pds-signing-broker.mts run'], { encoding: 'utf8', timeout: 120_000 })); } catch (e) { if ((e as { status?: number }).status === 1) return []; throw e; }
}
const note = (text: string) => { mkdirSync(STATE, { recursive: true }); const line = `${new Date().toISOString()} ${text}`; console.log(line); return line; };
const openWindow = (what: 'broker' | 'rehearsal') => execFileSync('/usr/bin/open', ['-a', 'Terminal', join(realpathSync(CURRENT), 'window', `pds-signing-${what}.mts`)], { timeout: 60_000 });

function start() {
  const running = brokers();
  if (running.length) { note(`a broker is already running (pid ${running.join(', ')}); nothing was started`); return; }
  openWindow('broker'); note('opened the broker window');
}

/** Runs inside the Terminal window. */
export async function inWindow(what: 'broker' | 'rehearsal') {
  const title = what === 'broker' ? 'PDS signing broker' : 'PDS signing broker (rehearsal)';
  process.stdout.write(`\x1b]0;${title}\x07`);
  if (!process.stdin.isTTY) throw new Error('this needs a terminal window, because the owner answers the approval question in it');
  if (what === 'rehearsal') {
    console.log('Rehearsal. Nothing is connected and nothing can be signed. The question below is made up.');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    const answer = await Promise.race([new Promise<string>((r) => rl.question('\nSign-in request: rehearsal\n  account nobody\n  user code TEST-TEST\nApprove? [y/N] ', r)), new Promise<null>((r) => setTimeout(() => r(null), 90_000))]);
    rl.close();
    appendFileSync(join(STATE, 'autostart.log'), `${note(`rehearsal: terminal ${process.stdin.isTTY}, question shown, ${answer === null ? 'no answer in 90 s' : 'answered at the keyboard'}`)}\n`);
    process.exit(0);
  }
  console.log('Signing broker of pds.yataverse.com. Sign-in requests are asked here: "Approve? [y/N]".\nKeep this window open. Closing it stops the broker.\n');
  // The lock is held for as long as the broker lives, so two windows cannot both start one.
  const lockArgs = ['/usr/bin/lockf', '-k', '-t', '0', join(STATE, 'broker.lock'), NODE, join(CURRENT, SELF), 'locked'];
  mkdirSync(STATE, { recursive: true });
  process.execve!(lockArgs[0]!, lockArgs, process.env as Record<string, string>);
}
/** Under the lock: look once more, because a broker started by hand does not take the lock; then become the broker. */
function locked() {
  const running = brokers();
  if (running.length) { console.log(`A broker is already running (pid ${running.join(', ')}). This window is not needed.`); return; }
  const root = realpathSync(CURRENT), rel = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8')) as Release;
  for (const [f, h] of Object.entries(rel.sha256)) if (digest(join(root, f)) !== h) throw new Error(`${f} is not the installed file; the broker is not started`);
  process.execve!(NODE, [NODE, ...brokerArgs(join(root, BROKER))], process.env as Record<string, string>);
}

interface Release { at: string; commit: string; sha256: Record<string, string> }
const digest = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const sh = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).trim();
const loaded = () => { try { execFileSync('/bin/launchctl', ['print', `${domain}/${LABEL}`], { stdio: 'ignore' }); return true; } catch { return false; } };
function off() { if (loaded()) sh('/bin/launchctl', ['bootout', `${domain}/${LABEL}`]); rmSync(PLIST, { force: true }); }

function install() {
  const repo = fileURLToPath(new URL('..', import.meta.url)), at = new Date().toISOString().replace(/[-:]|\..*/g, ''), tmp = join(ROOT, 'releases', `.${at}`), dir = join(ROOT, 'releases', at);
  sh('git', ['-C', repo, 'fetch', '-q', 'origin', 'main']);
  const commit = sh('git', ['-C', repo, 'rev-parse', 'origin/main']);
  mkdirSync(join(tmp, 'window'), { recursive: true }); mkdirSync(STATE, { recursive: true });
  execFileSync('tar', ['x', '-C', tmp], { input: execFileSync('git', ['-C', repo, 'archive', commit, 'scripts', 'src', 'pds', 'ops/keystore', 'package.json'], { maxBuffer: 1 << 28 }) });
  const pinned = JSON.parse(readFileSync(join(tmp, 'package.json'), 'utf8')).dependencies;
  writeFileSync(join(tmp, 'package.json'), '{"private":true,"type":"module"}\n');
  sh('pnpm', ['add', '--ignore-scripts', '--ignore-workspace', ...['@noble/curves', '@noble/hashes'].map((n) => `${n}@${pinned[n]}`)], tmp);
  for (const w of ['broker', 'rehearsal'] as const) { const f = join(tmp, 'window', `pds-signing-${w}.mts`); writeFileSync(f, windowProgram(w)); chmodSync(f, 0o755); }
  // The broker rebuilds its Secure Enclave helper when the Swift file is newer. An unpacked copy looks new,
  // so give it the age it has in this checkout; a rebuild must not replace the helper under a running broker.
  if (!existsSync(HELPER)) throw new Error('the Secure Enclave helper is missing; start the broker once by hand first');
  if (digest(join(tmp, SWIFT)) !== digest(join(repo, SWIFT))) throw new Error('this checkout and main have different Swift helpers; update the checkout first');
  const built = statSync(HELPER).mtime; utimesSync(join(tmp, SWIFT), built, new Date(built.getTime() - 1000));
  const files = [SELF, BROKER, SWIFT, 'src/dag-cbor.mts', 'pds/src/keys.mts', 'pds/src/oauth.mts'];
  writeFileSync(join(tmp, 'release.json'), JSON.stringify({ at, commit, sha256: Object.fromEntries(files.map((f) => [f, digest(join(tmp, f))])) } satisfies Release, null, 1));
  sh(NODE, [join(tmp, BROKER), 'key', 'show', APPROVED.keyRef]); // loads every module and reads the public key only
  renameSync(tmp, dir);
  const link = `${CURRENT}.new`; rmSync(link, { force: true }); symlinkSync(dir, link); renameSync(link, CURRENT);
  off(); mkdirSync(dirname(PLIST), { recursive: true }); writeFileSync(PLIST, plist(HOME));
  sh('/bin/launchctl', ['bootstrap', domain, PLIST]); // also runs "start" once, which leaves a running broker alone
  console.log(JSON.stringify({ installed: dir, commit, label: LABEL }, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const cmd = process.argv[2];
  if (cmd === 'install') install();
  else if (cmd === 'start') start();
  else if (cmd === 'locked') locked();
  else if (cmd === 'rehearse') openWindow('rehearsal');
  else if (cmd === 'off') { off(); console.log('the broker is not started at login any more; a running broker goes on'); }
  else if (cmd === 'remove') {
    if (existsSync(CURRENT) && brokers().some((p) => sh('/bin/ps', ['-o', 'command=', '-p', String(p)]).includes(ROOT))) { console.error('a broker runs from the installed copy; stop it first'); process.exit(1); }
    off(); rmSync(ROOT, { recursive: true, force: true }); console.log('removed; the key, the helper and the log stay');
  } else if (cmd === 'status') console.log(JSON.stringify({ startsAtLogin: loaded() && existsSync(PLIST), installed: existsSync(CURRENT) ? readlinkSync(CURRENT) : null, runningBrokers: brokers(), approved: APPROVED }, null, 1));
  else { console.error(`usage: node ${SELF} install | status | start | rehearse | off | remove`); process.exit(2); }
}
