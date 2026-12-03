(function(root){
 'use strict';
 const owner=()=>cloudUser?.id||'local',esc=v=>escapeHTML(String(v??'')),key=v=>StudyLedger.key(v);
 let node,account='',revision=0,tab='due',source='scenes',scope=null,selected=new Set(),queue=[],index=0,revealed=false,busy=false,last=null,urls=[],snapshot=null,liveValue=null;
 function candidates(){
  const scenes=SceneUI.sceneGroups().flatMap(g=>{const targets=(g.scene.learningTargets||[]).filter(t=>t.meaning&&g.scene.quote.includes(t.phrase));if(g.scene.quote&&g.scene.translation&&!targets.some(t=>t.phrase===g.scene.quote))targets.push({id:'whole-scene-sentence',phrase:g.scene.quote,meaning:g.scene.translation,kind:'sentence'});return targets.map(target=>({groupId:g.scene.groupId,targetId:target.id,scene:g.scene,target,label:(g.scene.sourceTitle||g.scene.title||'场景')+(target.kind==='sentence'?' · 整句理解':''),source:'scenes'}))});
  const history=getHistory().flatMap(row=>{const result=displayedResultForHistory(row.id,row),meaning=result?.headword?.coreMeaning,phrase=historyDisplayTitle(row);if(!meaning||!phrase)return [];const example=result.senses?.find(s=>s.example?.includes(phrase));return [{groupId:'history-'+row.id,targetId:'headword',scene:{quote:example?.example||phrase,translation:example?.translation||'',media:[]},target:{id:'headword',phrase,meaning},label:phrase,source:'history',entryId:row.id}]});return [...scenes,...history];
 }
 const visible=()=>activeView==='study'&&node?.isConnected&&account===owner();
 const stateFor=v=>snapshot.states.find(s=>key(s)===key(v)),valueFor=s=>candidates().find(v=>key(v)===key(s));
 function status(text){if(visible())node.querySelector('[data-study-status]').textContent=text}
 function release(){urls.forEach(URL.revokeObjectURL);urls=[]}
 async function act(run){if(busy||!visible())return;busy=true;node.setAttribute('aria-busy','true');try{await run()}catch(e){status(e.message)}finally{busy=false;node?.removeAttribute('aria-busy')}}
 function interval(at){const minutes=Math.max(1,Math.ceil((Date.parse(at)-Date.now())/60000));return minutes<60?minutes+'分':minutes<1440?Math.ceil(minutes/60)+'小时':Math.ceil(minutes/1440)+'天'}
 async function uploadExisting(a){
  await StudyLedger.library();
  const data=await StudyLedger.read(a),ready=[],byTarget=new Map();
  for(const event of data.events){const id=key(event);if(!byTarget.has(id))byTarget.set(id,[]);byTarget.get(id).push(event)}
  const live=new Map(candidates().filter(v=>v.source==='scenes'&&v.scene.learningTargets?.some(t=>t.id===v.targetId)).map(value=>[key(value),value]));
  const remote=await MemoryClient.request(a,'list');
  if(!Array.isArray(remote?.states)||!Array.isArray(remote?.events))throw Error('云端复习记录不可核对，未开始上传。');
  const remoteStates=new Map(remote.states.map(state=>[key(state),{state,events:[]}]));
  for(const event of remote.events)remoteStates.get(key(event))?.events.push(event);
  let unchanged=0,conflicts=0,failed=0;
  for(const state of data.states){
   const value=live.get(key(state)),events=byTarget.get(key(state))||[];
   if(!value||state.deleted||events.length>100||await StudyLedger.fingerprint(value)!==state.fingerprint){failed++;continue}
   const existing=remoteStates.get(key(state));
   if(existing){if(MemoryClient.sameReplay({state,events},existing))unchanged++;else conflicts++;continue}
   ready.push({state,events});
  }
  if(!visible()||owner()!==a)return;
  if(!ready.length)return status(`没有新增可上传的目标。云端已有 ${unchanged} 项相同、${conflicts} 项不同，${failed} 项仅保留本机。`);
  const group=ready.slice(0,20);
  if(!await UIOverlays.confirmAction(`将核对并上传 ${group.length} 个场景目标及原有评分。云端已有不同记录时不会覆盖；本机记录保留。`,'上传本机复习记录','确认上传'))return;
  let saved=0;
  for(const {state,events} of group){
   if(!visible()||owner()!==a)return;
   const latest=await StudyLedger.read(a);
   if(latest.revision!==data.revision){status(`已上传 ${saved} 项。本机记录在核对期间已变化，其余未上传。`);return}
   const value=candidates().find(row=>key(row)===key(state));
   if(!value||await StudyLedger.fingerprint(value)!==state.fingerprint){failed++;continue}
   try{const result=await MemoryClient.importChecked(a,state,events);result.created&&!result.replayed?saved++:unchanged++}
   catch(error){if(error.status===409)conflicts++;else if(!error.status||[401,403,429,503].includes(error.status)){status(`已上传 ${saved} 项，${conflicts} 项冲突。上传暂停：${error.message}`);return}else failed++}
  }
  status(`已上传 ${saved} 项 · 已有相同记录 ${unchanged} · 冲突 ${conflicts} · 仅保留本机 ${failed}。${ready.length>group.length?'还有 '+(ready.length-group.length)+' 项，可再上传一批。':''}`);
 }
 async function open(sceneIds){
  account=owner();const stamp=++revision;node=document.querySelector('#view-study');release();queue=[];last=null;selected.clear();snapshot=null;scope=sceneIds?.length?new Set(sceneIds):null;tab=scope?'select':'due';if(scope)source='scenes';
  node.innerHTML=`<header class="learning-page-head"><div><h1>学习</h1><p data-study-stats></p></div><div class="action-row"><button class="icon-btn" data-study-export aria-label="导出学习记录" data-tip="导出学习记录">${icon('download')}</button><button class="icon-btn" data-study-import aria-label="恢复学习记录" data-tip="恢复学习记录">${icon('upload')}</button><button class="plain-btn" data-study-processing>${icon('images')}素材处理</button></div></header><nav class="learning-tabs" aria-label="学习范围"><button data-study-tab="due">到期复习</button><button data-study-tab="new">新内容</button><button data-study-tab="select">选择内容</button><button data-study-tab="records">记录</button></nav><div data-study-content></div><p class="learning-status" data-study-status role="status"></p><p class="learning-storage">本机记忆 · FSRS-6 · 保留率90% · 每日最多10个新目标 · 云同步未开放</p>`;
  node.querySelector('[data-study-processing]').onclick=()=>showView('processing');
  const a=account;
  root.MemoryWorkspace?.ready.then(()=>{
   if(!visible()||revision!==stamp||!root.MemoryWorkspace.importAvailable())return;
   const b=document.createElement('button');b.type='button';b.className='icon-btn';b.setAttribute('aria-label','跨设备复习');b.dataset.tip='跨设备复习';b.innerHTML=icon('refresh-cw');
   node.querySelector('.learning-page-head .action-row').prepend(b);
   b.onclick=()=>SharedUI.menu(b,[{label:'打开跨设备复习',icon:'book-open',run:()=>root.MemoryWorkspace.open(SceneUI.sceneGroups())},{label:'上传本机复习记录',icon:'upload',run:()=>act(()=>uploadExisting(a))}]);
   node.querySelector('.learning-storage').textContent='本机复习 · FSRS-6 · 保留率 90% · 每日最多 10 个新目标';
  });
  node.querySelectorAll('[data-study-tab]').forEach(b=>b.onclick=()=>{if(busy)return;tab=b.dataset.studyTab;queue=[];release();render()});
  node.querySelector('[data-study-export]').onclick=()=>act(async()=>{const data=await StudyLedger.read(account);downloadText('Lexi-study.json',JSON.stringify({format:'lexi-study',version:1,account,...data},null,2))});
  node.querySelector('[data-study-import]').onclick=()=>{const input=document.createElement('input');input.type='file';input.accept='.json,application/json';const a=account;input.onchange=()=>act(async()=>{const file=input.files[0];if(!file)return;if(file.size>30*1024*1024)throw Error('学习备份超过30MB，未导入。');const data=JSON.parse(await file.text());if(!await askConfirm('恢复本机学习记录？已有不同记录不会被覆盖。','恢复学习'))return;const result=await StudyLedger.restore(data,a);snapshot=await StudyLedger.read(a);render();status(`已恢复 ${result.added} 个目标；${result.conflicts} 个已有不同记录保持不变。`)});input.click()};
  try{await StudyLedger.library();snapshot=await StudyLedger.read(account);if(!visible()||revision!==stamp)return;render()}catch(e){status(e.message)}
 }
 function render(){
  if(!visible()||!snapshot)return;release();revealed=false;
  const now=new Date().toISOString(),live=snapshot.states.filter(s=>!s.deleted&&valueFor(s)),day=StudyLedger.engine().learningDay(now,snapshot.timeZone),events=snapshot.events.filter(e=>!e.undone),done=events.filter(e=>StudyLedger.engine().learningDay(e.at,snapshot.timeZone)===day).length,due=live.filter(s=>!s.paused&&s.card.reps>0&&Date.parse(s.card.due)<=Date.now()).length;
  node.querySelector('[data-study-stats]').replaceChildren(...[
   `到期 ${due}`,`新内容 ${live.filter(s=>!s.paused&&!s.card.reps).length}`,`今日完成 ${done}`
  ].map(text=>{const part=document.createElement('span');part.textContent=text;return part}));
  node.querySelectorAll('[data-study-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.studyTab===tab);b.setAttribute('aria-current',b.dataset.studyTab===tab?'page':'false')});
  const host=node.querySelector('[data-study-content]');
  if(tab==='records'){
   host.innerHTML='<section class="study-records"><h2>学习记录</h2><div class="study-heatmap" aria-label="最近28天评分次数"></div><p>评分记录按学习时区 '+esc(snapshot.timeZone)+'</p><ol>'+events.slice().reverse().slice(0,100).map(e=>'<li><strong>'+esc(valueFor(e)?.target.phrase||'已移除目标')+'</strong><span>'+esc(new Date(e.at).toLocaleString())+' · '+['','忘记','困难','良好','轻松'][e.rating]+'</span></li>').join('')+'</ol></section>';
   const map=host.querySelector('.study-heatmap');for(let i=27;i>=0;i--){const date=new Date(Date.now()-i*86400000),label=StudyLedger.engine().learningDay(date.toISOString(),snapshot.timeZone),count=events.filter(e=>StudyLedger.engine().learningDay(e.at,snapshot.timeZone)===label).length,cell=document.createElement('span');cell.dataset.level=String(Math.min(4,count));cell.title=label+' · '+count+' 次';cell.setAttribute('aria-label',cell.title);cell.textContent=count||'';map.append(cell)}if(!events.length)host.querySelector('ol').textContent='尚无评分记录。';return;
  }
  if(tab==='select'){
   const rows=candidates().filter(v=>v.source===source&&(!scope||scope.has(v.groupId)));host.innerHTML=`<div class="learning-selection-tools">${scope?'<span>本批场景</span><button type="button" class="plain-btn" data-study-scope-reset>查看全部内容</button>':'<label>内容来源<select data-study-source><option value="scenes">场景学习目标</option><option value="history">历史词条</option></select></label>'}<span data-study-selected></span><button class="plain-btn primary-btn" data-study-enroll>加入记忆</button></div><div class="study-selection">${rows.map(v=>{const state=stateFor(v);return `<label class="study-select-row"><input type="checkbox" data-study-target="${esc(encodeURIComponent(key(v)))}" data-study-enrolled="${Boolean(state)}" ${selected.has(key(v))?'checked':''} ${state?.paused?'disabled':''}><span><strong>${esc(v.target.phrase)}</strong><span>${esc(v.target.meaning)}</span><small>${esc(v.label)}${state?' · '+(state.paused?'已暂停':'已加入记忆'):''}</small></span>${state?.paused?'<button type="button" class="plain-btn" data-study-resume="'+esc(encodeURIComponent(key(v)))+'">恢复</button>':''}</label>`}).join('')||'<p class="learning-empty">'+(scope?'这批场景还没有可选的学习目标。':'暂无可选内容。')+'</p>'}</div>`;
   const select=host.querySelector('[data-study-source]');if(select){select.value=source;select.onchange=()=>{source=select.value;selected.clear();render()};SharedUI.enhanceSelects(host)}
   const reset=host.querySelector('[data-study-scope-reset]');if(reset)reset.onclick=()=>{scope=null;selected.clear();render()};
   const review=document.createElement('button');review.type='button';review.className='plain-btn';review.dataset.studyReviewSelected='';review.textContent='学习所选';host.querySelector('.learning-selection-tools').append(review);
   const count=()=>{host.querySelector('[data-study-selected]').textContent=`已选 ${selected.size}`;host.querySelector('[data-study-enroll]').disabled=!rows.some(v=>selected.has(key(v))&&!stateFor(v));review.disabled=!selected.size};count();host.querySelectorAll('[data-study-target]').forEach(b=>b.onchange=()=>{b.checked?selected.add(decodeURIComponent(b.dataset.studyTarget)):selected.delete(decodeURIComponent(b.dataset.studyTarget));count()});
   review.onclick=()=>act(async()=>{const values=candidates().filter(v=>selected.has(key(v)));await StudyLedger.enroll(values,account);snapshot=await StudyLedger.read(account);queue=StudyLedger.engine().reviewQueue(snapshot.states.filter(s=>valueFor(s)),snapshot.events,{account,now:new Date().toISOString(),timeZone:snapshot.timeZone,mode:'selected',selected:[...selected]});index=0;await show()});
   host.querySelector('[data-study-enroll]').onclick=()=>act(async()=>{const values=candidates().filter(v=>selected.has(key(v))),added=await StudyLedger.enroll(values,account);snapshot=await StudyLedger.read(account);selected.clear();tab='new';render();status(`已加入 ${added} 个目标。点击开始学习。`)});
   host.querySelectorAll('[data-study-resume]').forEach(b=>b.onclick=e=>{e.preventDefault();act(async()=>{await StudyLedger.pause(snapshot.states.find(s=>key(s)===decodeURIComponent(b.dataset.studyResume)),false,account);snapshot=await StudyLedger.read(account);render()})});return;
  }
  const available=StudyLedger.engine().reviewQueue(live,snapshot.events,{account,now,timeZone:snapshot.timeZone,mode:tab==='new'?'new':'due'});
  host.innerHTML=`<section class="study-ready"><h2>${available.length?'可以开始学习':'当前没有'+(tab==='new'?'可引入的新目标':'到期内容')}</h2><p>${available.length?`${available.length} 个目标 · 到期优先，评分只针对当前语境`:'选择场景或历史词条加入记忆，评分后会按间隔再次出现。'}</p><div><button class="plain-btn primary-btn" data-study-start ${available.length?'':'disabled'}>开始学习</button><button class="plain-btn" data-study-choose>选择学习内容</button></div>${last?'<button class="plain-btn" data-study-last-undo>撤销上次评分</button>':''}</section>`;
  host.querySelector('[data-study-choose]').onclick=()=>{tab='select';render()};host.querySelector('[data-study-start]').onclick=()=>act(async()=>{queue=available;index=0;await show()});host.querySelector('[data-study-last-undo]')?.addEventListener('click',()=>act(undo));
 }
 async function show(){
  if(!visible())return;release();revealed=false;const stamp=++revision,state=queue[index];if(!state){snapshot=await StudyLedger.read(account);render();status('本轮已完成。下次到期会再次出现在这里。');return}
  const value=valueFor(state);if(!value){index++;return show()}liveValue=value;
  const fingerprint=await StudyLedger.fingerprint(value);if(!visible()||stamp!==revision)return;
  const host=node.querySelector('[data-study-content]');host.innerHTML=`<div class="study-review-tools"><span>${index+1} / ${queue.length}</span><div><button class="icon-btn" data-study-undo aria-label="撤销上次评分" data-tip="撤销上次评分" ${last?'':'disabled'}>${icon('undo-2')}</button><button class="plain-btn" data-study-skip>跳过</button><button class="icon-btn" data-study-pause aria-label="暂停此目标" data-tip="暂停此目标">${icon('pause')}</button></div></div><section class="study-review"><div data-study-media></div><div class="study-front"><span class="study-origin">${esc(value.source==='history'?'历史词条':value.scene.sourceTitle||'场景记忆')}</span><p class="study-quote">${esc(value.scene.quote)}</p>${value.target.phrase!==value.scene.quote?'<strong class="study-target">'+esc(value.target.phrase)+'</strong>':''}<div data-study-answer></div></div></section>`;
  host.querySelector('[data-study-skip]').onclick=()=>act(async()=>{index++;await show()});host.querySelector('[data-study-pause]').onclick=()=>act(async()=>{await StudyLedger.pause(state,true,account);index++;await show()});host.querySelector('[data-study-undo]').onclick=()=>act(undo);
  const image=value.scene.media?.find(v=>v.mime.startsWith('image/'));if(image)SceneMedia.resolve(image).then(file=>{if(!visible()||stamp!==revision)return;const img=new Image(),url=URL.createObjectURL(file.blob);urls.push(url);img.src=url;img.alt='当前场景素材';host.querySelector('[data-study-media]')?.append(img)}).catch(()=>status('素材暂不可用，文字与记忆记录保留。'));
  const answer=host.querySelector('[data-study-answer]');
  if(fingerprint!==state.fingerprint){answer.innerHTML='<p>内容已变化，原评分历史保留。</p><button class="plain-btn" data-study-confirm>确认新内容后继续</button>';answer.querySelector('button').onclick=()=>act(async()=>{queue[index]=await StudyLedger.confirm(state,value,account);await show()});return}
  answer.innerHTML='<button class="plain-btn primary-btn" data-study-reveal>显示答案</button>';answer.querySelector('button').onclick=()=>reveal(state,value,fingerprint);
 }
 function reveal(state,value,fingerprint){
  if(busy||!visible()||revealed)return;revealed=true;const answer=node.querySelector('[data-study-answer]'),previews=StudyLedger.engine().preview(state,fingerprint,new Date().toISOString());
  answer.innerHTML=`<h2>${value.target.kind==='sentence'?'整句理解':'语境释义'}</h2><p class="study-meaning">${esc(value.target.meaning)}</p>${value.scene.translation!==value.target.meaning?'<p>'+esc(value.scene.translation)+'</p>':''}<div class="study-ratings">${previews.map(v=>`<button class="plain-btn" data-study-rating="${v.rating}"><strong>${v.rating} ${['','忘记','困难','良好','轻松'][v.rating]}</strong><span>${interval(v.card.due)}</span></button>`).join('')}</div><details class="study-insights"><summary>记忆曲线与评分记录</summary><p>下次：${esc(new Date(state.card.due).toLocaleString())} · 模型估计，不是实测记忆能力</p><canvas width="600" height="180" aria-label="估计记忆曲线"></canvas><ol>${snapshot.events.filter(e=>key(e)===key(state)).slice(-30).reverse().map(e=>`<li>${esc(new Date(e.at).toLocaleString())} · ${['','忘记','困难','良好','轻松'][e.rating]}${e.undone?' · 已撤销':''}</li>`).join('')}</ol></details>`;
  const curve=StudyLedger.engine().memoryCurve(state,new Date().toISOString()),ctx=answer.querySelector('canvas').getContext('2d');ctx.strokeStyle=getComputedStyle(node).getPropertyValue('--accent').trim()||'#4676a6';ctx.lineWidth=2;ctx.beginPath();curve.forEach((v,i)=>{const x=10+i/(curve.length-1)*580,y=10+(1-v.estimatedRecall)*150;i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke();if(!curve.length){ctx.fillStyle=getComputedStyle(node).color;ctx.font='16px sans-serif';ctx.fillText('首次评分后显示模型估计曲线',12,45)}
  answer.querySelectorAll('[data-study-rating]').forEach(b=>b.onclick=()=>act(async()=>{const current=valueFor(state);if(!current)throw Error('目标已移除，未评分。');last=await StudyLedger.rate(state,Number(b.dataset.studyRating),current,account);snapshot=await StudyLedger.read(account);index++;await show();status('评分已保存到本机。')}));
 }
 async function undo(){if(!last)return;const restored=await StudyLedger.undo(last.event.eventId,account);last=null;snapshot=await StudyLedger.read(account);queue.splice(index,0,restored);await show();status('已撤销上次评分。')}
 document.addEventListener('keydown',e=>{if(!visible()||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.repeat||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,button'))return;if(['1','2','3','4'].includes(e.key)&&revealed){e.preventDefault();node.querySelector(`[data-study-rating="${e.key}"]`)?.click()}else if((e.key===' '||e.key==='Enter')&&!revealed){const b=node.querySelector('[data-study-reveal]');if(b){e.preventDefault();b.click()}}});
 document.addEventListener('lexi-auth-context',()=>{revision++;release();selected.clear();queue=[];snapshot=null;last=null;if(node)node.replaceChildren();if(activeView==='study')open()});
 root.StudyPage=Object.freeze({open,candidates});if(activeView==='study')open();
})(globalThis);
