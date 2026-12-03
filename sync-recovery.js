(function(root){
 'use strict';
 const key='sync:quota-recovery:v1',bodyKey=id=>key+':'+id,format='lexi-sync-recovery',maxSnapshots=5;
 const validOwner=owner=>typeof owner==='string'&&/^[\w-]{1,100}$/.test(owner)&&owner!=='local';
 function validate({history,tombstones}){
  if(typeof history!=='string'||typeof tombstones!=='string')throw Error('同步恢复缺少历史或删除标记。');
  const entries=JSON.parse(history),removed=JSON.parse(tombstones);
  if(!Array.isArray(entries)||!Array.isArray(removed))throw Error('同步恢复的历史或删除标记格式无效。');
  return {history,tombstones,historyCount:entries.length,tombstoneCount:removed.length};
 }
 async function digest(history,tombstones){
  const bytes=new TextEncoder().encode(JSON.stringify([history,tombstones]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
 }
 function assertOwner(owner,isCurrent){
  if(!validOwner(owner)||!isCurrent(owner))throw Error('账号已切换，未访问同步恢复包。');
 }
 const binding=owner=>digest('lexi-sync-recovery-owner',owner);
 async function envelope(owner,row){
  const records={history:JSON.parse(row.history),tombstones:JSON.parse(row.tombstones)};
  return {format,version:1,savedAt:row.savedAt,accountProof:await binding(owner),checksum:await digest(JSON.stringify(records.history),JSON.stringify(records.tombstones)),reviewRequired:true,records};
 }
 function snapshots(stored){
  if(stored===null)return [];
  if(stored?.version!==1||!Array.isArray(stored.snapshots))throw Error('同步恢复索引不可读，未改动原记录。');
  return stored.snapshots;
 }
 async function stage(owner,value,isCurrent){
  assertOwner(owner,isCurrent);
  const clean=validate(value),id=await digest(clean.history,clean.tombstones);
  assertOwner(owner,isCurrent);
  const body=bodyKey(id);
  const metadata=await LearningStore.atomic(owner,[key,body],values=>{
   assertOwner(owner,isCurrent);
   const current=snapshots(values.get(key)),existing=current.find(row=>row.id===id);
   if(existing)return {writes:[],result:existing.savedAt};
   if(current.length>=maxSnapshots)throw Error('本机已有多个不同的同步恢复包，未覆盖旧包。');
   const savedAt=new Date().toISOString();
   const meta={id,savedAt,historyCount:clean.historyCount,tombstoneCount:clean.tombstoneCount};
   return {writes:[[key,{version:1,snapshots:[meta,...current]}],[body,{savedAt,history:clean.history,tombstones:clean.tombstones}]],result:savedAt};
  });
  const stored=await LearningStore.read(owner,body);
  assertOwner(owner,isCurrent);
  if(stored?.history!==clean.history||stored?.tombstones!==clean.tombstones||stored?.savedAt!==metadata)throw Error('同步恢复包读回不一致。');
  return {id,savedAt:metadata,historyCount:clean.historyCount,tombstoneCount:clean.tombstoneCount};
 }
 async function list(owner,isCurrent){
  assertOwner(owner,isCurrent);
  const rows=snapshots(await LearningStore.read(owner,key));
  assertOwner(owner,isCurrent);
  return rows.map(({id,savedAt,historyCount,tombstoneCount})=>({id,savedAt,historyCount,tombstoneCount}));
 }
 async function pack(owner,id,isCurrent){
  assertOwner(owner,isCurrent);
  if(!/^[a-f0-9]{64}$/.test(id||''))throw Error('同步恢复包身份无效。');
  const row=await LearningStore.read(owner,bodyKey(id));
  if(!row||await digest(row.history,row.tombstones)!==id)throw Error('同步恢复包缺失或校验失败，未导出。');
  const value=await envelope(owner,row);
  assertOwner(owner,isCurrent);
  return value;
 }
 async function transient(owner,value,isCurrent){
  assertOwner(owner,isCurrent);
  const row=validate(value);
  const result=await envelope(owner,{...row,savedAt:new Date().toISOString()});
  assertOwner(owner,isCurrent);
  return result;
 }
 async function verifyPack(owner,value,isCurrent){
  assertOwner(owner,isCurrent);
  const {history,tombstones}=value?.records||{};
  if(value?.format!==format||value.version!==1||value.reviewRequired!==true||!Array.isArray(history)||!Array.isArray(tombstones)||!Number.isFinite(Date.parse(value.savedAt)))throw Error('文件不是 Lexi 同步恢复包。');
  if(await binding(owner)!==value.accountProof)throw Error('恢复包属于不同账号，未合并。');
  if(await digest(JSON.stringify(history),JSON.stringify(tombstones))!==value.checksum)throw Error('恢复包内容校验失败，未合并。');
  assertOwner(owner,isCurrent);
  return {history,tombstones,savedAt:value.savedAt};
 }
 root.SyncRecovery=Object.freeze({stage,list,pack,transient,verifyPack});
})(globalThis);
