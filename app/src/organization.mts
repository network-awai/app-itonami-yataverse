import { initialSnapshot, organizationOwner } from '../../src/osdk/organization-owner.mts';
import { ownerScope, type Directory } from '../../src/osdk/organization-admission.mts';
import { organizationSession, organizationCall } from './sync.js';

const directory = async ():Promise<Directory> => organizationCall('vaultOntologyDirectory');
const el = (id:string)=>document.getElementById(id)!;
export async function mountOrganization() {
  const area = el('private-area');
  const status = el('private-status');
  const select = el('private-org') as HTMLSelectElement;
  const source = el('private-source') as HTMLInputElement;
  const button = el('private-create') as HTMLButtonElement;
  const english = document.documentElement.lang.startsWith('en');
  const t = (ja:string,en:string)=>english?en:ja;
  if (english) {
    el('private-label').textContent='Organization';
    el('private-help').textContent='Only you can read this. No federation or bot access. Back up to your enrolled recovery key.';
    el('private-file').textContent='Initial snapshot (optional CAR)';
    button.textContent='Create Private Ontology';
  }
  let list;
  try { list=(await directory()).organizations; } catch { return; }
  area.hidden=false;
  if (!Array.isArray(list) || !list.length || list.length>64) {
    status.textContent=t('この端末に法人の委任設定がありません。','No organization policy on this device.');
    return;
  }
  select.add(new Option(t('法人を選択','Select an organization'),''));
  for (const o of list) {
    const option=new Option(o.name+' ('+o.org+')',o.org);
    option.dataset.scope=ownerScope(o);
    select.add(option);
  }
  el('private-fields').hidden=false;
  let busy=false;
  button.onclick=async()=>{
    if (busy || !select.reportValidity()) return;
    const org=select.value;
    const selectedScope=select.selectedOptions[0].dataset.scope;
    busy=true;
    button.disabled=source.disabled=select.disabled=true;
    try {
      status.textContent=t('本人と法人の権限を確認しています…','Verifying identity and organization…');
      const file=source.files?.[0];
      if (file && file.size>8388608) throw Error('snapshot-limit');
      const bytes=file ? new Uint8Array(await file.arrayBuffer()) : initialSnapshot();
      try {
        const {broker,receiptKeys,identity,localKey}=await organizationSession();
        const checkedDirectory=async()=>{
          const d=await directory();
          const match=d.organizations.find(o=>o.org===org);
          if (!match || ownerScope(match)!==selectedScope) throw Error('policy-changed');
          return d;
        };
        const owner=await organizationOwner({identity,broker,receiptKeys,localKey,capability:'yataverse.store',
          directory:checkedDirectory,
          read:async scope=>(await organizationCall('vaultOntologyRead',{scope})).entry,
          create:(scope,entry)=>organizationCall('vaultOntologyCreate',{scope,entry,account:identity.account}),
        },org);
        const existing=await owner.existing();
        if (existing) {
          status.textContent=t('作成済みです。上書きしません。復旧 ID ','Already created. No overwrite. Recovery ID ')+existing.recoveryId;
          return;
        }
        const {validation}=await owner.validateOnly(bytes);
        status.textContent=t('暗号化して保存し、読み戻しています…','Encrypting, saving and checking readback…');
        const saved=await owner.validateAndExecute(bytes,validation);
        status.textContent=t('作成しました。復旧 ID を別の安全な場所に保管してください。','Created. Keep this recovery ID separately. ')+saved.recoveryId;
        source.value='';
      } finally {bytes.fill(0);}
    } catch (error) {
      status.textContent=error.message==='owner-already-created' ?
        t('作成済みです。上書きしません。','Already created. No overwrite.') :
        t('作成を確認できません。委任、復旧先、ファイル、通信の許可を確認してください。','Creation unconfirmed. Check delegation, recovery, input and consent.');
    } finally {busy=false;button.disabled=source.disabled=select.disabled=false;}
  };
}
