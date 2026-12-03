(function(root){
 'use strict';
 const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const owner=()=>cloudUser?.id||'local';
 const engine=()=>MemoryAlgorithm.create(FSRS);
 async function fingerprint(scene,target){const value={quote:scene.quote||'',translation:scene.translation||'',media:(scene.media||[]).map(v=>v.id),target:{id:target.id,phrase:target.phrase||'',meaning:target.meaning||''}},bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')}
 async function request(account,action,args={}){
  if(owner()!==account||!cloudUser)throw Error('账号已切换或未登录，未发送记忆请求。');const token=await cloudAccessToken();if(owner()!==account)throw Error('账号已切换。');
  const response=await fetch('/api/memory',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,args}),signal:AbortSignal.timeout(20000)}),data=await ApiResponse.read(response,'记忆');if(owner()!==account)throw Error('账号已切换，旧响应未采用。');if(!response.ok)throw Object.assign(Error(data.error||'记忆请求未完成。'),{status:response.status});return data.data;
 }
 const syncing=new Map();
 async function sync(account){
  if(owner()!==account||!cloudUser)throw Error('账号已切换或未登录，未同步评分。');
  if(syncing.has(account))return syncing.get(account);
  const work=()=>{if(owner()!==account)throw Error('账号已切换，未同步评分。');return run(account)};
  const task=(navigator.locks?navigator.locks.request('lexi-memory-sync:'+account,work):Promise.resolve().then(work)).finally(()=>syncing.delete(account));
  syncing.set(account,task);return task;
 }
 async function run(account){
  const pending=await MemoryJournal.pending(account);let acknowledged=0;
  const chain=event=>MemoryJournal.targetKey(event.groupId,event.targetId);
  const blocked=new Set(pending.filter(row=>row.status==='conflict').map(row=>chain(row.event)));
  for(const row of pending){const event=row.event,target=chain(event);if(row.status!=='pending'||blocked.has(target))continue;if(owner()!==account)throw Error('账号已切换。');
   try{const result=await request(account,'score',{groupId:event.groupId,targetId:event.targetId,requestId:event.eventId,rating:event.rating,expectedRevision:event.expectedRevision,previousEventId:event.previousEventId,fingerprint:event.fingerprint,at:event.at});
    if(!result?.event||!equal(result.event.after,event.after)||!equal(result.event.before,event.before)||result.event.revision!==event.revision||result.state?.fingerprint!==event.fingerprint){blocked.add(target);await MemoryJournal.markConflict(account,event.eventId,result);continue}
    await MemoryJournal.acknowledge(account,event.eventId,{...result.event});acknowledged++;
   }catch(error){if(error.status!==409)throw error;blocked.add(target);let remote=null;try{remote=await request(account,'preview',{groupId:event.groupId,targetId:event.targetId,fingerprint:event.fingerprint})}catch{}if(owner()!==account)throw Error('账号已切换，旧响应未采用。');await MemoryJournal.markConflict(account,event.eventId,{message:error.message,...(remote?{remote}:{})})}
  }
  return {acknowledged,pending:await MemoryJournal.pending(account)};
 }
 async function load(account){const snapshot=await request(account,'list');if(!Array.isArray(snapshot.states)||!Array.isArray(snapshot.events))throw Error('远端记忆记录格式不正确。');for(const state of snapshot.states)await MemoryJournal.receive(account,state);await LearningStore.write(account,'memory:remote-snapshot',snapshot);return snapshot}
 async function local(account){const states=(await LearningStore.scan(account,'memory:state:')).map(v=>v.value),records=(await LearningStore.scan(account,'memory:event:')).map(v=>v.value),snapshot=await LearningStore.read(account,'memory:remote-snapshot');const merged=new Map((snapshot?.events||[]).map(v=>[v.eventId,v]));for(const row of records)if(row.status==='resolved')merged.set('local:'+row.event.eventId,{...row.event,archived:true});else if(row.status!=='synced'||!merged.has(row.event.eventId))merged.set(row.event.eventId,row.event);return {states,events:[...merged.values()],timeZone:snapshot?.timeZone||states[0]?.timeZone,pending:await MemoryJournal.pending(account)}}
 async function rate(account,state,rating){if(owner()!==account)throw Error('账号已切换。');const {pending}=await local(account);if(pending.some(v=>v.status==='conflict'&&v.event.groupId===state.groupId&&v.event.targetId===state.targetId))throw Error('此目标有待核对冲突，未继续评分。');const at=new Date().toISOString(),result=engine().score(state,{eventId:crypto.randomUUID(),rating,expectedRevision:state.revision,previousEventId:state.lastEventId,fingerprint:state.fingerprint},at);await MemoryJournal.append(account,result.state,result.event);return result}
 async function resolveRemote(account,groupId,targetId){const snapshot=await request(account,'list'),remote=snapshot.states.find(v=>v.groupId===groupId&&v.targetId===targetId);if(!remote)throw Error('远端状态不存在，未移除本机记录。');const old=await LearningStore.read(account,MemoryJournal.targetKey(groupId,targetId));if(owner()!==account)throw Error('账号已切换。');return MemoryJournal.resolveRemote(account,remote,old?.revision)}
 async function importChecked(account,state,events){
  if(owner()!==account||state?.account!==account)throw Error('账号已切换，未上传旧复习记录。');
  const ordered=engine().verifyReplay(state,events),body={groupId:state.groupId,targetId:state.targetId,state,events:ordered};
  if(ordered.length>100||new TextEncoder().encode(JSON.stringify(body)).length>89000)throw Error('单个目标的历史过长，未上传。');
  const hashed=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(canonical(body))))),n=>n.toString(16).padStart(2,'0')).join('');
  const requestId=[hashed.slice(0,8),hashed.slice(8,12),'4'+hashed.slice(13,16),'8'+hashed.slice(17,20),hashed.slice(20,32)].join('-');
  const result=await request(account,'import-local',{...body,requestId});
  if(!result||!equal(result.state,state)||typeof result.created!=='boolean')throw Error('未收到可核对的云端记忆回执，本机记录保留。');
  return result;
 }
 function sameReplay(left,right){
  const ordered=events=>[...events].sort((a,b)=>a.revision-b.revision);
  return equal(left.state,right.state)&&equal(ordered(left.events),ordered(right.events));
 }
 root.MemoryClient=Object.freeze({fingerprint,engine,request,sync,load,local,rate,resolveRemote,importChecked,sameReplay});
})(globalThis);
