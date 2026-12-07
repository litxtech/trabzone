/**
 * İstemci hata raporlama — POST /api/error
 *
 * Web ve mobil istemciler yakalanan hataları buraya gönderir. Kayıt
 * client_errors tablosuna düşer; Telegram bildirimi RPC tarafında
 * saatlik 30 yeni imzayla sınırlandırılır. Bu uç hiçbir zaman
 * istemciyi etkilememeli: her durumda 200 döner.
 *
 * KVKK: parola/token/kişisel veri gönderilmemeli; sunucu da
 * summary'yi 500 karakterle keser.
 */

const { serviceRpc, hasServiceConfig } = require('../server/supabase');

const MAX_BODY = 8 * 1024;

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f]', 'g');

function clean(value, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(CONTROL_CHARS, ' ').trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    return json(res, 405, { ok: false });
  }
  if (!hasServiceConfig()) {
    return json(res, 200, { ok: true, tracked: false });
  }

  const body = await readBody(req);
  if (!body || typeof body !== 'object') {
    return json(res, 200, { ok: true, tracked: false });
  }

  const service = clean(body.service, 60) || 'app';
  const summary = clean(body.summary, 400) || 'bilinmeyen hata';
  const path = clean(body.path, 200);
  const platform = clean(body.platform, 20);
  const appVersion = clean(body.app_version, 30);
  let signature = clean(body.signature, 190);

  // İstemci imza göndermezse servis + özet başlangıcından üret.
  if (!signature) {
    signature = `cli:${service}:${summary.slice(0, 80)}`;
  }
  // İmza yalnızca güvenli karakterler içerebilir (RPC de doğrular).
  if (!/^[a-zA-Z0-9_:.\-/ ]{4,190}$/.test(signature)) {
    signature = `cli:${service}:${Date.now().toString(36)}`;
  }

  // Platform/sürüm özetin başına eklenir; ayrı kolon yok.
  const context = [platform, appVersion].filter(Boolean).join(' ');
  const fullSummary = context ? `[${context}] ${summary}` : summary;

  try {
    const result = await serviceRpc('client_error_report', {
      p_signature: signature,
      p_service: service,
      p_http_code: Number.isInteger(body.http_code) ? body.http_code : null,
      p_summary: fullSummary,
      p_path: path,
    });
    return json(res, 200, { ok: true, ...((result && result) || {}) });
  } catch {
    return json(res, 200, { ok: true, tracked: false });
  }
};
