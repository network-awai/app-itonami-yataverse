// Loopback bearer tokens. A token is generated per start and kept in memory,
// in the login Keychain (service yataverse-osdk-loopback, account
// 127.0.0.1:<port>), or in a caller's environment. It is never written to a
// file or a log, and never passed as a command-line argument: Keychain
// writes go through `security -i` on stdin.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';

export const KEYCHAIN_SERVICE = 'yataverse-osdk-loopback';
export const account = (port: number) => `127.0.0.1:${port}`;

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

const quote = (value: string) => `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"`;

export function storeKeychainToken(port: number, token: string): void {
  if (!/^[\w-]+$/.test(token)) throw new Error('token must be base64url');
  const result = spawnSync('/usr/bin/security', ['-i'], {
    input: `add-generic-password -U -s ${quote(KEYCHAIN_SERVICE)} -a ${quote(account(port))} -l ${quote('Yataverse OSDK loopback token')} -w ${token}\n`,
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  // `security -i` can exit 0 after a failed command, so read the item back.
  if (result.status !== 0 || readKeychainToken(port) !== token) {
    throw new Error(`Keychain write failed (${String(result.stderr).split(token).join('[redacted]').trim().slice(0, 200)})`);
  }
}

export function readKeychainToken(port: number): string | undefined {
  try {
    return execFileSync('/usr/bin/security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account(port), '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

export function deleteKeychainToken(port: number): void {
  spawnSync('/usr/bin/security', ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account(port)], { stdio: 'ignore' });
}

/** Token for a client: YATAVERSE_OSDK_TOKEN, else the Keychain entry for the port. */
export function clientToken(port: number): string {
  const token = process.env.YATAVERSE_OSDK_TOKEN || readKeychainToken(port);
  if (!token) throw new Error(`no token: set YATAVERSE_OSDK_TOKEN or start the server (Keychain ${KEYCHAIN_SERVICE}/${account(port)})`);
  return token;
}

export async function readTokenLine(stream: Readable): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    text += chunk;
    if (text.includes('\n') || text.length > 4096) break;
  }
  const token = text.split('\n')[0].trim();
  if (token.length < 32) throw new Error('expected a token of at least 32 characters on stdin');
  return token;
}
