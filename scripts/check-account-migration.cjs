const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const server=require('./browser-test-server.cjs').createServer();

(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('https://**/*',route=>route.abort());
  await context.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
  const seed=()=> {
   localStorage.setItem(STORAGE_KEYS.history,JSON.stringify([{query:'kept',result:{headword:{title:'kept'}}}]));
   localStorage.setItem(STORAGE_KEYS.historyTombstones,JSON.stringify([{key:'removed',deletedAt:'2026-12-01T00:00:00Z'}]));
   localStorage.setItem(STORAGE_KEYS.settings,JSON.stringify({labelMode:'en',apiKey:'fixture-top-secret',apiProfiles:[{apiKey:'fixture-profile-secret'}],sceneLibrary:[{title:'fixture source',note:'keep note'}],sceneLibraryTombstones:[{id:'deleted-scene'}],sceneAI:{auto:true,profileId:'fixture-profile-secret'}}));
  };
  const openTab=async owner=>{
   const page=await context.newPage();await page.goto(origin+'/account');
   await page.evaluate(async owner=>{await appReady;await cloudInitPromise;cloudUser={id:owner};cloudClient={}},owner);
   return page;
  };
  const read=page=>page.evaluate(()=>AccountMigration.read(cloudUser.id,syncRecoveryIsCurrent));
  const first=await openTab('legacy-fixture-a');await first.evaluate(seed);
  await first.evaluate(()=>openSyncReport());
  const review=first.getByRole('button',{name:'核对本机旧数据',exact:true});
  const confirm=first.locator('dialog.draft-confirm[open]');
  await review.click();
  await confirm.getByText(/1 条历史、1 个独立场景、1 条历史删除标记/).waitFor();
  await confirm.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(await read(first),null,'Declining assignment does not claim or persist legacy records');

  await review.click();
  await confirm.getByRole('button',{name:'确认归属并保存副本'}).waitFor();
  await first.evaluate(()=>localStorage.setItem(STORAGE_KEYS.history,JSON.stringify([{query:'new during approval'}])));
  await confirm.getByRole('button',{name:'确认归属并保存副本'}).click();
  await first.getByText('旧数据在确认期间有变化，请重新核对。',{exact:true}).waitFor();
  assert.equal(await read(first),null);
  await first.evaluate(seed);
  const second=await openTab('legacy-fixture-b');
  await second.evaluate(()=>openSyncReport());
  await Promise.all([first,second].map(page=>page.getByRole('button',{name:'核对本机旧数据',exact:true}).click()));
  await Promise.all([first,second].map(page=>page.getByRole('button',{name:'确认归属并保存副本',exact:true}).click()));
  const [a,b]=await Promise.all([read(first),read(second)]);
  assert.equal(Number(Boolean(a))+Number(Boolean(b)),1,'A different account cannot claim the same browser legacy data');
  const accepted=a||b;
  assert.doesNotMatch(accepted.payload,/fixture-(top|profile)-secret/);
  const stored=JSON.parse(accepted.payload);
  assert.equal(stored.history[0].query,'kept');
  assert.equal(stored.tombstones[0].key,'removed');
  assert.equal(stored.settings.sceneLibrary[0].note,'keep note');
  const winner=a?first:second,winningOwner=a?'legacy-fixture-a':'legacy-fixture-b';
  const winnerStatus=winner.getByText('迁移副本已保存并读回校验。旧数据保留，日常读写尚未切换。',{exact:true});
  await winnerStatus.waitFor();
  if(process.env.QA_MIGRATION_SCREEN)await winner.screenshot({path:process.env.QA_MIGRATION_SCREEN});
  const loser=a?second:first;
  const rejected=await loser.evaluate(async()=>{
   let network=0;
   fetchCloudRows=async()=>{network++;throw Error('Unexpected fetch')};
   cloudClient.rpc=async()=>{network++;throw Error('Unexpected write')};
   cloudAccessToken=async()=>{network++;throw Error('Unexpected asset request')};
   await bootstrapCloudSync('merge',true);
   const explicit=await uploadItemsToCloud({[CLOUD_KEYS.history]:'[]'},{},[]);
   let media;
   try{await SceneMedia.upload({id:'f'.repeat(64),mime:'image/png',size:4})}
   catch(error){media=error.code}
   return {network,report:lastManualSync.reason,rejected:explicit.error?.code,media};
  });
  assert.deepEqual(rejected,{network:0,report:'LEGACY_OWNER_MISMATCH',rejected:'LEGACY_OWNER_MISMATCH',media:'LEGACY_OWNER_MISMATCH'});
  assert.match(await winner.evaluate(()=>localStorage.getItem(STORAGE_KEYS.settings)),/fixture-top-secret/);
  await winner.reload();
  await winner.evaluate(async id=>{await appReady;await cloudInitPromise;cloudUser={id};cloudClient={}},winningOwner);
  assert.deepEqual(await read(winner),accepted);
  const peer=await openTab(winningOwner);
  const initial=await winner.evaluate(()=>AccountMigration.open(cloudUser.id,syncRecoveryIsCurrent));
  assert.deepEqual(initial.values,stored,'The scoped working database starts with the verified snapshot');
  const concurrent=await Promise.all([winner,peer].map((page,i)=>page.evaluate(async({revision,i})=>{
   try{return await AccountMigration.commit(cloudUser.id,revision,{history:[{query:'competing edit '+i}]},syncRecoveryIsCurrent)}
   catch(error){return error.message}
  },{revision:initial.revision,i})));
  const committed=concurrent.find(value=>typeof value==='object');
  assert.equal(concurrent.filter(value=>typeof value==='object').length,1);
  assert.match(concurrent.find(value=>typeof value==='string'),/已写入更新/);
  const newer=await winner.evaluate(async revision=>AccountMigration.commit(cloudUser.id,revision,{history:[{query:'newer edit'}],settings:{labelMode:'zh',apiKey:'fixture-no-leak'}},syncRecoveryIsCurrent),committed.revision);
  assert.deepEqual(newer.outbox,{history:3,settings:3});
  assert.equal(newer.values.settings.apiKey,undefined);
  assert.deepEqual(await winner.evaluate(sent=>AccountMigration.acknowledge(cloudUser.id,sent,syncRecoveryIsCurrent),committed.outbox),newer.outbox,'An old acknowledgement cannot clear a newer edit');
  assert.deepEqual(await winner.evaluate(()=>AccountMigration.acknowledge(cloudUser.id,{history:3},syncRecoveryIsCurrent)),{settings:3});
  assert.equal(await loser.evaluate(()=>AccountMigration.open(cloudUser.id,syncRecoveryIsCurrent)),null);
  assert.deepEqual(await read(winner),accepted,'Updating the account store cannot replace the rollback copy');

  const fresh=await browser.newContext();
  await fresh.route('https://**/*',route=>route.abort());
  await fresh.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
  const quota=await fresh.newPage();await quota.goto(origin+'/account');
  await quota.evaluate(async()=>{await appReady;await cloudInitPromise;cloudUser={id:'quota-owner'};cloudClient={}});
  await quota.evaluate(seed);
  await assert.rejects(quota.evaluate(async()=>{
   const preview=await AccountMigration.inspect(cloudUser.id,localStorage,syncRecoveryIsCurrent);
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(record){if(record.key==='quota-owner:account-migration:v1')throw new DOMException('Synthetic full','QuotaExceededError');return put.call(this,record)};
   try{await AccountMigration.stage(cloudUser.id,localStorage,preview.digest,syncRecoveryIsCurrent)}
   finally{IDBObjectStore.prototype.put=put}
  }),/Synthetic full/);
  assert.equal(await read(quota),null);
  const retry=await quota.evaluate(async()=>{
   cloudUser={id:'other-after-abort'};
   const preview=await AccountMigration.inspect(cloudUser.id,localStorage,syncRecoveryIsCurrent);
   return AccountMigration.stage(cloudUser.id,localStorage,preview.digest,syncRecoveryIsCurrent);
  });
  assert.equal(retry.history,1,'Failed transaction did not assign ownership');
  console.log('Account migration: consent, read-back, concurrent claims and edits, atomic outbox, stale acknowledgement, quota rollback, credential exclusion.');
 }finally{await browser?.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
