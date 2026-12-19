import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const mib = 1024 * 1024;
const reading = { cpuBasisPoints: -1, ramUsedMiB: -1, ramTotalMiB: -1,
  diskUsedMiB: -1, diskTotalMiB: -1, readKiBps: -1, writeKiBps: -1, done: -1, total: -1 };

type Reading = typeof reading & { state: string; step: string };
const macVolume = process.env.AWAI_MAC_BUILD_VOLUME ?? '/Volumes/Extreme SSD';
const cometUrl = process.env.AWAI_COMET_URL ?? 'http://glkvm.local';
const adb = process.env.AWAI_ADB ?? 'adb';
const serial = process.env.AWAI_7735HS_ADB_SERIAL;
let macCpu: { total: number; idle: number } | undefined;
let deviceCpu: { total: number; idle: number } | undefined;
let macIo: { device: string; timeNs: string; readBytes: number; writeBytes: number } | undefined;

function utilization(previous: typeof macCpu, current: NonNullable<typeof macCpu>) {
  const elapsed = current.total - (previous?.total ?? current.total);
  const busy = elapsed - current.idle + (previous?.idle ?? current.idle);
  return elapsed > 0 && busy >= 0 && busy <= elapsed ? Math.round(10000 * busy / elapsed) : -1;
}

async function mac(): Promise<Reading> {
  if (process.platform !== 'darwin') return { ...reading, state: 'unavailable', step: 'macOS ホストで計測してください。' };
  const current = cpus().reduce((sum, cpu) => ({
    total: sum.total + Object.values(cpu.times).reduce((value, tick) => value + tick, 0),
    idle: sum.idle + cpu.times.idle,
  }), { total: 0, idle: 0 });
  const cpuBasisPoints = utilization(macCpu, current);
  macCpu = current;
  const [vm, disk, counters] = await Promise.allSettled([
    run('/usr/bin/vm_stat', [], { timeout: 2400 }),
    statfs(macVolume),
    run('python3', [fileURLToPath(new URL('./mac-disk.py', import.meta.url)), macVolume], { timeout: 2500 }),
  ]);
  let ramUsedMiB = -1;
  if (vm.status === 'fulfilled') {
    const text = vm.value.stdout;
    const pageBytes = Number(text.match(/page size of (\d+) bytes/)?.[1]);
    const counts = ['Pages active', 'Pages wired down', 'Pages occupied by compressor']
      .map((name) => Number(text.match(new RegExp(`^${name}:\\s+(\\d+)\\.`, 'm'))?.[1]));
    if (Number.isSafeInteger(pageBytes) && counts.every(Number.isSafeInteger)) {
      ramUsedMiB = Math.floor(counts.reduce((sum, value) => sum + value, 0) * pageBytes / mib);
    }
  }
  const stats = disk.status === 'fulfilled' ? disk.value : undefined;
  let readKiBps = -1;
  let writeKiBps = -1;
  if (counters.status === 'fulfilled') {
    const next = JSON.parse(counters.value.stdout) as NonNullable<typeof macIo>;
    if (macIo?.device === next.device) {
      const seconds = Number(BigInt(next.timeNs) - BigInt(macIo.timeNs)) / 1e9;
      const deltas = [next.readBytes - macIo.readBytes, next.writeBytes - macIo.writeBytes];
      if (seconds > 0 && deltas.every((value) => value >= 0)) {
        [readKiBps, writeKiBps] = deltas.map((value) => Math.min(2_147_483_647, Math.round(value / (1024 * seconds))));
      }
    }
    macIo = next;
  } else {
    macIo = undefined;
  }
  return { ...reading, state: 'observed', step: stats ? 'Extreme SSD と macOS の実測。RAM はアクティブ・固定・圧縮領域の合計。'
    : 'macOS は計測中。ビルド用 SSD は未マウント、または読み出し不可。',
    cpuBasisPoints, ramUsedMiB, ramTotalMiB: Math.floor(totalmem() / mib), readKiBps, writeKiBps,
    diskUsedMiB: stats ? Math.floor((stats.blocks - stats.bfree) * stats.bsize / mib) : -1,
    diskTotalMiB: stats ? Math.floor(stats.blocks * stats.bsize / mib) : -1 };
}

async function comet(): Promise<Reading> {
  try {
    const url = new URL('/api/info', cometUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid endpoint');
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(3200) });
    void response.body?.cancel().catch(() => {});
    if (response.status >= 500) return { ...reading, state: 'limited', step: `管理 API が HTTP ${response.status} を返しました。` };
    return { ...reading, state: 'limited',
      step: `管理ポート応答あり（HTTP ${response.status}）。CPU・RAM・ストレージの実測値は未取得。` };
  } catch {
    return { ...reading, state: 'unavailable', step: 'Comet の管理 API に到達できません。' };
  }
}

async function target(): Promise<Reading> {
  if (!serial || !/^[A-Za-z0-9_.:-]+$/.test(serial)) {
    try {
      const { stdout } = await run(adb, ['devices', '-l'], { timeout: 2800 });
      const connected = stdout.split('\n').slice(1).some((line) => /\sdevice\b/.test(line));
      return { ...reading, state: 'unavailable',
        step: connected ? 'ADB 接続はありますが、7735HS と照合済みの端末指定がありません。' : '7735HS の認証済み ADB 接続がありません。' };
    } catch {
      return { ...reading, state: 'unavailable', step: 'ADB クライアントを利用できません。' };
    }
  }
  try {
    const { stdout } = await run(adb, ['-s', serial, 'shell',
      'getprop ro.product.device; getprop ro.product.cpu.abi; head -n 1 /proc/stat; grep -E "^(MemTotal|MemAvailable):" /proc/meminfo; df -k /data'],
    { timeout: 3600, maxBuffer: 16384 });
    const lines = stdout.trim().split(/\r?\n/);
    if (lines[0] !== 'Generic_x86_64' || lines[1] !== 'x86_64') {
      throw new Error('device does not match the 7735HS product');
    }
    const ticks = lines[2].trim().split(/\s+/).slice(1, 9).map(Number);
    const current = { total: ticks.reduce((sum, value) => sum + value, 0), idle: ticks[3] + ticks[4] };
    const cpuBasisPoints = utilization(deviceCpu, current);
    deviceCpu = current;
    const total = Number(stdout.match(/^MemTotal:\s+(\d+)/m)?.[1]);
    const free = Number(stdout.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
    const disk = lines.at(-1)?.trim().split(/\s+/) ?? [];
    return { ...reading, state: 'observed', step: '認証済み ADB · Android OS · /data',
      cpuBasisPoints,
      ramTotalMiB: Number.isFinite(total) ? Math.floor(total / 1024) : -1,
      ramUsedMiB: Number.isFinite(total - free) ? Math.floor((total - free) / 1024) : -1,
      diskTotalMiB: disk.length >= 6 && Number.isFinite(Number(disk[1])) ? Math.floor(Number(disk[1]) / 1024) : -1,
      diskUsedMiB: disk.length >= 6 && Number.isFinite(Number(disk[2])) ? Math.floor(Number(disk[2]) / 1024) : -1 };
  } catch {
    deviceCpu = undefined;
    return { ...reading, state: 'unavailable', step: '指定された ADB 端末が未接続、未承認、またはビルドターゲット不一致。' };
  }
}

export async function sampleHosts() {
  const hosts = await Promise.all([mac(), comet(), target()]);
  return ['21mbp', 'comet', '7735hs'].map((pulse, index) =>
    ({ pulse, ...hosts[index], sampledAt: new Date().toISOString() }));
}
