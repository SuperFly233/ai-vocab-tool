const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const site='https://ai-vocab-tool.pages.dev';
const gateway=site+'/api/hybgzs-connection/v1/chat/completions';
const model='claude-sonnet-5-5';

(async()=>{
 assert.ok(process.env.LEXI_QA_PAIRING,'Missing ephemeral gateway pairing');
 const dist=path.resolve('dist'),statuses=[];
 let sent=0;
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{
  const page=await browser.newPage({viewport:{width:390,height:850}});
  await page.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.href===gateway&&route.request().method()==='POST'){
    if(++sent>2)return route.abort();
    try{
     const result=await route.fetch({maxRedirects:0,maxRetries:0,timeout:90000});
     statuses.push(result.status());return route.fulfill({response:result});
    }catch{statuses.push('transport-error');return route.abort()}
   }
   if(url.origin!==site||url.pathname.startsWith('/api/'))return route.abort();
   const file=path.resolve(dist,url.pathname==='/processing'||url.pathname==='/study'?'index.html':'.'+url.pathname);
   if(!file.startsWith(dist+path.sep))return route.abort();
   try{await fs.stat(file);return route.fulfill({path:file})}catch{return route.abort()}
  });
  await page.goto(site+'/processing');
  await page.evaluate(async profile=>{
   await appReady;await cloudInitPromise;await SceneAITasks.ready;
   setSettings({...getSettings(),apiProfiles:[profile],activeApiProfileId:profile.id});
  },{id:'real-vision',name:'Black and White isolated fixture',apiUrl:gateway,apiKey:process.env.LEXI_QA_PAIRING,model});
  const png=await page.evaluate(()=>{
   const canvas=document.createElement('canvas');canvas.width=850;canvas.height=220;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,850,220);ctx.fillStyle='#111';
   ctx.font='36px Arial';ctx.fillText('We check the tide before we sail.',42,100);
   ctx.font='30px sans-serif';ctx.fillText('我们出航前会查看潮汐。',42,160);
   return canvas.toDataURL().split(',')[1];
  });
  await page.locator('[data-processing-files]').setInputFiles({name:'synthetic-tide.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.waitForFunction(()=>document.querySelector('[data-processing-status]').textContent.includes('已保存 1 张'));
  await page.getByRole('button',{name:'连续处理',exact:true}).click();
  await page.locator('[data-ai-profile]').selectOption('real-vision',{force:true});
  await page.locator('[data-ai-confirm]').click();
  await page.getByRole('button',{name:'开始连续处理',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.match(/本批结束|已暂停/),null,{timeout:190000});
  const outcome=await page.evaluate(()=>{
   const groups=SceneUI.sceneGroups(),scene=groups.map(row=>row.scene).find(row=>row.quote.includes('We check the tide before we sail.'));
   return {saved:!!scene,translation:!!scene?.translation?.includes('潮'),id:scene?.groupId||''};
  });
  console.log('Real gateway status:',JSON.stringify(statuses));
  assert.deepEqual(statuses,[200,200],'Gateway or primary vision validation failed; no retry attempted');
  assert.ok(outcome.saved&&outcome.translation,'Synthetic source and translation must be recognized and saved');
  await page.getByRole('button',{name:'去学习',exact:true}).click();
  await page.getByRole('button',{name:'选择内容',exact:true}).click();
  assert.ok(await page.getByRole('checkbox',{name:/We check the tide before we sail/i}).count()>0);
  console.log('Real synthetic acceptance: official gateway probe and OCR, isolated scene save and visible learning selection passed.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error.message);process.exitCode=1});
