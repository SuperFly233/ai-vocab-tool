(function(root){
 'use strict';
 const owner=()=>cloudUser?.id||'local',storage='processing:inbox:v1',recoveryRateKey='processing:recovery-rate:v1',esc=v=>escapeHTML(String(v??''));
 const PLAN_LIMIT=100,GROUP_SIZE=20,LOOKUP_LIMIT=20;
 const labels={ready:'原件已保存',running:'正在分析',collecting:'正在收集',complete:'已收集',skipped:'未发现完整对话',attention:'需处理',error:'处理失败',interrupted:'待恢复',archived:'已归档'};
 let node,tab='inbox',selected=new Set(),run=null,renderTimer=0,stamp=0,busyImport=false,starting=false,limit=100,archived=false,urls=new Map();
 let nextBatchRequest=0;
 function pauseBatch(batch){batch.paused=true;batch.wake?.()}
 async function waitForBatchRequest(batch){
  const saved=await LearningStore.read(batch.owner,recoveryRateKey);
  const delay=Math.max(0,nextBatchRequest,Number(saved)||0)-Date.now();
  if(delay>0&&!batch.paused&&batch.owner===owner())await new Promise(resolve=>{
   phase(batch,'等待下一次模型请求');
   const wake=()=>{clearTimeout(timer);delete batch.wake;resolve()},timer=setTimeout(wake,delay);
   batch.wake=wake;
  });
  if(batch.paused||batch.owner!==owner())return false;
  nextBatchRequest=Date.now()+(batch.recovery?30000:8000);
  if(batch.recovery)await LearningStore.atomic(batch.owner,[recoveryRateKey],()=>{
   if(batch.paused||batch.owner!==owner())return {writes:[],result:false};
   return {writes:[[recoveryRateKey,nextBatchRequest]],result:true};
  });
  if(batch.paused||batch.owner!==owner())return false;
  phase(batch,'正在请求模型');
  return true;
 }
 const visible=()=>activeView==='processing'&&node?.isConnected;
 const empty=()=>({version:1,rows:[],runs:[]});
 const read=async(account=owner())=>(await LearningStore.read(account,storage))||empty();
 async function change(account,mutate,original=null){if(account!==owner())throw Error('账号已切换，未修改处理记录。');const keys=original?[storage,original.key]:[storage];const result=await LearningStore.atomic(account,keys,values=>{if(account!==owner())throw Error('账号已切换。');const data=values.get(storage)||empty(),result=mutate(data);return {writes:[[storage,data],...(original&&result&&!values.get(original.key)?[[original.key,original.file]]:[])],result}});schedule();return result}
 const rowUpdate=(account,id,patch)=>change(account,data=>{const row=data.rows.find(r=>r.id===id);if(!row)throw Error('记录已移除。');Object.assign(row,patch,{updatedAt:new Date().toISOString()});return structuredClone(row)});
 function status(text){if(visible())node.querySelector('[data-processing-status]').textContent=text}
 function showProgress(batch){
  const host=node?.querySelector('[data-processing-progress]');
  if(!host)return;
  host.hidden=!batch;
  if(!batch)return;
  const total=batch.ids.length,{handled,collected,attention}=batch.progress;
  const group=batch.large?' · 第 '+Math.min(Math.floor((batch.current?batch.current-1:handled)/GROUP_SIZE)+1,Math.ceil(total/GROUP_SIZE))+'/'+Math.ceil(total/GROUP_SIZE)+' 组':'';
  const summary=(batch.large?'连续批次':batch.recovery?'慢速补处理':'批量处理')+' · 已处理 '+handled+'/'+total+' 张'+group;
  const counts='已收集 '+collected+' · 需处理 '+attention+' · 剩余 '+(total-handled);
  const detail=batch.recoverable?'等待继续（未发出新请求）':batch.finishedAt?(batch.paused?'已暂停':'本批结束'):batch.paused?'正在暂停':batch.phase&&batch.current?'第 '+batch.current+' 张 · '+batch.phase:'准备开始';
  const label=host.querySelector('[data-progress-label]'),message=host.querySelector('[data-progress-detail]'),bar=host.querySelector('progress');
  if(label.textContent!==summary)label.textContent=summary;
  if(message.textContent!==detail+' · '+counts)message.textContent=detail+' · '+counts;
  bar.max=total;bar.value=handled;
 }
 function phase(batch,value){batch.phase=value;if(run===batch)showProgress(batch)}
 function schedule(){clearTimeout(renderTimer);renderTimer=setTimeout(()=>{if(visible())render().catch(e=>status(e.message))},60)}
 function release(){urls.forEach(URL.revokeObjectURL);urls.clear()}
 async function open(){try{return await openView()}catch(e){status(e.message)}}
 async function openView(){
  node=document.querySelector('#view-processing');const account=owner();selected.clear();release();
  node.innerHTML=`<header class="learning-page-head"><div><h1>素材处理</h1><p data-processing-count></p></div><div class="action-row"><button class="plain-btn" data-processing-study>${icon('book-open')}去学习</button><button class="plain-btn primary-btn" data-processing-import>${icon('image-plus')}导入图片</button></div></header><nav class="learning-tabs" aria-label="素材来源"><button data-processing-tab="inbox">处理列表</button><button data-processing-tab="records">过往分析</button><button data-processing-tab="scenes">已有场景</button></nav><section class="processing-controls"><label><input type="checkbox" data-processing-all>选择当前列表</label><label><input type="checkbox" data-processing-auto-query>自动查词（本批最多20次）</label><button class="plain-btn" data-processing-model>${icon('sliders-horizontal')}模型配置</button><button class="plain-btn primary-btn" data-processing-start>${icon('play')}开始处理</button><button class="plain-btn" data-processing-pause hidden>${icon('pause')}暂停后续任务</button></section><p class="processing-model" data-processing-model-label></p><div data-processing-list></div><p class="learning-status" role="status" data-processing-status></p><input type="file" accept="${SceneData.imageAccept}" multiple hidden data-processing-files>`;
  node.querySelector('[data-processing-import]').onclick=()=>node.querySelector('[data-processing-files]').click();node.querySelector('[data-processing-files]').onchange=e=>{const files=[...e.target.files];e.target.value='';receive(files).catch(e=>status(e.message))};
  node.querySelector('[data-processing-study]').onclick=()=>showView('study');
  const more=document.createElement('button');more.type='button';more.className='icon-btn';more.setAttribute('aria-label','处理记录更多操作');more.dataset.tip='更多操作';more.innerHTML=icon('ellipsis');node.querySelector('.learning-page-head .action-row').prepend(more);more.onclick=()=>SharedUI.menu(more,[{label:archived?'返回处理列表':'查看已归档记录',icon:'archive',run:()=>{tab='inbox';archived=!archived;selected.clear();render()}},{label:'导出处理记录（不含图片文件）',icon:'download',run:async()=>{try{const data=await read(account);if(account===owner())downloadText('Lexi-processing-records.json',JSON.stringify({format:'lexi-processing',...data},null,2))}catch(e){status(e.message)}}}]);
  node.querySelector('[data-processing-model]').onclick=async()=>{await SceneAI.chooseProfile(true);schedule()};
  const slow=document.createElement('button');slow.type='button';slow.hidden=true;slow.className='plain-btn';slow.dataset.processingRecover='';slow.innerHTML=icon('play')+'慢速补处理';node.querySelector('[data-processing-start]').after(slow);
  const continuous=document.createElement('button');continuous.type='button';continuous.className='plain-btn';continuous.dataset.processingPlan='';continuous.textContent='连续处理';slow.after(continuous);
  continuous.onclick=()=>start('plan').catch(e=>status(e.message));
  const finish=document.createElement('button');finish.type='button';finish.className='plain-btn';finish.hidden=true;finish.dataset.processingFinish='';finish.textContent='结束此批次';continuous.after(finish);
  finish.onclick=()=>closePlan().catch(e=>status(e.message));
  const sourcesButton=document.createElement('button');sourcesButton.type='button';sourcesButton.className='icon-btn';sourcesButton.setAttribute('aria-label','整理作品与来源');sourcesButton.dataset.tip='整理作品与来源';sourcesButton.innerHTML=icon('layers');
  node.querySelector('.learning-page-head .action-row').prepend(sourcesButton);sourcesButton.onclick=()=>root.SourceDirectory?.open();
  const folder=document.createElement('input');folder.type='file';folder.hidden=true;folder.multiple=true;
  if('webkitdirectory' in folder){
   folder.setAttribute('webkitdirectory','');node.append(folder);
   folder.onchange=()=>{const files=[...folder.files];folder.value='';receive(files).catch(e=>status(e.message))};
   const button=document.createElement('button');button.type='button';button.className='plain-btn';button.dataset.processingFolder='';button.innerHTML=icon('folder')+'导入文件夹';node.querySelector('[data-processing-import]').before(button);button.onclick=()=>folder.click();
  }
  const progress=document.createElement('div');progress.hidden=true;progress.className='processing-progress';progress.dataset.processingProgress='';progress.setAttribute('role','status');
  progress.innerHTML='<strong data-progress-label></strong><progress aria-label="已处理素材"></progress><span data-progress-detail></span>';
  node.querySelector('[data-processing-model-label]').after(progress);
  progress.after(node.querySelector('[data-processing-status]'));
  slow.onclick=()=>start(true).catch(e=>status(e.message));
  node.querySelector('[data-processing-start]').onclick=()=>start().catch(e=>status(e.message));node.querySelector('[data-processing-pause]').onclick=()=>{if(run){pauseBatch(run);status('已暂停后续任务，已经发送的分析会完成并保存。');schedule()}};
  node.querySelectorAll('[data-processing-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.processingTab;selected.clear();render()});node.querySelector('[data-processing-all]').onchange=e=>{node.querySelectorAll('[data-processing-select]').forEach(input=>{input.checked=e.target.checked;input.checked?selected.add(input.dataset.processingSelect):selected.delete(input.dataset.processingSelect)});schedule()};
  const data=await read(account);if(account!==owner())return;if(!run&&navigator.locks&&data.rows.some(row=>['running','collecting'].includes(row.state)))await navigator.locks.request('lexi-processing:'+account,{ifAvailable:true},lock=>lock&&account===owner()&&change(account,d=>{for(const row of d.rows)if(['running','collecting'].includes(row.state)){row.state='interrupted';row.error='上次处理未完成；已有结果不会重复生成。'}}));
  await render();if(data.rows.some(r=>r.state==='interrupted'))status('未完成项已保留。开始处理前可选择恢复范围。');
 }
 async function captureTime(file){
  try{
   const {parse}=await import('/vendor/exifr-7.1.3.js');
   const tags=await parse(file,{pick:['DateTimeOriginal','OffsetTimeOriginal'],reviveValues:false,gps:false});
   const match=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(tags?.DateTimeOriginal||''),zone=tags?.OffsetTimeOriginal;
   if(!match||!/^([+-](?:0\d|1[0-4]):[0-5]\d)$/.test(zone||''))return '';
   const local=`${match[1]}-${match[2]}-${match[3]}T${match[4]}`,date=new Date(local+'Z'),at=Date.parse(local+zone);
   return Number.isFinite(at)&&at<=Date.now()&&date.toISOString().startsWith(local)?new Date(at).toISOString():'';
  }catch{return ''}
 }
 async function receive(files){
  if(busyImport)return status('正在保存上一批素材，请稍候。');const account=owner();busyImport=true;let saved=0,duplicates=0,failed=0,remaining=0,firstFailure='',converts=0;const seen=new Set();
  try{for(const file of files){if(account!==owner())break;try{
   const checked=await SceneData.inspectFile(file,{convert:true});if(!['image/png','image/jpeg','image/webp'].includes(checked.ref.mime))throw Error('批量识图支持 PNG、JPEG、WebP、HEIC／HEIF 和 AVIF。');
   const path=String(file.webkitRelativePath||'').split('/').slice(0,-1).join('/').slice(0,500);
   const originalHash=checked.converted?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join(''):checked.ref.id;
   const identity=JSON.stringify([originalHash,path]);
   if(seen.has(identity)){duplicates++;continue}
   const bitmap=await createImageBitmap(checked.blob);try{if(bitmap.width*bitmap.height>24000000)throw Error('图片超过2400万像素，请缩小后导入。')}finally{bitmap.close()}
   const capturedAt=await captureTime(file);
   const ref=await SceneData.putFile(file);if(account!==owner())break;const id=crypto.randomUUID(),at=new Date().toISOString(),scene=SceneData.normalizeScene({id,groupId:id,title:file.name,media:[ref],createdAt:capturedAt||at,updatedAt:at});
   const converted=checked.converted===true;
   const original=converted?{key:'processing:original:'+originalHash,file}:null;
   const provenance={originalHash,originalName:file.name,folder:path,capturedAt,modifiedAt:ref.modifiedAt||'',importedAt:at,...(original?{originalKey:original.key}:{})};
   const added=await change(account,data=>{
    if(data.rows.some(row=>row.provenance?.originalHash===originalHash&&row.provenance.folder===path&&!row.existingId))return false;
    data.rows.unshift({id,scene,name:file.name,converted,provenance,state:'ready',createdAt:capturedAt||at,updatedAt:at,outputs:[],jobId:'',submitted:[]});return true;
   },original);
   seen.add(identity);if(!added){duplicates++;continue}
   saved++;if(converted)converts++;
   status(`已保存 ${saved} 张素材`);
  }catch(e){failed++;firstFailure||=e.message;status(e.message);if(e.name==='QuotaExceededError'||/quota|空间不足/i.test(e.message)){remaining=files.length-saved-duplicates-failed;break}}}
  if(account!==owner())return;
  tab='inbox';archived=false;selected.clear();await render();
  status(`已保存 ${saved} 张${converts?'素材':'原件'}${converts?' · '+converts+' 张已转换为 JPEG':''}${duplicates?' · 重复 '+duplicates+' 张（含同批重复）':''}${failed?' · '+failed+' 张未导入：'+firstFailure:''}${remaining?' · '+remaining+' 张尚未导入':''}。连续处理每次最多100条。`);
  }finally{busyImport=false}
 }
 async function sources(account){
  if(tab==='records'){const used=new Set((await read(account)).rows.map(r=>r.jobId));return (await SceneAITasks.list(account)).filter(j=>!used.has(j.id)).map(j=>({id:'record:'+j.id,name:j.result?.title||j.scene.title||j.scene.quote||'过往分析',scene:j.scene,job:j,state:j.state,outputs:[]}))}
  if(tab==='scenes')return SceneUI.sceneGroups().map(g=>({id:'scene:'+g.scene.groupId,name:g.scene.title||g.scene.quote||'场景',scene:g.scene,state:'existing',outputs:[]}));
  return (await read(account)).rows.filter(r=>archived?r.state==='archived':r.state!=='archived');
 }
 async function render({explicit=false}={}){
  if(!visible())return;const account=owner(),token=++stamp,data=await read(account),rows=await sources(account);if(!visible()||account!==owner()||stamp!==token)return;
  node.querySelector('[data-processing-count]').textContent=`原件与记录 ${data.rows.length} · 处理中 ${data.rows.filter(r=>['running','collecting'].includes(r.state)).length} · 已收集 ${data.rows.filter(r=>r.state==='complete').length} · 需处理 ${data.rows.filter(r=>['error','attention','interrupted'].includes(r.state)).length}`;
  const settings=getSettings(),vision=settings.apiProfiles.find(p=>p.id===settings.sceneAI?.profileId),lookup=currentApiSettings(settings);
  node.querySelector('[data-processing-model-label]').textContent=`识图：${vision?.name||'尚未选择'}${vision?.model?' · '+vision.model:''}${run&&!run.autoQuery?' · 本批不自动查词':`　查词：${lookup.apiProfileName||'未配置'}${lookup.model?' · '+lookup.model:''}${run?.autoQuery?' · 查词额度 '+run.used+'/20':''}`}`;
  const previous=data.runs.at(-1);
  const plan=data.runs.find(r=>r.large&&!r.closedAt);
  showProgress(run?.owner===account?run:plan?{...plan,recoverable:true}:previous?.finishedAt&&previous.progress?previous:null);
  const continuous=node.querySelector('[data-processing-plan]');continuous.textContent=plan?'继续批次':'连续处理';continuous.disabled=!!run;continuous.hidden=tab==='scenes'||tab==='inbox'&&archived;
  node.querySelector('[data-processing-finish]').hidden=!plan||!!run;
  node.querySelectorAll('[data-processing-tab]').forEach(b=>b.classList.toggle('active',b.dataset.processingTab===tab));node.querySelector('[data-processing-start]').disabled=!!run;node.querySelector('[data-processing-start]').textContent=tab==='inbox'?'开始处理':'加入处理列表';node.querySelector('[data-processing-pause]').hidden=!run;
  const slow=node.querySelector('[data-processing-recover]');slow.hidden=tab==='scenes'||tab==='inbox'&&archived;slow.disabled=!!run;
  const lookupToggle=node.querySelector('[data-processing-auto-query]');lookupToggle.disabled=!!run;if(run)lookupToggle.checked=run.autoQuery;
  const host=node.querySelector('[data-processing-list]');if(!explicit&&(host.contains(document.activeElement)||getSelection()?.toString()&&host.contains(getSelection().anchorNode)))return;
  host.innerHTML=rows.slice(0,limit).map(row=>`<article class="processing-row" data-processing-row="${esc(row.id)}"><input type="checkbox" aria-label="选择 ${esc(row.name)}" data-processing-select="${esc(row.id)}" ${selected.has(row.id)?'checked':''}><div class="processing-thumb" data-processing-thumb="${esc(row.scene.media?.[0]?.id||'')}">${icon('images')}</div><div class="processing-copy"><strong>${esc(row.name)}</strong><span>${esc((row.state==="ready"&&row.converted?"已保存 JPEG 副本":labels[row.state])||({check:'已有结果',reviewed:'已保存',existing:'已有场景'})[row.state]||row.state)}${row.outputs?.length?' · '+row.outputs.length+' 个场景':''}</span>${row.error?'<p class="processing-error">'+esc(row.error)+'</p>':''}${row.scene.sourceTitle?'<small>'+esc(row.scene.sourceTitle)+'</small>':''}</div><div class="processing-actions">${row.outputs?.length?'<button class="plain-btn" data-processing-result>打开场景</button>':''}${row.jobId?'<button class="icon-btn" data-processing-record aria-label="查看分析结果" data-tip="查看分析结果">'+icon('list')+'</button>':''}${tab==='inbox'?'<button class="icon-btn" data-processing-archive aria-label="归档记录，不删除素材" data-tip="归档记录">'+icon('archive')+'</button>':''}</div></article>`).join('')||'<section class="learning-empty"><h2>'+ (tab==='inbox'?'批量收集学习素材':'当前没有记录')+'</h2><p>导入截图，或从过往分析和已有场景加入处理列表。</p></section>';
  if(rows.length>limit){const more=document.createElement('button');more.type='button';more.className='plain-btn';more.textContent=`显示全部 ${rows.length} 条记录`;more.onclick=async()=>{const previousLimit=limit;limit=rows.length;await render({explicit:true});if(visible()&&account===owner())host.querySelectorAll('[data-processing-select]')[previousLimit]?.focus({preventScroll:true})};host.append(more)}
  host.querySelectorAll('[data-processing-row]').forEach(article=>{const row=rows.find(r=>r.id===article.dataset.processingRow),input=article.querySelector('input');input.onchange=()=>{input.checked?selected.add(row.id):selected.delete(row.id)};
   if(row.provenance){
    const info=document.createElement('small'),p=row.provenance,when=p.capturedAt||p.modifiedAt||p.importedAt;
    info.textContent=[p.folder&&'目录线索：'+p.folder,when&&((p.capturedAt?'拍摄 ':p.modifiedAt?'文件修改 ':'导入 ')+new Date(when).toLocaleString())].filter(Boolean).join(' · ');
    article.querySelector('.processing-copy').append(info);
   }
   if(row.provenance?.originalKey){
    const original=document.createElement('button');original.type='button';original.className='icon-btn';original.setAttribute('aria-label','下载导入原件');original.dataset.tip='下载导入原件';original.innerHTML=icon('download');
    original.onclick=async()=>{try{const file=await LearningStore.read(account,row.provenance.originalKey);if(!file||account!==owner())return;const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=row.provenance.originalName;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(error){status(error.message)}};
    article.querySelector('.processing-actions').prepend(original);
   }
   let details;if(row.outputs?.length>1){details=document.createElement('details');details.className='processing-scenes';const summary=document.createElement('summary');summary.textContent='查看 '+row.outputs.length+' 个场景';details.append(summary);for(const id of row.outputs){const scene=SceneUI.sceneGroups().find(g=>g.scene.groupId===id)?.scene;if(!scene)continue;const button=document.createElement('button');button.type='button';button.className='processing-scene-link';button.textContent=scene.quote;button.onclick=()=>SceneUI.openWorkspace(id);details.append(button)}article.querySelector('.processing-copy').append(details)}
   if(row.submitted?.length){const queries=SceneUI.tasks().map(v=>v[1]).filter(v=>row.outputs?.includes(v.request.sceneGroupId)),line=document.createElement('small');line.textContent=`查词：${queries.filter(v=>v.status==='complete').length} 已完成 · ${queries.filter(v=>['queued','running'].includes(v.status)).length} 处理中${queries.some(v=>v.status==='error')?' · 有未完成项':''}`;article.querySelector('.processing-copy').append(line)}
   const recovery=lookupQueue.find(v=>v.recovered&&v.processingLookupId&&v.processingOwner===account&&row.outputs?.includes(v.sceneGroupId));if(recovery){const button=document.createElement('button');button.type='button';button.className='plain-btn';button.textContent='恢复查词';button.onclick=()=>resumeQueuedLookup(recovery.id);article.querySelector('.processing-actions').prepend(button)}
   const thumb=article.querySelector('[data-processing-thumb]'),id=thumb.dataset.processingThumb;if(id){if(urls.has(id)){const image=new Image();image.src=urls.get(id);image.alt='';thumb.replaceChildren(image)}else SceneData.getFile(id).then(record=>{if(!record?.blob||!article.isConnected||account!==owner())return;const url=urls.get(id)||URL.createObjectURL(record.blob);urls.set(id,url);const image=new Image();image.src=url;image.alt='';thumb.replaceChildren(image)}).catch(()=>{})}
   article.querySelector('[data-processing-result]')?.addEventListener('click',()=>{if(details){details.open=!details.open;details.querySelector('button')?.focus()}else SceneUI.openWorkspace?.(row.outputs[0])});
   article.querySelector('[data-processing-record]')?.addEventListener('click',()=>SceneAITasks.open(row.jobId));
   const archive=article.querySelector('[data-processing-archive]');if(archive&&row.state==='archived'){archive.setAttribute('aria-label','恢复处理记录');archive.dataset.tip='恢复记录';archive.innerHTML=icon('undo-2')}
   archive?.addEventListener('click',async()=>{try{if(run?.ids.includes(row.id)||(await read(account)).runs.some(r=>r.large&&!r.closedAt&&r.ids.includes(row.id)&&!r.handledIds.includes(row.id)))return status('此项仍在连续批次内，请先结束该批次。');await rowUpdate(account,row.id,row.state==='archived'?{state:row.previousState||'ready'}:{state:'archived',previousState:row.state});selected.delete(row.id);if(row.state!=='archived')notify('处理记录已归档，场景和原件保留。','good','素材处理',true,{label:'撤销',run:()=>rowUpdate(account,row.id,{state:row.state})})}catch(e){status(e.message)}});
  });node.querySelector('[data-processing-all]').checked=rows.length>0&&rows.slice(0,limit).every(r=>selected.has(r.id));
 }
 async function stage(){const account=owner(),rows=(await sources(account)).filter(r=>selected.has(r.id));if(!rows.length)throw Error('请先选择内容。');if(rows.length>20)throw Error('每次最多加入20项。');
  const ids=await stageRows(account,rows);
  if(account!==owner())return;selected=new Set(ids);tab='inbox';archived=false;await render({explicit:true});status(ids.length?`已加入并选中 ${ids.length} 项。点击开始处理；已有结果会复用。`:'所选项目已在处理列表，或原场景已移除。未新增。')
 }
 async function stageRows(account,rows,recovery=false){
  const groups=new Set(SceneUI.sceneGroups().map(g=>g.scene.groupId));return change(account,data=>{
   const added=[];
   for(const row of rows){
    const groupId=row.job?.bound?.groupId||row.scene.groupId;
    if(row.job&&(data.rows.some(r=>r.jobId===row.job.id)||row.job.state==='reviewed'&&!groups.has(groupId))||!row.job&&data.rows.some(r=>r.existingId===groupId))continue;
    const id=crypto.randomUUID(),createdAt=row.job?.createdAt||row.scene.createdAt||new Date().toISOString();
    data.rows.unshift({id,scene:structuredClone(row.scene),existingId:groups.has(groupId)?groupId:'',expected:SceneUI.supplementVersion(groupId),jobId:row.job?.id||'',name:row.name,state:'ready',outputs:[],submitted:[],createdAt,...(recovery?{backlog:true}:{})});added.push(id);
   }
   return added;
  });
 }
 async function recoverBatch(account){
  const data=await read(account),jobs=await SceneAITasks.list(account),byId=new Map(jobs.map(job=>[job.id,job])),used=new Set(data.rows.map(row=>row.jobId));
  const retryable=job=>['error','interrupted'].includes(job?.state)||job?.state==='check'&&!!job.result;
  const staged=data.rows.filter(row=>(['ready','error','interrupted'].includes(row.state)&&!row.uncertainRequest||row.uncertainRequest&&byId.get(row.jobId)?.result)&&(retryable(byId.get(row.jobId))||row.backlog&&!row.jobId))
   .sort((a,b)=>(a.recoveryAttemptedAt||'').localeCompare(b.recoveryAttemptedAt||''));
  const fresh=jobs.filter(job=>retryable(job)&&!used.has(job.id))
   .sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
  if(account!==owner())return;
  const first=staged.filter(row=>!row.recoveryAttemptedAt).slice(0,20);
  const next=fresh.slice(0,20-first.length);
  const remaining=staged.filter(row=>row.recoveryAttemptedAt).slice(0,20-first.length-next.length);
  const count=first.length+next.length+remaining.length;
  if(!count)throw Error('没有可慢速恢复的过往分析。已完成、归档和手动停止的任务不会重跑。');
  const confirmed=askConfirm(`处理 ${count} 条过往分析。已有结果直接复用；其余使用当前确认的场景 AI 配置，每 30 秒最多发送一次请求，不自动查词。请保持此网页打开。`,'慢速补处理');
  const confirm=document.getElementById('confirm-ok');if(confirm){confirm.className='plain-btn primary-btn';confirm.textContent='开始补处理'}
  if(!await confirmed||account!==owner())return;
  const added=next.length?await stageRows(account,next.map(job=>({job,scene:job.scene,name:job.result?.title||job.scene.title||job.scene.quote||'过往分析'})),true):[];
  if(account!==owner())return;
  const ids=[...first.map(row=>row.id),...added,...remaining.map(row=>row.id)];
  if(!ids.length)throw Error('任务状态已变化，没有启动请求。');
  selected=new Set(ids);tab='inbox';archived=false;await render({explicit:true});
  return startRun({recovery:true,ids});
 }
 async function updatePlan(batch,mutate){
  return change(batch.owner,data=>{
   const plan=data.runs.find(run=>run.id===batch.id&&!run.closedAt);
   if(!plan)throw Error('批次已变化，请重新打开处理列表。');
   return mutate(plan);
  });
 }
 async function confirmPlan(message,title,label){
  const pending=askConfirm(message,title),button=document.getElementById('confirm-ok');
  if(button){button.className='plain-btn primary-btn';button.textContent=label}
  return pending;
 }
 async function closePlan(){
  const account=owner();if(run||starting||!navigator.locks)return;
  const id=(await read(account)).runs.find(r=>r.large&&!r.closedAt)?.id;if(!id)return;
  if(!await confirmPlan('结束本次授权；还未处理的素材、原件和所有已保存结果都会保留。','结束此批次','结束批次')||account!==owner())return;
  await navigator.locks.request('lexi-processing:'+account,{ifAvailable:true},async lock=>{
   if(!lock)throw Error('另一个标签页正在处理。');
   const jobs=new Map((await SceneAITasks.list(account)).map(job=>[job.id,job]));
   await change(account,data=>{
    const plan=data.runs.find(r=>r.id===id&&!r.closedAt);if(!plan)return;
    const row=data.rows.find(r=>r.id===plan.inFlight?.row);
    if(row&&plan.inFlight.kind==='vision'&&!jobs.get(row.jobId)?.result)Object.assign(row,{state:'attention',uncertainRequest:true,error:'上次模型请求可能已计费，请从分析记录单独确认重试。'});
    plan.finishedAt=plan.closedAt=new Date().toISOString();plan.paused=true;
   });
  });
  status('本次授权已结束。原件与已有结果保留。');
 }
 async function continuousPlan(account){
  const data=await read(account),existing=data.runs.find(r=>r.large&&!r.closedAt);
  if(account!==owner())return;
  if(existing){
   const jobs=new Map((await SceneAITasks.list(account)).map(job=>[job.id,job]));
   const pending=data.rows.find(row=>row.id===existing.inFlight?.row);
   const uncertain=existing.inFlight?.kind==='vision'&&pending?.state!=='complete'&&!jobs.get(pending?.jobId)?.result;
   if(existing.stopReason)throw Error('此批次的模型授权次数已用完，结束后可重新授权剩余项。');
   if(!await confirmPlan(uncertain?'一条识图请求已记账，但没有可用结果，可能已经计费。继续时会跳过它，仅处理剩余项；稍后可单独确认重试。':'继续使用此批次原先确认的模型与剩余预算。已经完成的不会重跑。','继续批次','继续处理')||account!==owner())return;
   if(uncertain&&pending)await rowUpdate(account,pending.id,{state:'attention',error:'上次模型请求可能已经计费。请核对结果后再单独确认重试。',uncertainRequest:true});
   if(existing.inFlight)await updatePlan({...existing,owner:account},plan=>{
    if(uncertain&&!plan.handledIds.includes(existing.inFlight.row)){
     plan.handledIds.push(existing.inFlight.row);plan.progress.handled++;plan.progress.attention++;
    }
    plan.inFlight=null;
   });
   return startRun({planId:existing.id});
  }
  if(tab==='scenes'||archived)throw Error('请从处理列表或过往分析开始连续处理。');
  const jobs=await SceneAITasks.list(account),byId=new Map(jobs.map(job=>[job.id,job])),used=new Set(data.rows.map(row=>row.jobId));
  const eligible=job=>job&&(['error','interrupted'].includes(job.state)||job.state==='check'&&!!job.result);
  const staged=data.rows.filter(row=>(['ready','error','interrupted'].includes(row.state)&&!row.uncertainRequest||row.uncertainRequest&&byId.get(row.jobId)?.result)&&(!row.jobId||eligible(byId.get(row.jobId))));
  const fresh=jobs.filter(job=>eligible(job)&&!used.has(job.id));
  const selectedOnly=selected.size>0,items=[
   ...staged.filter(row=>!selectedOnly||tab==='inbox'&&selected.has(row.id)).map(row=>({id:row.id,job:byId.get(row.jobId),at:row.createdAt})),
   ...fresh.filter(job=>!selectedOnly||tab==='records'&&selected.has('record:'+job.id)).map(job=>({job,at:job.createdAt}))
  ].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||'')));
  if(!items.length)throw Error('没有可连续处理的素材。可清除当前选择以包含两处积压。');
  const scope=items.slice(0,PLAN_LIMIT),visionLimit=scope.filter(item=>!item.job?.result).length;
  const autoQuery=node.querySelector('[data-processing-auto-query]').checked,lookup=currentApiSettings();
  if(autoQuery&&(!lookup.apiUrl||!lookup.apiKey||!lookup.model))throw Error('自动查词需要完整的当前查词模型配置。');
  const profile=visionLimit?await SceneAI.chooseProfile(false,{deferStart:true}):null;
  if(visionLimit&&!profile||account!==owner())return;
  const lookupHash=autoQuery?await SceneAITasks.fingerprint({id:lookup.activeApiProfileId,...lookup}):'';
  const profileHash=profile?await SceneAITasks.fingerprint(profile):'';
  const message=`${scope.length} 条素材 · ${Math.ceil(scope.length/GROUP_SIZE)} 组 · ${profile?`识图 ${profile.name||profile.model}（${profile.model}）最多 ${visionLimit} 次，另有最多 1 次合成图验证`:'已有识图结果直接复用，不发识图请求'} · ${autoQuery?`查词 ${lookup.model} 最多 ${LOOKUP_LIMIT} 次`:'不自动查词'}。${items.length>scope.length?'超出 100 条的素材继续留在列表。':''} 新请求串行，至少间隔 30 秒。`;
  if(!await confirmPlan(message,'授权连续处理','开始连续处理')||account!==owner())return;
  const imported=scope.filter(item=>!item.id).map(({job})=>({job,scene:job.scene,name:job.result?.title||job.scene.title||job.scene.quote||'过往分析'}));
  if(imported.length)await stageRows(account,imported,true);
  const current=await read(account),stagedIds=new Map(current.rows.map(row=>[row.jobId,row.id])),ids=scope.map(item=>item.id||stagedIds.get(item.job.id)).filter(Boolean);
  if(ids.length!==scope.length||account!==owner())throw Error('素材列表已变化，尚未发送任何模型请求。');
  const plan={id:crypto.randomUUID(),large:true,ids,profileId:profile?.id||'',profileHash,lookupHash,autoQuery,visionLimit,visionUsed:0,probeUsed:0,used:0,handledIds:[],progress:{handled:0,collected:0,attention:0},createdAt:new Date().toISOString()};
  await change(account,data=>data.runs.push(plan));
  tab='inbox';archived=false;selected.clear();
  return startRun({planId:plan.id});
 }
 async function reserveModel(batch,row,kind){
  if(!await waitForBatchRequest(batch))throw Error('批次已暂停，尚未发送下一次模型请求。');
  if(!batch.large)return;
  const receipt=await updatePlan(batch,plan=>{
   if(batch.paused)return 'paused';
   if(kind==='probe'&&plan.probeUsed>=1){plan.stopReason='probe-limit';return 'probe-limit'}
   if(kind==='vision'&&plan.visionUsed>=plan.visionLimit){plan.stopReason='vision-limit';return 'vision-limit'}
   if(kind==='probe')plan.probeUsed++;else plan.visionUsed++;
   plan.inFlight={row:row.id,kind,at:new Date().toISOString()};
   return '';
  });
  if(receipt){pauseBatch(batch);throw Error(receipt==='paused'?'批次已暂停，尚未发送下一次模型请求。':'已达本批模型授权上限，尚未发送下一次模型请求。')}
 }
 async function start(recovery=false){
  if(run||starting)return;starting=true;
  const account=owner();
  try{if(!navigator.locks)throw Error('浏览器缺少安全任务锁，未启动重复处理。');return await navigator.locks.request('lexi-processing:'+account,{ifAvailable:true},async lock=>{
   if(!lock)throw Error('另一个标签页正在处理此账号的素材。');if(account!==owner())return;
   if(recovery==='plan')return continuousPlan(account);
   if((await read(account)).runs.some(row=>row.large&&!row.closedAt))throw Error('已有连续批次，请先继续或结束它。');
   return recovery?recoverBatch(account):startRun();
  })}finally{starting=false}
 }
 async function startRun({recovery=false,ids=null,planId=null}={}){
  if(run)return;if(!ids&&!planId&&tab!=='inbox')return stage();
  const account=owner(),data=await read(account),plan=planId?data.runs.find(r=>r.id===planId&&!r.closedAt):null;
  if(planId&&!plan)throw Error('该批次已结束。');
  if(plan){recovery=true;ids=plan.ids.filter(id=>!plan.handledIds.includes(id))}
  if(!ids&&!selected.size&&!archived)data.rows.filter(r=>r.state==='ready').slice(0,GROUP_SIZE).forEach(r=>selected.add(r.id));
  const rows=(ids?ids.map(id=>data.rows.find(row=>row.id===id)):data.rows.filter(r=>selected.has(r.id))).filter(r=>r&&r.state!=='archived'&&(plan||r.state!=='complete'&&!r.uncertainRequest));
  if(!rows.length&&!plan)throw Error('当前没有选中的未完成项，请选择需恢复的记录。');
  if(rows.length>(plan?PLAN_LIMIT:GROUP_SIZE))throw Error('所选素材超出本次授权范围。');
  const jobs=new Map((await SceneAITasks.list(account)).map(job=>[job.id,job]));
  const requiresModel=rows.some(row=>row.state!=='complete'&&!jobs.get(row.jobId)?.result);
  const profile=requiresModel?(plan?getSettings().apiProfiles.find(p=>p.id===plan.profileId):await SceneAI.chooseProfile()):null;
  if(plan&&requiresModel&&(!profile||await SceneAITasks.fingerprint(profile)!==plan.profileHash))throw Error('场景 AI 配置已变更。请结束此批次后，用新配置重新授权剩余项。');
  if(requiresModel&&!profile||account!==owner())return;
  const autoQuery=plan?.autoQuery??(!recovery&&node.querySelector('[data-processing-auto-query]').checked),lookup=currentApiSettings(),lookupHash=autoQuery?await SceneAITasks.fingerprint({id:lookup.activeApiProfileId,...lookup}):'';
  if(plan&&lookupHash!==plan.lookupHash)throw Error('查词配置已变更。请结束此批次后，用新配置重新授权剩余项。');
  if(autoQuery&&(!lookup.apiUrl||!lookup.apiKey||!lookup.model))throw Error('自动查词需要完整的当前查词模型配置。');
  const batch={id:crypto.randomUUID(),ids:rows.map(r=>r.id),used:0,progress:{handled:0,collected:0,attention:0},...plan,owner:account,autoQuery,lookupHash,recovery,paused:false,finishedAt:null};
  if(!plan)await change(account,data=>data.runs.push({id:batch.id,ids:batch.ids,autoQuery,recovery,used:0,createdAt:new Date().toISOString()}));
  run=batch;status('');showProgress(batch);
  try{
   await render();
   for(const [index,row] of rows.entries()){
    if(batch.paused||account!==owner())break;
    batch.current=plan?batch.ids.indexOf(row.id)+1:index+1;phase(batch,'准备素材');let outcome;
    try{
     if(recovery)await rowUpdate(account,row.id,{backlog:true,recoveryAttemptedAt:new Date().toISOString()});
     outcome=await process(row,profile,batch);
    }catch(e){
     if(account!==owner())break;
     const live=(await read(account)).rows.find(r=>r.id===row.id);
     const interrupted=batch.paused&&e.message.endsWith('尚未发送下一次模型请求。');
     const receipt=plan?(await read(account)).runs.find(r=>r.id===batch.id)?.inFlight:null;
     const uncertain=receipt?.kind==='vision'&&receipt.row===row.id&&live?.state!=='complete'&&/未取得可读|分析超时|取消|未采用|未保存|storage|quota/i.test(e.message)&&!/HTTP [45]\d\d/.test(e.message);
     outcome=live?.state==='complete'?'complete':interrupted?null:uncertain?'attention':'error';
     await rowUpdate(account,row.id,{state:outcome||'interrupted',error:e.message+(uncertain?' 请求可能已计费，请从分析记录单独确认重试。':''),...(uncertain?{uncertainRequest:true}:{})}).catch(()=>{});
     if(/\b(401|403|429)\b|未取得可读|限流|额度|配额/.test(e.message)||recovery&&/HTTP 5\d\d|分析超时|能力验证失败|模型配置已变化|本机写入失败|磁盘|storage|quota/i.test(e.message))pauseBatch(batch);
    }
    if(outcome){
     batch.progress.handled++;batch.progress[outcome==='complete'?'collected':'attention']++;
     if(plan)await updatePlan(batch,value=>{if(!value.handledIds.includes(row.id))value.handledIds.push(row.id);value.progress=batch.progress;value.inFlight=null});
    }
    if(account===owner())showProgress(batch);
   }
  }finally{
   if(run===batch)run=null;
   if(account===owner()){
    for(const id of batch.ids)selected.delete(id);
    batch.finishedAt=new Date().toISOString();
    await change(account,data=>{const r=data.runs.find(r=>r.id===batch.id);if(r)Object.assign(r,{finishedAt:batch.finishedAt,paused:batch.paused,progress:batch.progress,...(plan&&r.handledIds.length>=r.ids.length?{closedAt:batch.finishedAt}:{})})}).catch(()=>{});
    await render();if(account===owner()){
     if(plan)node.querySelector('[data-processing-auto-query]').checked=false;
     showProgress(batch);
     status(batch.paused?'已暂停，原件与成功结果保留。未开始项需手动继续。':'本批处理结束，已收集内容可进入学习；还有待处理原件时可再次开始下一批。');
    }
   }
  }
 }
 async function process(row,profile,batch){
  const account=batch.owner;let job=row.jobId&&(await SceneAITasks.list(account)).find(j=>j.id===row.jobId);
  if(row.state==='complete')return 'complete';
  if(!job?.result){
   if(job&&['running','queued'].includes(job.state))throw Error('此分析任务已在其他入口执行，完成后可复用结果。');
   const input=job?.scene||row.scene;
   if(job?.options?.useImage!==false)for(const ref of (input.media||[]).filter(v=>['image/png','image/jpeg','image/webp'].includes(v.mime)).slice(0,6)){
    if(batch.paused||account!==owner())return;
    if(!(await SceneData.getFile(ref.id))?.blob)await SceneMedia.resolve(ref,{refresh:true});
   }
   if(batch.paused||account!==owner())return;
   if(!job){job=await SceneAITasks.create(profile,row.scene,{capture:true,useImage:!!row.scene.media?.length,autoApply:false,batch:true});await rowUpdate(account,row.id,{jobId:job.id})}
   await rowUpdate(account,row.id,{state:'running',error:''});
   await SceneAITasks.execute(job,profile,{resume:true,useCurrentProfile:true,beforeRequest:kind=>reserveModel(batch,row,kind),verifiedAt:batch.verifiedAt,
    onVerified:batch.large?async at=>{await updatePlan(batch,plan=>{plan.verifiedAt=at;plan.inFlight=null});batch.verifiedAt=at}:undefined});
   job=(await SceneAITasks.list(account)).find(j=>j.id===job.id);
  }
  if(account!==owner())return;const result=job?.result;if(!result)throw Error('分析结果未保存，未收集场景。');phase(batch,'正在保存场景');await rowUpdate(account,row.id,{state:'collecting',error:''});
  const candidates=result.dialogues||[result],seen=new Set(),outputs=[],byQuote=new Map(),conflicts=new Set();
  if(batch.large)for(const item of candidates){
   if(!item.quote?.trim()||item.complete===false)continue;
   const previous=byQuote.get(item.quote)||{};
   for(const key of ['translation','speaker'])if(item[key]){
    if(previous[key]&&previous[key]!==item[key])conflicts.add(item.quote);
    previous[key]=item[key];
   }
   byQuote.set(item.quote,previous);
  }
  const eligible=candidates.filter(v=>{const signature=JSON.stringify([v.quote,v.translation,v.speaker]);if(!v.quote?.trim()||v.complete===false||conflicts.has(v.quote)||seen.has(signature))return false;seen.add(signature);return true});
  if(!eligible.length){await rowUpdate(account,row.id,{state:candidates.length?'attention':'skipped',error:candidates.length?'句子不完整或有冲突，原件和候选保留，可打开分析结果选择。':'',outputs:[]});return 'attention'}
  const existingId=row.existingId||job.bound?.groupId;
  if(existingId||job.state==='reviewed'){
   const group=SceneUI.sceneGroups().find(g=>g.scene.groupId===existingId);if(!group)throw Error('原场景已移除，未重新创建。');
   const current=group.scene;
   if(job.state!=='reviewed'&&(!result.generatedAt||current.aiAnalysis?.generatedAt!==result.generatedAt)){
    const chosen=eligible.find(v=>v.quote===current.quote)||eligible.length===1&&eligible[0];if(!chosen)throw Error('已有场景对应多句，未自动替换，请打开结果选择。');
    if(JSON.stringify(current.media?.map(v=>v.id)||[])!==JSON.stringify(job.scene.media?.map(v=>v.id)||[]))throw Error('场景素材已变更，未采用旧分析。');
    const generated=job.bound?.scene||job.scene,expected=row.expected||job.bound?.expected;
    const safe={...job,result:{...chosen,model:result.model,generatedAt:result.generatedAt},options:{autoApply:false},bound:{scene:generated}};
    if(!expected||SceneUI.supplementVersion(existingId)!==expected)throw Error('场景已有人工修改，建议保留在原分析中。');
    SceneUI.applySupplement([{id:existingId,expected,patch:SceneAITasks.resultPatch(safe,current)}],account);
   }
   outputs.push(existingId);
  }else{
   const now=new Date().toISOString(),records=eligible.map((value,i)=>{const patch=result.dialogues?ExerciseData.patch(result,value.id):{...value,aiAnalysis:{model:result.model,generatedAt:result.generatedAt}},id='batch-'+row.id+'-'+i;return SceneData.normalizeScene({...row.scene,...patch,id,groupId:id,createdAt:row.createdAt,updatedAt:now})});
   SceneUI.collectScenes(records,account);outputs.push(...records.map(s=>s.groupId));
  }
  const collectionNotice=conflicts.size?'歧义句子保留在分析结果中。':eligible.length<candidates.length?'部分候选保留在分析结果中。':'';
  await rowUpdate(account,row.id,{outputs,state:'complete',uncertainRequest:false,error:collectionNotice});
  if(batch.autoQuery&&!batch.paused){
   for(const id of outputs){
    if(account!==owner()||batch.paused)break;if(await SceneAITasks.fingerprint({id:currentApiSettings().activeApiProfileId,...currentApiSettings()})!==batch.lookupHash)throw Error('查词配置已变化，已保存场景，未继续自动查询。');
    const scene=SceneUI.sceneGroups().find(g=>g.scene.groupId===id)?.scene;if(!scene)continue;
    if(batch.large&&!(scene.sourceRef?.method==='manual'||scene.sourceRef?.method==='teyvat'&&scene.sourceRef.evidence)){
     await rowUpdate(account,row.id,{error:collectionNotice+'已收集；来源尚无独立依据，未自动查词。'});continue;
    }
    for(const target of scene.learningTargets||[]){if(!target.phrase||!scene.quote.includes(target.phrase)||target.kind==='sentence')continue;
     const signature=id+'\0'+normalizeSearch(target.phrase),stored=(await read(account)).rows.find(r=>r.id===row.id);if(stored?.submitted?.includes(signature))continue;
     const matches=getHistory().filter(v=>[v.query,historyDisplayTitle(v)].some(q=>normalizeSearch(q)===normalizeSearch(target.phrase)));if(matches.length>1){await rowUpdate(account,row.id,{error:'存在多个已有词条，请在场景中选择关联；其他项目继续。'});continue}
     if(batch.used>=LOOKUP_LIMIT){await rowUpdate(account,row.id,{error:'本批20次查询预算已用完，其余学习重点保留。'});if(batch.large){pauseBatch(batch);await updatePlan(batch,plan=>{plan.stopReason='lookup-limit'});return 'complete'}break}
     if(!batch.large&&!matches.length&&!await waitForBatchRequest(batch))return 'complete';
     const reserved=await change(account,data=>{const rowLive=data.rows.find(r=>r.id===row.id),r=data.runs.find(r=>r.id===batch.id);if(!rowLive||!r||rowLive.state==='archived')throw Error('处理记录已改变。');rowLive.submitted=rowLive.submitted||[];if(r.used>=20||rowLive.submitted.includes(signature))return false;rowLive.submitted.push(signature);r.used++;batch.used=r.used;return true});if(!reserved){await rowUpdate(account,row.id,{error:'本批查询预算已用完或此项已提交，其他学习重点保留。'});break}
     try{
      const requestId=crypto.randomUUID();if(batch.large)batch.lookupRequest=requestId;
      const accepted=await SceneUI.queueSceneQueries(id,[target.phrase],{direction:'',note:'批量素材学习，重点解释此语境。',processingLookupId:requestId,processingOwner:account,processingProfileHash:batch.lookupHash,processingPlanId:batch.large?batch.id:'',entryIds:matches.length===1?{[normalizeSearch(target.phrase)]:matches[0].id}:{}});
      if(accepted.failed.length)throw Error('查词未提交，场景已保留，可从场景重试。');
      await waitForQuery(account,id,target.phrase);
     }catch(error){pauseBatch(batch);throw error}finally{
      if(batch.lookupRequest&&account===owner()){
       const queued=lookupQueue.find(item=>item.processingLookupId===batch.lookupRequest&&item.processingOwner===account);
       if(queued){queued.recovered=true;persistLookupTasks();renderLookupQueue()}
      }
      delete batch.lookupRequest;
     }
    }
   }
  }
  return 'complete';
 }
 function waitForQuery(account,groupId,query){return new Promise((resolve,reject)=>{
  const cleanup=()=>{clearTimeout(timer);document.removeEventListener('lexi-scene-task',check);document.removeEventListener('lexi-auth-context',check)},finish=error=>{cleanup();error?reject(error):resolve()},check=()=>{if(account!==owner())return finish(Error('账号已切换。'));const task=SceneUI.tasks().map(v=>v[1]).find(v=>v.request.sceneGroupId===groupId&&normalizeSearch(v.request.query)===normalizeSearch(query));if(task?.status==='complete')finish();else if(task?.status==='error')finish(Error(task.message||'查词未完成，本批暂停，场景和结果保留。'))},timer=setTimeout(()=>finish(Error('查询仍未完成，已暂停后续自动查询；现有任务保留。')),120000);
  document.addEventListener('lexi-scene-task',check);document.addEventListener('lexi-auth-context',check);check();
 })}
 document.addEventListener('paste',e=>{if(!visible()||e.target.closest('input,textarea,[contenteditable]')||document.querySelector('dialog[open]'))return;const files=SceneData.transferredFiles(e.clipboardData);if(files.length){e.preventDefault();receive(files).catch(err=>status(err.message))}},true);
 document.addEventListener('dragover',e=>{if(visible()&&[...(e.dataTransfer?.types||[])].includes('Files'))e.preventDefault()},true);
 document.addEventListener('drop',e=>{if(!visible()||document.querySelector('dialog[open]'))return;const files=SceneData.transferredFiles(e.dataTransfer);if(files.length){e.preventDefault();receive(files).catch(err=>status(err.message))}},true);
 document.addEventListener('lexi-auth-context',()=>{if(run)pauseBatch(run);selected.clear();release();stamp++;if(node)node.replaceChildren();if(activeView==='processing')open()});
 SceneAITasks.subscribe(schedule);
 root.ProcessingPage=Object.freeze({open,receive,read,start,refresh:schedule,async beforeLookup(id,planId){
  const batch=run;if(!batch?.large||batch.id!==planId||batch.lookupRequest!==id||!await waitForBatchRequest(batch))throw Error('连续批次已暂停，未发送查词请求。');
 },openSource(value){tab=['inbox','records','scenes'].includes(value)?value:'inbox';if(activeView==='processing')open();else showView('processing')}});if(activeView==='processing')open();
})(globalThis);
