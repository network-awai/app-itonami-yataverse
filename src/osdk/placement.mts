// Data-directory placement checks for the resident server (macOS).
//
// The default data directory is on the internal APFS volume, under the
// application-data folder `~/Library/Application Support/yataverse/osdk`
// (Yataverse item 518). The store is small (a few MB for the Kanji history)
// and APFS gives the snapshot rename the crash safety the journal relies on.
// Other internal paths still need --allow-internal-disk. A path under
// /Volumes whose volume is missing resolves to the internal Data volume, so it
// is refused instead of silently filling the internal disk. Disk images
// (sparsebundles) are refused too. exFAT is accepted when chosen explicitly:
// the store writes plain files and renames only.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP_SUPPORT_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'yataverse');
export const DEFAULT_DATA_DIR = path.join(APP_SUPPORT_DIR, 'osdk');

export interface VolumeInfo { mountPoint: string; fsType: string; device: string; diskImage: boolean }

export function describeVolume(dir: string): VolumeInfo {
  let probe = path.resolve(dir);
  while (!existsSync(probe)) probe = path.dirname(probe);
  const df = execFileSync('/bin/df', ['-P', probe], { encoding: 'utf8' }).trim().split('\n').pop()!.split(/\s+/);
  const device = df[0];
  const mountPoint = df.slice(5).join(' ');
  const line = execFileSync('/sbin/mount', [], { encoding: 'utf8' }).split('\n').find((item) => item.startsWith(`${device} on ${mountPoint} (`)) ?? '';
  const fsType = /\(([^,)]+)/.exec(line.slice(line.lastIndexOf(' (')))?.[1] ?? 'unknown';
  let diskImage = false;
  try { diskImage = /Protocol:\s+Disk Image/.test(execFileSync('/usr/sbin/diskutil', ['info', mountPoint], { encoding: 'utf8' })); } catch { /* not a disk */ }
  return { mountPoint, fsType, device, diskImage };
}

export function checkDataDir(dataDir: string, allowInternal = false): VolumeInfo {
  const dir = path.resolve(dataDir);
  const volume = describeVolume(dir);
  // On macOS /Volumes itself sits on the internal Data volume (firmlinked
  // under /System/Volumes/Data), so an unmounted external path resolves there.
  const internal = volume.mountPoint === '/' || volume.mountPoint.startsWith('/System/Volumes/');
  if (dir.startsWith('/Volumes/') && !(volume.mountPoint.startsWith('/Volumes/') && (dir + '/').startsWith(volume.mountPoint + '/'))) {
    throw new Error(`${dir}: its volume is not mounted (would land on ${volume.mountPoint}); mount it first`);
  }
  const appSupport = (dir + '/').startsWith(APP_SUPPORT_DIR + '/');
  if (internal && !allowInternal && !appSupport) throw new Error(`${dir} is on the internal disk; pass --allow-internal-disk to accept that`);
  if (volume.diskImage) throw new Error(`${dir} is on a disk image (${volume.device}); use the direct mount`);
  return volume;
}
