const worker = 'https://lexi-hybgzs-connection.superflycn0829.workers.dev';
const prefix = '/api/hybgzs-connection';
const methods = new Map([
  ['/v1/models', ['GET', 'OPTIONS']],
  ['/v1/chat/completions', ['POST', 'OPTIONS']],
  ['/connect', ['GET']],
]);

export async function onRequest({request}) {
  const url = new URL(request.url);
  const path = url.pathname.slice(prefix.length);
  if (url.search || !methods.get(path)?.includes(request.method)) {
    return Response.json({error:{message:'找不到模型连接接口。'}}, {status:404});
  }
  const headers = new Headers();
  for (const name of [
    'Authorization', 'Content-Type', 'Origin', 'Access-Control-Request-Method', 'Access-Control-Request-Headers',
    'Upgrade', 'Sec-WebSocket-Protocol', 'Sec-WebSocket-Key', 'Sec-WebSocket-Version',
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return fetch(worker + path, {
    method:request.method, headers, body:request.body, redirect:'manual',
  });
}
