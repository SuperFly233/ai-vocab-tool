const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const server=require('./browser-test-server.cjs').createServer();
(async()=>{
  let browser;
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({headless:true,...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})});
    for(const width of [390,1440]){
      const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();
      await page.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
      await page.route('https://**/*',route=>route.abort());
      await page.goto(`http://127.0.0.1:${server.address().port}/history`);
      await page.waitForFunction(()=>typeof replaceLocalWithItems==='function');
      const result=await page.evaluate(()=>{
        const rows=Array.from({length:300},(_,id)=>{
          const result={headword:{title:`Synthetic ${id}`,coreMeaning:'meaning'},summary:'x'.repeat(10000)};
          return {id:id+1,query:`Synthetic ${id}`,createdAt:'2026-10-23T00:00:00Z',result,rolls:[{id:`roll-${id}`,createdAt:'2026-10-23T00:00:00Z',result}],note:'preserved',scenes:[]};
        });
        localStorage.setItem(STORAGE_KEYS.history,JSON.stringify(rows.slice(0,150)));
        let oldQuota=false;
        try{localStorage.setItem(STORAGE_KEYS.history,JSON.stringify(rows))}catch(error){oldQuota=StorageState.isQuotaError(error)}
        replaceLocalWithItems({[CLOUD_KEYS.history]:JSON.stringify(rows),[CLOUD_KEYS.historyTombstones]:'[]'});
        const restored=getHistory();
        const raw=localStorage.getItem(STORAGE_KEYS.history);
        const error=new DOMException('The quota has been exceeded','QuotaExceededError');
        error.storageCommit={rollbackOk:true};
        return {oldQuota,count:restored.length,allIntact:restored.every(row=>row.result.summary.length===10000&&row.rolls[0].result.summary.length===10000&&row.note==='preserved'),rawSize:raw.length,fullSize:JSON.stringify(rows).length,message:cloudErrorMessage(error)};
      });
      assert.ok(result.oldQuota,'Original duplicate payload reproduces real browser quota error');
      assert.equal(result.count,300);assert.ok(result.allIntact);
      assert.ok(result.rawSize<result.fullSize*.55);
      assert.ok(result.message.includes('浏览器本地空间已满')&&!result.message.includes('The quota'));
      await page.reload();await page.waitForFunction(()=>typeof getHistory==='function');
      assert.equal(await page.evaluate(()=>getHistory().length),300);
      assert.equal(await page.evaluate(()=>getHistory().every(row=>row.result.summary.length===10000)),true);
      if(width===390){
        const quota=await page.evaluate(async()=>{
          await appReady;
          await cloudInitPromise;
          const local=getHistory();
          const remote=local.map(row=>({
            ...row,id:row.id+1000,query:'Remote '+row.query,
            result:{...row.result,headword:{...row.result.headword,title:'Remote '+row.query}},
            rolls:[],
          }));
          const scene=id=>({id,groupId:id,title:id,quote:'This entry is preserved.',createdAt:'2026-11-22T00:00:00Z'});
          writeSettings({...getSettings(),sceneLibrary:[scene('tablet-scene')]});
          const cloudRows=[
            {key:CLOUD_KEYS.history,value:{raw:JSON.stringify(remote)},updated_at:'2026-11-22T00:00:00Z'},
            {key:CLOUD_KEYS.settings,value:{raw:JSON.stringify({...getSettings(),sceneLibrary:[scene('phone-scene')]})},updated_at:'2026-11-22T00:00:00Z'},
          ];
          let uploads=0,uploaded;
          cloudUser={id:'quota-fixture'};
          cloudClient={from:()=>({
            select:()=>({eq:()=>({in:async()=>({data:cloudRows})})}),
          }),rpc:async(_name,{changes})=>{
              const rows=Object.entries(changes).map(([key,raw])=>({key,value:{raw}}));
              uploads++;uploaded=rows;
              const receipt=[];
              for(const row of rows){
                const i=cloudRows.findIndex(old=>old.key===row.key);
                const next={...row,updated_at:'2026-11-29T00:00:00Z'};
                if(i<0)cloudRows.push(next);else cloudRows[i]=next;
                receipt.push({key:row.key,updated_at:next.updated_at});
              }
              return {data:receipt};
            },
          };
          markCloudDirty(CLOUD_KEYS.history);
          const before=localStorage.getItem(STORAGE_KEYS.history);
          const codec=window.fflate;
          window.fflate=null;
          await bootstrapCloudSync('merge',true);
          await syncAllToCloud(true);
          await bootstrapCloudSync('merge',false,{probe:true});
          const failed={
            uploads,historyUnchanged:before===localStorage.getItem(STORAGE_KEYS.history),
            blocked:cloudLocalMergePending,dirty:cloudDirtyState.has(CLOUD_KEYS.history),
            ignoredVersion:cloudRemoteVersions===null,message:els.settingsSyncStatus.textContent,
          };
          window.fflate=codec;
          await bootstrapCloudSync('merge',true);
          const merged=getHistory();
          const uploadedHistory=uploaded?.find(row=>row.key===CLOUD_KEYS.history)?.value?.raw;
          return {failed,uploads,total:merged.length,cloudTotal:JSON.parse(uploadedHistory||'[]').length,scenes:getSettings().sceneLibrary.map(row=>row.id).sort(),report:lastManualSync,compressed:localStorage.getItem(STORAGE_KEYS.history).startsWith('lexi-zlib-v1:'),
            intact:merged.every(item=>item.note==='preserved'&&item.result.summary.length===10000),dirty:cloudDirtyState.has(CLOUD_KEYS.history)};
        });
        assert.equal(quota.failed.uploads,0,'failed local merge cannot upload the stale snapshot');
        assert.ok(quota.failed.historyUnchanged&&quota.failed.blocked&&quota.failed.dirty&&quota.failed.ignoredVersion);
        assert.match(quota.failed.message,/浏览器本地空间已满/,'focus retry cannot report a successful sync');
        assert.equal(quota.uploads,1);
        assert.equal(quota.total,600);
        assert.equal(quota.cloudTotal,600,'cloud continues to receive interoperable JSON');
        assert.deepEqual(quota.scenes,['phone-scene','tablet-scene']);
        assert.equal(quota.report.before.history,300);
        assert.equal(quota.report.cloudBefore.history,300);
        assert.equal(quota.report.cloudAfter.history,600);
        assert.equal(quota.report.state,'完成');
        assert.equal(quota.report.phase,'云端读回');
        await page.evaluate(()=>openSyncReport());
        await page.getByRole('button',{name:'刷新诊断显示'}).click();
        const diagnostic=JSON.parse(await page.locator('dialog[open] pre').textContent());
        assert.match(diagnostic.account,/^[a-f0-9]{12}$/);
        assert.equal(diagnostic.lastSync.owner,undefined);
        assert.equal(diagnostic.lastSync.cloudAfter.history,600);
        await page.keyboard.press('Escape');
        assert.ok(quota.compressed&&quota.intact&&!quota.dirty);
        await page.reload();
        await page.waitForFunction(()=>getHistory().length===600);
        assert.deepEqual(await page.evaluate(()=>getSettings().sceneLibrary.map(row=>row.id).sort()),['phone-scene','tablet-scene']);
        const mismatch=await page.evaluate(async()=>{
          await cloudInitPromise;
          const version='2026-11-29T00:00:00Z';
          const old={key:CLOUD_KEYS.history,value:{raw:'[]'},updated_at:version};
          let reads=0,writes=0;
          cloudUser={id:'quota-fixture'};
          cloudClient={from:()=>({
            select:()=>({eq:()=>({in:async()=>{reads++;return {data:[old]}}})}),
          }),rpc:async(_name,{changes})=>{writes++;return {data:Object.keys(changes).map(key=>({key,updated_at:version}))}}};
          // The account menu must pull even with no in-memory dirty keys after refresh.
          const idle=!cloudDirtyState.size();
          document.querySelector('.account-menu-row[onclick*="bootstrapCloudSync"]').click();
          while(cloudSyncBusy)await new Promise(resolve=>setTimeout(resolve,10));
          return {idle,reads,writes,report:lastManualSync,local:getHistory().length};
        });
        assert.ok(mismatch.idle);
        assert.equal(mismatch.reads,2);
        assert.equal(mismatch.writes,1);
        assert.equal(mismatch.report.reason,'READBACK_MISMATCH');
        assert.equal(mismatch.local,600);
        console.log('PASS quota recovery: 600 local and remote entries saved losslessly, uploaded once, and readable after reload');
      }
      fs.mkdirSync(path.join(__dirname,'../tmp/quota-qa'),{recursive:true});
      await page.screenshot({path:path.join(__dirname,`../tmp/quota-qa/history-${width}.png`)});
      console.log(`PASS ${width}: real quota reproduced, merged 300 entries losslessly, ${Math.round(100*(1-result.rawSize/result.fullSize))}% smaller, reload intact`);
      await context.close();
    }
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
