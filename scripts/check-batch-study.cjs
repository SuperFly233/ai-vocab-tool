const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright'),server=require('./browser-test-server.cjs').createServer();
const sentence=(quote,phrase,meaning)=>({title:'公开工作',quote,translation:'我们公开地工作。',translationOrigin:'machine',complete:true,speaker:'Guide',sourceTitle:'合成作品',chapter:'第一章',sourceBasis:'visual',sourceCandidates:[],sourceEvidence:[],warnings:[],exampleHighlights:[phrase],translationHighlights:[],learningTargets:[{phrase,meaning,kind:'phrase'}]});
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});fs.mkdirSync('tmp/batch-study047',{recursive:true});
 for(const width of process.env.QA_WIDTH?[+process.env.QA_WIDTH]:[320,390,768,1024,1440])for(const theme of process.env.QA_THEME?[process.env.QA_THEME]:['light','dark']){
  const context=await browser.newContext({viewport:{width,height:950}}),page=await context.newPage(),errors=[];const requestTimes=[];let analyses=0,lookups=0,probes=0;page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(theme=>{localStorage.setItem('ai_vocab_tool_offline_mode','1');localStorage.setItem('ai_vocab_tool_theme',theme);localStorage.setItem('lexi-learning-help-v1:offline',JSON.stringify({version:1,welcome:'never',tours:{}}));const fill=CanvasRenderingContext2D.prototype.fillText,toURL=HTMLCanvasElement.prototype.toDataURL;window.qaCodes={};CanvasRenderingContext2D.prototype.fillText=function(text,...a){if(/^\d{6}$/.test(text))this.canvas.qaCode=text;return fill.call(this,text,...a)};HTMLCanvasElement.prototype.toDataURL=function(...a){const url=toURL.apply(this,a);if(this.qaCode)window.qaCodes[url]=this.qaCode;return url}},theme);
  await page.route('https://vision.example.com/v1/chat/completions',async route=>{requestTimes.push(Date.now());const body=route.request().postDataJSON(),content=body.messages[0].content,probe=content[0].text.startsWith('Read only');if(probe){probes++;return route.fulfill({json:{choices:[{message:{content:await page.evaluate(url=>window.qaCodes[url],content[1].image_url.url)}}]}})}analyses++;await new Promise(r=>setTimeout(r,180));return route.fulfill({json:{choices:[{message:{content:JSON.stringify({dialogues:[sentence('We work in the open.','in the open','公开地'),sentence('We meet at noon.','at noon','中午')]})}}]}})});
  await page.route('**/api/analyze',async route=>{requestTimes.push(Date.now());lookups++;const p=route.request().postDataJSON();return route.fulfill({json:{meta:{query:p.query,language:'en',direction:'en-zh'},headword:{title:p.query,coreMeaning:'合成完整释义'},senses:[],collocations:[],register:{},confusions:[]}})});
  await page.goto((process.env.QA_ORIGIN||`http://127.0.0.1:${server.address().port}`)+'/processing');await page.evaluate(async()=>{await appReady;await cloudInitPromise;await SceneAITasks.ready;setSettings({...getSettings(),apiProfiles:[{id:'vision',name:'合成识图',apiUrl:'https://vision.example.com/v1/chat/completions',apiKey:'synthetic-only',model:'fixture-vision'},{id:'lookup',name:'合成查词',apiUrl:'https://lookup.example.com/v1/chat/completions',apiKey:'synthetic-only',model:'fixture-lookup'}],activeApiProfileId:'lookup'});});
  await page.locator('[data-processing-import]').waitFor();assert.equal(await page.locator('[data-scene-ai-pool]').count(),1,'one global processing entry');
  const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=400;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,800,400);x.fillStyle='#111';x.font='28px sans-serif';x.fillText('We work in the open.',25,120);return c.toDataURL().split(',')[1]});
  const file={name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')};await page.locator('[data-processing-files]').setInputFiles([file,{...file,name:'same-original.png'}]);await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('同批重复 1'));assert.equal(analyses,0,'import alone has no model cost');assert.equal(await page.locator('[data-processing-row]').count(),1);
  await page.locator('[data-processing-auto-query]').check();await page.locator('[data-processing-start]').click();await page.locator('[data-ai-profile]').selectOption('vision',{force:true});await page.locator('[data-ai-confirm]').click();await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('本批处理结束'));
  await page.waitForFunction(()=>getHistory().length===2);assert.equal(analyses,1);assert.equal(probes,1);assert.equal(lookups,2);assert.equal(requestTimes.length,4);assert.ok(requestTimes.slice(1).every((time,i)=>time-requestTimes[i]>=7750),'probe, analysis and lookups are paced');assert.equal(await page.evaluate(()=>SceneUI.sceneGroups().length),2,'all complete utterances collected');assert.ok((await page.locator('[data-processing-row]').textContent()).includes('2 个场景'));
  await page.screenshot({path:`tmp/batch-study047/processing-${width}-${theme}.png`});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('#nav-study').click();await page.locator('[data-study-choose]').click();assert.equal(await page.locator('[data-study-target]:checked').count(),0,'explicit enrollment');await page.locator('[data-study-target]').first().check();await page.locator('[data-study-enroll]').click();await page.locator('[data-study-start]').click();await page.locator('[data-study-reveal]').waitFor();assert.equal(await page.locator('[data-study-answer]').textContent(),'显示答案','no translation or meaning on front');
  await page.screenshot({path:`tmp/batch-study047/front-${width}-${theme}.png`});await page.locator('[data-study-reveal]').click();assert.equal(await page.locator('[data-study-rating]').count(),4);await page.screenshot({path:`tmp/batch-study047/answer-${width}-${theme}.png`});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('[data-study-rating="3"]').dblclick();await page.waitForSelector('[data-study-last-undo]');assert.equal(await page.evaluate(async()=>(await StudyLedger.read()).events.filter(e=>!e.undone).length),1,'doubleclick only one rating');await page.locator('[data-study-last-undo]').click();await page.locator('[data-study-reveal]').waitFor();assert.equal(await page.evaluate(async()=>(await StudyLedger.read()).states[0].card.reps),0);await page.locator('[data-study-reveal]').click();await page.locator('[data-study-rating="4"]').click();await page.waitForSelector('[data-study-last-undo]');
  await page.reload();await page.locator('[data-study-start]').waitFor();assert.equal(await page.evaluate(async()=>(await StudyLedger.read()).states[0].card.reps),1);assert.equal(await page.evaluate(async()=>(await StudyLedger.read()).events.length),2);assert.equal(analyses,1,'refresh does not generate');
  await page.locator('[data-study-tab="records"]').click();await page.screenshot({path:`tmp/batch-study047/records-${width}-${theme}.png`});assert.equal(await page.locator('.study-records li').count(),1,'undone event excluded from completion');
  await page.locator('[data-study-tab="select"]').click();await page.locator('[data-study-target][data-study-enrolled="true"]').check();await page.locator('[data-study-review-selected]').click();await page.locator('[data-study-reveal]').waitFor();await page.locator('[data-study-skip]').click();assert.equal(await page.evaluate(async()=>(await StudyLedger.read()).events.filter(e=>!e.undone).length),1,'selected review can browse ahead without scoring on skip');
  await page.locator('[data-study-processing]').click();await page.locator('[data-processing-row]').waitFor();assert.equal(analyses,1);assert.equal(lookups,2);
  if(width===390&&theme==='dark'){
   await page.evaluate(async()=>{const account=cloudUser?.id||'local',scene=SceneData.normalizeScene({id:'legacy-fixture',groupId:'legacy-fixture',title:'过往结果',quote:'Saved legacy context.',createdAt:new Date().toISOString()}),profile=getSettings().apiProfiles.find(p=>p.id==='vision'),job=await SceneAITasks.create(profile,scene,{autoApply:false});await SceneAITasks.update(account,job.id,{state:'check',result:{title:'过往结果',quote:'Saved legacy context.',translation:'过去的语境。',learningTargets:[{id:'old-target',phrase:'legacy',meaning:'过去保留的',kind:'phrase'}],model:'fixture',generatedAt:new Date().toISOString()}})});
   await page.locator('[data-processing-tab="records"]').click();await page.locator('[data-processing-select]').check();await page.locator('[data-processing-start]').click();await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('已加入并选中'));await page.locator('[data-processing-select]').first().check();await page.locator('[data-processing-start]').click();await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('本批处理结束'));assert.equal(analyses,1,'old successful results reused with no model');
   const oldJobId=await page.evaluate(async()=>{
    const scene={...(await ProcessingPage.read()).rows.find(row=>row.name==='synthetic.png').scene,id:'old-connection',groupId:'old-connection',title:'旧配置待处理'};
    const profile={id:'retired',model:'old-model',apiUrl:'https://retired.example.com/v1/chat/completions',apiKey:'synthetic-retired'};
    const job=await SceneAITasks.create(profile,scene,{capture:true,useImage:true,autoApply:false});
    await SceneAITasks.update('local',job.id,{state:'error',error:'Old connection failed'});
    const pool=await SceneData.getDraft('scene-ai-task-pool:local');
    pool.jobs.push(...Array.from({length:117},(_,index)=>({...job,id:'old-'+index,state:'error',scene:{...scene,title:'积压 '+index,media:[]}})));
    await SceneData.putDraft('scene-ai-task-pool:local',pool);
    return job.id;
   });
   await page.locator('[data-processing-tab="records"]').click();
   assert.equal(await page.locator('[data-processing-row]').count(),100);
   await page.getByRole('button',{name:'显示全部 118 条记录',exact:true}).click();
   await page.waitForFunction(()=>document.querySelectorAll('[data-processing-row]').length===118);
   await page.getByRole('checkbox',{name:'选择 旧配置待处理',exact:true}).check();
   await page.locator('[data-processing-start]').click();
   const oldRow=page.locator('[data-processing-row]').filter({hasText:'旧配置待处理'});
   await oldRow.locator('[data-processing-select]').check();
   await page.locator('[data-processing-start]').click();
   await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('本批处理结束'));
   assert.equal(analyses,2,'one request on current configuration');
   const retried=await page.evaluate(async id=>(await SceneAITasks.list()).find(job=>job.id===id),oldJobId);
   assert.equal(retried.profileId,'vision');
   assert.equal(retried.model,'fixture-vision');
   assert.equal(retried.result.dialogues.length,2);
   assert.equal(retried.scene.media.length,1,'recovery retains original media');
   const body=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=300;c.height=200;c.getContext('2d').fillRect(0,0,300,200);return c.toDataURL().split(',')[1]});
   await page.route('https://vision.example.com/v1/chat/completions',async route=>{const content=route.request().postDataJSON().messages[0].content;if(content[0].text.startsWith('Read only'))return route.fulfill({json:{choices:[{message:{content:await page.evaluate(url=>qaCodes[url],content[1].image_url.url)}}]}});analyses++;const phrases=Array.from({length:20},(_,i)=>'word'+i),quote=phrases.join(' ');return route.fulfill({json:{choices:[{message:{content:JSON.stringify({dialogues:[{...sentence(quote,'word0','词0'),learningTargets:phrases.map(p=>({phrase:p,meaning:p+'的语境义',kind:'phrase'}))},{...sentence(quote+' again.','word0','再次使用'),learningTargets:phrases.map(p=>({phrase:p,meaning:p+'的语境义',kind:'phrase'}))}]})}}]}})});
   await page.locator('[data-processing-files]').setInputFiles({name:'budget.png',mimeType:'image/png',buffer:Buffer.from(body,'base64')});await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('已保存 1 张原件'));await page.locator('[data-processing-auto-query]').check();await page.locator('[data-processing-start]').click();await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('本批处理结束'),null,{timeout:220000});assert.equal(lookups,22,'twenty-query budget enforced across dialogue scenes '+JSON.stringify(await page.evaluate(()=>ProcessingPage.read())));assert.equal((await page.evaluate(()=>ProcessingPage.read())).runs.at(-1).used,20);
   await page.locator('#nav-study').click();await page.locator('[data-study-tab="select"]').click();await page.locator('[data-study-target][data-study-enrolled=false]').first().check();await page.locator('[data-study-enroll]').click();await page.locator('[data-study-start]').click();await page.locator('[data-study-reveal]').click();const before=await page.evaluate(()=>StudyLedger.read());await page.evaluate(()=>{window.realStore=LearningStore;window.LearningStore={...realStore,atomic:async()=>{throw Error('Synthetic storage failure')}}});await page.locator('[data-study-rating="3"]').click();await page.waitForFunction(()=>document.querySelector('[data-study-status]').textContent.includes('Synthetic storage failure'));assert.deepEqual(await page.evaluate(()=>StudyLedger.read()),before,'failed transaction does not advance');await page.evaluate(()=>window.LearningStore=realStore);
   const change=await page.evaluate(async()=>{const s=(await StudyLedger.read()).states.find(s=>s.card.reps===0),value=StudyPage.candidates().find(v=>StudyLedger.key(v)===StudyLedger.key(s));const changed={...value,scene:{...value.scene,quote:value.scene.quote+' Changed.'}};try{await StudyLedger.rate(s,3,changed);return false}catch{return true}});assert.equal(change,true,'content fingerprint protects review');
   await page.evaluate(()=>{cloudUser={id:'other-account'};document.dispatchEvent(new Event('lexi-auth-context'))});await page.waitForFunction(()=>document.querySelector('[data-study-stats]')?.textContent.includes('新内容 0'));assert.equal((await page.evaluate(()=>StudyLedger.read())).states.length,0,'account-isolated study');
  }
  if(process.env.QA_HEIC_PATH){
   await page.goto((process.env.QA_ORIGIN||`http://127.0.0.1:${server.address().port}` )+'/processing');
   await page.locator('[data-processing-files]').waitFor({state:'attached'});
   const heic=fs.readFileSync(process.env.QA_HEIC_PATH);
   const original=await page.evaluate(async bytes=>{
    const file=new File([Uint8Array.from(bytes)],'ipad-test.heic',{type:'',lastModified:1733011200000});
    const transfer={files:[],types:['Files'],items:[{kind:'file',getAsFile:()=>file}]};
    const event=new Event('drop',{bubbles:true,cancelable:true});
    Object.defineProperty(event,'dataTransfer',{value:transfer});
    document.querySelector('[data-processing-list]').dispatchEvent(event);
    return SceneData.detectMime(Uint8Array.from(bytes.slice(0,4096)));
   },[...heic]);
   assert.equal(original,'image/heic');
   await page.waitForFunction(()=>document.querySelector('[data-processing-status]')?.textContent.includes('1 张已转换为 JPEG'));
   const imported=await page.evaluate(async()=>{
    const row=(await ProcessingPage.read()).rows.find(item=>item.name==='ipad-test.heic');
    const ref=row?.scene.media[0],record=ref&&await SceneData.getFile(ref.id);
    return {ref,bytes:record&&Array.from(new Uint8Array(await record.blob.slice(0,3).arrayBuffer()))};
   });
   assert.equal(imported.ref.name,'ipad-test.jpg');
   assert.equal(imported.ref.mime,'image/jpeg');
   assert.equal(imported.ref.modifiedAt,new Date(1733011200000).toISOString());
   assert.deepEqual(imported.bytes,[255,216,255]);
   const navRows=await page.locator('.nav > .nav-item:visible').evaluateAll(items=>new Set(items.map(item=>Math.round(item.getBoundingClientRect().top))).size);
   assert.equal(navRows,1,'tablet navigation keeps all tabs in one row');
   await page.screenshot({path:`tmp/batch-study047/heic-${width}-${theme}.png`});
   console.log('PASS HEIC drag-in: real HEIC bytes converted to stored JPEG and file date retained');
  }
  assert.deepEqual(errors,[]);await context.close();console.log(`PASS ${width}/${theme}: UI batch originals/dedupe, HTTP fixtures, auto collection/query, explicit independent FSRS, front/back/four grades, doubleclick/Undo/refresh, bounds.`);
 }
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
