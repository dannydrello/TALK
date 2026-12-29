-- ════════════════════════════════════════════════════════════════════
--  TALK links: counts every visit to /get and the printed QR codes
--  (/b1, /b2, /f1 …) and feeds the admin "Downloads" and "Links" tabs.
--
--  How to run: Supabase dashboard → SQL Editor → New query → paste ALL of
--  this file → Run. Needs setup.sql to have been run once before.
--  Safe to run again: it never deletes or double-counts visits.
--
--  Anyone can ADD a visit (the website does it with the public key).
--  Only an admin can read them. No IP address is ever stored.
-- ════════════════════════════════════════════════════════════════════

create table if not exists public.link_visits (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  ref           text check (ref is null or ref ~ '^[A-Za-z0-9._-]{1,64}$'),
  device        text not null check (device in ('ios', 'android', 'desktop', 'other')),
  visitor_hash  text check (visitor_hash is null or visitor_hash ~ '^[0-9a-f]{64}$'),
  went_to_store boolean not null default false,
  utm_source    text check (utm_source   is null or char_length(utm_source)   <= 100),
  utm_medium    text check (utm_medium   is null or char_length(utm_medium)   <= 100),
  utm_campaign  text check (utm_campaign is null or char_length(utm_campaign) <= 100),
  legacy_id     bigint unique   -- only for visits copied from the older download_clicks table
);
create index if not exists link_visits_created_idx on public.link_visits (created_at desc);
create index if not exists link_visits_ref_idx     on public.link_visits (ref, created_at);
alter table public.link_visits enable row level security;

revoke all on public.link_visits from anon, authenticated;
grant insert (ref, device, visitor_hash, went_to_store, utm_source, utm_medium, utm_campaign)
  on public.link_visits to anon, authenticated;
grant select on public.link_visits to authenticated;

drop policy if exists "Anyone can log a link visit" on public.link_visits;
create policy "Anyone can log a link visit" on public.link_visits
  for insert to anon, authenticated with check (true);

drop policy if exists "Admins can read link visits" on public.link_visits;
create policy "Admins can read link visits" on public.link_visits
  for select to authenticated using (public.is_admin());

-- Bring over the visits /get counted before this table existed. They have no
-- visitor_hash, so they count as visits but not as unique people.
do $$
begin
  if to_regclass('public.download_clicks') is not null then
    insert into public.link_visits (created_at, ref, device, went_to_store, utm_source, utm_medium, utm_campaign, legacy_id)
    select created_at, ref, device, device in ('ios', 'android'), utm_source, utm_medium, utm_campaign, id
    from public.download_clicks
    on conflict (legacy_id) do nothing;
  end if;
end;
$$;


-- ── Links tab: one row per day and ref (Lagos time) ───────────────────
-- visitor_hash changes every day, so unique people can be added up across days.
create or replace function public.admin_link_stats(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'today', (now() at time zone 'Africa/Lagos')::date,
    -- the first visit ever for each ref ('' = plain /get)
    'first_seen', coalesce((
      select jsonb_object_agg(ref, day)
      from (select coalesce(ref, '') ref, (min(created_at) at time zone 'Africa/Lagos')::date as day
            from public.link_visits group by 1) f), '{}'::jsonb),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.day, d.ref)
      from (select (created_at at time zone 'Africa/Lagos')::date as day,
                   coalesce(ref, '') as ref,
                   count(*) as scans,
                   count(distinct visitor_hash) as people,
                   count(*) filter (where device = 'ios') as ios,
                   count(*) filter (where device = 'android') as android,
                   count(*) filter (where device = 'desktop') as desktop,
                   count(*) filter (where device = 'other') as other
            from public.link_visits
            where created_at >= (p_from::timestamp at time zone 'Africa/Lagos')
              and created_at <  ((p_to + 1)::timestamp at time zone 'Africa/Lagos')
            group by 1, 2) d), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_link_stats(date, date) from public, anon;
grant execute on function public.admin_link_stats(date, date) to authenticated;


-- ── Downloads tab: totals for the last N days ─────────────────────────
-- "desktop" here includes the few devices that are neither phone nor computer.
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
    'total', (select count(*) from public.link_visits where created_at >= since),
    -- one row per day (Lagos time), oldest first, including days with no visits
    'by_day', (
      select jsonb_agg(jsonb_build_object('day', g.day::date, 'visits', coalesce(c.n, 0), 'ios', coalesce(c.i, 0),
                                          'android', coalesce(c.a, 0), 'desktop', coalesce(c.w, 0)) order by g.day)
      from generate_series((now() at time zone 'Africa/Lagos')::date - (greatest(1, least(days, 3650)) - 1),
                           (now() at time zone 'Africa/Lagos')::date, interval '1 day') as g(day)
      left join (select (created_at at time zone 'Africa/Lagos')::date d, count(*) n,
                        count(*) filter (where device = 'ios') i,
                        count(*) filter (where device = 'android') a,
                        count(*) filter (where device in ('desktop', 'other')) w
                 from public.link_visits where created_at >= since group by 1) c on c.d = g.day::date),
    'by_device', coalesce((
      select jsonb_agg(jsonb_build_object('device', device, 'visits', n) order by n desc)
      from (select case when device = 'other' then 'desktop' else device end as device, count(*) n
            from public.link_visits where created_at >= since group by 1) d), '[]'::jsonb),
    'by_ref', coalesce((
      select jsonb_agg(jsonb_build_object('ref', ref, 'visits', n, 'ios', i, 'android', a, 'desktop', w) order by n desc)
      from (select coalesce(ref, utm_campaign, utm_source, '(direct)') ref, count(*) n,
                   count(*) filter (where device = 'ios') i,
                   count(*) filter (where device = 'android') a,
                   count(*) filter (where device in ('desktop', 'other')) w
            from public.link_visits where created_at >= since
            group by 1 order by 2 desc limit 100) r), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_download_stats(integer) from public, anon;
grant execute on function public.admin_download_stats(integer) to authenticated;
