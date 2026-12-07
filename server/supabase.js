/**
 * Sunucu tarafı Supabase yardımcıları.
 *
 * - Servis rolü anahtarı yalnızca burada kullanılır; istemciye dönmez.
 * - Yönetici doğrulaması kullanıcının kendi JWT'siyle `is_admin()` RPC'sine
 *   gidilerek yapılır. Böylece API uç noktası ayrı bir yetki tablosu tutmaz.
 */

function serviceConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.EXPO_PUBLIC_SUPABASE_URL ||
    ''
  ).replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

function anonConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.EXPO_PUBLIC_SUPABASE_URL ||
    ''
  ).replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  return { url, anonKey };
}

function hasServiceConfig() {
  const { url, serviceKey } = serviceConfig();
  return Boolean(url && serviceKey);
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 2000) };
  }
}

function errorMessage(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload === 'string') return payload;
  return (
    payload.message ||
    payload.error_description ||
    payload.error ||
    payload.details ||
    payload.hint ||
    fallback
  );
}

/** Servis rolüyle bir Postgres fonksiyonu çağırır. */
async function serviceRpc(name, args = {}) {
  const { url, serviceKey } = serviceConfig();
  if (!url || !serviceKey) {
    const error = new Error('Supabase servis yapılandırması eksik.');
    error.code = 'supabase_not_configured';
    throw error;
  }

  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const error = new Error(errorMessage(payload, `Supabase RPC ${name} başarısız.`));
    error.code = 'supabase_rpc_failed';
    error.status = response.status;
    error.payload = payload;
    error.rpc = name;
    throw error;
  }
  return payload;
}

/**
 * Servis rolüyle PostgREST tablosundan satır okur.
 *
 * `params` doğrudan PostgREST sorgu parametreleridir (`select`, `id`, `eq.`…).
 * RLS servis rolünde devre dışıdır; bu yardımcı yalnızca sunucuda kullanılır.
 */
async function serviceSelect(table, params = {}) {
  const { url, serviceKey } = serviceConfig();
  if (!url || !serviceKey) {
    const error = new Error('Supabase servis yapılandırması eksik.');
    error.code = 'supabase_not_configured';
    throw error;
  }

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    query.set(key, String(value));
  }

  const response = await fetch(`${url}/rest/v1/${table}?${query.toString()}`, {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      Accept: 'application/json',
    },
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const error = new Error(errorMessage(payload, `Supabase ${table} okunamadı.`));
    error.code = 'supabase_select_failed';
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return Array.isArray(payload) ? payload : [];
}

/** Kullanıcı JWT'siyle anon anahtarını kullanarak RPC çağırır. */
async function userRpc(name, args, accessToken) {
  const { url, anonKey } = anonConfig();
  if (!url || !anonKey) {
    const error = new Error('Supabase anon yapılandırması eksik.');
    error.code = 'supabase_not_configured';
    throw error;
  }
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const error = new Error(errorMessage(payload, `Supabase RPC ${name} başarısız.`));
    error.code = 'supabase_rpc_failed';
    error.status = response.status;
    throw error;
  }
  return payload;
}

module.exports = {
  serviceConfig,
  anonConfig,
  hasServiceConfig,
  serviceRpc,
  serviceSelect,
  userRpc,
};
