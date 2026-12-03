const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = require('./browser-test-server.cjs').createServer();
const owner = 'synthetic-owner', other = 'synthetic-other';

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
    const context = await browser.newContext({ acceptDownloads:true });
    await context.route('https://**/*', route => route.abort());
    await context.addInitScript(() => localStorage.setItem('ai_vocab_tool_offline_mode', '1'));
    const page = await context.newPage();
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.goto(origin + '/account');
    const setup = async account => {
      await appReady; await cloudInitPromise;
      cloudUser = { id:account };
      cloudClient = {};
    };
    await page.evaluate(setup, owner);
    const result = await page.evaluate(async () => {
      const local = { id:1,query:'local phrase',createdAt:'2026-11-01T00:00:00.000Z',result:{headword:{title:'local phrase'}} };
      const cloud = { id:2,query:'cloud phrase',createdAt:'2026-11-02T00:00:00.000Z',result:{headword:{title:'cloud phrase'}} };
      const deleted = { ...cloud,id:3,query:'deleted phrase',result:{headword:{title:'deleted phrase'}} };
      const tombstone = { key:'deleted phrase',deletedAt:'2026-11-04T00:00:00.000Z' };
      setHistory([local]);
      setSettings({...getSettings(),apiProfiles:[{id:'local-only',name:'local',apiKey:'synthetic-secret-not-in-export',apiUrl:'https://example.test',model:'fixture'}]});
      const before = localStorage.getItem(STORAGE_KEYS.history);
      const at = '2026-11-05T00:00:00.000Z';
      fetchCloudRows = async () => [
        { key:CLOUD_KEYS.history,value:{raw:JSON.stringify([cloud,deleted])},updated_at:at },
        { key:CLOUD_KEYS.historyTombstones,value:{raw:JSON.stringify([tombstone])},updated_at:at }
      ];
      let uploads = 0;
      uploadItemsToCloud = async () => { uploads++; throw Error('Unexpected upload'); };
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key===STORAGE_KEYS.history && value!==before) throw new DOMException('Synthetic full localStorage', 'QuotaExceededError');
        return set.call(this,key,value);
      };
      try {
        await bootstrapCloudSync('merge',true);
        await bootstrapCloudSync('merge',true);
      } finally { Storage.prototype.setItem = set; }
      return {report:lastManualSync,uploads,rawUntouched:localStorage.getItem(STORAGE_KEYS.history)===before,alerts:(await SyncRecovery.list(cloudUser.id,syncRecoveryIsCurrent))};
    });
    assert.equal(result.uploads,0);
    assert.equal(result.rawUntouched,true);
    assert.equal(result.report.reason,'浏览器配额不足');
    assert.deepEqual(result.report.recovery,{retained:true,history:2,tombstones:1});
    assert.equal(result.alerts.length,1,'Identical failed retries share a single durable checkpoint');
    await page.reload();
    await page.evaluate(setup, other);
    assert.equal(await page.evaluate(async () => (await SyncRecovery.list(cloudUser.id,syncRecoveryIsCurrent)).length),0);
    await assert.rejects(page.evaluate(({owner,id})=>SyncRecovery.pack(owner,id,syncRecoveryIsCurrent),{owner,id:result.alerts[0].id}),/账号已切换/);
    await page.evaluate(setup,owner);
    await page.evaluate(()=>openSyncReport());
    const receipt = page.getByRole('button',{name:/^导出恢复包 · 2 条历史/});
    const [download] = await Promise.all([page.waitForEvent('download'),receipt.click()]);
    const streams = await download.createReadStream(), chunks = [];
    for await(const chunk of streams)chunks.push(chunk);
    const raw=Buffer.concat(chunks).toString('utf8'),pack=JSON.parse(raw);
    assert.equal(pack.reviewRequired,true);
    assert.deepEqual(pack.records.history.map(row=>row.query).sort(),['cloud phrase','local phrase']);
    assert.equal(pack.records.tombstones.length,1);
    assert.doesNotMatch(raw,/synthetic-secret-not-in-export/);
    assert.equal(await page.evaluate(text=>parseHistoryImportPayload(text).length,raw),0,'Generic history import cannot revive a recovery pack without tombstones');
    const desktop = await browser.newContext({viewport:{width:390,height:844}});
    await desktop.route('https://**/*',route=>route.abort());
    await desktop.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
    const target = await desktop.newPage();
    await target.goto(origin+'/account');
    await target.evaluate(setup,other);
    await target.evaluate(()=>openSyncReport());
    const picker=target.locator('dialog[open] input[type="file"]');
    const backup={name:'sync-recovery.json',mimeType:'application/json',buffer:Buffer.from(raw)};
    await picker.setInputFiles(backup);
    await target.getByText('恢复包属于不同账号，未合并。',{exact:true}).waitFor();
    await target.keyboard.press('Escape');
    await target.evaluate(setup,owner);
    await target.evaluate(()=>{
      const records=['kept on desktop','deleted phrase'].map((query,i)=>({id:50+i,query,createdAt:'2026-11-02T00:00:00.000Z',result:{headword:{title:query}}}));
      setHistory(records);
      setSettings({...getSettings(),lookupRememberSources:false});
    });
    await target.evaluate(()=>openSyncReport());
    await picker.setInputFiles({...backup,buffer:Buffer.from(JSON.stringify({...pack,records:{...pack.records,history:[]}}))});
    await target.getByText('恢复包内容校验失败，未合并。',{exact:true}).waitFor();
    await picker.setInputFiles(backup);
    const confirm=target.locator('dialog.draft-confirm[open]');
    await confirm.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await target.evaluate(()=>getHistory().length),2,'Cancel leaves the destination untouched');
    await picker.setInputFiles(backup);
    await confirm.getByRole('button',{name:'确认合并',exact:true}).waitFor();
    if(process.env.QA_SYNC_EVIDENCE)await target.screenshot({path:process.env.QA_SYNC_EVIDENCE});
    await confirm.getByRole('button',{name:'确认合并',exact:true}).click();
    await target.getByText('已合并恢复包：新增 2 条，按删除标记移除 1 条。',{exact:true}).waitFor();
    assert.deepEqual(await target.evaluate(()=>getHistory().map(row=>row.query).sort()),['cloud phrase','kept on desktop','local phrase']);
    assert.equal(await target.evaluate(()=>getHistoryTombstones().length),1);
    await target.reload();
    await target.waitForFunction(()=>getHistory().length===3);
    await desktop.close();
    await assert.rejects(page.evaluate(async () => {
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value){if(this.name==='records')throw new DOMException('Synthetic IDB full','QuotaExceededError');return put.call(this,value)};
      try {await SyncRecovery.stage(cloudUser.id,{history:'[{"query":"extra"}]',tombstones:'[]'},syncRecoveryIsCurrent)}
      finally {IDBObjectStore.prototype.put=put}
    }),/Synthetic IDB full/);
    assert.equal(await page.evaluate(async () => (await SyncRecovery.list(cloudUser.id,syncRecoveryIsCurrent)).length),1);
    console.log('PASS sync quota: no upload on failure, durable checkpoint, cross-device export and explicit merge, account and checksum validation, preserved deletions, no settings secrets, IndexedDB rollback.');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error=>{console.error(error); process.exitCode=1});
