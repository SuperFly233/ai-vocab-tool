import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRelay } from './hybgzs-local-relay.mjs';
import { request, transportFor } from '../provider-client.js';

const origin = 'https://ai-vocab-tool.pages.dev';
const chatbox = 'https://web.chatboxai.app';
const upstreamKey = 'sk-fake-upstream';
const sessionKey = 'lexi-local-fake';
const authorization = `Bearer ${sessionKey}`;
const expectedModel = 'claude-sonnet-5-5';
const upstreamCalls = [];
const upstream = async (url, options) => {
  upstreamCalls.push(url);
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.Authorization, `Bearer ${upstreamKey}`);
  if (options.method === 'GET') return Response.json({data:[{id:expectedModel}]});
  const payload = JSON.parse(options.body);
  if (payload.model !== expectedModel) return Response.json(
    {error:{message:`Invalid: ${upstreamKey}`}}, {status:401,headers:{'X-Oneapi-Request-Id':'fixture-id'}},
  );
  if (payload.stream) return new Response(
    'data: {"choices":[{"delta":{"content":"pong"}}]}\n\n'+(payload.incomplete?'':'data: [DONE]\n\n'),
    {headers:{'Content-Type':'text/event-stream'}},
  );
  return Response.json({model:expectedModel,choices:[{message:{content:'OK'}}]});
};

const server = createRelay({upstreamKey,sessionKey,allowedOrigins:new Set([origin,chatbox]),send:upstream});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const apiUrl = 'http://127.0.0.1:17654/v1/chat/completions';
const realFetch = globalThis.fetch;
try {
  const blocked = await realFetch(`${base}/v1/models`,{headers:{Origin:'https://unauthorized.example',Authorization:authorization}});
  assert.equal(blocked.status,403);
  assert.equal(blocked.headers.get('Access-Control-Allow-Origin'),null);
  const badKey = await realFetch(`${base}/v1/models`,{headers:{Origin:origin,Authorization:'Bearer wrong'}});
  assert.equal(badKey.status,401);
  const badPath = await realFetch(`${base}/v1/models?url=https://unauthorized.example`,{headers:{Origin:origin,Authorization:authorization}});
  assert.equal(badPath.status,404);
  assert.equal(upstreamCalls.length,0);

  const preflight = await realFetch(`${base}/v1/chat/completions`,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST'}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'),/Authorization/);

  assert.equal(transportFor({apiUrl,apiKey:sessionKey}),'local');
  assert.equal(transportFor({apiUrl:`${apiUrl}?other=1`,apiKey:sessionKey}),null);
  globalThis.fetch = (url,options) => {
    assert.equal(options.targetAddressSpace,'loopback');
    return realFetch(new URL(new URL(url).pathname,base),{...options,headers:{...options.headers,Origin:origin}});
  };
  const profile = {apiUrl,apiKey:sessionKey,model:expectedModel};
  const models = await request('models',profile);
  assert.deepEqual(await models.json(),{models:[expectedModel]});
  assert.equal(models.headers.get('X-Lexi-Request-Path'),'local');
  const test = await request('test-profile',profile);
  assert.equal((await test.json()).model,expectedModel);

  const response = await request('followup',{...profile,question:'ping',result:{},stream:true});
  assert.match(await response.text(),/"delta":"pong"/);
  const failure = await request('test-profile',{...profile,model:'unsupported'});
  assert.equal(failure.status,401);
  assert.doesNotMatch(await failure.text(),/sk-fake-upstream/);
  assert.equal(upstreamCalls.length,4);
  const chatboxRequest = incomplete => realFetch(`${base}/v1/chat/completions`, {
    method:'POST', headers:{Origin:chatbox,Authorization:authorization,'Content-Type':'application/json'},
    body:JSON.stringify({model:expectedModel,stream:true,incomplete}),
  });
  assert.match(await (await chatboxRequest(false)).text(),/"finish_reason":"stop"[^\n]*\n\ndata: \[DONE\]/);
  assert.doesNotMatch(await (await chatboxRequest(true)).text(),/finish_reason/);
  console.log('Lexi loopback connection verified: origin checks, model list, completion, streaming, redaction.');
} finally {
  globalThis.fetch = realFetch;
  server.close();
}
