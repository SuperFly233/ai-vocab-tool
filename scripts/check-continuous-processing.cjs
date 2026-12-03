const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const server=require('./browser-test-server.cjs').createServer();
const profile={id:'vision',name:'Fixture vision',apiUrl:'https://vision.example.com/v1/chat/completions',apiKey:'synthetic',model:'fixture'};

(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  const base=process.env.QA_ORIGIN||`http://127.0.0.1:${server.address().port}`;
  const context=await browser.newContext({viewport:{width:Number(process.env.QA_WIDTH)||(process.env.QA_MASS?1024:390),height:850},colorScheme:process.env.QA_THEME||'light'});
  await context.addInitScript(()=>{
   localStorage.setItem('ai_vocab_tool_offline_mode','1');
   window.codes={};
   const fill=CanvasRenderingContext2D.prototype.fillText,toURL=HTMLCanvasElement.prototype.toDataURL;
   CanvasRenderingContext2D.prototype.fillText=function(s,...args){if(/^\d{6}$/.test(s))this.canvas.probe=s;return fill.call(this,s,...args)};
   HTMLCanvasElement.prototype.toDataURL=function(...args){const url=toURL.apply(this,args);if(this.probe)codes[url]=this.probe;return url};
  });
  const page=await context.newPage();
  await page.clock.install();
  const requests=[];
  let lookups=0;
  await page.route('**/api/analyze',r=>{lookups++;return r.abort()});
  await page.route(profile.apiUrl,async route=>{
   const payload=route.request().postDataJSON().messages[0].content;
   const probe=payload[0].text.startsWith('Read only');
   requests.push({kind:probe?'probe':'vision',time:await page.evaluate(()=>Date.now())});
   if(probe)return route.fulfill({json:{choices:[{message:{content:await page.evaluate(url=>codes[url],payload[1].image_url.url)}}]}});
   if(requests.filter(r=>r.kind==='vision').length===1)return;
   const result={title:'Recovered image',quote:'This is the next sentence.',translation:'这是下一句。',complete:true,learningTargets:[{phrase:'next sentence',meaning:'下一句'}],sourceTitle:'Guess only',sourceBasis:'visual'};
   const ambiguous={title:'Ambiguous',quote:'The tide is turning.',complete:true,translation:'潮汐在变。'};
   return route.fulfill({json:{choices:[{message:{content:JSON.stringify({dialogues:[result,ambiguous,{...ambiguous,translation:'情况要变了。'}]})}}]}});
  });
  await page.goto(base+'/processing');
  await page.evaluate(async profile=>{
   await appReady;await cloudInitPromise;await SceneAITasks.ready;
   setSettings({...getSettings(),apiProfiles:[profile],activeApiProfileId:profile.id});
   for(let i=0;i<20;i++){
    const quote='A prior complete line '+i,scene=SceneData.normalizeScene({id:'existing-'+i,groupId:'existing-'+i,title:quote,quote});
    const job=await SceneAITasks.create(profile,scene,{autoApply:false});
    await SceneAITasks.update('local',job.id,{state:'check',createdAt:new Date(2026,0,i+1).toISOString(),result:{title:quote,quote,translation:'既有内容',generatedAt:'2026-01-01T00:00:00Z'}});
   }
   const c=document.createElement('canvas');c.width=c.height=20;
   const blob=await new Promise(resolve=>c.toBlob(resolve));
   const make=(name,path)=>{
    const file=new File([blob],name,{type:'image/png',lastModified:Date.UTC(2025,2,7)});
    Object.defineProperty(file,'webkitRelativePath',{value:path});return file;
   };
   await ProcessingPage.receive([make('one.png','Course/Unit 1/one.png'),make('two.png','Course/Unit 2/two.png'),make('duplicate.png','Course/Unit 2/duplicate.png')]);
  },profile);
  const getRows=()=>page.evaluate(()=>ProcessingPage.read());
  const imported=(await getRows()).rows;
  assert.equal(imported.length,2,'identical bytes can be reused in separate source folders');
  assert.equal(imported[0].scene.media[0].id,imported[1].scene.media[0].id);
  assert.equal(imported[0].provenance.modifiedAt,'2025-03-07T00:00:00.000Z');
  assert.equal(imported[0].provenance.capturedAt,'');
  assert.equal(requests.length,0,'intake sends no model requests');
  await page.locator('[data-processing-tab="ready"]').click();
  await page.locator('[data-processing-auto-query]').check();
  await page.getByRole('button',{name:'连续处理',exact:true}).click();
  await page.locator('[data-ai-profile]').selectOption('vision',{force:true});
  await page.locator('[data-ai-confirm]').click();
  await page.getByRole('button',{name:'开始连续处理',exact:true}).waitFor();
  assert.match(await page.locator('#confirm-message').textContent(),/22 条素材 · 2 组.*最多 2 次.*最多 1 次.*最多 20 次/);
  await page.getByRole('button',{name:'开始连续处理',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-progress-label]').textContent.includes('20/22 张 · 第 2/2 组'));
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('等待下一次模型请求'));
  assert.deepEqual(requests.map(r=>r.kind),['probe'],'existing results require no AI calls');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(process.env.QA_SCREENSHOT)await page.screenshot({path:process.env.QA_SCREENSHOT});
  const inFlight=page.waitForRequest(request=>request.url()===profile.apiUrl);
  await page.clock.fastForward(31000);
  await inFlight;
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('正在请求模型'));
  const snapshot=await getRows();
  assert.equal(snapshot.runs.at(-1).inFlight.kind,'vision');
  assert.equal(snapshot.runs.at(-1).visionUsed,1);
  const unknownId=snapshot.runs.at(-1).inFlight.row;
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('等待继续'));
  assert.deepEqual(requests.map(r=>r.kind),['probe','vision']);
  await page.getByRole('button',{name:'继续批次',exact:true}).click();
  await page.getByRole('button',{name:'继续处理',exact:true}).waitFor();
  assert.match(await page.locator('#confirm-message').textContent(),/可能已经计费/);
  await page.getByRole('button',{name:'继续处理',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('等待下一次模型请求'));
  await page.clock.fastForward(31000);
  await page.waitForFunction(()=>document.querySelector('[data-progress-detail]').textContent.includes('本批结束'));
  const finished=await getRows(),plan=finished.runs.at(-1);
  assert.equal(finished.rows.find(row=>row.id===unknownId).uncertainRequest,true);
  assert.deepEqual(requests.map(r=>r.kind),['probe','vision','vision'],'no ambiguous replay or duplicate verification');
  assert.ok(requests.slice(1).every((request,i)=>request.time-requests[i].time>=29800));
  assert.deepEqual(plan.progress,{handled:22,collected:21,attention:1});
  assert.equal(plan.visionUsed,2);
  assert.equal(finished.rows.find(row=>row.jobId&&row.error?.includes('歧义句子')).outputs.length,1,'conflicting translations are not collected silently');
  assert.equal(lookups,0,'model or folder guesses are not independent source evidence');
  assert.equal(plan.autoQuery,true,'test actually authorized the separate lookup budget');
  await page.getByRole('button',{name:'本批操作',exact:true}).click();
  await page.getByRole('menuitem',{name:'学习本批',exact:true}).click();
  const phrase=page.getByRole('checkbox',{name:/^next sentence\s/});
  await phrase.waitFor();
  assert.equal(await phrase.count(),1,'phrase remains distinct from the full sentence');
  assert.equal(await phrase.isChecked(),false,'study enrollment is never automatic');
  await phrase.check();
  await page.getByRole('button',{name:'加入记忆',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-study-status]').textContent.includes('已加入 1 个目标'));
  assert.equal((await page.evaluate(()=>StudyLedger.read())).states.length,1);
  if(process.env.QA_MASS){
   await page.locator('[data-study-processing]').click();
   const folder=await fs.mkdtemp(path.resolve('tmp','continuous-fixtures-'));
   const images=await page.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=c.height=20;
    const ctx=c.getContext('2d'),images=[];
    for(let i=1;i<=101;i++){ctx.fillStyle='rgb('+i+',10,20)';ctx.fillRect(0,0,20,20);images.push(c.toDataURL().split(',')[1])}
    return images;
   });
   await Promise.all(images.map((bytes,i)=>fs.writeFile(path.join(folder,'sample-'+i+'.png'),Buffer.from(bytes,'base64'))));
   const chooser=page.waitForEvent('filechooser');
   await page.getByRole('button',{name:'导入文件夹',exact:true}).click();
   await (await chooser).setFiles(folder);
   await page.waitForFunction(()=>document.querySelector('[data-processing-status]').textContent.includes('已保存 101 张'));
   assert.equal((await getRows()).rows.filter(row=>row.state==='ready').length,101);
   assert.equal(requests.length,3,'directory import does not send any requests');
   await page.getByRole('button',{name:'连续处理',exact:true}).click();
   await page.getByRole('button',{name:'开始连续处理',exact:true}).waitFor();
   const message=await page.locator('#confirm-message').textContent();
   assert.match(message,/100 条素材 · 5 组.*超出 100 条的素材继续留在列表/);
   await page.locator('#confirm-cancel').click();
   assert.equal(requests.length,3,'cancelling budget confirmation sends no requests');
   const before=(await getRows()).rows.length;
   const attempts=await page.evaluate(async payload=>{
    const put=SceneData.putFile;let count=0;
    SceneData.putFile=async()=>{count++;throw new DOMException('Synthetic quota exceeded','QuotaExceededError')};
    try{
     const files=payload.map((bytes,index)=>new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],`quota-${index}.png`,{type:'image/png'}));
     await ProcessingPage.receive(files);return count;
    }finally{SceneData.putFile=put}
   },images.slice(0,3));
   assert.equal(attempts,1,'quota failure stops the import rather than issuing more writes');
   assert.equal((await getRows()).rows.length,before,'quota failure preserves existing processing records');
   assert.match(await page.locator('[data-processing-status]').textContent(),/2 张尚未导入/);
  }
  await context.close();
  console.log('Continuous intake: mixed history/folder, duplicate bytes by context, group boundary, unknown receipt, resume, budgets, source evidence and study link passed.');
 }finally{await browser?.close();server.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
