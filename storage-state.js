(function attachStorageState(root){
  const compressedPrefix='lexi-zlib-v1:';
  const compactKeys=new Set(['ai_vocab_tool_history_v1','ai_vocab_tool_history_tombstones_v1','ai_vocab_tool_settings_v1','ai_vocab_tool_lookup_tasks_v1']);
  const decoded=new Map();

  function decodeValue(key,value){
    if(!compactKeys.has(key)||!value?.startsWith(compressedPrefix))return value;
    const cached=decoded.get(key);
    if(cached?.encoded===value)return cached.plain;
    if(!root.fflate)throw new Error('本机压缩数据暂不可读，请更新页面后重试。');
    const bytes=Uint8Array.from(atob(value.slice(compressedPrefix.length)),char=>char.charCodeAt(0));
    const plain=root.fflate.strFromU8(root.fflate.unzlibSync(bytes));
    decoded.set(key,{encoded:value,plain});
    return plain;
  }

  function encodeValue(key,value){
    if(!compactKeys.has(key)||!root.fflate||!value||value.length<32768||value.startsWith(compressedPrefix))return value;
    const bytes=root.fflate.zlibSync(root.fflate.strToU8(value));
    let binary='';
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const encoded=compressedPrefix+btoa(binary);
    if(encoded.length>=value.length)return value;
    decoded.set(key,{encoded,plain:value});
    return encoded;
  }

  function writeWithQuotaRecovery(storage,changes){
    for(const {key} of asChanges(changes)){
      if(!compactKeys.has(key))continue;
      const current=readValue(storage,key);
      if(!current.ok)return {ok:false,failedKey:key,rollbackOk:true,error:current.error};
    }
    const initial=writeBatch(storage,changes);
    if(initial.ok||!initial.rollbackOk||!isQuotaError(initial.error)||!root.fflate)return initial;
    try{
      const retry=new Map(asChanges(changes).map(({key,value})=>[key,value]));
      for(const key of compactKeys){
        const value=retry.has(key)?retry.get(key):storage.getItem(key);
        const encoded=encodeValue(key,value);
        if(encoded!==value)retry.set(key,encoded);
      }
      if([...retry].every(([key,value])=>value===changes.find(change=>change.key===key)?.value))return initial;
      return writeBatch(storage,[...retry].map(([key,value])=>({key,value})));
    }catch{return initial}
  }

  function verifyReadable(storage){
    for(const key of compactKeys){
      const value=readValue(storage,key);
      if(!value.ok)throw value.error;
    }
  }

  function asChanges(changes=[]){
    return (Array.isArray(changes)?changes:[])
      .filter(change=>change&&String(change.key||''))
      .map(change=>({key:String(change.key),value:change.value===null?null:String(change.value)}));
  }

  function writeBatch(storage,changes=[]){
    const normalized=asChanges(changes);
    const snapshots=new Map();
    let failedKey='';
    try{
      normalized.forEach(change=>{
        if(!snapshots.has(change.key))snapshots.set(change.key,storage.getItem(change.key));
      });
      // Free space within this batch before writing larger values at the quota boundary.
      const ordered=[...normalized].sort((a,b)=>{
        const delta=change=>(change.value?.length||0)-(snapshots.get(change.key)?.length||0);
        return delta(a)-delta(b);
      });
      (snapshots.size===normalized.length?ordered:normalized).forEach(change=>{
        failedKey=change.key;
        if(change.value===null)storage.removeItem(change.key);
        else storage.setItem(change.key,change.value);
      });
      return {ok:true,failedKey:'',rollbackOk:true,error:null};
    }catch(error){
      let rollbackOk=true;
      [...snapshots.entries()].sort(([a,av],[b,bv])=>{
        try{return ((av?.length||0)-(storage.getItem(a)?.length||0))-((bv?.length||0)-(storage.getItem(b)?.length||0))}catch{return 0}
      }).forEach(([key,value])=>{
        try{
          if(value===null)storage.removeItem(key);
          else storage.setItem(key,value);
        }catch{
          rollbackOk=false;
        }
      });
      return {ok:false,failedKey,rollbackOk,error};
    }
  }

  function readValue(storage,key,fallback=null){
    try{
      const value=decodeValue(String(key),storage.getItem(String(key)));
      return {ok:true,value:value===null?fallback:value,error:null};
    }catch(error){
      return {ok:false,value:fallback,error};
    }
  }

  function isQuotaError(error){
    const name=String(error?.name||'').toLowerCase();
    const code=Number(error?.code||0);
    const message=String(error?.message||error||'').toLowerCase();
    return name==='quotaexceedederror'||code===22||code===1014||/quota|storage.*full|disk.*full/.test(message);
  }

  function historyJSON(items=[]){
    return JSON.stringify(items.map(item=>{
      const first=item?.rolls?.[0]?.result;
      if(!first||JSON.stringify(item.result)!==JSON.stringify(first))return item;
      const {result,...rest}=item;
      return rest;
    }));
  }

  root.StorageState=Object.freeze({readValue,writeBatch,writeWithQuotaRecovery,verifyReadable,isQuotaError,historyJSON});
})(typeof globalThis==='object'?globalThis:this);
