import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { desktopDesignTokens } from './desktop-design-tokens.mts';

type Theme = 'asa' | 'hiru' | 'yoru';
type RGB = readonly [number, number, number];

const figma = 'https://www.figma.com/design/umqCqP5KSjLWh9fhCI1HaN?node-id=946-9';
const bindingId = 'launcher3-quickstep-rail';
const digest = (input: Buffer) => createHash('sha256').update(input).digest('hex');
const toHex = (rgb: RGB) => '#' + Buffer.from(rgb).toString('hex');
const delta = (a: RGB, b: RGB) => Math.max(...a.map((channel, i) => Math.abs(channel - b[i])));

function readFrame(buffer: Buffer) {
  const header = /^P6\r?\n(\d+) +(\d+)\r?\n255\r?\n/.exec(buffer.subarray(0, 128).toString('ascii'));
  if (!header) throw new Error('Expected a QEMU P6 PPM screenshot');
  const width = Number(header[1]);
  const height = Number(header[2]);
  if (width !== 1920 || height !== 1080 || buffer.length !== header[0].length + width * height * 3) {
    throw new Error('Capture the Launcher HOME with the documented 1920×1080 QA profile');
  }
  const pixels = buffer.subarray(header[0].length);
  return (x: number, y: number): RGB => {
    const channels: [number[], number[], number[]] = [[], [], []];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const offset = ((y + dy) * width + x + dx) * 3;
        channels.forEach((values, i) => values.push(pixels[offset + i]));
      }
    }
    return channels.map(values => values.sort((a, b) => a - b)[12]) as unknown as RGB;
  };
}

export function inspectLauncherHome(input: {
  capture: Buffer; captureName: string; runId: string; buildSha256: string; observedOn: string; theme: Theme;
  approvedReference?: Buffer;
}) {
  const sample = readFrame(input.capture);
  const common = {
    nativeDesignBindingId: bindingId, runId: input.runId, buildSha256: input.buildSha256,
    observedOn: input.observedOn, theme: input.theme, phase: 'candidate-vm',
    captureName: basename(input.captureName), captureSha256: digest(input.capture), figmaUrl: figma,
    viewport: '1920x1080', surface: 'Launcher HOME',
  };
  const flatChecks = [
    { key: 'rail-accent', name: '左レールの主要色', tokenId: 'accent', at: [110, 113] },
    { key: 'rail-panel', name: '左レールの面色', tokenId: 'panel', at: [25, 370] },
  ] as const;
  const colors = flatChecks.map(({ key, name, tokenId, at }) => {
    const token = desktopDesignTokens.find(row => row.tokenId === tokenId)!;
    const expected = { asa: token.value, hiru: token.hiruValue, yoru: token.darkValue }[input.theme].toLowerCase();
    if (!/^#[a-f0-9]{6}$/.test(expected)) throw new Error('Theme token has no approved RGB value');
    const actual = sample(...at);
    const approved = [...Buffer.from(expected.slice(1), 'hex')] as unknown as RGB;
    const distance = delta(actual, approved);
    const status = distance <= 8 ? 'pass' : 'fail';
    const swap = status === 'fail' && delta(actual, [approved[2], approved[1], approved[0]]) <= 8;
    return { ...common, observationId: input.runId + '-' + key, name, tokenId,
      expected, observed: toHex(actual), status, method: `median RGB 5×5 @ ${at.join(',')}; max-channel threshold 8`,
      finding: swap ? '画素が参照色の R/B 入れ替えに一致。描画経路を要確認。' : `最大チャンネル差 ${distance}`,
    };
  });
  const wallpaperPoints = [[300, 675], [560, 875], [1800, 900]] as const;
  const observed = wallpaperPoints.map(point => toHex(sample(...point))).join(', ');
  const reference = input.approvedReference ? readFrame(input.approvedReference) : undefined;
  const expected = reference ? wallpaperPoints.map(point => toHex(reference(...point))).join(', ') : '要承認 HOME 参照画像';
  const distance = reference ? Math.max(...wallpaperPoints.map(point => delta(sample(...point), reference(...point)))) : undefined;
  const status = distance === undefined ? 'needs-review' : distance <= 16 ? 'pass' : 'fail';
  return [...colors, { ...common, observationId: input.runId + '-wallpaper', name: 'HOME の壁紙',
    expected, observed, status, method: '画面下部の背景3点、各5×5の中央値；最大差16；目視も実施',
    finding: distance === undefined ? '承認済み壁紙の照合用キャプチャが未指定。目視と素材の照合が必要。' : `参照との差 ${distance}`,
    ...(input.approvedReference ? { referenceSha256: digest(input.approvedReference) } : {}),
  }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    capture: { type: 'string' }, reference: { type: 'string' }, run: { type: 'string' },
    build: { type: 'string' }, date: { type: 'string' }, theme: { type: 'string' },
  } });
  const { capture, reference, run, build, date, theme } = values;
  if (!capture || !run || !build || !/^[a-f0-9]{64}$/.test(build) || !date ||
      (theme !== 'asa' && theme !== 'hiru' && theme !== 'yoru')) {
    throw new Error('Supply --capture PPM --run ID --build SHA256 --date DATE --theme asa|hiru|yoru [--reference PPM]');
  }
  const rows = inspectLauncherHome({ capture: readFileSync(capture), captureName: capture,
    runId: run, buildSha256: build, observedOn: date, theme,
    approvedReference: reference ? readFileSync(reference) : undefined,
  });
  console.log(JSON.stringify(rows, null, 2));
  for (const row of rows) console.error(`${row.status.toUpperCase()} ${row.name}: ${row.finding}`);
  if (rows.some(row => row.status !== 'pass')) process.exitCode = 1;
}
