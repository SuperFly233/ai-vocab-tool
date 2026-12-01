(function attachLookupTasks(root){
  const timestamp=value=>{
    const time=new Date(value||0).getTime();
    return Number.isFinite(time)?time:0;
  };
  const text=value=>String(value??'').trim();
  const normalizedText=value=>text(value).toLocaleLowerCase().replace(/\s+/g,' ');

  function requestSignature(request={}){
    const folders=[...new Set((Array.isArray(request.folderIds)?request.folderIds:[]).map(text).filter(Boolean))].sort();
    return [
      normalizedText(request.query),
      normalizedText(request.direction),
      normalizedText(request.note),
      text(request.existingId),
      folders.join(','),
      ...(text(request.sceneGroupId)?[text(request.sceneGroupId)]:[]),
    ].join('\u001f');
  }

  function normalizeRequest(request={}){
    if(!request||typeof request!=='object'||Array.isArray(request))return null;
    const query=text(request.query);
    if(!query)return null;
    const folderIds=[...new Set((Array.isArray(request.folderIds)?request.folderIds:[]).map(text).filter(Boolean))];
    const normalized={
      query,
      existingId:request.existingId??null,
      direction:text(request.direction),
      note:text(request.note),
      ...(typeof request.userNote==='string'?{userNote:text(request.userNote)}:{}),
      folderIds,
      queuedAt:text(request.queuedAt),
      startedAt:text(request.startedAt),
      ...(text(request.sceneGroupId)?{sceneGroupId:text(request.sceneGroupId)}:{}),
      ...(text(request.batchId)?{batchId:text(request.batchId)}:{}),
      ...(text(request.exerciseLookupId)?{exerciseLookupId:text(request.exerciseLookupId),exerciseOwner:text(request.exerciseOwner)}:{}),
      ...(text(request.processingLookupId)?{processingLookupId:text(request.processingLookupId),processingOwner:text(request.processingOwner),processingProfileHash:text(request.processingProfileHash),processingPlanId:text(request.processingPlanId)}:{}),
    };
    normalized.signature=requestSignature(normalized);
    return normalized;
  }

  function editorNote(request={}){
    if(typeof request.userNote==='string')return text(request.userNote);
    // Old scene tasks contain model-only context; it is unsafe to infer the user's text from it.
    return text(request.sceneGroupId)?'':text(request.note);
  }

  function normalizeSnapshot(value={}){
    const active=normalizeRequest(value?.active);
    const seen=new Set(active?[active.signature]:[]);
    const queue=[];
    (Array.isArray(value?.queue)?value.queue:[]).forEach(item=>{
      const request=normalizeRequest(item);
      if(!request||seen.has(request.signature))return;
      seen.add(request.signature);
      queue.push(request);
    });
    return {active,queue,savedAt:text(value?.savedAt)};
  }

  function historyTime(item={}){
    return Math.max(timestamp(item.lookupCompletedAt),timestamp(item.updatedAt),timestamp(item.createdAt));
  }

  function isPlainLegacyRequest(request={}){
    return !text(request.existingId)
      && !text(request.direction)
      && !text(request.note)
      && !(Array.isArray(request.folderIds)&&request.folderIds.length);
  }

  function resolveCompletion(left={},right={}){
    const leftTime=timestamp(left.lookupCompletedAt);
    const rightTime=timestamp(right.lookupCompletedAt);
    if(leftTime!==rightTime)return leftTime>rightTime
      ? {lookupSignature:text(left.lookupSignature),lookupCompletedAt:text(left.lookupCompletedAt)}
      : {lookupSignature:text(right.lookupSignature),lookupCompletedAt:text(right.lookupCompletedAt)};
    const winner=text(left.lookupSignature)>=text(right.lookupSignature)?left:right;
    return {lookupSignature:text(winner.lookupSignature),lookupCompletedAt:text(winner.lookupCompletedAt)};
  }

  function requestAlreadyCompleted(request,history){
    if(!timestamp(request?.startedAt))return false;
    const signature=text(request.signature)||requestSignature(request);
    const query=normalizedText(request.query);
    return (Array.isArray(history)?history:[]).some(item=>{
      const completedSignature=text(item?.lookupSignature);
      if(completedSignature)return completedSignature===signature&&timestamp(item?.lookupCompletedAt)>=timestamp(request.startedAt);
      if(historyTime(item)<timestamp(request.startedAt))return false;
      return isPlainLegacyRequest(request)&&normalizedText(item?.query)===query;
    });
  }

  function recoverRequests(snapshot,history=[]){
    const normalized=normalizeSnapshot(snapshot);
    const requests=[];
    if(normalized.active&&!requestAlreadyCompleted(normalized.active,history))requests.push({...normalized.active,recovered:true});
    requests.push(...normalized.queue.filter(item=>!requestAlreadyCompleted(item,history)).map(item=>({...item,recovered:true})));
    const seen=new Set();
    return requests.filter(item=>{
      if(seen.has(item.signature))return false;
      seen.add(item.signature);
      return true;
    });
  }

  root.LookupTasks=Object.freeze({requestSignature,normalizeRequest,normalizeSnapshot,recoverRequests,requestAlreadyCompleted,resolveCompletion,editorNote});
})(typeof globalThis==='object'?globalThis:this);
