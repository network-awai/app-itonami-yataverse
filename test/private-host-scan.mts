// Finds files that decide by themselves whether a host is private, instead of asking src/private-host.mts.
// It reads text, so it can miss a check that is written in an unusual way.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CODE = /\.[cm]?[jt]sx?$/;
const TEST = /(?:^|\/)(?:tests?|fixtures?)\/|\.test\.[a-z]+$/;
const SKIP = new Set(['node_modules', 'dist', 'vendor', 'docs', 'generated']);
const WINDOW = 30;

/** What a line names. `asks`: the shared check stands beside it, so `localhost` there is a machine let through on purpose. */
const SIGNS: readonly (readonly [string, RegExp])[] = [
  ['169.254', /169\D{1,20}254/], ['192.168', /192\D{1,20}168/], ['172.16', /\b172\b/], ['100.64', /\b100\D{1,20}64\b/],
  ['10', /(?:["'`^(|/]|=== ?|== ?|= )10(?:\\?\.|\b)(?!\d)/], ['127', /\b127\b/],
  ['v6', /0xf[ce][08]0|["'`^(|/]f(?:e80|c|d|\[cd\])(?:["'`:[]|\\?\[)/i],
  ['localhost', /["'`(|^]localhost\b/], ['.localhost', /["'`]\.localhost["'`]/],
  ['inside', /["'`]\.(?:internal|local)["'`]/], ['metadata', /metadata\\*\.google/], ['asks', /isPrivateOrLoopbackHost/],
];

/** The lines that make `text` a check of its own; empty when it is none. */
export function ownCheckLines(text: string): number[] {
  if (!/169|192|172|0xf|localhost|metadata/.test(text)) return [];
  const marks = text.split('\n').map((line) => (/^\s*(?:\/\/|\*|\/\*)/.test(line) || line.length > 2_000 ? [] : SIGNS.filter(([, re]) => re.test(line.replace(/\s\/\/ .*$/, ''))).map(([name]) => name)));
  const found: number[] = [];
  for (let from = 0; from < marks.length; from++) {
    if (marks[from].length === 0) continue;
    const here = new Set(marks.slice(from, from + WINDOW).flat());
    const ranges = ['169.254', '192.168', '172.16', '100.64', '10', '127', 'v6'].filter((r) => here.has(r)).length;
    const wide = ['169.254', '192.168', '172.16', 'v6'].some((r) => here.has(r));
    if (here.has('metadata') || here.has('.localhost') || (wide && ranges >= 2) || (here.has('localhost') && here.has('inside') && !here.has('asks'))) {
      found.push(from + 1);
      from += WINDOW - 1;
    }
  }
  return found;
}

/** Every file below `root` with a check of its own, with the lines, sorted. */
export function filesWithOwnCheck(root: string): Record<string, number[]> {
  const out: [string, number[]][] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name) && !entry.name.startsWith('.') && !entry.name.startsWith('dist-')) walk(at);
        continue;
      }
      const file = path.relative(root, at).split(path.sep).join('/');
      if (!entry.isFile() || !CODE.test(file) || TEST.test(file) || /\.generated\./.test(file) || file === 'src/private-host.mts') continue;
      const lines = ownCheckLines(readFileSync(at, 'utf8'));
      if (lines.length > 0) out.push([file, lines]);
    }
  };
  walk(root);
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : 1)));
}
