const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const current=fs.readFileSync('scene-media.js','utf8');
function setup(source,{storageFail=false}={}){
 const records=new Map();let calls=0;
 const context={cloudUser:{id:'one'},cloudAccessToken:async()=>'test-only',AbortController,setTimeout,clearTimeout,Blob,TextDecoder,Uint8Array,Map,Set,crypto:require('node:crypto').webcrypto,atob,btoa,
  SceneData:{getFile:async id=>records.get(id),putRecord:async(id,v)=>{if(storageFail)throw Error('storage quota');records.set(id,v)},inspectFile:async blob=>({ref:{id:'a'.repeat(64),mime:'image/png'},blob})},
  fetch:async()=>{calls++;return {ok:true,json:async()=>({manifest:null})}}};
 vm.createContext(context);vm.runInContext(source,context);
 return {context,records,count:()=>calls};
}
(async()=>{
 const ref={id:'a'.repeat(64),mime:'image/png',size:8};
 const baseline=setup(execFileSync('git',['show','a6a7436:scene-media.js'],{encoding:'utf8'}));
 for(let i=0;i<20;i++)await baseline.context.SceneMedia.resolve(ref).catch(()=>{});
 assert.equal(baseline.count(),20,'Baseline repeatedly sends successful HTTP manifests that contain no material');
 const test=setup(current);
 for(let i=0;i<20;i++)await test.context.SceneMedia.resolve(ref).catch(()=>{});
 assert.equal(test.count(),1,'Missing manifest must stop automatic requests');
 await test.context.SceneMedia.resolve(ref,{refresh:true}).catch(()=>{});assert.equal(test.count(),2,'One explicit retry sends one request');
 test.context.cloudUser={id:'two'};await test.context.SceneMedia.resolve(ref).catch(()=>{});assert.equal(test.count(),3,'Negative result is account isolated');
 await test.context.SceneMedia.resolve({...ref,id:'b'.repeat(64)},{localOnly:true}).catch(()=>{});assert.equal(test.count(),3,'Local preview must not fetch originals');
 const uploads=setup(current);uploads.context.fetch=async()=>{const error=new Error();return {ok:false,json:async()=>({error:'test failure'})}};
 let uploadCalls=0;uploads.context.fetch=async()=>{uploadCalls++;return {ok:false,json:async()=>({error:'test failure'})}};
 for(let i=0;i<20;i++)await uploads.context.SceneMedia.upload(ref).catch(()=>{});
 assert.equal(uploadCalls,1);await uploads.context.SceneMedia.upload(ref,()=>{},{retry:true}).catch(()=>{});assert.equal(uploadCalls,2);
 const storage=setup(current,{storageFail:true});let storageCalls=0;
 storage.context.fetch=async(_url,options)=>{storageCalls++;const p=JSON.parse(options.body);return {ok:true,json:async()=>p.action==='manifest'?{manifest:{size:8,mime:'image/png',chunks:1}}:{chunks:[{index:0,data:Buffer.alloc(8).toString('base64')}]}}};
 for(let i=0;i<20;i++)await storage.context.SceneMedia.resolve(ref).catch(()=>{});
 assert.equal(storageCalls,2,'A verified download followed by storage failure must not redownload repeatedly');
 const switched=setup(current);switched.context.cloudAccessToken=async()=>{switched.context.cloudUser={id:'two'};return 'test-only'};
 await switched.context.SceneMedia.resolve(ref).catch(()=>{});assert.equal(switched.count(),0,'Account change while reading token must stop fetch');
 const origin=setup(current),mac=setup(current),actions=[];
 let manifest=null,chunks=[];
 const cloud=async(_,options)=>{
  const request=JSON.parse(options.body);actions.push(request.action);
  if(request.action==='put')chunks=request.chunks;
  if(request.action==='complete')manifest={size:ref.size,mime:ref.mime,chunks:chunks.length};
  return {ok:true,json:async()=>({manifest,chunks,...(request.checkChunks&&manifest?{missing:chunks.length?[]:[0]}:{})})};
 };
 origin.context.fetch=mac.context.fetch=cloud;
 origin.records.set(ref.id,{ref,blob:new Blob(['original'],{type:ref.mime}),uploadedFor:['one']});
 await assert.rejects(mac.context.SceneMedia.resolve(ref),/未同步完整/);
 await origin.context.SceneMedia.upload(ref);
 assert.deepEqual(actions,['manifest'],'Background saves do not recheck known media');
 await origin.context.SceneMedia.upload(ref,()=>{},{retry:true});
 assert.deepEqual(actions.slice(1),['manifest','put','complete'],'Explicit sync repairs stale upload markers');
 assert.equal(await (await mac.context.SceneMedia.resolve(ref,{refresh:true})).blob.text(),'original');
 await origin.context.SceneMedia.upload(ref,()=>{},{retry:true});
 assert.deepEqual(actions.slice(-3),['manifest','get','manifest'],'Healthy assets are checked but not uploaded again');
 chunks=[];
 assert.equal(await origin.context.SceneMedia.upload(ref,()=>{},{retry:true}),'uploaded','Partial cloud files are repaired even when their manifest exists');
 assert.deepEqual(actions.slice(-3),['manifest','put','complete']);
 assert.equal(await (await mac.context.SceneMedia.resolve(ref,{refresh:true})).blob.text(),'original');
 const partial={...ref,id:'b'.repeat(64),size:512*1024+8},partialOrigin=setup(current),ranges=[];
 partialOrigin.records.set(partial.id,{ref:partial,blob:new Blob([Buffer.alloc(512*1024),'original'],{type:ref.mime}),uploadedFor:['one']});
 partialOrigin.context.SceneData.inspectFile=async blob=>({ref:partial,blob});
 partialOrigin.context.fetch=async(_,options)=>{
  const req=JSON.parse(options.body);if(req.action==='put')ranges.push(...req.chunks.map(chunk=>chunk.index));
  return {ok:true,json:async()=>({manifest:{size:partial.size,mime:partial.mime,chunks:2},missing:[1]})};
 };
 await partialOrigin.context.SceneMedia.upload(partial,()=>{},{retry:true});
 assert.deepEqual(ranges,[1],'The source device only sends the missing indexes');
 const ui=fs.readFileSync('scene-ui.js','utf8'),auto=ui.slice(ui.indexOf('  function pauseMediaSync('),ui.indexOf('  function renderReview('));let uploadCount=0;const retryFlags=[];
 const scan={cloudUser:{id:'one'},syncJob:null,syncGroups:new Map(),library:()=>[{id:'scene',groupId:'scene',media:[ref]},{id:'next',groupId:'next',media:[ref]}],getHistory:()=>[],scenes:()=>[],SceneData:{getFile:async()=>({blob:new Blob(['test']),uploadedFor:[]}),mediaReferences:s=>s.media},syncScene:async(_id,_sceneId,_announce,retry)=>{uploadCount++;retryFlags.push(retry)},pushLog(){}};
 vm.createContext(scan);vm.runInContext(auto+';globalThis.run=syncPending;',scan);await scan.run();assert.equal(uploadCount,0,'An unrequested scan cannot upload unedited local files');await scan.run(['scene']);assert.equal(uploadCount,1,'Explicitly saved group can upload its pending local file');
 uploadCount=0;await Promise.all([scan.run(['scene']),scan.run(['next'])]);assert.equal(uploadCount,2,'A second save during synchronization must not lose its selected group');
 await scan.run(['scene'],{retry:true});assert.equal(retryFlags.at(-1),true,'Manual sync must clear the cached upload failure');
 scan.SceneData.getFile=async()=>({blob:new Blob(['original']),uploadedFor:['one']});
 uploadCount=0;await scan.run(['scene']);assert.equal(uploadCount,0);
 await scan.run(['scene'],{retry:true});assert.equal(uploadCount,1,'Manual sync checks local files with a stale uploaded marker');
 scan.SceneData.getFile=async()=>undefined;
 uploadCount=0;await scan.run(['scene'],{retry:true});assert.equal(uploadCount,0,'Receiving devices cannot repair material they do not have');
 scan.SceneData.getFile=async()=>({blob:new Blob(['original']),uploadedFor:['one']});
 scan.syncScene=async()=>{uploadCount++;return Object.assign(Error('quota exceeded'),{status:507})};
 assert.equal((await scan.run(['scene','next'],{retry:true})).paused,true);
 assert.equal(uploadCount,1,'A systemic quota error pauses the remaining upload checks');
 console.log('Media request budget: baseline20 repeated manifests -> fixed1; explicit retry1; local previews0; storage-failure redownload0; upload failure bounded; account guards passed.');
})().catch(error=>{console.error(error);process.exitCode=1});
