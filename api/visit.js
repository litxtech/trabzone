/**
 * Ziyaretçi oturum ping'i — POST /api/visit
 *
 * Web istemcisi her sayfa geçişinde çağırır; yeni oturumlar Telegram'a
 * bildirim olarak düşer, mevcut oturumlar yalnızca birleştirilir.
 * Geo verisi Cloudflare request.cf üzerinden gelir (yaklaşık konum).
 * Ham IP saklanmaz; yalnızca kısaltılmış hash'i tutulur (KVKK).
 */

const { serviceRpc, hasServiceConfig } = require('../server/supabase');

const MAX_BODY = 16 * 1024;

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

// Basit UA ayrıştırma — kesinlik iddiası yok, bildirim etiketi için yeterli.
function parseUa(ua) {
  const s = String(ua || '');
  const device = /Mobile|iPhone|iPod/i.test(s)
    ? 'Mobil'
    : /iPad|Tablet/i.test(s)
      ? 'Tablet'
      : 'Masaüstü';
  let os = 'Diğer';
  if (/Windows NT/i.test(s)) os = 'Windows';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Mac OS X/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  let browser = 'Diğer';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\/|CriOS/i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s) && !/Chrome/i.test(s)) browser = 'Safari';
  else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox';
  const bot = /bot|crawl|spider|slurp|pingdom|lighthouse|headless/i.test(s);
  return { device, os, browser, bot };
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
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

  const body = await readBody(req);
  const sessionId = typeof body?.session_id === 'string' ? body.session_id.trim() : '';
  const path = typeof body?.path === 'string' ? body.path.trim() : '/';
  if (!/^[a-f0-9-]{32,40}$/i.test(sessionId)) {
    return json(res, 400, { ok: false, reason: 'bad_session' });
  }

  if (!hasServiceConfig()) {
    return json(res, 200, { ok: true, tracked: false });
  }

  const ua = parseUa(req.headers['user-agent']);
  if (ua.bot) {
    return json(res, 200, { ok: true, tracked: false, bot: true });
  }
  const cf = req.cf || {};
  const ip = req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || '';
  const ipHash = ip ? await sha256Hex(`tz-visit:${ip}`) : null;

  try {
    const result = await serviceRpc('visit_track', {
      p_session_id: sessionId,
      p_path: path.slice(0, 300),
      p_referrer: typeof body?.referrer === 'string' ? body.referrer.slice(0, 500) : null,
      p_utm: body?.utm && typeof body.utm === 'object' ? body.utm : {},
      p_device: ua.device,
      p_os: ua.os,
      p_browser: ua.browser,
      p_country: cf.country || null,
      p_city: cf.city || null,
      p_ip_hash: ipHash,
      p_visitor_id:
        typeof body?.visitor_id === 'string' && /^[a-f0-9-]{32,40}$/i.test(body.visitor_id)
          ? body.visitor_id.trim()
          : null,
      p_ended: body?.ended === true,
      p_heartbeat: body?.heartbeat === true,
    });
    return json(res, 200, { ok: true, ...((result && result) || {}) });
  } catch (error) {
    // İzleme hatası siteyi etkilememeli.
    return json(res, 200, { ok: true, tracked: false });
  }
};
