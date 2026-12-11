// Spark delegates these UTF-8 form functions to Java's URL encoder and decoder.
const formEscapes = /(?:%[\s\S]{2})+|[%+]/g;
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

// Non-ASCII BMP zero digits accepted by Java Character.digit, excluding fullwidth digits.
const decimalZeros = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090,
  0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40,
  0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0,
];

function sparkString(value: string): string {
  return value.replace(/[\uD800-\uDFFF]/gu, '?');
}

export function encodeFormUrl(value: string): string {
  return new URLSearchParams([['v', sparkString(value)]]).toString().slice(2);
}

function hexDigit(code: number): number {
  if (code >= 0xff10 && code <= 0xff46) code -= 0xfee0;
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  const lower = code | 0x20;
  if (lower >= 0x61 && lower <= 0x66) return lower - 0x61 + 10;
  for (const zero of decimalZeros) {
    if (code >= zero && code < zero + 10) return code - zero;
  }
  return -1;
}

function readEscapedBytes(escapes: string): Uint8Array | undefined {
  if (escapes.length % 3 !== 0) return undefined;
  const bytes = new Uint8Array(escapes.length / 3);
  for (let i = 0; i < bytes.length; i++) {
    const first = escapes.charCodeAt(3 * i + 1);
    const last = hexDigit(escapes.charCodeAt(3 * i + 2));
    if (last < 0) return undefined;

    // URLDecoder parses each escape as a signed base-16 integer.
    const high = first === 0x2b || first === 0x2d ? 0 : hexDigit(first);
    if (high < 0 || (first === 0x2d && last !== 0)) return undefined;
    bytes[i] = high * 16 + last;
  }
  return bytes;
}

function decodeUtf8(bytes: Uint8Array): string {
  // Java emits one replacement character for a UTF-8 sequence encoding a
  // surrogate, including a truncated sequence with its first two bytes.
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 0xed || bytes[i + 1] < 0xa0 || bytes[i + 1] > 0xbf) continue;
    parts.push(decoder.decode(bytes.subarray(start, i)), '\uFFFD');
    start = i + (bytes[i + 2] >= 0x80 && bytes[i + 2] <= 0xbf ? 3 : 2);
    i = start - 1;
  }
  const tail = decoder.decode(bytes.subarray(start));
  return parts.length ? parts.join('') + tail : tail;
}

export function decodeFormUrl(value: string): string | undefined {
  const text = sparkString(value);
  const parts: string[] = [];
  let start = 0;
  for (const match of text.matchAll(formEscapes)) {
    const escaped = match[0];
    parts.push(text.slice(start, match.index));
    if (escaped === '+') {
      parts.push(' ');
    } else {
      const bytes = readEscapedBytes(escaped);
      if (!bytes) return undefined;
      parts.push(decodeUtf8(bytes));
    }
    start = match.index + escaped.length;
  }
  return parts.length ? parts.join('') + text.slice(start) : text;
}
