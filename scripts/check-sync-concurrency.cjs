const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const {createServer}=require('./browser-test-server.cjs');

const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const prefix='ai_vocab_tool_';
const versionKeys=['history','history_tombstones','settings','theme','layout','logs'].map(key=>prefix+key);
const emptyVersions=Object.fromEntries(versionKeys.map(key=>[key,null]));
const deleted={id:1,query:'removed',createdAt:'2026-11-01T00:00:00.000Z',result:{headword:{title:'removed',coreMeaning:'deleted'}}};
const response=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function main(){
  const {PGlite}=await import('../tmp/anki-bridge-qa/node_modules/@electric-sql/pglite/dist/index.js');
  const db=new PGlite();
  const server=createServer();
  let browser;
  const realFetch=globalThis.fetch;
  try{
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
    `);
    await db.query('insert into auth.users values ($1),($2)',[owner,other]);
    await db.exec(fs.readFileSync('supabase.sql','utf8'));
    await db.exec('grant select, insert, update, delete on public.study_store to authenticated');
    await db.query('insert into public.study_store(user_id,key,value) values ($1,$2,$3::jsonb)',[owner,prefix+'history',JSON.stringify({raw:JSON.stringify([deleted])})]);
    await db.exec(fs.readFileSync('migrations/20261129010000_lexi_sync_compare_and_swap.sql','utf8'));
    const as=(account,fn,role='authenticated')=>db.transaction(async tx=>{
      await tx.exec('set local role '+role);
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[account]);
      return fn(tx);
    });
    const read=account=>as(account,async tx=>(await tx.query(
      'select key,value,updated_at::text as updated_at from public.study_store order by key')).rows);
    const commit=(account,{expected,changes})=>as(account,async tx=>(await tx.query(
      'select key,updated_at::text as updated_at from public.lexi_sync_write($1::jsonb,$2::jsonb)',
      [JSON.stringify(expected),JSON.stringify(changes)])).rows);
    const legacy=account=>as(account,tx=>tx.query(
      'insert into public.study_store(user_id,key,value) values ($1,$2,$3) on conflict (user_id,key) do update set value=excluded.value',
      [account,prefix+'history',{raw:'[]'}]));
    await assert.rejects(legacy(owner),error=>error.code==='PT428');
    await assert.rejects(commit(other,{expected:{...emptyVersions,[prefix+'history']:(await read(owner))[0].updated_at},changes:{}}),error=>error.code==='PT409');
    assert.deepEqual(await read(other),[]);
    await assert.rejects(as('',tx=>tx.query("select public.lexi_sync_write('{}','{}')"),'anon'),error=>error.code==='42501');
    await as(owner,tx=>tx.query("insert into public.study_store(user_id,key,value) values ($1,'study_kanban_fixture','{}')",[owner]));
    await assert.rejects(as(owner,tx=>tx.query('delete from public.study_store where key=$1',[prefix+'history'])),error=>error.code==='PT428');

    const {default:handler}=await import('../api/sync.js');
    let arrivals=0,conflicts=0,active=0,peak=0,release,forceConflict=false;
    const barrier=new Promise(resolve=>{release=resolve});
    globalThis.fetch=async(url,options)=>{
      const path=new URL(url).pathname;
      const account=options.headers.Authorization.slice(7);
      if(path==='/auth/v1/user')return response({id:account});
      if(path==='/rest/v1/rpc/lexi_sync_write'){
        const payload=JSON.parse(options.body);
        active++;peak=Math.max(peak,active);
        try{
          if(++arrivals<=2){
            if(arrivals===2)release();
            const reached=await Promise.race([barrier.then(()=>true),sleep(5000).then(()=>false)]);
            assert.ok(reached,'Both devices must submit the same initial cloud version');
          }
          if(forceConflict)return response({message:'Lexi sync versions changed',code:'PT409'},409);
          return response(await commit(account,payload));
        }catch(error){
          if(error.code==='PT409')conflicts++;
          return response({message:error.message,code:error.code},error.code==='PT409'?409:500);
        }finally{active--}
      }
      if(path==='/rest/v1/study_store'&&options.method==='GET'){
        return response((await read(account)).filter(row=>versionKeys.includes(row.key)));
      }
      if(path==='/rest/v1/study_store'&&options.method==='POST'){
        try{await legacy(account);return response([])}
        catch(error){return response({message:error.message,code:error.code},428)}
      }
      throw Error('Unexpected isolated upstream route '+path);
    };
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
    const origin=process.env.QA_SYNC_ORIGIN||'http://127.0.0.1:'+server.address().port;
    async function device(name,id,remove){
      const context=await browser.newContext();
      await context.addInitScript(()=>localStorage.setItem('ai_vocab_tool_offline_mode','1'));
      await context.route('https://**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await context.route('**/api/**',route=>route.abort());
      await context.route('**/api/sync',async route=>{
        const reply={code:200,status(code){this.code=code;return this},json(body){this.body=body}};
        await handler({method:'POST',headers:route.request().headers(),body:route.request().postDataJSON()},reply);
        await route.fulfill({status:reply.code,json:reply.body});
      });
      const page=await context.newPage();
      await page.goto(origin+'/account');
      await page.evaluate(async({name,id,remove,deleted})=>{
        await appReady;await cloudInitPromise;
        const createdAt='2026-11-22T00:00:00.000Z';
        const entry={id,query:name,createdAt,result:{headword:{title:name,coreMeaning:'context'}}};
        const scene={id:name+'-scene',groupId:name+'-scene',title:name,quote:'Example dialogue.',createdAt};
        if(remove)setHistory([deleted]);
        setHistoryAndSettings(remove?[entry]:[entry,deleted],{
          ...getSettings(),sceneLibrary:[scene],
        },{deletedItems:remove?[deleted]:[]});
      },{name,id,remove,deleted});
      return page;
    }
    const attach=page=>page.evaluate(async owner=>{
      await appReady;await cloudInitPromise;
      cloudUser={id:owner};
      cloudAccessToken=async()=>owner;
      const blocked=async()=>({error:Error('Failed to fetch')});
      cloudClient={rpc:blocked,from:()=>({select:()=>({eq:()=>({in:blocked})})})};
    },owner);
    const [phone,tablet]=await Promise.all([device('phone',2,false),device('tablet',3,true)]);
    await Promise.all([attach(phone),attach(tablet)]);
    await Promise.all([phone,tablet].map(page=>page.evaluate(()=>bootstrapCloudSync('merge',true))));
    assert.equal(peak,2);
    assert.equal(conflicts,1);
    assert.equal(arrivals,3);
    const cloud=()=>read(owner).then(rows=>Object.fromEntries(rows
      .filter(row=>['history','history_tombstones','settings'].some(key=>row.key===prefix+key))
      .map(row=>[row.key,JSON.parse(row.value.raw)])));
    const state=await cloud();
    assert.deepEqual(state[prefix+'history'].map(row=>row.query).sort(),['phone','tablet']);
    assert.deepEqual(state[prefix+'settings'].sceneLibrary.map(scene=>scene.id).sort(),['phone-scene','tablet-scene']);
    assert.equal(state[prefix+'history_tombstones'].length,1);
    const legacyResult=await phone.evaluate(async()=>{
      const result=await fetch('/api/sync',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cloudUser.id},
        body:JSON.stringify({action:'upsert',rows:[{key:CLOUD_KEYS.history,value:{raw:'[]'}}]})});
      return {status:result.status,body:await result.json()};
    });
    assert.equal(legacyResult.status,428);
    assert.equal(legacyResult.body.code,'PT428');
    assert.deepEqual(await cloud(),state);

    await phone.route('**/api/sync',route=>route.abort());
    await phone.evaluate(async()=>{
      setHistory([...getHistory(),{id:4,query:'offline',createdAt:'2026-11-28T00:00:00.000Z',result:{headword:{title:'offline',coreMeaning:'context'}}}]);
      await bootstrapCloudSync('merge',true);
    });
    assert.ok(await phone.evaluate(()=>getHistory().some(row=>row.query==='offline')));
    assert.deepEqual(await cloud(),state);
    await phone.unroute('**/api/sync');
    await phone.reload();
    await attach(phone);
    await phone.evaluate(()=>bootstrapCloudSync('merge',true));
    await tablet.evaluate(()=>bootstrapCloudSync('merge',true));
    for(const page of [phone,tablet]){
      assert.deepEqual(await page.evaluate(()=>getHistory().map(row=>row.query).sort()),['offline','phone','tablet']);
      assert.deepEqual(await page.evaluate(()=>getSettings().sceneLibrary.map(scene=>scene.id).sort()),['phone-scene','tablet-scene']);
    }
    forceConflict=true;
    const beforeAttempts=arrivals;
    await tablet.evaluate(async()=>{
      // Persist an unsynced edit without separately scheduling an automatic attempt.
      const entry={id:5,query:'pending',createdAt:'2026-11-29T00:00:00.000Z',result:{headword:{title:'pending',coreMeaning:'context'}}};
      const account=cloudUser;
      cloudUser=null;
      try{setHistory([...getHistory(),entry])}finally{cloudUser=account}
      await bootstrapCloudSync('merge',true);
    });
    assert.equal(arrivals-beforeAttempts,3,'Stop after the initial attempt and two retries');
    assert.equal(await tablet.evaluate(()=>lastManualSync.reason),'PT409');
    assert.ok(await tablet.evaluate(()=>getHistory().some(row=>row.query==='pending')));
    forceConflict=false;
    await tablet.evaluate(()=>bootstrapCloudSync('merge',true));
    assert.ok((await cloud())[prefix+'history'].some(row=>row.query==='pending'));
    console.log('PASS simultaneous browser commits, transaction conflict/retry, scene union, deletion protection, old client, offline reload, account isolation.');
  }finally{
    globalThis.fetch=realFetch;
    await browser?.close();
    server.close();
    await db.close();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1});
