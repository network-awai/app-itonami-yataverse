import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { extractEmails } from '../src/leak-email-lookup.mts';
import { FullMemberEmailExtractor, TarStreamScanner } from '../src/leak-full-extract.mts';

function extractorRun(chunks: Uint8Array[]): string[] {
  const out: string[] = [];
  const ex = new FullMemberEmailExtractor({ onEmail: (e) => out.push(e) });
  for (const c of chunks) ex.push(c);
  ex.finish();
  return out.sort();
}

test('full-byte extractor equals whole-text extractEmails for every chunking', () => {
  const text = [
    'combo line one@example.com:secret',
    'dup ONE@example.com again and two@sample.test',
    'long local ' + 'x'.repeat(400) + '@example.com dropped by length',
    'tail person@sub.example.net at very end',
  ].join('\n');
  const bytes = new TextEncoder().encode(text);
  const expected = extractEmails(text, 100000).sort();
  for (const size of [1, 3, 17, 256, 4096, bytes.length]) {
    const chunks: Uint8Array[] = [];
    for (let off = 0; off < bytes.length; off += size) chunks.push(bytes.subarray(off, off + size));
    assert.deepEqual(extractorRun(chunks), expected, `chunk size ${size}`);
  }
});

test('extractor finds emails past the epoch5 24KB sampling window', () => {
  const head = 'a'.repeat(30000);
  const text = `${head} late@after-sample.example.com`;
  const bytes = new TextEncoder().encode(text);
  const out = extractorRun([bytes.subarray(0, 10000), bytes.subarray(10000)]);
  assert.deepEqual(out, ['late@after-sample.example.com']);
  // The sampled extractor would have seen only the first 24,000 bytes.
  assert.deepEqual(extractEmails(text.slice(0, 24000)), []);
});

test('extractor with dedupe:false emits every match for external dedupe', () => {
  const out: string[] = [];
  const ex = new FullMemberEmailExtractor({ dedupe: false, onEmail: (e) => out.push(e) });
  ex.push(new TextEncoder().encode('a@example.com a@example.com b@example.net'));
  ex.finish();
  assert.deepEqual(out.sort(), ['a@example.com', 'a@example.com', 'b@example.net']);
  assert.equal(ex.emailCount, 3);
});

test('extractor detects password keywords across chunk boundaries', () => {
  let hits = 0;
  const ex = new FullMemberEmailExtractor({ onEmail: () => {}, onPasswordKeyword: () => { hits++; } });
  ex.push(new TextEncoder().encode('user:passwo'));
  ex.push(new TextEncoder().encode('rd123 other:PWD x'));
  ex.finish();
  assert.equal(hits, 1);
  assert.equal(ex.hasPasswordKeyword, true);
});

function tarHeader(name: string, size: number, typeFlag = '0'): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124, 12);
  h.write(typeFlag, 156, 1);
  h.write('ustar\0', 257, 6);
  return h;
}

function buildTar(members: Array<{ name: string; data: Buffer; typeFlag?: string }>): Buffer {
  const parts: Buffer[] = [];
  for (const m of members) {
    parts.push(tarHeader(m.name, m.data.length, m.typeFlag ?? '0'));
    parts.push(m.data);
    const pad = (512 - (m.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

test('tar scanner streams members across arbitrary chunk boundaries', () => {
  const tar = buildTar([
    { name: 'dir/', data: Buffer.alloc(0), typeFlag: '5' },
    { name: 'a.txt', data: Buffer.from('one@example.com first\n') },
    { name: 'b.bin', data: Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251)) },
    { name: 'c.txt', data: Buffer.from('two@sample.test second') },
  ]);
  const gz = gzipSync(tar);
  const seen: Array<{ name: string; text: string }> = [];
  let current: { name: string; parts: Buffer[] } | null = null;
  const scanner = new TarStreamScanner({
    onMemberStart: (name) => { current = { name, parts: [] }; },
    onMemberData: (chunk) => { current!.parts.push(Buffer.from(chunk)); },
    onMemberEnd: () => { seen.push({ name: current!.name, text: Buffer.concat(current!.parts).toString('utf8') }); current = null; },
  });
  // Feed 100-byte slices of the tar (post-gunzip shape) to stress boundaries.
  for (let off = 0; off < tar.length; off += 100) scanner.push(tar.subarray(off, off + 100));
  scanner.finish();
  assert.deepEqual(seen.map((s) => s.name), ['a.txt', 'b.bin', 'c.txt']);
  assert.ok(seen[0]!.text.includes('one@example.com'));
  assert.equal(Buffer.from(seen[1]!.text, 'binary').length, 5000);
  assert.ok(seen[2]!.text.includes('two@sample.test'));
  void gz;
});

test('tar scanner rejects a truncated member instead of dropping it silently', () => {
  const tar = buildTar([{ name: 'a.txt', data: Buffer.from('x'.repeat(600)) }]);
  const scanner = new TarStreamScanner({ onMemberStart: () => {}, onMemberData: () => {}, onMemberEnd: () => {} });
  scanner.push(tar.subarray(0, 800));
  assert.throws(() => scanner.finish(), /truncated/);
});
