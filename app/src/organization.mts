import { ownerEnrollment, policyOptions, type Policy } from '../../src/osdk/owner-enrollment.mts';
import { initialSnapshot, organizationOwner } from '../../src/osdk/organization-owner.mts';
import { ownerScope } from '../../src/osdk/organization-admission.mts';
import { organizationSession, organizationCall } from './sync.js';

const directory = async ():Promise<Policy> => organizationCall('vaultOntologyDirectory');
const el = (id:string)=>document.getElementById(id)!;
export async function mountOrganization() {
  const area = el('private-area');
  const status = el('private-status');
  const select = el('private-org') as HTMLSelectElement;
  const source = el('private-source') as HTMLInputElement;
  const button = el('private-create') as HTMLButtonElement;
  const restore = el('private-recover') as HTMLButtonElement;
  const english = document.documentElement.lang.startsWith('en');
  const t = (ja:string,en:string)=>english?en:ja;
  if (english) {
    el('private-label').textContent='Organization';
    el('private-help').textContent='Only you can read this. No federation or bot access. A recovery key is issued on first registration.';
    el('private-file').textContent='Initial snapshot (optional CAR)';
    button.textContent='Create Private Ontology';
    restore.textContent='Restore with recovery code';
  }
  const policy=await directory();
  const list=policy.organizations;
  const invites=policyOptions(policy);
  area.hidden=false;
  if (!list.length && !invites.length) {
    status.textContent=t('この端末に法人の委任設定がありません。','No organization policy on this device.');
    return;
  }
  select.add(new Option(t('法人を選択','Select an organization'),''));
  for (const o of list) {
    const option=new Option(o.name+' ('+o.org+')',o.org);
    option.dataset.scope=ownerScope(o);
    select.add(option);
  }
  for (const invitation of invites) {
    const option=new Option(invitation.name+' ('+invitation.org+')',invitation.org);
    option.dataset.invite=invitation.id;
    select.add(option);
  }
  select.onchange=()=>{
    restore.hidden=!select.selectedOptions[0]?.dataset.invite;
    source.value='';
    status.textContent='';
  };
  el('private-fields').hidden=false;
  let busy=false;
  button.onclick=()=>run(false);
  restore.onclick=()=>run(true);
  async function run(recover:boolean){
    if (busy || !select.reportValidity()) return;
    const org=select.value;
    const registration=select.selectedOptions[0].dataset.invite;
    const selectedScope=select.selectedOptions[0].dataset.scope;
    busy=true;
    button.disabled=restore.disabled=source.disabled=select.disabled=true;
    try {
      status.textContent=t('本人と法人の権限を確認しています…','Verifying identity and organization…');
      const file=recover?undefined:source.files?.[0];
      if (file && file.size>8388608) throw Error('snapshot-limit');
      const bytes=file ? new Uint8Array(await file.arrayBuffer()) : initialSnapshot();
      try {
        const {broker,receiptKeys,identity,localKey}=await organizationSession();
        const host={identity,broker,receiptKeys,localKey,capability:'yataverse.store',directory,
          read:async(scope:string)=>(await organizationCall('vaultOntologyRead',{scope})).entry,
          create:(scope:string,entry:unknown)=>organizationCall('vaultOntologyCreate',{scope,entry,account:identity.account}),
        };
        if (registration) {
          const active=await ownerEnrollment(host,registration);
          const existing=await active.existing();
          let saved=existing;
          if (!existing && recover) {
            const {backupId,code}=await organizationCall('ownerRecovery',{mode:'recover'});
            saved=await active.restore(backupId,code);
          } else if (!existing) {
            const validation=await active.validateOnly(bytes);
            saved=await active.validateAndExecute(bytes,validation,async code=>{
              const reply=await organizationCall('ownerRecovery',{mode:'enroll',code});
              return reply.confirmed===true;
            });
          }
          status.textContent=(existing ? t('登録済みです。','Already registered. ') :
            recover ? t('復元しました。','Restored. ') : t('登録し、復元を確認しました。','Registered and recovery verified. '))+
            t('復旧 ID を控えてください。','Keep this recovery ID separately. ')+saved!.backupId;
          source.value='';
          return;
        }
        if (recover) throw Error('wrong-mode');
        const checkedDirectory=async()=>{
          const d=await directory();
          const match=d.organizations.find(o=>o.org===org);
          if (!match || ownerScope(match)!==selectedScope) throw Error('policy-changed');
          return d;
        };
        const owner=await organizationOwner({...host,directory:checkedDirectory},org);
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
    } finally {busy=false;button.disabled=restore.disabled=source.disabled=select.disabled=false;}
  };
}
