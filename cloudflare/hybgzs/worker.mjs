const allowedOrigins = new Set(['https://ai-vocab-tool.pages.dev', 'https://web.chatboxai.app']);
const methods = new Map([['/v1/models', 'GET'], ['/v1/chat/completions', 'POST']]);
const maxBodyBytes = 13 * 1024 * 1024;
const maxResultBytes = 4 * 1024 * 1024;
const protocol = 'lexi-model-connection-v1';

const jsonError = (status, message) => Response.json({error: {message}}, {status});

async function matches(actual, secret) {
  if (!actual || !secret || actual.length !== secret.length) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([actual, secret].map(value =>
    crypto.subtle.digest('SHA-256', encoder.encode(value))));
  return crypto.subtle.timingSafeEqual(left, right);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/connect') {
      const [name, credential] = (request.headers.get('Sec-WebSocket-Protocol') || '').split(',').map(value=>value.trim());
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
          name !== protocol || !await matches(credential, env.CONNECTOR_TOKEN)) {
        return jsonError(401, '连接助手鉴权失败。');
      }
      const headers = new Headers(request.headers);
      headers.set('Sec-WebSocket-Protocol', protocol);
      return env.CONNECTION.getByName('private-connector').fetch(new Request(request, {headers}));
    }

    const origin = request.headers.get('Origin');
    if (origin && !allowedOrigins.has(origin)) return jsonError(403, '此网页来源未获许可。');
    const method = methods.get(path);
    if (!method || new URL(request.url).search) return jsonError(404, '找不到模型接口。');
    const headers = new Headers({'Cache-Control':'no-store'});
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS' && origin) {
      headers.set('Access-Control-Allow-Methods', method);
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      return new Response(null, {status:204, headers});
    }
    let result;
    if (request.method !== method) result = jsonError(405, '请求方法不正确。');
    else if (!await matches(request.headers.get('Authorization'), env.API_TOKEN && `Bearer ${env.API_TOKEN}`)) {
      result = jsonError(401, '模型连接码无效。');
    } else {
      const forwarded = new Headers();
      if (origin) forwarded.set('Origin', origin);
      result = await env.CONNECTION.getByName('private-connector').fetch(new Request(request, {headers:forwarded}));
    }
    for (const name of ['Content-Type', 'X-Oneapi-Request-Id', 'CF-Ray']) {
      const value = result.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (origin) headers.set('Access-Control-Expose-Headers', 'X-Oneapi-Request-Id, CF-Ray');
    return new Response(result.body, {status:result.status, headers});
  },
};

async function readPayload(request) {
  let size = 0;
  const decoder = new TextDecoder();
  let body = '';
  for await (const chunk of request.body || []) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new Error('too large');
    body += decoder.decode(chunk, {stream:true});
  }
  return body + decoder.decode();
}

export class ModelConnection {
  pending = new Map();

  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/connect') return this.connect();
    if (!this.state.getWebSockets().length) return jsonError(503, '电脑连接助手不在线，请确认电脑已开机联网。');
    if (this.pending.size >= 2) return jsonError(429, '本机连接已有两个请求在处理。');
    let body;
    try { body = request.method === 'POST' ? JSON.parse(await readPayload(request)) : null; }
    catch { return jsonError(400, '模型请求格式错误或图片总大小超过限制。'); }
    if (request.method === 'POST' && (body?.model !== 'claude-sonnet-5-5' || !Array.isArray(body.messages))) {
      return jsonError(400, '此连接目前只接受 claude-sonnet-5-5。');
    }
    if (this.pending.size >= 2) return jsonError(429, '本机连接已有两个请求在处理。');
    const socket = this.state.getWebSockets().find(value=>value.readyState === WebSocket.OPEN);
    if (!socket) return jsonError(503, '电脑连接助手不在线。');
    const id = crypto.randomUUID();
    return new Promise(resolve=>{
      const settle = () => this.finish(id, 504, '等待电脑助手超时。', true);
      const timer = setTimeout(settle, 115_000);
      this.pending.set(id, {socket, resolve, timer, bytes:0});
      try {
        socket.send(JSON.stringify({type:'request', id, path, body, origin:request.headers.get('Origin')}));
      } catch {
        this.finish(id, 503, '电脑连接助手暂时断开。');
      }
    });
  }

  connect() {
    if (this.state.getWebSockets().length >= 4) return jsonError(429, '连接设备过多。');
    const {0:client,1:server} = new WebSocketPair();
    this.state.acceptWebSocket(server);
    server.send('{"type":"ready"}');
    return new Response(null, {status:101, webSocket:client, headers:{'Sec-WebSocket-Protocol':protocol}});
  }

  webSocketClose(socket) {
    for (const [id, pending] of this.pending) {
      if (pending.socket === socket) this.finish(id, 503, '电脑连接助手中途断开。');
    }
  }

  webSocketError(socket) {
    this.webSocketClose(socket);
  }

  webSocketMessage(socket, raw) {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    const {id, type, status} = message;
    const item = this.pending.get(id);
    if (!item || item.socket !== socket) return;
    if (type === 'head' && !item.stream && Number.isInteger(status) && status >= 200 && status <= 599) {
      if (status === 204 || status === 205 || status === 304) return this.finish(id, 502, '黑与白未返回模型数据。', true);
      const headers = new Headers();
      for (const name of ['Content-Type', 'X-Oneapi-Request-Id', 'CF-Ray']) {
        const value = message.headers?.[name];
        if (typeof value === 'string' && value.length <= 200 && !/[\r\n]/.test(value)) headers.set(name, value);
      }
      item.resolve(new Response(new ReadableStream({
        start: controller=>{ item.stream = controller; },
        cancel: ()=>this.finish(id, 499, '', true),
      }), {status, headers}));
    } else if (type === 'data' && item.stream && typeof message.text === 'string') {
      const bytes = new TextEncoder().encode(message.text);
      item.bytes += bytes.length;
      if (item.bytes > maxResultBytes) return this.finish(id, 502, '模型回复体积过大。', true);
      item.stream.enqueue(bytes);
    } else if (type === 'end' && item.stream) this.finish(id);
    else if (type === 'error') this.finish(id, 502, '电脑助手未取得可读的黑与白响应。');
  }

  finish(id, status, message, cancel = false) {
    const item = this.pending.get(id);
    if (!item) return;
    this.pending.delete(id);
    clearTimeout(item.timer);
    if (cancel && item.socket.readyState === WebSocket.OPEN) {
      try { item.socket.send(JSON.stringify({type:'cancel', id})); } catch {}
    }
    if (!item.stream) item.resolve(jsonError(status || 502, message || '响应未完成。'));
    else if (status && status !== 499) item.stream.error(new Error(message));
    else if (!status) item.stream.close();
  }
}
