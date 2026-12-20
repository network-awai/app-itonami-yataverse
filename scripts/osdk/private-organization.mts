// Trusted operator batch job, not an app, HTTP service or caller-selected authorization file.
// fd 3 is a pipe from the operator's authenticated key provider. Never accept keys in argv.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { privateOrganizationClient, type PrivateGrant } from '../../src/osdk/private-organization.mts';

const dir = homedir() + '/.config/yataverse';
const origin = 'https://yataverse.com';
const receiptKeys = JSON.parse(fs.readFileSync(new URL('../../app/receipt-trust.json', import.meta.url), 'utf8'))[origin];
function secure(name: string, directory = false) {
  const stat = fs.lstatSync(name);
  if (!(directory ? stat.isDirectory() : stat.isFile()) || (stat.mode & 0o077) ||
      stat.uid !== process.getuid!() || (!directory && stat.size > 8 * 1024 * 1024)) throw Error();
}
function policy() {
  secure(dir, true);
  const file = dir + '/private-organizations.json';
  secure(file);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as {
    session: {subject: string; clientId: string; purpose: string}; grants: PrivateGrant[];
  };
}
function authorize(alias: string) {
  const grants = policy().grants;
  const hits = grants.filter(g => g.alias === alias);
  if (hits.length !== 1 || grants.some(g => g.org !== hits[0].org &&
    (g.keyRef === hits[0].keyRef || g.ontologyRid === hits[0].ontologyRid))) return undefined;
  return hits[0];
}

async function main() {
  const [mode, aliases, path, receipt, extra] = process.argv.slice(2);
  const {session} = policy();
  const keys = new Map<string, CryptoKey>();
  async function key(ref: string) {
    if (!keys.size) {
      const pipe = fs.fstatSync(3);
      if (!pipe.isFIFO() && !pipe.isSocket()) throw Error();
      const encoded = JSON.parse(fs.readFileSync(3, 'utf8'));
      const seen = new Set<string>();
      for (const [id, value] of Object.entries(encoded)) {
        if (typeof value !== 'string' || seen.has(value)) throw Error();
        const raw = Buffer.from(value, 'base64url');
        if (raw.length !== 32 || raw.toString('base64url') !== value) throw Error();
        seen.add(value);
        try {
          keys.set(id, await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']));
        } finally { raw.fill(0); }
      }
    }
    if (!keys.has(ref)) throw Error();
    return keys.get(ref)!;
  }
  const client = privateOrganizationClient({session, authorize, key, receiptKeys, capability: 'private-packs',
    broker: {invoke({operation}, {input,init}) {
      if (!/^https:\/\/yataverse\.com\/awai-drive\/v1\/packs\/[0-9a-f]{64}$/.test(input) ||
          !(init.method === 'GET' && operation === 'download' ||
            mode === 'VALIDATE_AND_EXECUTE' && init.method === 'PUT' && operation === 'upload')) throw Error();
      return fetch(input, {...init, credentials:'omit', redirect:'error', signal:AbortSignal.timeout(30000)});
    }},
  });
  if (mode === 'query' && aliases && !path) {
    const result = await client.query(aliases.split(','), fs.readFileSync(0, 'utf8'));
    return {basisCid:result.basisCid, rows:result.rows};
  }
  if (!['VALIDATE_ONLY','VALIDATE_AND_EXECUTE'].includes(mode) || !path || extra) throw Error();
  secure(path, true);
  secure(path + '/index.json');
  const {basisCid,sha256} = JSON.parse(fs.readFileSync(path + '/index.json','utf8'));
  if (!/^b[a-z2-7]{58}$/.test(basisCid) || authorize(aliases)?.basisCid !== basisCid) throw Error();
  const source = path + '/' + basisCid + '.car';
  secure(source);
  const bytes = fs.readFileSync(source);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw Error();
  if (mode === 'VALIDATE_ONLY') return {validation:client.validateOnly(aliases,bytes)};
  const output = path + '/private-' + aliases + '-' + basisCid + '.json';
  if (!receipt || !/^[a-z][a-z0-9]{0,31}$/.test(aliases) || fs.existsSync(output)) throw Error();
  const saved = await client.validateAndExecute(aliases, bytes, receipt);
  fs.writeFileSync(output, JSON.stringify(saved) + '\n', {flag:'wx',mode:0o600,flush:true});
  return {verified:true,packId:saved.packId};
}
main().then(r => console.log(JSON.stringify(r))).catch(() => {
  console.error('Private organization operation refused or unavailable. Check session, policy, source, custody and storage.');
  process.exitCode = 1;
});
