(function(root){
 'use strict';
 const keys={history:'ai_vocab_tool_history_v1',tombstones:'ai_vocab_tool_history_tombstones_v1',settings:'ai_vocab_tool_settings_v1'};
 const preferences=new Set('updatedAt labelMode fontMode historyTimeMode homeStickyMode visualHintsPinned hintsHidden tooltipsHidden toastMode toastPosition rememberViewFilters wordSuggestions basicDictionary sceneTitleMode viewPreferences readingNav mediaAutoplay mediaControls mediaTools favoriteFolders favoriteFolderTombstones favoriteFolderOrder favoriteFolderOrderUpdatedAt sceneLibrary sceneLibraryTombstones sceneOrganization entryLearning sceneAI'.split(' '));
 const privateKey=/^(?:api[-_]?key|authorization|credential[s]?|access[-_]?token|refresh[-_]?token|password|secret|profileId)$/i;
 const redact=(key,value)=>privateKey.test(key)?undefined:value;
 const encode=value=>JSON.stringify(value,redact);
 const fields=['history','tombstones','settings'];
 const keptSettings=settings=>Object.fromEntries(Object.entries(settings).filter(([key])=>preferences.has(key)));
 const fingerprint=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),n=>n.toString(16).padStart(2,'0')).join('');
 function legacy(storage){
  const raw={};
  for(const [name,key] of Object.entries(keys)){
   const value=StorageState.readValue(storage,key,null);
   if(!value.ok)throw Error('有旧数据无法读取；保留原样，未建立迁移副本。');
   raw[name]=value.value;
  }
  if(Object.values(raw).every(value=>value===null))return null;
  let history,tombstones,settings;
  try{history=JSON.parse(raw.history??'[]');tombstones=JSON.parse(raw.tombstones??'[]');settings=JSON.parse(raw.settings??'{}')}catch{throw Error('旧数据格式损坏；未覆盖或清空数据。')}
  if(!Array.isArray(history)||history.some(row=>!row||typeof row!=='object'||Array.isArray(row))||
     !Array.isArray(tombstones)||tombstones.some(row=>typeof row?.key!=='string'||!Number.isFinite(Date.parse(row?.deletedAt)))||
     !settings||typeof settings!=='object'||Array.isArray(settings))throw Error('旧记录格式不匹配，未建立迁移副本。');
  const kept=keptSettings(settings);
  return {payload:encode({history,tombstones,settings:kept}),history:history.length,tombstones:tombstones.length,scenes:Array.isArray(kept.sceneLibrary)?kept.sceneLibrary.length:0,preferences:Object.keys(kept).length};
 }
 function assertOwner(account,isCurrent){
  if(typeof account!=='string'||!account||account==='local'||!isCurrent(account))throw Error('账号已切换或未登录，未迁移。');
 }
 async function inspect(account,storage,isCurrent){
  assertOwner(account,isCurrent);
  const value=legacy(storage);
  if(!value)return null;
  const {payload,...counts}=value,digest=await fingerprint(payload);
  assertOwner(account,isCurrent);
  return {...counts,digest};
 }
 async function stage(account,storage,approved,isCurrent){
  assertOwner(account,isCurrent);
  const value=legacy(storage);
  const changed=()=>{throw Error('旧数据在确认期间有变化，请重新核对。')};
  if(!value||await fingerprint(value.payload)!==approved)changed();
  const receipt=await LearningStore.claimLegacy(account,{version:1,digest:approved,payload:value.payload},()=>{
   assertOwner(account,isCurrent);
   if(legacy(storage)?.payload!==value.payload)changed();
  });
  const resource=await read(account,isCurrent);
  if(resource?.payload!==value.payload||resource?.savedAt!==receipt)throw Error('迁移副本读回不一致，原数据仍保留。');
  return {savedAt:receipt,history:value.history,tombstones:value.tombstones,scenes:value.scenes};
 }
 async function read(account,isCurrent){
  assertOwner(account,isCurrent);
  const saved=await LearningStore.read(account,LearningStore.migrationKey);
  if(saved&&(saved.version!==1||typeof saved.payload!=='string'||saved.digest!==await fingerprint(saved.payload)))throw Error('迁移副本未通过校验，原数据仍保留。');
  assertOwner(account,isCurrent);
  return saved;
 }
 function working(row){
  if(row===null)return null;
  if(row?.version!==1||!Number.isSafeInteger(row.revision)||row.revision<1||typeof row.payload!=='string'||!row.outbox||typeof row.outbox!=='object'||Array.isArray(row.outbox))throw Error('账号数据版本无效，原记录保留。');
  const values=JSON.parse(row.payload);
  if(!Array.isArray(values?.history)||!Array.isArray(values?.tombstones)||!values?.settings||typeof values.settings!=='object'||Array.isArray(values.settings)||Object.entries(row.outbox).some(([key,version])=>!fields.includes(key)||!Number.isSafeInteger(version)||version<1||version>row.revision))throw Error('账号存储内容无效，原记录保留。');
  return {revision:row.revision,values,outbox:row.outbox};
 }
 async function open(account,isCurrent){
  assertOwner(account,isCurrent);
  const state=working(await LearningStore.read(account,LearningStore.accountDataKey));
  assertOwner(account,isCurrent);
  return state;
 }
 async function commit(account,expectedRevision,changes,isCurrent){
  assertOwner(account,isCurrent);
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||!changes||typeof changes!=='object'||Array.isArray(changes)||
   Object.entries(changes).some(([key,value])=>!fields.includes(key)||(key==='settings'?(!value||typeof value!=='object'||Array.isArray(value)):!Array.isArray(value))))throw Error('账号存储更新格式无效。');
  const patch=JSON.parse(encode({...changes,...(changes.settings?{settings:keptSettings(changes.settings)}:{})}));
  const key=LearningStore.accountDataKey;
  const result=await LearningStore.atomic(account,[key],rows=>{
   assertOwner(account,isCurrent);
   const row=rows.get(key),current=working(row);
   if(!current||current.revision!==expectedRevision)throw Error('另一页面已写入更新，请先重新读取。');
   const touched=fields.filter(field=>Object.hasOwn(patch,field)&&JSON.stringify(current.values[field])!==JSON.stringify(patch[field]));
   if(!touched.length)return {writes:[],result:current};
   const revision=current.revision+1;
   const next={...current,revision,values:{...current.values,...patch},outbox:{...current.outbox,...Object.fromEntries(touched.map(field=>[field,revision]))}};
   return {writes:[[key,{...row,revision,payload:encode(next.values),outbox:next.outbox}]],result:next};
  });
  assertOwner(account,isCurrent);
  return result;
 }
 async function acknowledge(account,sent,isCurrent){
  assertOwner(account,isCurrent);
  if(!sent||typeof sent!=='object'||Array.isArray(sent))throw Error('同步回执无效。');
  const key=LearningStore.accountDataKey;
  const result=await LearningStore.atomic(account,[key],rows=>{
   assertOwner(account,isCurrent);
   const row=rows.get(key),current=working(row);
   if(!current)throw Error('账号库未准备好。');
   const outbox=Object.fromEntries(Object.entries(current.outbox).filter(([field,version])=>sent[field]!==version));
   return {writes:[[key,{...row,outbox}]],result:outbox};
  });
  assertOwner(account,isCurrent);
  return result;
 }
 root.AccountMigration=Object.freeze({inspect,stage,read,open,commit,acknowledge});
})(globalThis);
