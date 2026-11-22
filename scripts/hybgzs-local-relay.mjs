import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { upstreamFailure } from '../upstream-error.js';

const host = '127.0.0.1';
const port = 17654;
const maxBodyBytes = 13 * 1024 * 1024;
const routes = new Map([
  ['/v1/models', 'GET'],
  ['/v1/chat/completions', 'POST'],
]);

export function finishChatboxStream(body, model) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const pendingChoices = new Set();
  const finishedChoices = new Set();
  let buffer = '';
  let failed = false;

  function forward(line, controller) {
    if (line.startsWith('data:')) {
      const data = line.slice(5).trim();
      if (data === '[DONE]' && !failed) {
        const choices = [...pendingChoices].filter(index => !finishedChoices.has(index))
          .map(index => ({ index, delta: {}, finish_reason: 'stop' }));
        if (choices.length) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({model, choices})}\n\n`));
        }
      } else if (data && data !== '[DONE]') {
        try {
          const chunk = JSON.parse(data);
          if (chunk.error) failed = true;
          for (const choice of chunk.choices || []) {
            const index = choice.index ?? 0;
            if (choice.delta?.content) pendingChoices.add(index);
            if (choice.finish_reason) finishedChoices.add(index);
          }
        } catch {
          failed = true;
        }
      }
    }
    controller.enqueue(encoder.encode(`${line}\n`));
  }

  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, {stream:true});
      const lines = buffer.split('\n');
      buffer = lines.pop();
      if (buffer.length > 1_000_000) throw new Error('SSE frame too large');
      for (const line of lines) forward(line, controller);
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer) forward(buffer, controller);
    },
  }));
}

export function createRelay({ upstreamKey, sessionKey, allowedOrigins, send = fetch }) {
  const expectedAuthorization = Buffer.from(`Bearer ${sessionKey}`);

  return createServer(async (req, res) => {
    const fail = (status, message) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: { message } }));
    };

    const origin = req.headers.origin;
    if (req.headers.host !== `${host}:${req.socket.localPort}` || !allowedOrigins.has(origin)) {
      return fail(403, '本机连接来源未获许可。');
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    const method = routes.get(req.url);
    if (!method) return fail(404, '未知的模型接口。');
    if (req.method === 'OPTIONS' && req.headers['access-control-request-method'] === method) {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': method,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      });
      return res.end();
    }
    if (req.method !== method) return fail(405, '请求方法不匹配。');
    const actualAuthorization = Buffer.from(req.headers.authorization || '');
    if (actualAuthorization.length !== expectedAuthorization.length ||
        !timingSafeEqual(actualAuthorization, expectedAuthorization)) {
      return fail(401, '本机连接码无效。请使用当前运行窗口显示的连接码。');
    }

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 120_000);
    res.once('close', () => abort.abort());
    try {
      let body;
      if (method === 'POST') {
        if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
          return fail(415, '需要 JSON 格式的请求。');
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > maxBodyBytes) {
            res.setHeader('Connection', 'close');
            return fail(413, '请求超过本机连接支持的大小。');
          }
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
      const result = await send(`https://ai.hybgzs.com${req.url}`, {
        method,
        headers: { Authorization: `Bearer ${upstreamKey}`, 'Content-Type': 'application/json' },
        redirect: 'manual',
        body,
        signal: abort.signal,
      });
      const responseHeaders = {
        'Content-Type': result.headers.get('Content-Type') || 'application/octet-stream',
        'Access-Control-Expose-Headers': 'X-Oneapi-Request-Id, CF-Ray',
      };
      for (const name of ['X-Oneapi-Request-Id', 'CF-Ray']) {
        const value = result.headers.get(name);
        if (value) responseHeaders[name] = value;
      }
      if (!result.ok) {
        const status = result.status >= 400 ? result.status : 502;
        const decoder = new TextDecoder();
        let preview = '';
        if (result.body) {
          for await (const chunk of result.body) {
            preview += decoder.decode(chunk, { stream: true });
            if (preview.length >= 65_536) break;
          }
          preview += decoder.decode();
        }
        const diagnostic = upstreamFailure(result, preview, upstreamKey, 'browser');
        res.writeHead(status, { ...responseHeaders, 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          error: { message: result.status < 400 ? '黑与白返回了重定向。' : diagnostic.error },
        }));
      }
      res.writeHead(result.status, responseHeaders);
      let output = result.body;
      if (output && origin === 'https://web.chatboxai.app' && body &&
          responseHeaders['Content-Type'].includes('text/event-stream')) {
        const {model} = JSON.parse(body);
        output = finishChatboxStream(output, model);
      }
      if (output) await pipeline(Readable.fromWeb(output), res);
      else res.end();
    } catch {
      if (!res.destroyed) fail(502, '本机连接无法读取黑与白 API 响应。');
    } finally {
      clearTimeout(timer);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const allowedOrigins = new Set(['https://ai-vocab-tool.pages.dev', 'http://127.0.0.1:8794']);
  for (const option of process.argv.slice(2)) {
    if (option === '--chatbox-web') {
      allowedOrigins.add('https://web.chatboxai.app');
      continue;
    }
    const url = new URL(option);
    if (url.origin !== option || url.protocol !== 'https:' ||
        !/^[a-z0-9-]+\.ai-vocab-tool\.pages\.dev$/.test(url.hostname)) {
      throw new Error('预览来源需使用该 Lexi Pages 项目的 HTTPS 域名。');
    }
    allowedOrigins.add(option);
  }
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 512) throw new Error('黑与白令牌输入过长。');
  }
  const upstreamKey = input.trim();
  input = '';
  if (!/^sk-[A-Za-z0-9_-]+$/.test(upstreamKey)) throw new Error('没有收到有效格式的黑与白令牌。');
  const sessionKey = `lexi-local-${randomBytes(18).toString('base64url')}`;
  const server = createRelay({ upstreamKey, sessionKey, allowedOrigins });
  server.listen(port, host, () => {
    console.log(`Lexi API URL  http://${host}:${port}/v1/chat/completions`);
    console.log(`Lexi API Key  ${sessionKey}`);
    console.log('Lexi Model    claude-sonnet-5-5');
  });
}
