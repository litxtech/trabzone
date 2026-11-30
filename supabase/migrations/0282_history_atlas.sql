-- Türk Tarih Atlası: tarihî Türk başkentleri / önemli yönetim merkezleri.
--
-- Model: bir şehir tek kayıtta tutulur; birden fazla devlete başkentlik
-- yaptıysa `historical_capitals` üzerinden dönem/devlet ilişkileri ayrı
-- satırlarda tutulur. `status` üç sınıftır (bkz. ürün kuralı):
--   'capital' → resmî tarihî başkent
--   'seat'    → dönemsel / alternatif başkent
--   'center'  → önemli siyasi ve yönetim merkezi (başkent değil)
-- `period` dönem filtresi çipleriyle eşleşir; aynı şehir birden çok dönemde
-- görünebilir.

create table if not exists public.historical_states (
  id         text primary key,
  name       text not null,
  period     text not null,
  start_year integer,
  end_year   integer
);

create table if not exists public.historical_cities (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique,
  name               text not null,
  historical_name    text,
  modern_name        text,
  country            text not null,
  latitude           double precision not null,
  longitude          double precision not null,
  description        text,
  importance         text,
  image_url          text,
  sources            jsonb not null default '[]'::jsonb,
  verified           boolean not null default false,
  created_at         timestamptz not null default now()
);

create table if not exists public.historical_capitals (
  city_id    uuid not null references public.historical_cities (id) on delete cascade,
  state_id   text not null references public.historical_states (id) on delete cascade,
  start_year integer,
  end_year   integer,
  status     text not null default 'capital'
    check (status in ('capital', 'seat', 'center')),
  rulers     text[] not null default '{}',
  period     text not null,
  primary key (city_id, state_id, start_year)
);

create index if not exists historical_capitals_state_idx on public.historical_capitals (state_id);
create index if not exists historical_capitals_period_idx on public.historical_capitals (period);

alter table public.historical_states enable row level security;
alter table public.historical_cities enable row level security;
alter table public.historical_capitals enable row level security;

drop policy if exists historical_states_read on public.historical_states;
create policy historical_states_read on public.historical_states
  for select to authenticated using (true);

drop policy if exists historical_cities_read on public.historical_cities;
create policy historical_cities_read on public.historical_cities
  for select to authenticated using (true);

drop policy if exists historical_capitals_read on public.historical_capitals;
create policy historical_capitals_read on public.historical_capitals
  for select to authenticated using (true);

-- Tek istekle tüm atlas: şehirler + dönem/devlet bağlantıları.
create or replace function public.history_atlas()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_require_uid();

  return jsonb_build_object(
    'states', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'period', s.period,
        'start_year', s.start_year, 'end_year', s.end_year
      ) order by s.start_year nulls last, s.name)
      from public.historical_states s
    ), '[]'::jsonb),
    'cities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'slug', c.slug, 'name', c.name,
        'historical_name', c.historical_name, 'modern_name', c.modern_name,
        'country', c.country, 'lat', c.latitude, 'lng', c.longitude,
        'description', c.description, 'importance', c.importance,
        'image_url', c.image_url, 'sources', c.sources,
        'verified', c.verified,
        'capitals', coalesce((
          select jsonb_agg(jsonb_build_object(
            'state_id', h.state_id, 'start_year', h.start_year,
            'end_year', h.end_year, 'status', h.status,
            'rulers', to_jsonb(h.rulers), 'period', h.period,
            'state_name', st.name, 'state_period', st.period,
            'state_start', st.start_year, 'state_end', st.end_year
          ) order by h.start_year nulls last)
          from public.historical_capitals h
            join public.historical_states st on st.id = h.state_id
          where h.city_id = c.id
        ), '[]'::jsonb)
      ) order by c.name)
      from public.historical_cities c
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.history_atlas() from public, anon;
grant execute on function public.history_atlas() to authenticated;

-- ---------------------------------------------------------------------------
-- Dönemler ve devletler
-- ---------------------------------------------------------------------------

insert into public.historical_states (id, name, period, start_year, end_year) values
  ('oguz-yabgu',   'Oğuz Yabgu Devleti',        'eski',       780,  803),
  ('gokturk',      'Göktürk Kağanlığı',         'gokturk',    552,  744),
  ('uyghur-kag',   'Uygur Kağanlığı',           'uygur',      745,  840),
  ('kocho',        'Koço Uygur Krallığı',       'uygur',      856,  1335),
  ('karakhanid',   'Karahanlılar',              'karakhanli', 840,  1212),
  ('seljuk-buyuk', 'Büyük Selçuklular',         'selcuklu',   1037, 1194),
  ('gaznavid',     'Gazneliler',                'selcuklu',   977,  1186),
  ('harezm',       'Harezmşahlar',              'selcuklu',   1097, 1221),
  ('ilhanli',      'İlhanlılar',                'mogol',      1256, 1335),
  ('mongol',       'Moğol İmparatorluğu',       'mogol',      1206, 1368),
  ('timur',        'Timur ve Timurlular',       'timur',      1370, 1507),
  ('karakoyunlu',  'Karakoyunlular',            'timur',      1374, 1468),
  ('akkonunlu',    'Akkoyunlular',              'timur',      1378, 1508),
  ('safavid',      'Safeviler',                 'osmanli',    1501, 1736),
  ('osmanli',      'Osmanlı Devleti',           'osmanli',    1299, 1922),
  ('babur',        'Babür İmparatorluğu',       'hanliklar',  1526, 1857),
  ('altin-orda',   'Altın Orda',                'hanliklar',  1240, 1502),
  ('kazan',        'Kazan Hanlığı',             'hanliklar',  1438, 1552),
  ('astrahan',     'Astrahan Hanlığı',          'hanliklar',  1459, 1556),
  ('kirim',        'Kırım Hanlığı',             'hanliklar',  1441, 1783),
  ('kazak',        'Kazak Hanlığı',             'hanliklar',  1465, 1847),
  ('sibir',        'Sibir Hanlığı',             'hanliklar',  1490, 1598),
  ('sibaniler',    'Şeybani / Özbek Hanlığı',   'hanliklar',  1500, 1599),
  ('shirvan',      'Şirvanşahlar',              'mogol',      861,  1538),
  ('dogu-turkistan','Doğu Türkistan Türk yönetimleri','mogol',   900,  1500)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Şehirler
-- ---------------------------------------------------------------------------

insert into public.historical_cities
  (slug, name, historical_name, modern_name, country, latitude, longitude, description, importance, sources, verified) values
  ('otuken', 'Ötüken', 'Ötüken / Ütükän', 'Ötüken Dağları, Moğolistan', 'Moğolistan', 47.9, 102.4,
   'Göktürk Kağanlığı''nın kutsal başkenti ve kurultayların toplandığı dağlık bölge.',
   'Türk devlet geleneğinin mitolojik ve siyasi merkez üssü.',
   '[{"label":"Wikipedia — Göktürkler","url":"https://tr.wikipedia.org/wiki/G%C3%B6kt%C3%BCrkler"}]'::jsonb, true),
  ('karabalgasun', 'Karabalgasun', 'Karabalgasun / Ordubalıq', 'Karabalgasun Harabeleri, Moğolistan', 'Moğolistan', 47.2, 102.8,
   'Uygur Kağanlığı döneminde Orhun Vadisi''nde kurulmuş başkent; kitabeler ve saray kalıntılarıyla bilinir.',
   'Uygur kağanlığının resmî başkenti.',
   '[{"label":"Wikipedia — Uygur Kağanlığı","url":"https://tr.wikipedia.org/wiki/Uygur_Kaganl%C4%B1%C4%9F%C4%B1"}]'::jsonb, true),
  ('balasagun', 'Balasagun', 'Balasagun', 'Tokmok, Kırgızistan', 'Kırgızistan', 42.85, 75.3,
   'Karahanlılar döneminde Semerkant''tan sonra önemli kültür ve ticaret merkezi; Kutadgu Bilig''in yazıldığı yer.',
   'Karahanlıların en önemli kültür başkentlerinden biri.',
   '[{"label":"Wikipedia — Karahanlılar","url":"https://tr.wikipedia.org/wiki/Karahanl%C4%B1_Devleti"}]'::jsonb, true),
  ('kasgar', 'Kaşgar', 'Kaşgar / Kashgar', 'Kaşgar, Çin', 'Çin (Doğu Türkistan)', 39.47, 75.99,
   'İpek Yolu üzerindeki kadim ticaret şehri; Karahanlılar döneminde önemli yönetim merkezi.',
   'Orta Asya''nın kadim ticaret ve kültür merkezi.',
   '[{"label":"Wikipedia — Kaşgar","url":"https://tr.wikipedia.org/wiki/Ka%C5%9Fgar"}]'::jsonb, true),
  ('semerekant', 'Semerkant', 'Semerkant / Samarqand', 'Semerkant, Özbekistan', 'Özbekistan', 39.65, 66.96,
   'Timur döneminde imparatorluğun başkenti; Uluğ Bey rasathanesi ve Registan Meydanı bu dönemin mirasıdır.',
   'Timurîlerin gösterişli başkenti, İslam bilim ve sanatının merkezi.',
   '[{"label":"Wikipedia — Semerkant","url":"https://tr.wikipedia.org/wiki/Semerkant"}]'::jsonb, true),
  ('buhara', 'Buhara', 'Buhara / Bukhara', 'Buhara, Özbekistan', 'Özbekistan', 39.77, 64.43,
   'Orta Çağ İslam dünyasının ilim ve medrese merkezi; Şeybani hanlığı döneminde resmî başkent oldu.',
   'Türk-İslam medeniyetinin manevi başkenti.',
   '[{"label":"Wikipedia — Buhara","url":"https://tr.wikipedia.org/wiki/Buhara"}]'::jsonb, true),
  ('merv', 'Merv', 'Merv / Marv', 'Merv, Türkmenistan', 'Türkmenistan', 37.66, 62.19,
   'Büyük Selçuklular döneminde imparatorluk başkenti; Nizamülmülk ve Ömer Hayyam''ın çalıştığı bilim merkezi.',
   'Selçuklu gücünün ve Orta Çağ biliminin zirve noktası.',
   '[{"label":"Wikipedia — Merv","url":"https://tr.wikipedia.org/wiki/Merv"}]'::jsonb, true),
  ('urgench', 'Ürgenç', 'Gürgenç / Ürgenç', 'Kunya-Urgenç, Türkmenistan', 'Türkmenistan', 42.32, 59.14,
   'Harezmşahlar Devleti''nin başkenti; Moğol istilası öncesi Harezm medeniyetinin merkezi.',
   'Harezmşahlar döneminin resmî başkenti.',
   '[{"label":"Wikipedia — Harezmşahlar","url":"https://tr.wikipedia.org/wiki/Harezm%C5%9Fahlar"}]'::jsonb, true),
  ('taraz', 'Taraz', 'Taraz / Talas', 'Taraz, Kazakistan', 'Kazakistan', 42.9, 71.37,
   'İpek Yolu üzerindeki kadim Türk şehri; Karahanlılar ve sonraki hanedanların yönetim merkezi.',
   'Türk şehir medeniyetinin en eski merkezlerinden.',
   '[{"label":"Wikipedia — Talas Savaşı","url":"https://tr.wikipedia.org/wiki/Talas_Sava%C5%9F%C4%B1"}]'::jsonb, true),
  ('yengikent', 'Yengikent', 'Yengi-Kent / Yangikent', 'Kentau bölgesi, Kazakistan', 'Kazakistan', 42.0, 68.5,
   'Oğuz Yabgu Devleti''nin başkenti; Türk boy birliklerinin ilk siyasi merkezlerinden.',
   'Oğuz Yabgu döneminin resmî başkenti.',
   '[{"label":"Wikipedia — Oğuz Yabgu Devleti","url":"https://tr.wikipedia.org/wiki/O%C4%9Fuz_Yabgu_Devleti"}]'::jsonb, true),
  ('tebriz', 'Tebriz', 'Tebriz', 'Tebriz, İran', 'İran', 38.08, 46.29,
   'Karakoyunlular, Akkoyunlular, İlhanlılar ve Safeviler döneminde başkent veya yönetim merkezi; İpek Yolu kervansaraylarıyla ünlü.',
   'Dört farklı Türk-İran devrinin kesişim noktası.',
   '[{"label":"Wikipedia — Tebriz","url":"https://tr.wikipedia.org/wiki/Tebriz"}]'::jsonb, true),
  ('isfahan', 'İsfahan', 'İsfahan / Isfahan', 'İsfahan, İran', 'İran', 32.65, 51.68,
   'Selçuklu ve Safevi başkentliği yapmış, Şah Abbas mimarisiyle İslam dünyasının gözde şehri.',
   'Selçuklu ve Safevi dönemlerinin resmî başkenti.',
   '[{"label":"Wikipedia — İsfahan","url":"https://tr.wikipedia.org/wiki/%C4%B0sfahan"}]'::jsonb, true),
  ('rey', 'Rey', 'Rey / Rhagae', 'Rey, Tahran eyaleti, İran', 'İran', 35.6, 51.42,
   'Erken Büyük Selçuklu döneminin ilk başkentlerinden; Nizâmülmülk medresesi burada inşa edildi.',
   'Selçuklu imparatorluğunun ilk yönetim merkezlerinden.',
   '[{"label":"Wikipedia — Rey","url":"https://tr.wikipedia.org/wiki/Rey"}]'::jsonb, true),
  ('hemedan', 'Hemedan', 'Hemedan / Ecbatan', 'Hamedan, İran', 'İran', 34.8, 48.51,
   'Büyük Selçuklular döneminde imparatorluğun son yıllarında başkent; antik Ekbatan mirasına sahiptir.',
   'Geç Selçuklu döneminin resmî başkenti.',
   '[{"label":"Wikipedia — Hemedan","url":"https://tr.wikipedia.org/wiki/Hemedan"}]'::jsonb, true),
  ('soltaniye', 'Soltaniye', 'Soltaniye', 'Soltaniye, İran', 'İran', 36.43, 48.81,
   'İlhanlı hükümdarı Olceytu tarafından yaptırılan ve devrin en görkemli türbesine ev sahipliği yapan şehir.',
   'İlhanlıların resmî başkenti ve UNESCO Dünya Mirası alanı.',
   '[{"label":"Wikipedia — Soltaniye","url":"https://tr.wikipedia.org/wiki/Soltaniye"}]'::jsonb, true),
  ('kazvin', 'Kazvin', 'Kazvin / Kazvin', 'Kazvin, İran', 'İran', 36.28, 50.0,
   'Safevi hükümdarları döneminde yedi yıl süreyle resmî başkent; Şah Abbas döneminde İsfahan''a taşındı.',
   'Safevi döneminin geçici resmî başkenti.',
   '[{"label":"Wikipedia — Kazvin","url":"https://tr.wikipedia.org/wiki/Kazvin"}]'::jsonb, true),
  ('samahi', 'Şamahı', 'Şamahı / Shamakhi', 'Şamahı, Azerbaycan', 'Azerbaycan', 40.63, 48.64,
   'Şirvanşahlar Devleti''nin uzun süreli başkenti; Orta Çağ Azerbaycan''ının siyasi ve kültür merkezi.',
   'Şirvanşahlar döneminin resmî başkenti.',
   '[{"label":"Wikipedia — Şirvanşahlar","url":"https://tr.wikipedia.org/wiki/%C5%9Eirvan%C5%9Fahlar"}]'::jsonb, true),
  ('gazne', 'Gazne', 'Gazne / Ghazni', 'Gazne, Afganistan', 'Afganistan', 33.55, 68.42,
   'Gazneliler Devleti''nin başkenti; Mahmud Gaznevi döneminde Hint seferlerinin üssü.',
   'Gaznelilerin resmî başkenti.',
   '[{"label":"Wikipedia — Gazneliler","url":"https://tr.wikipedia.org/wiki/Gazneliler"}]'::jsonb, true),
  ('herat', 'Herat', 'Herat / Harāt', 'Herat, Afganistan', 'Afganistan', 34.35, 62.2,
   'Timurîler döneminde bilim ve sanat başkenti; Uluğ Bey ve Bihzad gibi isimlerle özdeşleşir.',
   'Timurîlerin kültür başkenti.',
   '[{"label":"Wikipedia — Herat","url":"https://tr.wikipedia.org/wiki/Herat"}]'::jsonb, true),
  ('kabil', 'Kabil', 'Kabil / Kabul', 'Kabil, Afganistan', 'Afganistan', 34.53, 69.17,
   'Babür''ün Hindistan seferine çıkmadan önce yönettiği merkez; sonrasında Babür İmparatorluğu''nun ilk başkenti.',
   'Babür döneminin ilk yönetim merkezi.',
   '[{"label":"Wikipedia — Kabil","url":"https://tr.wikipedia.org/wiki/Kabil"}]'::jsonb, true),
  ('delhi', 'Delhi', 'Delhi / Shahjahanabad', 'Delhi, Hindistan', 'Hindistan', 28.61, 77.21,
   'Babür İmparatorluğu''nun Hint alt kıtasındaki başkentlerinden; Babür, Ekber ve Babür torunları döneminde gelişti.',
   'Mughal İmparatorluğu''nun Hint başkenti.',
   '[{"label":"Wikipedia — Delhi Sultanlığı / Babür","url":"https://tr.wikipedia.org/wiki/Mughal_Imparatorlu%C4%9Fu"}]'::jsonb, true),
  ('agra', 'Agra', 'Agra', 'Agra, Hindistan', 'Hindistan', 27.18, 78.01,
   'Babür ve torunları döneminde Mughal başkentliği; Tac Mahal ve Agra Kalesi bu dönemin mirasıdır.',
   'Mughal döneminin önemli yönetim merkezlerinden.',
   '[{"label":"Wikipedia — Agra","url":"https://tr.wikipedia.org/wiki/Agra"}]'::jsonb, true),
  ('lahor', 'Lahor', 'Lahor / Lahore', 'Lahor, Pakistan', 'Pakistan', 31.55, 74.34,
   'Gazneliler ve Babür İmparatorluğu dönemlerinde başkent; Lahor Kalesi ve Şalimar Bahçeleri bu mirasın parçası.',
   'Hint-Türk hanedanlarının kültür başkenti.',
   '[{"label":"Wikipedia — Lahor","url":"https://tr.wikipedia.org/wiki/Lahor"}]'::jsonb, true),
  ('saray-batu', 'Saray-Batü', 'Saray-Batü / Sarai-Batu', 'Volgograd Oblastı, Rusya', 'Rusya', 47.0, 47.9,
   'Altın Orda''nın ilk başkenti; Batu Han döneminde Hazar kıyısında kurulan ilk büyük Türk-Moğol başkenti.',
   'Altın Orda döneminin ilk resmî başkenti.',
   '[{"label":"Wikipedia — Altın Orda","url":"https://tr.wikipedia.org/wiki/Alt%C4%B1n_Orda"}]'::jsonb, true),
  ('saray-berke', 'Saray-Berke', 'Saray-Berke / New Sarai', 'Volgograd Oblastı, Rusya', 'Rusya', 48.05, 46.9,
   'Altın Orda''nın Berke Han döneminde kurulan ikinci başkent; İtil boyu ticaretinin merkezi.',
   'Altın Orda döneminin ikinci resmî başkenti.',
   '[{"label":"Wikipedia — Altın Orda","url":"https://tr.wikipedia.org/wiki/Alt%C4%B1n_Orda"}]'::jsonb, true),
  ('kazan', 'Kazan', 'Kazan', 'Kazan, Rusya', 'Rusya', 55.79, 49.12,
   'Kazan Hanlığı''nın başkenti; İdil-Ural bölgesinin 250 yıllık Türk-Müslüman başkenti.',
   'Kazan Hanlığı''nın resmî başkenti.',
   '[{"label":"Wikipedia — Kazan Hanlığı","url":"https://tr.wikipedia.org/wiki/Kazan_Hanl%C4%B1%C4%9F%C4%B1"}]'::jsonb, true),
  ('astrahan', 'Astrahan', 'Astrahan / Hacıdergant', 'Astrahan, Rusya', 'Rusya', 46.35, 48.04,
   'Astrahan Hanlığı''nın başkenti; İtil deltasındaki Türk-Müslüman ticaret merkezlerinden biri.',
   'Astrahan Hanlığı''nın resmî başkenti.',
   '[{"label":"Wikipedia — Astrahan Hanlığı","url":"https://tr.wikipedia.org/wiki/Astrahan_Hanl%C4%B1%C4%9F%C4%B1"}]'::jsonb, true),
  ('bahcesaray', 'Bahçesaray', 'Bahçesaray / Bakhchisarai', 'Bahçesaray, Kırım', 'Ukrayna', 44.76, 33.88,
   'Kırım Hanlığı''nın başkenti; Han Sarayı ve İslâm mimarisiyle Karadeniz''in Türk mirasının merkezi.',
   'Kırım Hanlığı''nın resmî başkenti.',
   '[{"label":"Wikipedia — Bahçesaray","url":"https://tr.wikipedia.org/wiki/Bah%C3%A7esaray"}]'::jsonb, true),
  ('signak', 'Sığnak', 'Sığnak / Sygnak', 'Kızılorda bölgesi, Kazakistan', 'Kazakistan', 45.4, 68.4,
   'Kazak Hanlığı''nın ilk başkentlerinden; Sır Derya boyunda kurulan Türk göçebe yönetiminin merkezi.',
   'Kazak Hanlığı''nın ilk resmî başkenti.',
   '[{"label":"Wikipedia — Kazak Hanlığı","url":"https://tr.wikipedia.org/wiki/Kazak_Hanl%C4%B1%C4%9F%C4%B1"}]'::jsonb, true),
  ('chimgitura', 'Çimgi-Tura', 'Çimgi-Tura / Sibir', 'Tümen Oblastı, Rusya', 'Rusya', 57.15, 65.53,
   'Sibir Hanlığı''nın başkenti; Tümen Irmağı boyunda yer alan son Türk-Müslüman başkentlerinden.',
   'Sibir Hanlığı''nın resmî başkenti.',
   '[{"label":"Wikipedia — Sibir Hanlığı","url":"https://tr.wikipedia.org/wiki/Sibir_Hanl%C4%B1%C4%9F%C4%B1"}]'::jsonb, true),
  ('sogut', 'Söğüt', 'Söğüt', 'Bilecik, Türkiye', 'Türkiye', 39.78, 30.18,
   'Osmanlı Beyliği''nin ilk başkenti; Osman Gazi döneminde kurulan Türk-İslam beylik merkezidir.',
   'Osmanlı Devleti''nin ilk resmî başkenti.',
   '[{"label":"Wikipedia — Söğüt","url":"https://tr.wikipedia.org/wiki/S%C3%B6%C4%9F%C3%BCt"}]'::jsonb, true),
  ('bursa', 'Bursa', 'Bursa / Prusa', 'Bursa, Türkiye', 'Türkiye', 40.19, 29.06,
   'Osmanlı Devleti''nin ikinci başkenti; İlk Osmanlı mimarisinin ve ipek ticaretinin merkezi.',
   'Osmanlı''nın ilk büyük başkenti.',
   '[{"label":"Wikipedia — Bursa","url":"https://tr.wikipedia.org/wiki/Bursa"}]'::jsonb, true),
  ('edirne', 'Edirne', 'Edirne / Adrianople', 'Edirne, Türkiye', 'Türkiye', 41.68, 26.56,
   'Osmanlı''nın üçüncü başkenti; Balkan fetihlerinin üssü ve Selimiye Camii''nin şehri.',
   'Osmanlı Balkan dönemi başkenti.',
   '[{"label":"Wikipedia — Edirne","url":"https://tr.wikipedia.org/wiki/Edirne"}]'::jsonb, true),
  ('istanbul', 'İstanbul', 'İstanbul / Konstantiniyye', 'İstanbul, Türkiye', 'Türkiye', 41.01, 28.98,
   '1453''te Fatih Sultan Mehmet tarafından fethedilen Doğu Roma başkenti; 1922''ye kadar Osmanlı başkenti.',
   'Dünya tarihinin en stratejik başkentlerinden.',
   '[{"label":"Wikipedia — İstanbul''un fethi","url":"https://tr.wikipedia.org/wiki/%C4%B0stanbul%27un_Fethi"}]'::jsonb, true),
  ('budin', 'Budin', 'Budin / Ofen', 'Budapeşte, Macaristan', 'Macaristan', 47.5, 19.04,
   'Kanuni Süleyman döneminde Osmanlı eyalet merkezi; Tuna boyu yönetim ve askerî üs.',
   'Osmanlı''nın Avrupa''daki en önemli yönetim merkezlerinden.',
   '[{"label":"Wikipedia — Budin Eyaleti","url":"https://tr.wikipedia.org/wiki/Budin_Eyaleti"}]'::jsonb, true),
  ('besbalik', 'Beşbalık', 'Beşbalık / Beshbalik', 'Turfan Havzası, Çin', 'Çin (Doğu Türkistan)', 42.88, 89.18,
   'Koço Uygur Krallığı döneminde Turfan Havzası''nın başkenti; Budist metinler ve Uygur sanatı merkezi.',
   'Uygur Krallığı''nın resmî başkenti.',
   '[{"label":"Wikipedia — Beşbalık","url":"https://tr.wikipedia.org/wiki/Be%C5%9Fbal%C4%B1k"}]'::jsonb, true),
  ('turfan-koco', 'Turfan / Koço', 'Koço / Gaochang', 'Turfan, Çin', 'Çin (Doğu Türkistan)', 42.95, 89.17,
   'Koço Uygur Krallığı''nın başkenti; Dunhuang''a giden İpek Yolu kervanlarının durağı.',
   'Doğu Türkistan Türk yönetimlerinin kültür başkenti.',
   '[{"label":"Wikipedia — Turfan","url":"https://tr.wikipedia.org/wiki/Turfan"}]'::jsonb, true),
  ('hami', 'Hami', 'Hami / Kumul', 'Hami, Çin', 'Çin (Doğu Türkistan)', 42.83, 93.51,
   'Doğu Türkistan Türk yönetimlerinin Hami Ovası''ndaki idari merkezi; İpek Yolu üzerindeki vaha şehri.',
   'Bölgesel Türk yönetimlerinin önemli merkezi.',
   '[{"label":"Wikipedia — Hami","url":"https://tr.wikipedia.org/wiki/Hami"}]'::jsonb, true)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- Başkentlik / yönetim merkezi ilişkileri
-- ---------------------------------------------------------------------------

insert into public.historical_capitals
  (city_id, state_id, start_year, end_year, status, rulers, period)
select c.id, v.state_id, v.start_year, v.end_year, v.status, v.rulers, v.period
from (values
  -- Orta Asya
  ('otuken',      'gokturk',      552,  744, 'capital', '{Bumin Kağan,İstemi Yabgu,Mukan Kağan}'::text[], 'gokturk'),
  ('karabalgasun','uyghur-kag',   745,  840, 'capital', '{Tengri Bögü Kağan,Moyun Chur}'::text[], 'uygur'),
  ('balasagun',   'karakhanid',   940,  1212,'capital', '{Satuk Bughra Han,Ali Arslan,Tamgaç Buğra Han}'::text[], 'karakhanli'),
  ('kasgar',      'karakhanid',   940,  1212,'seat',    '{Ali Arslan,Tamgaç Buğra Han}'::text[], 'karakhanli'),
  ('semerekant',  'timur',        1370, 1405,'capital', '{Timur,Şahruh,Uluğ Bey}'::text[], 'timur'),
  ('buhara',      'sibaniler',    1500, 1599,'capital', '{Şeybani Han,Abdullah Han II}'::text[], 'hanliklar'),
  ('merv',        'seljuk-buyuk', 1040, 1157,'capital', '{Alparslan,Melikşah,Sultan Sencer}'::text[], 'selcuklu'),
  ('urgench',     'harezm',       1097, 1221,'capital', '{Alaaddin Tekiş,Alaaddin Muhammed}'::text[], 'selcuklu'),
  ('taraz',       'karakhanid',   940,  1212,'seat',    '{Ali Arslan,Tamgaç Buğra Han}'::text[], 'karakhanli'),
  ('yengikent',   'oguz-yabgu',   780,  803, 'capital', '{Oğuz Yabgu}'::text[], 'eski'),
  -- İran ve Azerbaycan
  ('tebriz',      'karakoyunlu',  1374, 1468,'capital', '{Cihanşah}'::text[], 'timur'),
  ('tebriz',      'akkonunlu',    1468, 1508,'capital', '{Uzun Hasan,Ya''qub Beg}'::text[], 'timur'),
  ('tebriz',      'ilhanli',      1295, 1335,'capital', '{Olceytu,Ebu Said}'::text[], 'mogol'),
  ('tebriz',      'safavid',      1501, 1736,'seat',    '{Şah İsmail I,Şah Abbas I}'::text[], 'osmanli'),
  ('isfahan',     'seljuk-buyuk', 1057, 1130,'capital', '{Melikşah,Ahmed Sencer}'::text[], 'selcuklu'),
  ('isfahan',     'safavid',      1598, 1722,'capital', '{Şah Abbas I,Şah Abbas II}'::text[], 'osmanli'),
  ('rey',         'seljuk-buyuk', 1037, 1050,'capital', '{Tuğrıl Bey,Alparslan}'::text[], 'selcuklu'),
  ('hemedan',     'seljuk-buyuk', 1177, 1194,'capital', '{Sultan Muhammed,Toghrul III}'::text[], 'selcuklu'),
  ('soltaniye',   'ilhanli',      1304, 1316,'capital', '{Olceytu}'::text[], 'mogol'),
  ('kazvin',      'safavid',      1548, 1582,'capital', '{Şah Tahmasb,Şah İsmail II,Muhammed Hüdabenda}'::text[], 'osmanli'),
  ('samahi',      'shirvan',      861,  1538,'capital', '{Feriburz I,Halilullah I}'::text[], 'mogol'),
  -- Afganistan, Pakistan, Hindistan
  ('gazne',       'gaznavid',     977,  1186,'capital', '{Sebük Tegin,Mahmud Gaznevi,Mesud I}'::text[], 'selcuklu'),
  ('herat',       'timur',        1405, 1447,'capital', '{Şahruh,Uluğ Bey,Hüseyin Baykara}'::text[], 'timur'),
  ('kabil',       'babur',        1504, 1526,'capital', '{Babür,Humayun}'::text[], 'hanliklar'),
  ('delhi',       'babur',        1526, 1857,'capital', '{Babür,Humayun,Şah Cihan,Aurengzeb}'::text[], 'hanliklar'),
  ('agra',        'babur',        1526, 1658,'seat',    '{Humayun,Ekber,Şah Cihan}'::text[], 'hanliklar'),
  ('lahor',       'gaznavid',     1021, 1186,'capital', '{Mahmud Gaznevi,Hüsrev Şah}'::text[], 'selcuklu'),
  ('lahor',       'babur',        1584, 1598,'seat',    '{Ekber}'::text[], 'hanliklar'),
  -- Kafkasya ve Rusya
  ('saray-batu',  'altin-orda',   1240, 1260,'capital', '{Batu Han,Sartak Han}'::text[], 'hanliklar'),
  ('saray-berke','altin-orda',   1260, 1290,'capital', '{Berke Han,Mengü Temür,Tokta Han}'::text[], 'hanliklar'),
  ('kazan',       'kazan',        1438, 1552,'capital', '{Ulug Muhammed,Şah Ali,Devlet Giray}'::text[], 'hanliklar'),
  ('astrahan',    'astrahan',     1459, 1556,'capital', '{Kılıç Ali,Yamgıç Ahmet}'::text[], 'hanliklar'),
  ('bahcesaray',  'kirim',        1441, 1783,'capital', '{Hacı Giray,Devlet Giray,Şahin Giray}'::text[], 'hanliklar'),
  ('signak',      'kazak',        1465, 1715,'capital', '{Kerey,Janibek,Tauke Han}'::text[], 'hanliklar'),
  ('chimgitura',  'sibir',        1490, 1598,'capital', '{Yediger,Küçüm}'::text[], 'hanliklar'),
  -- Anadolu ve Avrupa
  ('sogut',       'osmanli',      1299, 1326,'capital', '{Osman Gazi,Orhan Gazi}'::text[], 'osmanli'),
  ('bursa',       'osmanli',      1326, 1453,'capital', '{Orhan Gazi,I. Murad,Fatih Sultan Mehmet}'::text[], 'osmanli'),
  ('edirne',      'osmanli',      1361, 1453,'capital', '{I. Murad,Yıldırım Bayezid,II. Murad}'::text[], 'osmanli'),
  ('istanbul',    'osmanli',      1453, 1922,'capital', '{Fatih Sultan Mehmet,Kanuni Süleyman,VI. Mehmed}'::text[], 'osmanli'),
  ('budin',       'osmanli',      1541, 1686,'seat',    '{Kanuni Süleyman,IV. Mehmed}'::text[], 'osmanli'),
  -- Doğu Asya
  ('besbalik',    'kocho',        856,  1335,'seat',    '{}'::text[], 'uygur'),
  ('turfan-koco', 'kocho',        856,  1335,'capital', '{}'::text[], 'uygur'),
  ('hami',        'dogu-turkistan',1200, 1400,'center',  '{}'::text[], 'mogol')
) as v(slug, state_id, start_year, end_year, status, rulers, period)
join public.historical_cities c on c.slug = v.slug
on conflict do nothing;
