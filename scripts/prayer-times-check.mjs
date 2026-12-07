#!/usr/bin/env node
/**
 * prayer-times-check — AlAdhan method=13 sonuçlarını resmî Diyanet
 * takvimiyle karşılaştırır (geliştirme/doğrulama aracı).
 *
 * Diyanet tarafı için kimlik doğrulamasız ayna servis
 * `namazvakti.mtopal.dev` kullanılır (veri Diyanet takvimlerinden
 * derlenir). Servis erişilemezse script AlAdhan tarafını yine de
 * yazdırır; karşılaştırma yapılamaz.
 *
 * Kullanım:
 *   node scripts/prayer-times-check.mjs --city "Trabzon" [--district "Ortahisar"]
 *                                       [--date 2026-12-07]
 *                                       [--lat 41.00 --lng 39.72]
 *
 * `--lat/--lng` verilirse AlAdhan tarafı `calendar` uç noktasıyla
 * (edge function ile aynı) çağrılır; verilmezse `timingsByCity`.
 */

const ALADHAN = 'https://api.aladhan.com/v1';
const DIYA = 'https://namazvakti.mtopal.dev';
const METHOD = 13; // Diyanet İşleri Başkanlığı

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : '1']);
    return acc;
  }, []),
);

const city = args.city;
const district = args.district ? args.district.toLocaleLowerCase('tr-TR') : null;
const date = args.date || new Date().toISOString().slice(0, 10);
const [year, month, day] = date.split('-').map(Number);
const dateAladhan = `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;

if (!city) {
  console.error('Kullanım: --city "<şehir>" [--district "<ilçe>"] [--date YYYY-MM-DD] [--lat N --lng N]');
  process.exit(1);
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'trabzone-prayer-check/1.0' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// "05:30" → dakika; "5:30 PM" gibi 12s biçimi de destekler.
function toMinutes(t) {
  if (!t) return null;
  const m = String(t).trim().match(/(\d{1,2})[:.](\d{2})\s*(AM|PM)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  const mm = Number(m[2]);
  const mer = m[3]?.toUpperCase();
  if (mer === 'PM' && h !== 12) h += 12;
  if (mer === 'AM' && h === 12) h = 0;
  return h * 60 + mm;
}

const PRAYERS = [
  ['imsak', 'Fajr', 'fajr'],
  ['gunes', 'Sunrise', 'sunrise'],
  ['ogle', 'Dhuhr', 'dhuhr'],
  ['ikindi', 'Asr', 'asr'],
  ['aksam', 'Maghrib', 'maghrib'],
  ['yatsi', 'Isha', 'isha'],
];

// --- AlAdhan (method=13) -----------------------------------------------------
async function aladhan() {
  if (args.lat && args.lng) {
    const mm = String(month).padStart(2, '0');
    const url = `${ALADHAN}/calendar/${mm}-${year}?latitude=${args.lat}&longitude=${args.lng}&method=${METHOD}`;
    const body = await getJson(url);
    const dayEntry = (body.data || []).find((d) => d.date?.gregorian?.date === date);
    if (!dayEntry) throw new Error(`AlAdhan takviminde ${date} yok`);
    return { timings: dayEntry.timings, method: METHOD, via: 'calendar(lat/lng)' };
  }
  const url = `${ALADHAN}/timingsByCity/${dateAladhan}?city=${encodeURIComponent(city)}&country=Turkey&method=${METHOD}`;
  const body = await getJson(url);
  const t = body.data?.timings;
  if (!t) throw new Error('AlAdhan yanıtı beklenmeyen biçimde');
  return { timings: t, method: METHOD, via: `timingsByCity(${city})` };
}

// --- Diyanet aynası -----------------------------------------------------------
// namazvakti.mtopal.dev düz JSON dizileri döner, alanlar PascalCase:
//   /ulkeler      → [{UlkeAdi, UlkeID}]
//   /sehirler/{id}→ [{SehirAdi, SehirID}]
//   /ilceler/{id} → [{IlceAdi, IlceID}]   (Diyanet il seviyesinde yayınlar;
//                                        her ilçe yoktur — merkez ilçesi
//                                        şehir adıyla aynıdır)
//   /vakitler/{id}→ [{Imsak,Gunes,Ogle,Ikindi,Aksam,Yatsi,
//                     MiladiTarihKisa:"GG.AA.YYYY", ...}] (yıl başından)
const norm = (s) =>
  String(s ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/İ/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

async function diyanet() {
  const ulkeler = await getJson(`${DIYA}/ulkeler`);
  const turkiye = ulkeler.find((u) => norm(u.UlkeAdi).replace(/[^a-z]/g, '') === 'turkiye');
  const ulkeId = turkiye?.UlkeID;
  if (!ulkeId) throw new Error('Diyanet aynasında Türkiye bulunamadı');

  const sehirler = await getJson(`${DIYA}/sehirler/${ulkeId}`);
  const wantedCity = norm(city);
  const sehir =
    sehirler.find((s) => norm(s.SehirAdi) === wantedCity) ??
    sehirler.find((s) => norm(s.SehirAdi).includes(wantedCity));
  if (!sehir) throw new Error(`Diyanet aynasında "${city}" şehri yok`);

  const ilceler = await getJson(`${DIYA}/ilceler/${sehir.SehirID}`);
  const wantedIlce = district ? norm(district) : null;
  let ilce = null;
  if (wantedIlce) {
    ilce =
      ilceler.find((i) => norm(i.IlceAdi) === wantedIlce) ??
      ilceler.find((i) => norm(i.IlceAdi).includes(wantedIlce));
  }
  // İlçe listesi Diyanet'in yayınladığı merkez ilçelerini içerir;
  // şehir adıyla aynı olanı (örn. TRABZON) tercih et.
  ilce =
    ilce ??
    ilceler.find((i) => norm(i.IlceAdi) === norm(sehir.SehirAdi)) ??
    ilceler[0];
  if (!ilce?.IlceID) throw new Error('Diyanet aynasında ilçe bulunamadı');

  const vakitler = await getJson(`${DIYA}/vakitler/${ilce.IlceID}`);
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const row = vakitler.find((r) => r.MiladiTarihKisa === `${dd}.${mm}.${year}`);
  if (!row) throw new Error(`Diyanet takviminde ${date} yok (${ilce.IlceAdi})`);
  return {
    ilce: ilce.IlceAdi,
    timings: {
      fajr: row.Imsak,
      sunrise: row.Gunes,
      dhuhr: row.Ogle,
      asr: row.Ikindi,
      maghrib: row.Aksam,
      isha: row.Yatsi,
    },
  };
}

// --- Karşılaştırma ------------------------------------------------------------
const [al, di] = await Promise.allSettled([aladhan(), diyanet()]);

if (al.status === 'rejected') {
  console.error(`AlAdhan hatası: ${al.reason?.message || al.reason}`);
  process.exit(1);
}
const aTimings = al.value.timings;
console.log(`\nAlAdhan method=${METHOD} (${al.value.via}) — ${city}${district ? ` / ${district}` : ''} — ${date}`);

let diyanetRows = null;
if (di.status === 'fulfilled') {
  diyanetRows = di.value;
  console.log(`Diyanet aynası — ${diyanetRows.ilce}`);
} else {
  console.log(`Diyanet aynası alınamadı: ${di.reason?.message || di.reason}`);
  console.log('(Yalnızca AlAdhan vakitleri listeleniyor.)');
}

console.log('\nVakit      AlAdhan   Diyanet   Fark');
console.log('---------  --------  --------  -----');
let allWithin = true;
for (const [key, en, diKey] of PRAYERS) {
  const aRaw = aTimings[en] ?? aTimings[key];
  const aMin = toMinutes(aRaw);
  const dMin = diyanetRows ? toMinutes(diyanetRows.timings[diKey]) : null;
  const aStr = aRaw ? String(aRaw).slice(0, 5) : '—';
  const dStr = diyanetRows ? String(diyanetRows.timings[diKey] ?? '—').slice(0, 5) : '—';
  let diff = '—';
  if (aMin != null && dMin != null) {
    const delta = aMin - dMin;
    diff = `${delta >= 0 ? '+' : ''}${delta} dk`;
    // method=13 Diyanet hesabıdır; ±3 dk üstü fark kayda değer.
    if (Math.abs(delta) > 3) allWithin = false;
  }
  console.log(
    `${key.padEnd(10)}  ${aStr.padEnd(8)}  ${dStr.padEnd(8)}  ${diff}`,
  );
}

if (diyanetRows) {
  console.log(
    allWithin
      ? '\nSonuç: Tüm vakitler Diyanet takvimine ±3 dk içinde — method=13 uyumlu.'
      : '\nSonuç: Bazı vakitler ±3 dk sınırını aşıyor — saat dilimi/metod ayarını kontrol edin.',
  );
}
