const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const server=require('./browser-test-server.cjs').createServer();
const account='11111111-1111-4111-8111-111111111111';

(async()=>{
 const {PGlite}=await import('../tmp/anki-bridge-qa/node_modules/@electric-sql/pglite/dist/index.js');
 const {createMemoryService}=await import('../server/memory-service.js');
 const db=new PGlite();let browser;
 try{
  await db.exec('create role anon;create role authenticated;create role service_role;create schema auth;create table auth.users(id uuid primary key)');
  await db.query('insert into auth.users values($1)',[account]);
  await db.exec(fs.readFileSync('server/memory-repository.sql','utf8'));
  await db.exec(fs.readFileSync('server/memory-import.sql','utf8'));
  const service=createMemoryService(async(owner,action,args)=>(action==='import-local'?
   await db.query('select public.lexi_memory_import($1,$2::jsonb) as value',[owner,JSON.stringify(args)]):
   await db.query('select public.lexi_memory_service($1,$2,$3::jsonb) as value',[owner,action,JSON.stringify(args)])).rows[0].value);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  const origin='http://127.0.0.1:'+server.address().port,remoteWrites=[];
  async function open(theme){
   const context=await browser.newContext({viewport:{width:390,height:844}});
   await context.addInitScript(theme=>{
    localStorage.setItem('ai_vocab_tool_offline_mode','1');
    localStorage.setItem('ai_vocab_tool_theme',theme);
    localStorage.setItem('lexi-learning-help-v1:offline','{"version":1,"welcome":"never","tours":{}}');
   },theme);
   await context.route('https://**/*',route=>route.abort());
   await context.route('**/api/memory',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{enabled:true,importEnabled:true}});
    try{
     const {action,args}=route.request().postDataJSON();
     if(action==='import-local')remoteWrites.push(args.requestId);
     await route.fulfill({json:{data:await service(account,action,args)}});
    }catch(error){await route.fulfill({status:error.code==='40001'?409:400,json:{error:error.message}})}
   });
   const page=await context.newPage();await page.goto(origin+'/study');
   await page.evaluate(async id=>{
    await appReady;await cloudInitPromise;cloudUser={id};cloudAccessToken=async()=>id;
    const scene=SceneData.normalizeScene({id:'fixture-scene',groupId:'fixture-scene',quote:'We follow the trail.',translation:'我们沿着小道走。',title:'沿路行进',learningTargets:[{id:'trail',phrase:'trail',meaning:'小道',kind:'phrase'}]});
    setSettings({...getSettings(),sceneLibrary:[scene]});
    showView('home');showView('study');
   },account);
   return page;
  }
  const source=await open('dark');
  const old=await source.evaluate(async()=>{
   const value=StudyPage.candidates().find(v=>v.targetId==='trail');
   await StudyLedger.enroll([value]);const local=await StudyLedger.read();
   return StudyLedger.rate(local.states[0],3,value);
  });
  const menu=source.getByRole('button',{name:'跨设备复习',exact:true});
  const upload=async()=>{
   await menu.click();
   await source.getByRole('menuitem',{name:'上传本机复习记录',exact:true}).click();
  };
  await upload();
  await source.getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(remoteWrites.length,0);
  await upload();
  await source.getByRole('button',{name:'确认上传',exact:true}).waitFor();
  if(process.env.QA_MEMORY_IMPORT_SCREEN)await source.screenshot({path:process.env.QA_MEMORY_IMPORT_SCREEN});
  await source.getByRole('button',{name:'确认上传',exact:true}).click();
  await source.getByText(/已上传 1 项 · 已有相同记录 0/).waitFor();
  assert.equal(remoteWrites.length,1);
  assert.equal((await source.evaluate(()=>StudyLedger.read())).events.length,1,'Migration leaves the original ledger intact');
  await upload();
  await source.getByText(/没有新增可上传的目标。云端已有 1 项相同/).waitFor();
  assert.equal(remoteWrites.length,1);
  const other=await open('light');
  assert.equal((await other.evaluate(()=>StudyLedger.read())).events.length,0);
  await other.getByRole('button',{name:'跨设备复习',exact:true}).click();
  await other.getByRole('menuitem',{name:'打开跨设备复习',exact:true}).click();
  await other.locator('dialog.memory-workspace[open]').getByText('1 个记忆目标',{exact:true}).waitFor();
  assert.deepEqual((await service(account,'list')).events,[old.event]);
  console.log('Memory import: interface cancel/confirm, same-account PostgreSQL transfer, identical old event read on another browser, no local deletion or duplicate request.');
 }finally{await browser?.close();server.close();await db.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
