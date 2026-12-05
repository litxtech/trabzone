-- 0358: Hesap verisi genişlemesi + uygulama kullanım süresi.
--
-- İki parça:
--
-- 1) İşlem geçmişi (activity_events) kapsamı: kullanıcının "kimi gezdi,
--    kimi beğendi, neyi kaydetti, nereye yorum attı" bilgileri artık
--    user-visible olay olarak yazılır — kendi işlem geçmişi ekranında ve
--    PDF dışa aktarımda temiz Türkçe metinlerle görünür.
--    - profile.viewed istemciden `log_activity_event` ile yazılır
--      (activity_client_event_types whitelist'i genişletildi).
--    - beğeni/kaydet/yorum olayları tablo tetikleyicileriyle SUNUCUDA
--      yazılır — istemci sürümünden bağımsız, eksiksiz kayıt.
--
-- 2) user_usage_daily: uygulama kullanım süresinin cihazdan bağımsız
--    kümülatif toplamı. İstemci yalnız uygulama öndeyken ve son 3 dk
--    içinde etkileşim varken süre biriktirir; `usage_ping` sunucuda
--    günlük satıra ekler — cihaz değişse de toplam sıfırlanmaz.

begin;

-- ---------------------------------------------------------------
-- 1) Yeni olay türleri
-- ---------------------------------------------------------------

insert into public.activity_event_types
  (code, category, default_visibility, is_user_visible, description)
values
  ('profile.viewed',  'profile', 'user', true, 'Baska bir profil goruntulendi'),
  ('post.liked',      'posts',   'user', true, 'Gonderi begenildi'),
  ('post.unliked',    'posts',   'user', true, 'Gonderi begenisi geri alindi'),
  ('post.saved',      'posts',   'user', true, 'Gonderi kaydedildi'),
  ('post.unsaved',    'posts',   'user', true, 'Kaydedilen gonderi kaldirildi'),
  ('comment.created', 'posts',   'user', true, 'Gonderiye yorum yazildi'),
  ('reel.liked',      'posts',   'user', true, 'Reels begenildi'),
  ('video.liked',     'posts',   'user', true, 'Video begenildi')
on conflict do nothing;

-- Türkçe metin şablonları — {{username}} hedef hesabın kullanıcı adıyla dolar.
insert into public.activity_event_templates (event_type, locale, title, body)
values
  ('profile.viewed',  'tr', 'Profil ziyareti',        '@{{username}} adlı kullanıcının profilini görüntülediniz.'),
  ('post.liked',      'tr', 'Gönderi beğenildi',      '@{{username}} adlı kullanıcının gönderisini beğendiniz.'),
  ('post.unliked',    'tr', 'Beğeni geri alındı',     '@{{username}} adlı kullanıcının gönderisindeki beğeninizi kaldırdınız.'),
  ('post.saved',      'tr', 'Gönderi kaydedildi',     '@{{username}} adlı kullanıcının gönderisini kaydettiniz.'),
  ('post.unsaved',    'tr', 'Kayıt kaldırıldı',       '@{{username}} adlı kullanıcının gönderisini kayıtlarınızdan çıkardınız.'),
  ('comment.created', 'tr', 'Yorum yapıldı',          '@{{username}} adlı kullanıcının gönderisine yorum yazdınız.'),
  ('reel.liked',      'tr', 'Reels beğenildi',        '@{{username}} adlı kullanıcının reels videosunu beğendiniz.'),
  ('video.liked',     'tr', 'Video beğenildi',        '@{{username}} adlı kullanıcının videosunu beğendiniz.')
on conflict do nothing;

-- İstemciden yazılabilen olaylar: profil görüntüleme istemci tarafında bilinir.
insert into public.activity_client_event_types (event_type)
values ('profile.viewed')
on conflict do nothing;

-- İstemcinin olay yazma RPC'si (canlıda mevcut; whitelist tablosuna bakar).
do $$
begin
  if to_regprocedure('public.log_activity_event(text,jsonb,text,event_outcome,text)') is not null then
    execute 'grant execute on function public.log_activity_event(text,jsonb,text,event_outcome,text) to authenticated';
  end if;
end $$;

-- Metadata beyaz listesi (istemci kayıtları + güvenli metadata üretimi).
insert into public.activity_event_metadata_keys (event_type, key, max_length)
values
  ('profile.viewed',  'username', 64),
  ('post.liked',      'username', 64),
  ('post.unliked',    'username', 64),
  ('post.saved',      'username', 64),
  ('post.unsaved',    'username', 64),
  ('comment.created', 'username', 64),
  ('reel.liked',      'username', 64),
  ('video.liked',     'username', 64)
on conflict do nothing;

-- ---------------------------------------------------------------
-- 2) Etkileşim tetikleyicileri — beğeni / kaydet / yorum
--    Olay sahibi = işlemi yapan kullanıcı; metadata'daki username
--    içeriğin SAHİBİNİN adıdır ("kime beğeni attı" sorusu).
--    Kendi içeriğine yapılan işlemler kaydedilmez.
-- ---------------------------------------------------------------

create or replace function public.tz_log_post_like_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_post uuid;
  v_owner_username text;
begin
  -- Gönderi silinirse beğeniler CASCADE ile düşer; bunlar "beğeni geri
  -- alındı" DEĞİLDİR — FK tetikleyicisi üzerinden gelen silmeler atlanır.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return null;
  end if;

  if tg_op = 'INSERT' then
    v_actor := new.user_id;
    v_post := new.post_id;
  else
    v_actor := old.user_id;
    v_post := old.post_id;
  end if;

  select owner.username into v_owner_username
  from public.posts p
  join public.profiles owner on owner.id = p.author_id
  where p.id = v_post
    and p.author_id <> v_actor;

  if v_owner_username is not null then
    perform public.safety_log_activity(
      v_actor,
      case when tg_op = 'INSERT' then 'post.liked' else 'post.unliked' end,
      jsonb_build_object('username', v_owner_username),
      'app'
    );
  end if;
  return null;
end;
$$;

create or replace function public.tz_log_post_save_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_post uuid;
  v_owner_username text;
begin
  -- Gönderi silinirse kayıtlar CASCADE ile düşer; bunlar "kayıt kaldırıldı"
  -- DEĞİLDİR — FK tetikleyicisi üzerinden gelen silmeler atlanır.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return null;
  end if;

  if tg_op = 'INSERT' then
    v_actor := new.user_id;
    v_post := new.post_id;
  else
    v_actor := old.user_id;
    v_post := old.post_id;
  end if;

  select owner.username into v_owner_username
  from public.posts p
  join public.profiles owner on owner.id = p.author_id
  where p.id = v_post
    and p.author_id <> v_actor;

  if v_owner_username is not null then
    perform public.safety_log_activity(
      v_actor,
      case when tg_op = 'INSERT' then 'post.saved' else 'post.unsaved' end,
      jsonb_build_object('username', v_owner_username),
      'app'
    );
  end if;
  return null;
end;
$$;

create or replace function public.tz_log_comment_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_username text;
begin
  select owner.username into v_owner_username
  from public.posts p
  join public.profiles owner on owner.id = p.author_id
  where p.id = new.post_id
    and p.author_id <> new.author_id;

  if v_owner_username is not null then
    perform public.safety_log_activity(
      new.author_id,
      'comment.created',
      jsonb_build_object('username', v_owner_username),
      'app'
    );
  end if;
  return null;
end;
$$;

create or replace function public.tz_log_reel_like_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_username text;
begin
  select owner.username into v_owner_username
  from public.reels r
  join public.profiles owner on owner.id = r.author_id
  where r.id = new.reel_id
    and r.author_id <> new.user_id;

  if v_owner_username is not null then
    perform public.safety_log_activity(
      new.user_id, 'reel.liked',
      jsonb_build_object('username', v_owner_username), 'app'
    );
  end if;
  return null;
end;
$$;

create or replace function public.tz_log_video_like_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_username text;
begin
  select owner.username into v_owner_username
  from public.videos v
  join public.profiles owner on owner.id = v.author_id
  where v.id = new.video_id
    and v.author_id <> new.user_id;

  if v_owner_username is not null then
    perform public.safety_log_activity(
      new.user_id, 'video.liked',
      jsonb_build_object('username', v_owner_username), 'app'
    );
  end if;
  return null;
end;
$$;

drop trigger if exists tz_post_likes_activity on public.post_likes;
create trigger tz_post_likes_activity
  after insert or delete on public.post_likes
  for each row execute function public.tz_log_post_like_activity();

drop trigger if exists tz_post_saves_activity on public.post_saves;
create trigger tz_post_saves_activity
  after insert or delete on public.post_saves
  for each row execute function public.tz_log_post_save_activity();

drop trigger if exists tz_post_comments_activity on public.post_comments;
create trigger tz_post_comments_activity
  after insert on public.post_comments
  for each row execute function public.tz_log_comment_activity();

drop trigger if exists tz_reel_likes_activity on public.reel_likes;
create trigger tz_reel_likes_activity
  after insert on public.reel_likes
  for each row execute function public.tz_log_reel_like_activity();

drop trigger if exists tz_video_likes_activity on public.video_likes;
create trigger tz_video_likes_activity
  after insert on public.video_likes
  for each row execute function public.tz_log_video_like_activity();

-- ---------------------------------------------------------------
-- 3) Uygulama kullanım süresi — cihazdan bağımsız günlük toplam
-- ---------------------------------------------------------------

create table if not exists public.user_usage_daily (
  user_id    uuid not null references auth.users (id) on delete cascade,
  day        date not null,
  seconds    integer not null default 0 check (seconds >= 0 and seconds <= 86400),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.user_usage_daily enable row level security;

drop policy if exists user_usage_daily_select_own on public.user_usage_daily;
create policy user_usage_daily_select_own on public.user_usage_daily
  for select to authenticated
  using (user_id = auth.uid());

-- Yazma yalnızca RPC ile (istenen süre artışı sunucuda doğrulanır).
create or replace function public.usage_ping(p_seconds integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_seconds int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Tek ping azami 10 dk taşıyabilir; istemci 30-60 sn'lik birikim gönderir.
  v_seconds := greatest(0, least(coalesce(p_seconds, 0), 600));
  if v_seconds = 0 then
    return;
  end if;

  insert into public.user_usage_daily (user_id, day, seconds, updated_at)
  values (v_uid, current_date, v_seconds, now())
  on conflict (user_id, day) do update
    set seconds = least(86400, public.user_usage_daily.seconds + excluded.seconds),
        updated_at = now();
end;
$$;

revoke all on function public.usage_ping(integer) from public, anon;
grant execute on function public.usage_ping(integer) to authenticated;

-- Kullanıcının kendi kullanım özeti: bugün / 7 gün / 30 gün / toplam +
-- son 14 günün günlük dökümü (cihazdan bağımsız, sunucudaki kümülatif).
create or replace function public.usage_mine()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  return (
    select jsonb_build_object(
      'today', coalesce(sum(case when u.day = current_date then u.seconds end), 0),
      'week',  coalesce(sum(case when u.day >= current_date - 6 then u.seconds end), 0),
      'month', coalesce(sum(case when u.day >= current_date - 29 then u.seconds end), 0),
      'total', coalesce(sum(u.seconds), 0),
      'daily', coalesce(
        (select jsonb_agg(row_to_json(d) order by d.day desc)
         from (
           select u2.day, u2.seconds
           from public.user_usage_daily u2
           where u2.user_id = v_uid
           order by u2.day desc
           limit 14
         ) d),
        '[]'::jsonb
      )
    )
    from public.user_usage_daily u
    where u.user_id = v_uid
  );
end;
$$;

revoke all on function public.usage_mine() from public, anon;
grant execute on function public.usage_mine() to authenticated;

commit;
