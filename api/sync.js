const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://uoifrqehkfvpzqojaazh.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_G-_4O-n-Q73TbJ4R2YmG9w_7WlKHC80';
const CLOUD_KEYS = new Set([
  'ai_vocab_tool_history',
  'ai_vocab_tool_history_tombstones',
  'ai_vocab_tool_settings',
  'ai_vocab_tool_theme',
  'ai_vocab_tool_layout',
  'ai_vocab_tool_logs',
]);

function json(response, status, body) {
  response.status(status).json(body);
}

function authToken(request) {
  return String(request.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

async function supabaseFetch(path, token, options = {}) {
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.prefer) headers.Prefer = options.prefer;
  const upstream = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers,
  });
  const text = await upstream.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { error: text }; }
  if (!upstream.ok) {
    const error = new Error(body?.message || body?.error || upstream.statusText || 'Supabase request failed');
    error.status = upstream.status;
    error.details = body;
    throw error;
  }
  return body;
}

async function currentUser(token) {
  return supabaseFetch('/auth/v1/user', token);
}

function allowedKeys(keys = []) {
  return [...new Set(keys.filter(key => CLOUD_KEYS.has(key)))];
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    json(response, 405, { error: 'Method not allowed' });
    return;
  }

  const token = authToken(request);
  if (!token) {
    json(response, 401, { error: 'Missing Supabase access token' });
    return;
  }

  try {
    const user = await currentUser(token);
    const payload = request.body || {};

    if (payload.action === 'select') {
      const keys = allowedKeys(payload.keys || []);
      if (!keys.length) {
        json(response, 200, { rows: [] });
        return;
      }
      const keyList = keys.map(key => encodeURIComponent(`"${key}"`)).join(',');
      const columns = payload.metadata ? 'key,updated_at' : 'key,value,updated_at';
      const path = `/rest/v1/study_store?select=${columns}&user_id=eq.${encodeURIComponent(user.id)}&key=in.(${keyList})`;
      const rows = await supabaseFetch(path, token, { method: 'GET' });
      json(response, 200, { rows });
      return;
    }

    if (payload.action === 'commit') {
      const {expected,changes}=payload;
      const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
      if(!object(expected)||Object.keys(expected).length!==CLOUD_KEYS.size||
          [...CLOUD_KEYS].some(key=>!Object.hasOwn(expected,key)||
            (expected[key]!==null&&(typeof expected[key]!=='string'||!Number.isFinite(Date.parse(expected[key])))))||
          !object(changes)||Object.entries(changes).some(([key,value])=>!CLOUD_KEYS.has(key)||typeof value!=='string')){
        json(response,400,{error:'Invalid sync versions or changes'});
        return;
      }
      const rows=await supabaseFetch('/rest/v1/rpc/lexi_sync_write',token,{
        method:'POST',
        body:JSON.stringify({expected,changes}),
      });
      json(response,200,{count:rows.length,rows});
      return;
    }

    if (payload.action === 'upsert') {
      const rows = Array.isArray(payload.rows) ? payload.rows : [];
      const safeRows = rows
        .filter(row => CLOUD_KEYS.has(row?.key))
        .map(row => ({
          user_id: user.id,
          key: row.key,
          value: row.value && typeof row.value === 'object' ? row.value : { raw: String(row.value?.raw || '') },
        }));
      if (!safeRows.length) {
        json(response, 200, { count: 0 });
        return;
      }
      const updatedRows = await supabaseFetch('/rest/v1/study_store?on_conflict=user_id,key&select=key,updated_at', token, {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: JSON.stringify(safeRows),
      });
      json(response, 200, { count: safeRows.length, rows: updatedRows || [] });
      return;
    }

    json(response, 400, { error: 'Unknown sync action' });
  } catch (error) {
    json(response, error.status || 500, {
      error: error.message || 'Unexpected sync error',
      ...(error.details?.code?{code:error.details.code}:{}),
    });
  }
}
