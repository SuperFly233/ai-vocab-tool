const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const server=require('./browser-test-server.cjs').createServer();

(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  const page=await browser.newPage({viewport:{width:Number(process.env.QA_WIDTH)||390,height:850}});
  await page.clock.install();
  await page.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
  let lookups=0;
  const times=[];
  await page.route('**/api/analyze',r=>{lookups++;return r.abort()});
  await page.route('https://vision.example.com/v1/chat/completions',async r=>{
   times.push(await page.evaluate(()=>Date.now()));
   if(times.length===1)return r.fulfill({json:{choices:[{message:{content:JSON.stringify({title:'Recovered',quote:'The first pending line.',translation:'第一句待处理内容。'})}}]}});
   return r.fulfill({status:429,json:{error:'limited'}});
  });
  await page.goto((process.env.QA_ORIGIN||`http://127.0.0.1:${server.address().port}`)+'/processing');
  await page.evaluate(async()=>{
   await appReady;await cloudInitPromise;await SceneAITasks.ready;
   const current={id:'current',name:'Current fixture',apiUrl:'https://vision.example.com/v1/chat/completions',apiKey:'synthetic',model:'fixture'};
   const old={...current,id:'old',model:'old-fixture'};
   setSettings({...getSettings(),apiProfiles:[current],activeApiProfileId:'current'});
   for(const [i,title,quote,state] of [
    [1,'Existing result','A previously generated line.','check'],
    [2,'First pending','The first pending line.','error'],
    [3,'Second pending','The second pending line.','interrupted'],
    [4,'Third pending','The third pending line.','error'],
    [5,'Cancelled','Do not run this line.','cancelled']
   ]){
    const scene=SceneData.normalizeScene({id:'fixture-'+i,groupId:'fixture-'+i,title,quote});
    const job=await SceneAITasks.create(old,scene,{autoApply:false});
    await SceneAITasks.update('local',job.id,{state,createdAt:new Date(2026,0,i).toISOString(),...(state==='check'?{result:{title,quote,translation:'已有译文。',generatedAt:'2026-01-01T00:00:00Z'}}:{})});
   }
  });
  const go=async(first)=>{
   await page.locator('[data-processing-tab="repair"]').click();
   await page.locator('[data-processing-auto-query]').check();
   await page.getByRole('button',{name:'处理记录更多操作'}).click();
   await page.getByText('慢速重试旧任务',{exact:true}).click();
   await page.getByRole('button',{name:'开始补处理',exact:true}).waitFor();
   assert.match(await page.locator('#confirm-message').textContent(),first?/处理 4 条/:/处理 2 条/);
   await page.getByRole('button',{name:'开始补处理',exact:true}).click();
  };
  await go(true);
  await page.locator('[data-ai-profile]').selectOption('current',{force:true});
  await page.locator('[data-ai-confirm]').click();
  await page.waitForFunction(()=>document.querySelector('[data-processing-tab="review"] small').textContent==='2');
  await page.locator('[data-processing-tab="repair"]').click();
  const progress=page.locator('[data-processing-progress]');
  await page.waitForFunction(()=>document.querySelector('[data-progress-label]').textContent.includes('已处理 2/4 张'));
  assert.match(await progress.textContent(),/等待下一次模型请求.*已收集 2.*剩余 2/);
  assert.doesNotMatch(await page.locator('[data-processing-model-label]').textContent(),/0\/20/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  if(process.env.QA_SCREENSHOT)await page.screenshot({path:process.env.QA_SCREENSHOT});
  assert.equal(times.length,1,'saved result required no request');
  await page.clock.fastForward(20000);
  assert.equal(times.length,1,'not yet 30 seconds');
  await page.clock.fastForward(10000);
  await page.waitForFunction(()=>document.querySelector('[data-processing-status]').textContent.startsWith('已暂停'));
  assert.equal(times.length,2,'429 stops the next item from starting');
  assert.match(await progress.textContent(),/已处理 3\/4 张.*已暂停.*已收集 2.*需处理 1.*剩余 1/);
  assert.ok(times[1]-times[0]>=30000);
  assert.equal(lookups,0,'slow recovery does not initiate lookups');
  const batch=await page.evaluate(()=>ProcessingPage.read());
  assert.equal(batch.rows.length,4,'explicitly cancelled record stays outside the batch');
  assert.equal(batch.rows.find(r=>r.name==='Third pending').recoveryAttemptedAt,undefined);
  await page.reload();
  await page.evaluate(async()=>{await appReady;await cloudInitPromise;await SceneAITasks.ready});
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('已暂停'));
  assert.equal(times.length,2,'reload does not replay');
  await go(false);
  await page.clock.fastForward(20000);
  assert.equal(times.length,2,'the recovery cooldown survives reload');
  await page.clock.fastForward(10000);
  await page.waitForFunction(()=>document.querySelector('[data-processing-status]').textContent.startsWith('已暂停'));
  assert.equal(times.length,3);
  assert.ok(times[2]-times[1]>=30000);
  console.log('Slow recovery: prior result reused; stopped item excluded; 30-second spacing across reload; 429 pauses the batch; no automatic lookup.');
 }finally{await browser?.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
