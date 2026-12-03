(function attachSceneMedia(root){
  const SIZE=512*1024;
  const uploading=new Map(),downloading=new Map(),failures=new Map();
  async function request(action,payload,owner){
    if(cloudUser?.id!==owner)throw new Error('账号已切换，素材请求已停止。');
    const token=await cloudAccessToken();
    if(cloudUser?.id!==owner)throw new Error('账号已切换，素材请求已停止。');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch('/api/media-v2',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({action,...payload})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Object.assign(new Error(response.status===405?'云端素材同步暂时暂停，本机原件保留，请稍后手动重试。':data.error||`素材同步失败：HTTP ${response.status}`),{status:response.status});
      return data;
    }catch(error){if(controller.signal.aborted)throw new Error('素材同步超时，本机原文件未受影响，可以重试。');throw error}
    finally{clearTimeout(timer)}
  }
  const base64=bytes=>{
    let raw='';for(let start=0;start<bytes.length;start+=8192)raw+=String.fromCharCode(...bytes.subarray(start,start+8192));
    return btoa(raw);
  };
  async function upload(ref,onProgress=()=>{},{retry=false}={}){
    if(!cloudUser)throw new Error('素材已保存在本机；登录后可同步。');
    const owner=cloudUser.id,key=`${owner}:${ref.id}`;
    if(uploading.has(key))return uploading.get(key);
    const failureKey=`upload:${key}`;
    if(retry)failures.delete(failureKey);
    if(failures.has(failureKey))throw failures.get(failureKey);
    const work=(async()=>{
      if(typeof guardLegacyOwner==='function')await guardLegacyOwner(owner);
      const record=await SceneData.getFile(ref.id);
      if(record?.uploadedFor?.includes(owner)&&!retry)return;
      const info=await request('manifest',{id:ref.id,...(retry?{checkChunks:true}:{})},owner);
      const count=Math.ceil(ref.size/SIZE);
      if(info.manifest&&(info.manifest.size!==ref.size||info.manifest.mime!==ref.mime||info.manifest.chunks!==count))throw new Error('云端素材元信息不一致，已停止同步。');
      let pending=info.manifest?[]:Array.from({length:count},(_,i)=>i);
      if(info.manifest&&retry){
        if(!Array.isArray(info.missing)||info.missing.some(i=>!Number.isInteger(i)||i<0||i>=count)||new Set(info.missing).size!==info.missing.length)throw new Error('未能验证云端分片，未把此素材标记为已修复。');
        pending=info.missing;
      }
      if(info.manifest&&!record?.blob&&!pending.length)return;
      if(!record?.blob)throw new Error('本机缺少原始素材，无法上传。');
      if(pending.length){
        if(retry)await verify(ref,record.blob);
        for(let index=0;index<pending.length;index+=2){
          if(cloudUser?.id!==owner)throw new Error('账号已切换，素材同步已停止。');
          const chunks=[];
          for(const offset of pending.slice(index,index+2))chunks.push({index:offset,data:base64(new Uint8Array(await record.blob.slice(offset*SIZE,(offset+1)*SIZE).arrayBuffer()))});
          await request('put',{...ref,chunks},owner);onProgress(Math.round(Math.min(pending.length,index+2)/pending.length*100));
        }
        await request('complete',ref,owner);
      }
      if(cloudUser?.id!==owner)throw new Error('账号已切换，素材同步已停止。');
      failures.delete(`download:${key}`);
      if(!record.uploadedFor?.includes(owner))await SceneData.putRecord(ref.id,{...record,uploadedFor:[...new Set([...(record.uploadedFor||[]),owner])]});
      return pending.length?'uploaded':'verified';
    })();
    uploading.set(key,work);
    try{return await work}catch(error){failures.set(failureKey,error);throw error}finally{uploading.delete(key)}
  }
  async function verify(ref,blob){
    if(!blob||blob.size!==ref.size||blob.size<=0||blob.size>20*1024*1024)throw new Error('素材大小不匹配。');
    if(!ref.mime.startsWith('audio/')){
      const inspected=await SceneData.inspectFile(blob);
      if(inspected.ref.id!==ref.id||inspected.ref.mime!==ref.mime)throw new Error('素材完整性或类型校验失败。');
      return;
    }
    const bytes=new Uint8Array(await blob.arrayBuffer()),head=new TextDecoder('latin1').decode(bytes.slice(0,4096));
    const mime=head.startsWith('RIFF')&&head.slice(8,12)==='WAVE'?'audio/wav':head.startsWith('OggS')&&(/OpusHead|vorbis/.test(head))?'audio/ogg':head.startsWith('ID3')||(bytes[0]===255&&(bytes[1]&224)===224)?'audio/mpeg':'';
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(value=>value.toString(16).padStart(2,'0')).join('');
    if(mime!==ref.mime||hash!==ref.id)throw new Error('音频完整性或类型校验失败。');
  }
  async function resolve(ref,{refresh=false,localOnly=false}={}){
    const cached=await SceneData.getFile(ref.id);if(cached?.blob&&!refresh)return cached;
    if(localOnly)throw new Error('此设备尚无素材，打开原素材时再下载。');
    if(!cloudUser)throw new Error('本机没有此素材，请登录原账号后加载。');
    const owner=cloudUser.id,key=`${owner}:${ref.id}`;
    if(downloading.has(key))return downloading.get(key);
    const failureKey=`download:${key}`;
    if(refresh)failures.delete(failureKey);
    if(failures.has(failureKey))throw failures.get(failureKey);
    const work=(async()=>{
      const {manifest}=await request('manifest',{id:ref.id},owner);
      if(!manifest||manifest.size!==ref.size||manifest.mime!==ref.mime||manifest.chunks!==Math.ceil(ref.size/SIZE))throw new Error('素材尚未同步完整，请在原设备重试上传。');
      const parts=[];
      for(let index=0;index<manifest.chunks;index+=2){
        if(cloudUser?.id!==owner)throw new Error('账号已切换，素材下载已停止。');
        const indexes=Array.from({length:Math.min(2,manifest.chunks-index)},(_,offset)=>index+offset);
        const {chunks}=await request('get',{id:ref.id,indexes},owner);
        for(const expected of indexes){
          const chunk=chunks?.find(item=>item.index===expected);if(!chunk)throw new Error('素材分片缺失，请重试同步。');
          const raw=atob(chunk.data),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
          parts.push(bytes);
        }
      }
      const blob=new Blob(parts,{type:ref.mime});
      await verify(ref,blob);
      if(cloudUser?.id!==owner)throw new Error('账号已切换，素材下载已停止。');
      const record={ref,blob,uploadedFor:[owner]};await SceneData.putRecord(ref.id,record);return record;
    })();
    downloading.set(key,work);
    try{return await work}catch(error){failures.set(failureKey,error);throw error}finally{downloading.delete(key)}
  }
  root.SceneMedia={upload,resolve,verify};
})(globalThis);
