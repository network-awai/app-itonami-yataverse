import {distributeUi} from '../vendor/awai-os/packages/awai-ui/distribute.mjs';
import {existsSync} from 'node:fs';
import {build as esbuild} from 'esbuild';
import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import{resolve}from'node:path';import{createHash}from'node:crypto';
const app=fileURLToPath(new URL('../',import.meta.url)),repo=resolve(app,'vendor/awai-os'),out=resolve(app,'dist'),hash=b=>createHash('sha256').update(b).digest('hex');await mkdir(out,{recursive:true});
const drive = JSON.parse(await readFile(resolve(app, 'drive-wnfs-pin.json'), 'utf8'));
for (const [name, expected] of Object.entries(drive.files)) {
  if (hash(await readFile(resolve(app, name))) !== expected) throw Error('Drive WNFS source pin drift: ' + name);
}
for(const n of ['index.html','style.css','app.js','i18n.js','sync.js','sync-contract.js','wnfs-sync.js','wnfs-worker.js','share-controls.js','account-share.js','wnfs-account.js','provider.html','provider.js','provider-range.js'])await copyFile(resolve(app,'src',n),resolve(out,n));
// The sources are .mts (JUN-1554) but contain no type syntax; the WebView loads them from
// dist under their published .mjs names, so copy them and point the one relative import there.
for (const name of ['drive-packs', 'bounded-response']) {
  const source = await readFile(resolve(app, '../src', name + '.mts'), 'utf8');
  await writeFile(resolve(out, name + '.mjs'), source.replaceAll("from './bounded-response.mts'", "from './bounded-response.mjs'"));
}
await copyFile(resolve(app,'generated/core.js'),resolve(out,'core.js'));
for (const name of ['receipt.js','wnfs-core.js']) await copyFile(resolve(app,'generated',name),resolve(out,name));await copyFile(resolve(repo,'packages/awai-shell/host.js'),resolve(out,'host.js'));await copyFile(resolve(repo,'packages/awai-ui/assets/noto-jp.woff2'),resolve(out,'noto-jp.woff2'));
const vendor=resolve(repo,'otehon/shell/vendor'),pins=JSON.parse(await readFile(resolve(vendor,'PINS.json'),'utf8'));
for(const [src,dest]of [['kotoba-client-runtime.js','runtime.js']]){const b=await readFile(resolve(vendor,src));if(hash(b)!==pins.files[src])throw Error('canonical runtime pin drift');await writeFile(resolve(out,dest),b);}
const {runtimeFor}=await import('../src/sync-contract.js');// The store is yataverse.com (owner decision 2026-11-17, AWAI-3102/3130). YATAVERSE_ORIGIN overrides it for test fixtures only.
const origin=process.env.YATAVERSE_ORIGIN||'https://yataverse.com';
const wnfsEnabled = process.env.AWAI_DRIVE_WNFS_SYNC === '1';
const trust = JSON.parse(await readFile(resolve(app,'receipt-trust.json'),'utf8'));
const receiptKeys = Object.hasOwn(trust, origin) ? trust[origin] : null;
const descriptor=runtimeFor(origin, true);await writeFile(resolve(out,'sync-config.js'),`export const syncOrigin=${JSON.stringify(origin)};export const wnfsEnabled=${wnfsEnabled};export const receiptKeys=${JSON.stringify(receiptKeys)};`);
const {clientRuntimeProblems,clientRuntimeConnectSrc}=await import('../vendor/awai-os/otehon/shell/vendor/kotoba-client-runtime.js');
if(clientRuntimeProblems(descriptor,['yataverse.store'],'http://tauri.localhost').length)throw Error('invalid sync descriptor');
// The node of this computer (AWAI-3131). One address of the machine itself; nothing leaves it.
const {NODE}=await import('../src/provider-range.js');
const tauriFile=resolve(app,'src-tauri/tauri.conf.json'),config=JSON.parse(await readFile(tauriFile));
config.app.security.csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "+"worker-src 'self'; "+clientRuntimeConnectSrc(descriptor,['yataverse.store'],[],'http://tauri.localhost').replace("'none'",'')+" ipc: http://ipc.localhost "+NODE+"; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
await writeFile(tauriFile,JSON.stringify(config,null,2)+'\n');
await writeFile(resolve(out,'descriptor.json'),JSON.stringify(descriptor,null,2));
const {bundleOntology}=await import('./ontology-bundle.mts');
await bundleOntology(app,out);
const names=['organization.js','provider.html','provider.js','provider-range.js','index.html','style.css','app.js','i18n.js','sync.js','sync-contract.js','drive-packs.mjs','bounded-response.mjs','sync-config.js','wnfs-sync.js','wnfs-worker.js','share-controls.js','account-share.js','wnfs-account.js','core.js','receipt.js','wnfs-core.js','host.js','noto-jp.woff2','runtime.js','descriptor.json'],files={};for(const n of names)files[n]=hash(await readFile(resolve(out,n)));
// AWAI-4649: build the exact same web/src/spa React + @osdk/react SPA used by
// yataverse.com into app/dist as spa.js/spa.css + spa.html. The legacy Drive
// entry (index.html + app.js) stays byte-for-byte so app/test contracts and
// WNFS/consent behavior are preserved; the SPA shell mounts DriveView which
// delegates to the same Tauri WNFS backend when running under Tauri.
const spaEntry=resolve(app,'../web/src/spa/main.tsx');
if(existsSync(spaEntry)){
  const spaResult=await esbuild({entryPoints:[spaEntry],outfile:resolve(out,'spa.js'),bundle:true,platform:'browser',format:'esm',target:['es2022','chrome120'],jsx:'automatic',minify:true,sourcemap:false,loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"',__VITE_YATAVERSE_BASE_URL__:JSON.stringify(origin)},metafile:true});
  const spaCssOutput=Object.keys(spaResult.metafile.outputs).find((n)=>n.endsWith('.css'));
  await writeFile(resolve(out,'spa.css'),spaCssOutput?await readFile(spaCssOutput,'utf8'):'');
  await writeFile(resolve(out,'spa.html'),'<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Yataverse</title><link rel="stylesheet" href="spa.css"></head><body><div id="yataverse-spa-root"></div><script type="module" src="spa.js"></script></body></html>\n');
  files['spa.js']=hash(await readFile(resolve(out,'spa.js')));files['spa.html']=hash(await readFile(resolve(out,'spa.html')));files['spa.css']=hash(await readFile(resolve(out,'spa.css')));
}
await writeFile(resolve(out,'release.json'),JSON.stringify({schema:'awai.app.artifact.v1',id:'network.awai.yataverse',version:'0.1.0',tauri:'3.0.0-alpha.6',runtimeWry:'3.0.0-alpha.6',sharedCore:{source:'core/awai/drive/domain.cljc',sha256:hash(await readFile(resolve(app,'core/awai/drive/domain.cljc')))},profile:wnfsEnabled?'WNFS PrivateForest + SHA-256 CARv1; Android device custody':'Bounded owner-store object-v2/CAR snapshot; Android device custody; explicit HTTPS sync',files},null,2));console.log('Yataverse static artifact built with pinned canonical runtime');

await distributeUi(out);
const {readdir}=await import('node:fs/promises');
async function uiFiles(dir,rel=''){let result=[];for(const e of await readdir(resolve(dir,rel),{withFileTypes:true})){const n=rel?rel+'/'+e.name:e.name;if(e.isDirectory())result.push(...await uiFiles(dir,n));else if(e.isFile())result.push(n);}return result;}
const releasePath=resolve(out,'release.json'),updated=JSON.parse(await readFile(releasePath,'utf8'));
for(const n of await uiFiles(resolve(out,'awai-ui')))updated.files['awai-ui/'+n]=hash(await readFile(resolve(out,'awai-ui',n)));
await writeFile(releasePath,JSON.stringify(updated,null,2)+'\n');
