-- ════════════════════════════════════════════════════════════════════
--  TALK blog: database, storage and email setup
--
--  How to run: Supabase dashboard → SQL Editor → New query → paste ALL of
--  this file → Run. It is safe to run again (it only adds what is missing
--  and refreshes the functions and rules).
--
--  ── ADD YOURSELF AS AN ADMIN ───────────────────────────────────────────
--  1. Authentication → Users → "Add user" → "Create new user"
--     (your email + a strong password, tick "Auto Confirm User").
--  2. Click your new user and copy its "User UID".
--  3. Run this in the SQL Editor, with your UID pasted in:
--
--       insert into public.admins (user_id)
--       values ('PASTE-YOUR-USER-UID-HERE');
--
--     To remove an admin later:
--       delete from public.admins where user_id = 'THEIR-USER-UID';
-- ════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto with schema extensions;


-- ── Admins ────────────────────────────────────────────────────────────
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

drop policy if exists "Admins can see their own row" on public.admins;
create policy "Admins can see their own row" on public.admins
  for select to authenticated using (user_id = auth.uid());

revoke all on public.admins from anon;
revoke insert, update, delete on public.admins from authenticated;
grant select on public.admins to authenticated;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;


-- ── Posts ─────────────────────────────────────────────────────────────
create table if not exists public.posts (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique
                  check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 120),
  title           text not null check (length(title) between 1 and 200),
  excerpt         text not null default '' check (length(excerpt) <= 400),
  body_html       text not null default '',
  cover_image_url text,
  cover_alt       text not null default '',
  author          text not null default 'TALK Team',
  status          text not null default 'draft' check (status in ('draft', 'published')),
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  emailed_at      timestamptz,
  reading_minutes integer not null default 1
);
create index if not exists posts_status_published_idx on public.posts (status, published_at desc);

-- keeps updated_at, published_at and reading time right on every save
create or replace function public.posts_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  plain text;
  words integer;
begin
  new.updated_at := now();
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  plain := btrim(regexp_replace(regexp_replace(coalesce(new.body_html, ''), '<[^>]*>', ' ', 'g'), '\s+', ' ', 'g'));
  words := case when plain = '' then 0 else array_length(string_to_array(plain, ' '), 1) end;
  new.reading_minutes := greatest(1, ceil(words / 220.0)::integer);
  return new;
end;
$$;

drop trigger if exists posts_before_write on public.posts;
create trigger posts_before_write
  before insert or update on public.posts
  for each row execute function public.posts_before_write();

alter table public.posts enable row level security;

drop policy if exists "Anyone can read published posts" on public.posts;
create policy "Anyone can read published posts" on public.posts
  for select to anon, authenticated
  using (status = 'published' or public.is_admin());

drop policy if exists "Admins can add posts" on public.posts;
create policy "Admins can add posts" on public.posts
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins can edit posts" on public.posts;
create policy "Admins can edit posts" on public.posts
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins can delete posts" on public.posts;
create policy "Admins can delete posts" on public.posts
  for delete to authenticated using (public.is_admin());

-- table access (the rules above still decide which rows)
grant select on public.posts to anon, authenticated;
grant insert, update, delete on public.posts to authenticated;
revoke insert, update, delete on public.posts from anon;


-- ── Storage: blog-images (public to read, admins to change) ───────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blog-images', 'blog-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "blog-images: admins can see files" on storage.objects;
create policy "blog-images: admins can see files" on storage.objects
  for select to authenticated using (bucket_id = 'blog-images' and public.is_admin());

drop policy if exists "blog-images: admins can upload" on storage.objects;
create policy "blog-images: admins can upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'blog-images' and public.is_admin());

drop policy if exists "blog-images: admins can replace" on storage.objects;
create policy "blog-images: admins can replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'blog-images' and public.is_admin())
  with check (bucket_id = 'blog-images' and public.is_admin());

drop policy if exists "blog-images: admins can delete" on storage.objects;
create policy "blog-images: admins can delete" on storage.objects
  for delete to authenticated using (bucket_id = 'blog-images' and public.is_admin());


-- ════════════════════════════════════════════════════════════════════
--  EMAIL: subscribers, campaigns, sends, settings
--  Nobody can read or write these from the website. The admin page only
--  gets counts and settings through the admin_* functions below, and the
--  Edge Functions use the service_role key (a Supabase secret).
-- ════════════════════════════════════════════════════════════════════

create table if not exists public.subscribers (
  id                bigint generated always as identity primary key,
  email             text not null unique
                    check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name              text,
  unsubscribed      boolean not null default false,
  unsubscribed_at   timestamptz,
  unsubscribe_token text not null unique
                    default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  created_at        timestamptz not null default now()
);

create table if not exists public.email_campaigns (
  id               bigint generated always as identity primary key,
  post_id          uuid not null unique references public.posts (id) on delete cascade,
  status           text not null default 'queued' check (status in ('queued', 'sending', 'done', 'paused')),
  total            integer not null default 0,
  sent             integer not null default 0,
  failed           integer not null default 0,
  start_offset     integer not null default 0,
  first_batch_done boolean not null default false,
  created_at       timestamptz not null default now(),
  finished_at      timestamptz
);

create table if not exists public.email_sends (
  campaign_id   bigint not null references public.email_campaigns (id) on delete cascade,
  subscriber_id bigint not null references public.subscribers (id) on delete cascade,
  status        text not null check (status in ('sent', 'failed')),
  attempts      integer not null default 1,
  error         text,
  sent_at       timestamptz not null default now(),
  primary key (campaign_id, subscriber_id)   -- nobody gets the same post twice
);
create index if not exists email_sends_sent_at_idx on public.email_sends (sent_at) where status = 'sent';

-- "Send test email to me" (counts toward today's limit)
create table if not exists public.email_test_sends (
  id       bigint generated always as identity primary key,
  post_id  uuid references public.posts (id) on delete set null,
  to_email text not null,
  sent_at  timestamptz not null default now()
);

create table if not exists public.email_settings (
  id            integer primary key default 1 check (id = 1),
  daily_limit   integer not null default 290 check (daily_limit between 1 and 100000),
  send_hour     integer not null default 10 check (send_hour between 0 and 23),  -- Africa/Lagos time
  last_offset   integer not null default 0,
  locked_until  timestamptz,
  last_run_at   timestamptz,
  last_run_note text
);
insert into public.email_settings (id) values (1) on conflict (id) do nothing;

alter table public.subscribers      enable row level security;
alter table public.email_campaigns  enable row level security;
alter table public.email_sends      enable row level security;
alter table public.email_test_sends enable row level security;
alter table public.email_settings   enable row level security;
-- No policies on purpose: the website (anon and logged-in users) can't touch these tables.
revoke all on public.subscribers, public.email_campaigns, public.email_sends,
              public.email_test_sends, public.email_settings from anon, authenticated;


-- ── Helpers ───────────────────────────────────────────────────────────
create or replace function public.lagos_today()
returns date language sql stable as $$
  select (now() at time zone 'Africa/Lagos')::date;
$$;

-- emails already sent today (Lagos time), across all campaigns and test emails
create or replace function public.email_sent_today()
returns integer
language sql stable security definer
set search_path = public
as $$
  select (
    (select count(*) from public.email_sends
       where status = 'sent' and (sent_at at time zone 'Africa/Lagos')::date = public.lagos_today())
  + (select count(*) from public.email_test_sends
       where (sent_at at time zone 'Africa/Lagos')::date = public.lagos_today())
  )::integer;
$$;

-- subscribers who still need this campaign, in rotation order
create or replace function public.email_campaign_candidates(p_campaign_id bigint, p_run_started timestamptz default null)
returns table (subscriber_id bigint, email text, name text, unsubscribe_token text, rotation integer)
language sql stable security definer
set search_path = public
as $$
  with c as (
    select start_offset from public.email_campaigns where id = p_campaign_id
  ), active as (
    select s.id, s.email, s.name, s.unsubscribe_token,
           (row_number() over (order by s.id) - 1)::integer as rn,
           (count(*) over ())::integer as n
    from public.subscribers s
    where not s.unsubscribed
  )
  select a.id, a.email, a.name, a.unsubscribe_token,
         (((a.rn - (select start_offset from c)) % a.n) + a.n) % a.n
  from active a
  left join public.email_sends es
         on es.campaign_id = p_campaign_id and es.subscriber_id = a.id
  where es.subscriber_id is null                       -- never tried
     or (es.status = 'failed' and es.attempts < 2      -- one retry, on a later run
         and (p_run_started is null or es.sent_at < p_run_started));
$$;


-- ════════════════════════════════════════════════════════════════════
--  Functions for the Edge Functions only (service_role)
-- ════════════════════════════════════════════════════════════════════

create or replace function public.email_acquire_lock(p_seconds integer default 600)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare ok boolean;
begin
  update public.email_settings
     set locked_until = now() + make_interval(secs => p_seconds)
   where id = 1 and (locked_until is null or locked_until < now())
  returning true into ok;
  return coalesce(ok, false);
end;
$$;

create or replace function public.email_release_lock(p_note text default null)
returns void
language sql security definer
set search_path = public
as $$
  update public.email_settings
     set locked_until = null, last_run_at = now(), last_run_note = coalesce(p_note, last_run_note)
   where id = 1;
$$;

create or replace function public.email_next_batch(p_campaign_id bigint, p_limit integer, p_run_started timestamptz)
returns table (subscriber_id bigint, email text, name text, unsubscribe_token text)
language sql stable security definer
set search_path = public
as $$
  select subscriber_id, email, name, unsubscribe_token
  from public.email_campaign_candidates(p_campaign_id, p_run_started)
  order by rotation
  limit greatest(p_limit, 0);
$$;

-- p_results: [{"subscriber_id": 1, "ok": true}, {"subscriber_id": 2, "ok": false, "error": "..."}]
-- Records the results, updates the campaign's counters and finishes it when nobody is left.
-- Returns how many subscribers are still left for this campaign.
create or replace function public.email_record(p_campaign_id bigint, p_results jsonb)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  remaining integer;
  v_post uuid;
begin
  insert into public.email_sends as es (campaign_id, subscriber_id, status, error, sent_at)
  select p_campaign_id, (r->>'subscriber_id')::bigint,
         case when (r->>'ok')::boolean then 'sent' else 'failed' end,
         left(r->>'error', 500), now()
  from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) r
  on conflict (campaign_id, subscriber_id) do update
     set status = excluded.status,
         error = excluded.error,
         attempts = es.attempts + 1,
         sent_at = now()
   where es.status <> 'sent';

  select count(*) into remaining
  from public.email_campaign_candidates(p_campaign_id, null);

  update public.email_campaigns c
     set sent   = (select count(*) from public.email_sends where campaign_id = c.id and status = 'sent'),
         failed = (select count(*) from public.email_sends where campaign_id = c.id and status = 'failed'),
         total  = (select count(*) from public.email_sends where campaign_id = c.id and status = 'sent')
                + (select count(*) from public.email_sends where campaign_id = c.id and status = 'failed' and attempts >= 2)
                + remaining
   where c.id = p_campaign_id
  returning post_id into v_post;

  if remaining = 0 then
    update public.email_campaigns
       set status = 'done', finished_at = coalesce(finished_at, now())
     where id = p_campaign_id;
    update public.posts set emailed_at = coalesce(emailed_at, now()) where id = v_post;
  end if;

  return remaining;
end;
$$;

-- After a campaign's first batch, the next campaign starts where this one stopped.
create or replace function public.email_mark_first_batch(p_campaign_id bigint, p_count integer)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  n integer;
  start integer;
begin
  select start_offset into start from public.email_campaigns
   where id = p_campaign_id and not first_batch_done;
  if not found then return; end if;
  select count(*) into n from public.subscribers where not unsubscribed;
  update public.email_campaigns set first_batch_done = true where id = p_campaign_id;
  update public.email_settings
     set last_offset = case when n > 0 then (start + p_count) % n else 0 end
   where id = 1;
end;
$$;

create or replace function public.email_set_unsubscribed(p_token text, p_unsubscribed boolean)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare ok boolean;
begin
  update public.subscribers
     set unsubscribed = p_unsubscribed,
         unsubscribed_at = case when p_unsubscribed then coalesce(unsubscribed_at, now()) else null end
   where unsubscribe_token = p_token
  returning true into ok;
  return coalesce(ok, false);
end;
$$;

revoke all on function public.email_sent_today()                                     from public, anon, authenticated;
revoke all on function public.email_campaign_candidates(bigint, timestamptz)         from public, anon, authenticated;
revoke all on function public.email_acquire_lock(integer)                            from public, anon, authenticated;
revoke all on function public.email_release_lock(text)                               from public, anon, authenticated;
revoke all on function public.email_next_batch(bigint, integer, timestamptz)         from public, anon, authenticated;
revoke all on function public.email_record(bigint, jsonb)                            from public, anon, authenticated;
revoke all on function public.email_mark_first_batch(bigint, integer)                from public, anon, authenticated;
revoke all on function public.email_set_unsubscribed(text, boolean)                  from public, anon, authenticated;
grant execute on function public.email_sent_today()                                  to service_role;
grant execute on function public.email_campaign_candidates(bigint, timestamptz)      to service_role;
grant execute on function public.email_acquire_lock(integer)                         to service_role;
grant execute on function public.email_release_lock(text)                            to service_role;
grant execute on function public.email_next_batch(bigint, integer, timestamptz)      to service_role;
grant execute on function public.email_record(bigint, jsonb)                         to service_role;
grant execute on function public.email_mark_first_batch(bigint, integer)             to service_role;
grant execute on function public.email_set_unsubscribed(text, boolean)               to service_role;


-- ════════════════════════════════════════════════════════════════════
--  Functions for the admin page (each one checks is_admin() first)
-- ════════════════════════════════════════════════════════════════════

create or replace function public.admin_subscriber_counts()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'subscribed',   (select count(*) from public.subscribers where not unsubscribed),
    'unsubscribed', (select count(*) from public.subscribers where unsubscribed)
  );
end;
$$;

create or replace function public.admin_email_overview()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare result jsonb;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select jsonb_build_object(
    'settings', (select jsonb_build_object('daily_limit', daily_limit, 'send_hour', send_hour,
                                           'last_run_at', last_run_at, 'last_run_note', last_run_note)
                 from public.email_settings where id = 1),
    'sent_today', public.email_sent_today(),
    'subscribed', (select count(*) from public.subscribers where not unsubscribed),
    'lagos_now', to_char(now() at time zone 'Africa/Lagos', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'campaigns', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'post_id', c.post_id, 'title', p.title, 'slug', p.slug,
               'status', c.status, 'sent', c.sent, 'failed', c.failed,
               'remaining', case when c.status = 'done' then 0
                                 else (select count(*) from public.email_campaign_candidates(c.id, null)) end,
               'created_at', c.created_at, 'finished_at', c.finished_at)
             order by c.created_at)
      from public.email_campaigns c join public.posts p on p.id = c.post_id
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

-- Queue a published post for emailing (only once per post). Returns the campaign id.
create or replace function public.admin_queue_campaign(p_post_id uuid)
returns bigint
language plpgsql security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.posts where id = p_post_id and status = 'published') then
    raise exception 'Publish the post before emailing it';
  end if;
  select id into v_id from public.email_campaigns where post_id = p_post_id;
  if v_id is not null then return v_id; end if;
  insert into public.email_campaigns (post_id, status, total, start_offset)
  values (p_post_id, 'queued',
          (select count(*) from public.subscribers where not unsubscribed),
          (select last_offset from public.email_settings where id = 1))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.admin_set_campaign_paused(p_campaign_id bigint, p_paused boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.email_campaigns
     set status = case when p_paused then 'paused'
                       when sent > 0 or failed > 0 then 'sending'
                       else 'queued' end
   where id = p_campaign_id and status <> 'done';
end;
$$;

create or replace function public.admin_update_email_settings(p_daily_limit integer, p_send_hour integer)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.email_settings set daily_limit = p_daily_limit, send_hour = p_send_hour where id = 1;
end;
$$;

-- p_rows: [{"email": "a@b.com", "name": "Ada"}, ...]
-- Adds new emails only. Existing emails (including people who unsubscribed) are left alone.
create or replace function public.admin_import_subscribers(p_rows jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  total integer;
  valid integer;
  added integer;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;

  create temporary table _incoming on commit drop as
  select distinct on (lower(btrim(r->>'email')))
         lower(btrim(r->>'email')) as email,
         nullif(left(btrim(coalesce(r->>'name', '')), 120), '') as name
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;

  select count(*) into total from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb));
  delete from _incoming where email is null or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  select count(*) into valid from _incoming;

  insert into public.subscribers (email, name)
  select email, name from _incoming
  on conflict (email) do nothing;
  get diagnostics added = row_count;

  return jsonb_build_object('added', added, 'already_there', valid - added, 'invalid', total - valid);
end;
$$;

-- Removes the given emails completely (for deleted TALK accounts).
create or replace function public.admin_remove_subscribers(p_emails text[])
returns integer
language plpgsql security definer
set search_path = public
as $$
declare removed integer;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.subscribers
   where email in (select lower(btrim(e)) from unnest(p_emails) e);
  get diagnostics removed = row_count;
  return removed;
end;
$$;

-- For the "Export CSV" download only.
create or replace function public.admin_export_subscribers()
returns table (email text, name text, unsubscribed boolean, unsubscribed_at timestamptz, created_at timestamptz)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
    select s.email, s.name, s.unsubscribed, s.unsubscribed_at, s.created_at
    from public.subscribers s order by s.id;
end;
$$;

revoke all on function public.admin_subscriber_counts()                    from public, anon;
revoke all on function public.admin_email_overview()                       from public, anon;
revoke all on function public.admin_queue_campaign(uuid)                   from public, anon;
revoke all on function public.admin_set_campaign_paused(bigint, boolean)   from public, anon;
revoke all on function public.admin_update_email_settings(integer, integer) from public, anon;
revoke all on function public.admin_import_subscribers(jsonb)              from public, anon;
revoke all on function public.admin_remove_subscribers(text[])             from public, anon;
revoke all on function public.admin_export_subscribers()                   from public, anon;
grant execute on function public.admin_subscriber_counts()                    to authenticated;
grant execute on function public.admin_email_overview()                       to authenticated;
grant execute on function public.admin_queue_campaign(uuid)                   to authenticated;
grant execute on function public.admin_set_campaign_paused(bigint, boolean)   to authenticated;
grant execute on function public.admin_update_email_settings(integer, integer) to authenticated;
grant execute on function public.admin_import_subscribers(jsonb)              to authenticated;
grant execute on function public.admin_remove_subscribers(text[])             to authenticated;
grant execute on function public.admin_export_subscribers()                   to authenticated;

revoke all on function public.lagos_today() from public, anon;
grant execute on function public.lagos_today() to authenticated, service_role;


-- ════════════════════════════════════════════════════════════════════
--  Smart download link (/get): visit counter
--  Anyone can ADD a row (the /get page logs each visit). Nobody but an
--  admin can read them, and only as totals through admin_download_stats.
-- ════════════════════════════════════════════════════════════════════
create table if not exists public.download_clicks (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  device       text not null check (device in ('ios', 'android', 'desktop')),
  ref          text check (ref is null or ref ~ '^[A-Za-z0-9._-]{1,64}$'),
  utm_source   text check (utm_source   is null or char_length(utm_source)   <= 100),
  utm_medium   text check (utm_medium   is null or char_length(utm_medium)   <= 100),
  utm_campaign text check (utm_campaign is null or char_length(utm_campaign) <= 100)
);
create index if not exists download_clicks_created_idx on public.download_clicks (created_at desc);
alter table public.download_clicks enable row level security;

revoke all on public.download_clicks from anon, authenticated;
grant insert (device, ref, utm_source, utm_medium, utm_campaign) on public.download_clicks to anon, authenticated;

drop policy if exists "anyone can log a download visit" on public.download_clicks;
create policy "anyone can log a download visit" on public.download_clicks
  for insert to anon, authenticated with check (true);

create or replace function public.admin_download_stats(days integer default 30)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare since timestamptz := now() - make_interval(days => greatest(1, least(days, 3650)));
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'days',  days,
    'total', (select count(*) from public.download_clicks where created_at >= since),
    -- one row per day (Lagos time), oldest first, including days with no visits
    'by_day', (
      select jsonb_agg(jsonb_build_object('day', g.day::date, 'visits', coalesce(c.n, 0), 'ios', coalesce(c.i, 0),
                                          'android', coalesce(c.a, 0), 'desktop', coalesce(c.w, 0)) order by g.day)
      from generate_series((now() at time zone 'Africa/Lagos')::date - (greatest(1, least(days, 3650)) - 1),
                           (now() at time zone 'Africa/Lagos')::date, interval '1 day') as g(day)
      left join (select (created_at at time zone 'Africa/Lagos')::date d, count(*) n,
                        count(*) filter (where device = 'ios') i,
                        count(*) filter (where device = 'android') a,
                        count(*) filter (where device = 'desktop') w
                 from public.download_clicks where created_at >= since group by 1) c on c.d = g.day::date),
    'by_device', coalesce((
      select jsonb_agg(jsonb_build_object('device', device, 'visits', n) order by n desc)
      from (select device, count(*) n from public.download_clicks
            where created_at >= since group by device) d), '[]'::jsonb),
    'by_ref', coalesce((
      select jsonb_agg(jsonb_build_object('ref', ref, 'visits', n, 'ios', i, 'android', a, 'desktop', w) order by n desc)
      from (select coalesce(ref, utm_campaign, utm_source, '(direct)') ref, count(*) n,
                   count(*) filter (where device = 'ios') i,
                   count(*) filter (where device = 'android') a,
                   count(*) filter (where device = 'desktop') w
            from public.download_clicks where created_at >= since
            group by 1 order by 2 desc limit 100) r), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_download_stats(integer) from public, anon;
grant execute on function public.admin_download_stats(integer) to authenticated;
