-- 0313: Canlı yayın düzeltmeleri
--
-- 1) Realtime yayın tabloları `supabase_realtime` publication'ında yoktu;
--    `postgres_changes` abonelikleri (yorumlar, katılımcılar, yayın durumu)
--    hiç tetiklenmiyordu. Yorum avatarları da bu yüzden eksik kalıyordu:
--    realtime satırı yazar özetini taşımaz, zenginleştirme hiç çalışmıyordu.
-- 2) `live_stream_comment_add` artık yazar özetini de döndürür (istemci
--    realtime'i beklemeden avatar/ismi gösterebilir).
-- 3) Düz 10 yorum/dakika sınırı yerine kademeli spam koruması:
--    3 saniyeden kısa aralıklarla yapılan "patlama" (burst) yorumlar
--    sayılır. 10 ve üzeri patlama başına bekleme süresi katlanarak
--    artar: 30sn → 1dk → 2dk → 4dk ... (üst sınır 10dk). Yavaş ve
--    düzenli yorum yapanlar etkilenmez.

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'live_streams',
      'live_stream_comments',
      'live_stream_participants'
    ] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Yorum ekle: yayın canlı olmalı, metin 1-200 karakter, aktif 'comment' banı
-- olmamalı. Spam koruması: son 24 saatteki (bu yayına ait) son 60 yorumun
-- zaman damgaları taranır; araları <=3 sn olan ardışık yorumlar bir "patlama"
-- sayılır. 10+ yorumluk her patlama ceza seviyesini 1 artırır ve ceza
-- seviyesi başına bekleme 30sn*2^(seviye-1) olur (10dk tavan).
-- Dönen jsonb yazar özetini de içerir.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_comment_add(p_stream_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_row    public.live_stream_comments;
  v_times  timestamptz[];
  v_burst  int;
  v_level  int := 0;
  v_prev   timestamptz;
  v_i      int;
  v_wait   interval;
begin
  if char_length(v_body) = 0 or char_length(v_body) > 200 then
    raise exception 'invalid_comment' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.live_streams s
    where s.id = p_stream_id and s.status = 'live'
  ) then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.live_stream_bans b
    where b.stream_id = p_stream_id
      and b.user_id = v_uid
      and b.kind = 'comment'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'comment_banned' using errcode = 'P0001';
  end if;

  -- Son 24 saatteki (bu yayına ait) son 60 yorum, yeniden eskiye.
  select array_agg(x.created_at order by x.created_at desc)
    into v_times
    from (
      select c.created_at
      from public.live_stream_comments c
      where c.author_id = v_uid
        and c.stream_id = p_stream_id
        and c.created_at > now() - interval '24 hours'
      order by c.created_at desc
      limit 60
    ) x;

  if v_times is not null and array_length(v_times, 1) is not null then
    -- Patlama sayımı: en yeni yorumdan geriye doğru, ardışık yorumlar
    -- arası <=3 sn ise aynı patlamaya ait sayılır.
    v_burst := 1;
    v_prev  := v_times[1];
    for v_i in 2 .. array_length(v_times, 1) loop
      if v_prev - v_times[v_i] <= interval '3 seconds' then
        v_burst := v_burst + 1;
      else
        if v_burst >= 10 then
          v_level := v_level + 1;
        end if;
        v_burst := 1;
      end if;
      v_prev := v_times[v_i];
    end loop;
    if v_burst >= 10 then
      v_level := v_level + 1;
    end if;

    if v_level > 0 then
      -- Ceza: 30sn, 1dk, 2dk, 4dk ... üst sınır 10dk. Son yorumun üzerinden
      -- bu süre geçmeden yeni yorum reddedilir.
      v_wait := least(30 * power(2, v_level - 1), 600) * interval '1 second';
      if now() - v_times[1] < v_wait then
        raise exception 'comment_rate_limited' using errcode = 'P0001';
      end if;
    end if;
  end if;

  insert into public.live_stream_comments (stream_id, author_id, body)
  values (p_stream_id, v_uid, v_body)
  returning * into v_row;

  -- Yazar özetini de döndür: istemci realtime kopyasını beklemeden
  -- avatar/ismi hemen gösterebilir.
  return (
    select jsonb_build_object(
      'id',                 c.id,
      'stream_id',          c.stream_id,
      'author_id',          c.author_id,
      'body',               c.body,
      'created_at',         c.created_at,
      'author_username',    p.username,
      'author_first_name',  p.first_name,
      'author_last_name',   p.last_name,
      'author_avatar_path', p.avatar_path
    )
    from public.live_stream_comments c
    join public.profiles p on p.id = c.author_id
    where c.id = v_row.id
  );
end;
$$;

revoke all on function public.live_stream_comment_add(uuid, text) from public, anon;
grant execute on function public.live_stream_comment_add(uuid, text) to authenticated;
