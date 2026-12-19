// Which checkouts the resident loopback OSDK server runs from (Yataverse item 521).
//
// ops/launchd/osdk-resident.sh install renders
// ~/Library/LaunchAgents/com.yataverse.osdk-loopback.<port>.plist, whose
// WorkingDirectory is the checkout that launchd serves the models from. That
// checkout must only change by moving it to a merged commit, so commands that
// would write tracked files there (pnpm osdk:compile) refuse to run in it.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LAUNCH_AGENTS_DIR = path.join(os.homedir(), 'Library', 'LaunchAgents');
const PLIST = /^com\.yataverse\.osdk-loopback\..+\.plist$/;

const unescapeXml = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const real = (dir: string) => { try { return realpathSync(dir); } catch { return path.resolve(dir); } };

export interface ResidentCheckout { plist: string; checkout: string }

/** Checkouts named as WorkingDirectory by the resident server's LaunchAgent plists. */
export function residentCheckouts(launchAgentsDir: string = process.env.YATAVERSE_OSDK_LAUNCH_AGENTS ?? LAUNCH_AGENTS_DIR): ResidentCheckout[] {
  if (!existsSync(launchAgentsDir)) return [];
  const found: ResidentCheckout[] = [];
  for (const name of readdirSync(launchAgentsDir)) {
    if (!PLIST.test(name)) continue;
    const plist = path.join(launchAgentsDir, name);
    let text: string;
    try { text = readFileSync(plist, 'utf8'); } catch { continue; }
    const match = /<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/.exec(text);
    if (match) found.push({ plist, checkout: unescapeXml(match[1]) });
  }
  return found;
}

/** The LaunchAgent entry whose checkout is `dir`, if any. */
export function residentCheckoutFor(dir: string, launchAgentsDir?: string): ResidentCheckout | undefined {
  const target = real(dir);
  return residentCheckouts(launchAgentsDir).find((entry) => real(entry.checkout) === target);
}
