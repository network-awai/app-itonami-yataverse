// Browser adapter only for the existing CID/snapshot/receipt modules.
import {Buffer as Bytes} from 'buffer/';
import {sha256} from '@noble/hashes/sha256';
import {equalBytes} from '@noble/curves/utils';
import {deflateSync,inflateSync} from 'fflate';
// Receipt signatures and public key coordinates use RFC 4648 URL-safe Base64.
// The browser buffer package understands this alphabet under the base64 label only.
export const Buffer = Object.assign(Object.create(Bytes), {
  from(value, encoding, length) {
    return Bytes.from(value, encoding === 'base64url' ? 'base64' : encoding, length);
  },
});
export function createHash(name:string) {
  if (name !== 'sha256') throw Error('unsupported-hash');
  const state = sha256.create();
  return {
    update(value:Uint8Array|string) { state.update(value); return this; },
    digest(encoding?:'hex') {
      const result = Buffer.from(state.digest());
      return encoding ? result.toString(encoding) : result;
    }
  };
}
export default {createHash, timingSafeEqual:equalBytes, webcrypto:globalThis.crypto};
export const deflateRawSync = deflateSync;
export const inflateRawSync = (frame:Uint8Array,{maxOutputLength}:{maxOutputLength:number}) => {
  const data = inflateSync(frame,{out:new Uint8Array(maxOutputLength+1)});
  if (data.length>maxOutputLength) throw Error('oversize-frame');
  return data;
};
