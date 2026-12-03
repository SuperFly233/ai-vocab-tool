const assert=require('node:assert/strict');
const {createHmac,randomBytes,randomUUID}=require('node:crypto');
const {execFile,spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const net=require('node:net');
const path=require('node:path');
const {promisify}=require('node:util');
const run=promisify(execFile);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const keys=['history','history_tombstones','settings','theme','layout','logs'].map(key=>'ai_vocab_tool_'+key);
const [history,tombstones,settings]=keys;

async function port(){
  const socket=net.createServer();
  await new Promise((resolve,reject)=>socket.listen(0,'127.0.0.1',resolve).once('error',reject));
  const value=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  return value;
}

async function until(fn,description){
  for(let i=0;i<80;i++){
    const value=await fn();
    if(value)return value;
    await pause(100);
  }
  throw Error('Timed out: '+description);
}

async function main(){
  assert.ok(process.env.LEXI_QA_PG_BIN&&process.env.LEXI_QA_POSTGREST,'Set paths to local PostgreSQL and PostgREST binaries');
  const root=path.resolve('tmp');
  const scratch=await fs.mkdtemp(path.join(root,'sync-postgrest-'));
  const data=path.join(scratch,'data');
  const postgresPort=await port(),restPort=await port();
  const bin=name=>path.join(process.env.LEXI_QA_PG_BIN,name+(process.platform==='win32'?'.exe':''));
  const password=randomBytes(24).toString('hex'),restPassword=randomBytes(24).toString('hex');
  const secret=randomBytes(48).toString('hex');
  const commandOptions={windowsHide:true,timeout:20000};
  const psqlArgs=['-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',String(postgresPort),'-U','lexi_qa','-d','postgres'];
  const pgEnv={...process.env,PGPASSWORD:password};
  const sql=async command=>(await run(bin('psql'),[...psqlArgs,'-c',command],{...commandOptions,env:pgEnv})).stdout.trim();
  const sqlFile=file=>run(bin('psql'),[...psqlArgs,'-f',path.resolve(file)],{...commandOptions,env:pgEnv});
  let dbAttempted=false,rest,blocker,first,second;
  const exit=proc=>proc.exitCode!==null||proc.signalCode!==null?Promise.resolve():new Promise(resolve=>proc.once('exit',resolve));
  try{
    const passfile=path.join(scratch,'initdb.pw');
    await fs.writeFile(passfile,password+'\n');
    try{
      await run(bin('initdb'),['-D',data,'-U','lexi_qa','-A','scram-sha-256','-E','UTF8','--no-locale','--pwfile='+passfile],commandOptions);
    }finally{await fs.unlink(passfile)}
    dbAttempted=true;
    await run(bin('pg_ctl'),['-D',data,'-l',path.join(scratch,'postgres.log'),'-o',`-h 127.0.0.1 -p ${postgresPort}`,'-w','-t','15','start'],commandOptions);
    await sql(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role authenticator noinherit login password '${restPassword}';
      grant anon, authenticated, service_role to authenticator;
      create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users values ('${owner}'),('${other}');
      create function auth.uid() returns uuid language sql stable as
        $$select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid$$;
    `);
    await sqlFile('supabase.sql');
    await sql('grant usage on schema auth to authenticated; grant select,insert,update,delete on public.study_store to authenticated');
    await sqlFile('migrations/20261129010000_lexi_sync_compare_and_swap.sql');
    await sqlFile('server/memory-repository.sql');
    await sqlFile('server/memory-import.sql');
    const version=await sql('show server_version');
    let restLog='';
    rest=spawn(process.env.LEXI_QA_POSTGREST,[],{
      windowsHide:true,stdio:['ignore','pipe','pipe'],
      env:{...process.env,Path:[process.env.LEXI_QA_PG_BIN,process.env.Path||process.env.PATH].join(path.delimiter),
        PGRST_DB_URI:`postgresql://authenticator:${restPassword}@127.0.0.1:${postgresPort}/postgres`,
        PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_DB_POOL:'6',PGRST_JWT_SECRET:secret,
        PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:String(restPort)},
    });
    rest.on('error',error=>{restLog+=error.message});
    rest.stderr.on('data',chunk=>{restLog=(restLog+chunk).slice(-12000)});
    const jwt=(sub,role)=>{
      const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
      const body=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub,role,exp:Math.floor(Date.now()/1000)+300});
      return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');
    };
    const call=async(endpoint,{account=owner,role='authenticated',method='GET',body,prefer}={})=>{
      const headers={'Content-Type':'application/json',...(account?{Authorization:'Bearer '+jwt(account,role)}:{}),...(prefer?{Prefer:prefer}:{})};
      const res=await fetch(`http://127.0.0.1:${restPort}/${endpoint}`,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
      const value=await res.text();
      return {status:res.status,body:value?JSON.parse(value):null};
    };
    await until(async()=>{
      if(rest.exitCode!==null)throw Error('PostgREST exited ('+rest.exitCode+'): '+restLog);
      try{return (await call('study_store')).status===200}catch{return false}
    },'PostgREST readiness');
    const read=account=>call('study_store?select=key,value,updated_at',{account});
    const commit=(expected,changes,account)=>call('rpc/lexi_sync_write',{method:'POST',body:{expected,changes},account});
    const versions=rows=>Object.fromEntries(keys.map(key=>[key,rows.find(row=>row.key===key)?.updated_at??null]));
    const initial=(await read(owner)).body;
    const expected=versions(initial);
    const phone={[history]:'["phone"]',[tombstones]:'["removed"]',[settings]:'{"sceneLibrary":["phone-scene"]}'};
    const tablet={[history]:'["tablet","removed"]',[settings]:'{"sceneLibrary":["tablet-scene"]}'};

    blocker=spawn(bin('psql'),psqlArgs,{windowsHide:true,env:pgEnv,stdio:['pipe','pipe','pipe']});
    let locked=false;
    blocker.stdout.on('data',chunk=>{if(String(chunk).includes('QA_LOCK_HELD'))locked=true});
    blocker.stdin.write(`select pg_advisory_lock(hashtextextended('lexi-sync:${owner}',0));\n\\echo QA_LOCK_HELD\n`);
    await until(()=>locked,'test lock acquisition');
    first=commit(expected,phone);
    second=commit(expected,tablet);
    first.catch(()=>{});second.catch(()=>{});
    let sessions=[];
    await until(async()=>{
      const rows=await sql("select pid from pg_stat_activity where wait_event_type='Lock' and wait_event='advisory' order by pid");
      sessions=rows?rows.split(/\s+/):[];
      return new Set(sessions).size===2;
    },'two PostgreSQL sessions waiting on the sync lock');
    blocker.stdin.end('\\q\n');
    await exit(blocker);
    const [a,b]=await Promise.all([first,second]);
    assert.deepEqual([a.status,b.status].sort(),[200,409]);
    const rejected=a.status===409?a:b;
    assert.equal(rejected.body.code,'PT409');
    const winning=a.status===200?phone:tablet;
    const uploaded=(await read(owner)).body;
    assert.deepEqual(Object.fromEntries(uploaded.map(row=>[row.key,row.value.raw])),winning);
    const merge={...phone,[history]:'["phone","tablet"]',[settings]:'{"sceneLibrary":["phone-scene","tablet-scene"]}'};
    const retry=await commit(versions(uploaded),merge);
    assert.equal(retry.status,200);
    assert.deepEqual(retry.body.map(row=>row.key).sort(),Object.keys(merge).sort());
    const merged=(await read(owner)).body;
    for(const receipt of retry.body)assert.equal(versions(merged)[receipt.key],receipt.updated_at);
    assert.deepEqual(Object.fromEntries(merged.map(row=>[row.key,row.value.raw])),merge);

    const legacy={user_id:owner,key:history,value:{raw:'[]'}};
    const blocked=await call('study_store?on_conflict=user_id,key',{method:'POST',prefer:'resolution=merge-duplicates',body:legacy});
    assert.equal(blocked.status,428);
    assert.equal(blocked.body.code,'PT428');
    assert.equal((await call('study_store?key=eq.'+history,{method:'DELETE'})).status,428);
    assert.deepEqual((await read(owner)).body,merged);
    assert.deepEqual((await read(other)).body,[]);
    assert.equal((await commit(versions(merged),phone,other)).status,409);
    assert.equal((await commit(expected,phone,null)).status,401);
    // A website rollback leaves the guarded database readable. An emergency
    // database rollback can remove the guard without restoring a stale snapshot.
    // Exercise that permission change in a transaction that is always rolled back.
    assert.equal(await sql(`
      begin;
      alter table public.study_store disable trigger z_lexi_guard_sync_write;
      set local request.jwt.claims = '{"sub":"${owner}"}';
      set local role authenticated;
      update public.study_store set value='{"raw":"[]"}' where key='${history}' returning 'legacy-write';
      rollback;
    `),'legacy-write');
    assert.deepEqual((await read(owner)).body,merged);
    assert.equal((await call('study_store?on_conflict=user_id,key',{method:'POST',prefer:'resolution=merge-duplicates',body:legacy})).status,428);
    assert.equal((await call('study_store',{method:'POST',body:{...legacy,key:'study_kanban_fixture'}})).status,201);
    const importEndpoint='rpc/lexi_memory_import';
    for(const account of [null,owner])assert.ok([401,403,404].includes((await call(importEndpoint,{account,method:'POST',body:{owner_id:owner,args:{}}})).status));
    const {createMemoryService}=await import('../server/memory-service.js'),scheduler=await import('../server/memory-scheduler.js');
    const dispatch=createMemoryService(async(account,action,args)=>{
      const importing=action==='import-local';
      const result=await call(importing?importEndpoint:'rpc/lexi_memory_service',{role:'service_role',method:'POST',body:{owner_id:account,...(importing?{}:{action}),args}});
      if(result.status!==200)throw Object.assign(Error(result.body.message),{code:result.body.code});
      return result.body;
    });
    const base=scheduler.enroll({account:owner,groupId:'archived-fixture',targetId:'word',fingerprint:'a'.repeat(64),timeZone:'Asia/Shanghai'},'2026-10-01T00:00:00Z');
    const rated=scheduler.score(base,{eventId:randomUUID(),rating:3,expectedRevision:1,previousEventId:null,fingerprint:base.fingerprint},'2026-10-01T00:20:00Z');
    const imported={groupId:base.groupId,targetId:base.targetId,state:rated.state,events:[rated.event],requestId:randomUUID()};
    const outcomes=await Promise.all([dispatch(owner,'import-local',imported),dispatch(owner,'import-local',imported)]);
    assert.equal(outcomes.filter(result=>result.created&&!result.replayed).length,1);
    assert.equal(outcomes.filter(result=>result.replayed).length,1);
    assert.deepEqual((await dispatch(owner,'list')).events,[rated.event]);
    assert.deepEqual((await dispatch(other,'list')).events,[]);
    await assert.rejects(dispatch(owner,'import-local',{...imported,requestId:randomUUID(),state:{...rated.state,paused:true,revision:rated.state.revision+1}}),error=>error.code==='40001');
    console.log('PASS real PostgREST: service-only FSRS import, same-request race, historical event read-back, blocked conflict and account isolation.');
    console.log(`PASS PostgreSQL ${version}, two independent backend PIDs, one HTTP 200 and one PT409, complete retry, old-client PT428 and read compatibility, account isolation, unrelated key permissions, and rollback-only guard rehearsal.`);
  }finally{
    if(blocker?.exitCode===null){blocker.stdin.destroy();blocker.kill();await exit(blocker)}
    if(rest?.exitCode===null){rest.kill();await exit(rest)}
    await Promise.allSettled([first,second]);
    if(dbAttempted)await run(bin('pg_ctl'),['-D',data,'-m','fast','-w','-t','15','stop'],commandOptions);
  }
}

main().catch(error=>{console.error(error.message);process.exitCode=1});
