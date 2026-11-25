import { createInterface } from 'node:readline/promises';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { upstreamFailure } from '../upstream-error.js';
import { finishChatboxStream } from './hybgzs-local-relay.mjs';

const origin = new URL(process.argv[2]);
const isWorker = /^lexi-hybgzs-connection\.[a-z0-9-]+\.workers\.dev$/.test(origin.hostname) && origin.pathname === '/';
const isLexi = (origin.hostname === 'ai-vocab-tool.pages.dev' ||
  /^[a-z0-9-]+\.ai-vocab-tool\.pages\.dev$/.test(origin.hostname)) &&
  /^\/api\/hybgzs-connection\/?$/.test(origin.pathname);
if (origin.protocol !== 'https:' || !(isWorker || isLexi) ||
    origin.username || origin.password || origin.port || origin.search || origin.hash) {
  throw new Error('请输入已部署的 Lexi Cloudflare Worker HTTPS 地址。');
}

const reader = createInterface({input:process.stdin, crlfDelay:Infinity});
const secrets = [];
for await (const line of reader) {
  if (line.length > 256) throw new Error('凭据格式错误。');
  secrets.push(line.trim());
  if (secrets.length === 2) break;
}
reader.close();
const [connectorToken, upstreamKey] = secrets.splice(0);
if (!/^[A-Za-z0-9_-]{32,}$/.test(connectorToken || '') || !/^sk-[A-Za-z0-9_-]+$/.test(upstreamKey || '')) {
  throw new Error('缺少电脑配对码或黑与白令牌。');
}

const socketURL = new URL(isWorker ? '/connect' : '/api/hybgzs-connection/connect', origin);
socketURL.protocol = 'wss:';
const stopping = new AbortController();
process.once('SIGINT', ()=>stopping.abort());
process.once('SIGTERM', ()=>stopping.abort());

async function processModel(socket, job, signal) {
  const {id, path, body} = job;
  const isList = path === '/v1/models';
  if (!isList && (path !== '/v1/chat/completions' || body?.model !== 'claude-sonnet-5-5' || !Array.isArray(body.messages))) {
    throw new Error('Unsupported request');
  }
  const emit = (type, fields) => {
    if (socket.readyState === WebSocket.OPEN && !signal.aborted) socket.send(JSON.stringify({id,type,...fields}));
  };
  const upstream = await fetch(`https://ai.hybgzs.com${path}`, {
    method:isList?'GET':'POST',
    headers:{Authorization:`Bearer ${upstreamKey}`, 'Content-Type':'application/json'},
    body:isList?undefined:JSON.stringify(body),
    redirect:'manual',
    signal,
  });
  const headers = {};
  for (const name of ['Content-Type', 'X-Oneapi-Request-Id', 'CF-Ray']) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  if (!upstream.ok) {
    let excerpt = '';
    const decoder = new TextDecoder();
    if (upstream.body) for await (const chunk of upstream.body) {
      excerpt += decoder.decode(chunk,{stream:true});
      if (excerpt.length >= 65_536) break;
    }
    const diagnostic = upstreamFailure(upstream,excerpt,upstreamKey,'connector');
    const requestReference = [headers['X-Oneapi-Request-Id'], headers['CF-Ray']]
      .find(value => /^[A-Za-z0-9-]{5,64}$/.test(value || '') && !value.includes(upstreamKey));
    const message = requestReference ? `${diagnostic.error}（请求编号 ${requestReference}）` : diagnostic.error;
    emit('head',{status:upstream.status >= 400 ? upstream.status : 502, headers:{...headers, 'Content-Type':'application/json'}});
    emit('data',{text:JSON.stringify({error:{message,code:diagnostic.code}})});
    return emit('end');
  }
  let stream = upstream.body;
  if (stream && !isList && (headers['Content-Type'] || '').includes('text/event-stream')) {
    stream = finishChatboxStream(stream,body.model);
  }
  emit('head',{status:upstream.status,headers});
  if (stream) {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      while (socket.bufferedAmount > 128 * 1024) await delay(25, undefined, {signal});
      const text = decoder.decode(chunk,{stream:true});
      if (text) emit('data',{text});
    }
    const tail = decoder.decode();
    if (tail) emit('data',{text:tail});
  }
  emit('end');
}

while (!stopping.signal.aborted) {
  const jobs = new Map();
  const socket = new WebSocket(socketURL,['lexi-model-connection-v1',connectorToken]);
  const onStop = () => socket.close();
  stopping.signal.addEventListener('abort',onStop,{once:true});
  socket.addEventListener('message',event=>{
    let job;
    try { job = JSON.parse(event.data); } catch { return; }
    if (job?.type === 'ready') return console.log('电脑已连到 Cloudflare，Lexi 多端连接就绪。');
    if (!job?.id) return;
    if (job.type === 'cancel') return jobs.get(job.id)?.abort();
    if (job.type !== 'request' || jobs.has(job.id)) return;
    if (jobs.size >= 2) return socket.send(JSON.stringify({id:job.id,type:'error'}));
    const controller = new AbortController();
    jobs.set(job.id,controller);
    const signal = AbortSignal.any([controller.signal,stopping.signal,AbortSignal.timeout(110_000)]);
    processModel(socket,job,signal).catch(()=>{
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({id:job.id,type:'error'}));
    }).finally(()=>jobs.delete(job.id));
  });
  await Promise.race([once(socket,'close'), once(socket,'error')]).catch(()=>{});
  for (const controller of jobs.values()) controller.abort();
  if (socket.readyState < WebSocket.CLOSING) socket.close();
  stopping.signal.removeEventListener('abort',onStop);
  if (!stopping.signal.aborted) {
    console.log('电脑与 Cloudflare 的连接断开，稍后重试。');
    await delay(8_000,undefined,{signal:stopping.signal}).catch(()=>{});
  }
}
