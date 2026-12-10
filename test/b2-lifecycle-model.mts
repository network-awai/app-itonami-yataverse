// An in-memory model of the B2 behaviour that the receipt retention design relies on
// (docs/item-845/e-receipt-retention.md §E0). It is a model, not B2: it encodes the documented
// rules so the design can be tested with synthetic data. It is not a test file itself.
//
// - Every upload adds a version. Nothing is removed unless a lifecycle rule or a delete removes it.
// - A hide marker makes a name invisible to GET and list_file_names; older versions stay.
// - Lifecycle: daysFromUploadingToHiding hides the current version N whole days after its upload;
//   daysFromHidingToDeleting deletes a non-current version N whole days after it stopped being
//   current. B2 runs lifecycle asynchronously, so tests call runLifecycle() at chosen times to
//   model the processing lag.
// - Deleting the hide marker makes the previous version current again ("unhide").
// - b2_copy_file makes a new name with the same bytes and a new upload time.

export const DAY = 86_400_000;

export type Version = { id: number; name: string; action: 'upload' | 'hide'; uploadTimestamp: number; bytes?: Uint8Array; hiddenAt?: number };
export type Rule = { fileNamePrefix: string; daysFromUploadingToHiding: number | null; daysFromHidingToDeleting: number | null };

export class B2Model {
  versions: Version[] = [];
  rules: Rule[] = [];
  clock: () => number;
  day: number;
  private next = 1;
  // `day` lets a test shorten periods: lifecycle days are counted in units of `day` ms.
  constructor(clock: () => number, day = DAY) { this.clock = clock; this.day = day; }

  upload(name: string, bytes: Uint8Array): Version {
    const now = this.clock();
    const cur = this.current(name);
    if (cur && cur.action === 'upload') cur.hiddenAt = now;
    const v: Version = { id: this.next++, name, action: 'upload', uploadTimestamp: now, bytes };
    this.versions.push(v); return v;
  }
  copy(from: string, to: string): Version | null {
    const g = this.get(from);
    return g.status === 200 ? this.upload(to, g.bytes) : null;
  }
  hide(name: string): Version | null {
    const cur = this.current(name);
    if (!cur || cur.action !== 'upload') return null;
    const now = this.clock(); cur.hiddenAt = now;
    const v: Version = { id: this.next++, name, action: 'hide', uploadTimestamp: now };
    this.versions.push(v); return v;
  }
  current(name: string): Version | undefined {
    let c: Version | undefined;
    for (const v of this.versions) if (v.name === name && (!c || v.id > c.id)) c = v;
    return c;
  }
  get(name: string): { status: 200; bytes: Uint8Array; version: Version } | { status: 404 } {
    const c = this.current(name);
    return c && c.action === 'upload' ? { status: 200, bytes: c.bytes!, version: c } : { status: 404 };
  }
  listVersions(prefix: string): Version[] { return this.versions.filter((v) => v.name.startsWith(prefix)); }
  deleteVersion(id: number): void {
    const v = this.versions.find((x) => x.id === id);
    if (!v) throw new Error('no-such-version');
    const wasCurrent = this.current(v.name) === v;
    this.versions = this.versions.filter((x) => x !== v);
    if (wasCurrent) { const c = this.current(v.name); if (c && c.action === 'upload') delete c.hiddenAt; }
  }
  deleteAllVersions(name: string): number {
    const vs = this.versions.filter((x) => x.name === name);
    for (const v of vs) this.deleteVersion(v.id);
    return vs.length;
  }

  /** One lifecycle pass at the current clock. */
  runLifecycle(): { hidden: string[]; deleted: number[] } {
    const now = this.clock(); const out = { hidden: [] as string[], deleted: [] as number[] };
    const whole = (ms: number) => Math.floor(ms / this.day);
    for (const r of this.rules) {
      const names = new Set(this.versions.filter((v) => v.name.startsWith(r.fileNamePrefix)).map((v) => v.name));
      for (const name of names) {
        const cur = this.current(name);
        if (r.daysFromUploadingToHiding !== null && cur?.action === 'upload' && whole(now - cur.uploadTimestamp) >= r.daysFromUploadingToHiding) {
          this.hide(name); out.hidden.push(name);
        }
        if (r.daysFromHidingToDeleting !== null) {
          for (const v of this.versions.filter((x) => x.name === name && x.action === 'upload' && x.hiddenAt !== undefined)) {
            if (whole(now - v.hiddenAt!) >= r.daysFromHidingToDeleting) { this.deleteVersion(v.id); out.deleted.push(v.id); }
          }
          const left = this.versions.filter((x) => x.name === name);
          if (left.length === 1 && left[0].action === 'hide') this.versions = this.versions.filter((x) => x !== left[0]);
        }
      }
    }
    return out;
  }
}
