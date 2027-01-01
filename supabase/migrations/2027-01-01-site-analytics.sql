-- Site analytics for /nimda/analytics. Rows are written by /api/track with
-- the service role key only; RLS is on with no policies, so the public anon
-- key can't read or write them.

create table if not exists site_visits (
  id bigserial primary key,
  visitor_id text not null,
  session_id text not null,
  path text not null,
  referrer text,
  country text,
  device text,
  created_at timestamptz not null default now()
);
create index if not exists site_visits_created_at_idx on site_visits (created_at);

-- One row per browser, refreshed every 30s while the tab is open, so
-- "online now" = rows seen in the last minute.
create table if not exists live_visitors (
  visitor_id text primary key,
  path text not null,
  country text,
  device text,
  last_seen timestamptz not null default now()
);
create index if not exists live_visitors_last_seen_idx on live_visitors (last_seen);

alter table site_visits enable row level security;
alter table live_visitors enable row level security;

-- Everything the analytics page shows for one period, in one round trip.
-- p_days = 1 means "today" (Lagos time, hourly buckets); otherwise the last
-- p_days days including today (daily buckets). Also returns the previous
-- period of the same length so the page can show up/down changes.
create or replace function analytics_summary(p_days int)
returns json
language sql
stable
as $$
with bounds as (
  select
    (date_trunc('day', now() at time zone 'Africa/Lagos') - make_interval(days => p_days - 1))
      at time zone 'Africa/Lagos' as since,
    now() as until
),
prev as (
  select since - make_interval(days => p_days) as since, since as until from bounds
),
v as (
  select s.* from site_visits s, bounds b where s.created_at >= b.since
),
pv as (
  select s.* from site_visits s, prev p where s.created_at >= p.since and s.created_at < p.until
),
paid as (
  select o.* from orders o, bounds b where o.payment_status = 'paid' and o.created_at >= b.since
),
prev_paid as (
  select o.* from orders o, prev p
  where o.payment_status = 'paid' and o.created_at >= p.since and o.created_at < p.until
),
buckets as (
  select g as bucket
  from bounds b,
  generate_series(
    date_trunc(case when p_days = 1 then 'hour' else 'day' end, b.since at time zone 'Africa/Lagos'),
    date_trunc(case when p_days = 1 then 'hour' else 'day' end, b.until at time zone 'Africa/Lagos'),
    case when p_days = 1 then interval '1 hour' else interval '1 day' end
  ) g
),
series as (
  select bk.bucket,
    count(v.id) as views,
    count(distinct v.visitor_id) as visitors
  from buckets bk
  left join v on date_trunc(case when p_days = 1 then 'hour' else 'day' end,
                            v.created_at at time zone 'Africa/Lagos') = bk.bucket
  group by bk.bucket
  order by bk.bucket
)
select json_build_object(
  'live', (select count(*) from live_visitors where last_seen > now() - interval '60 seconds'),
  'live_pages', coalesce((
    select json_agg(x) from (
      select path, count(*) as n from live_visitors
      where last_seen > now() - interval '60 seconds'
      group by path order by n desc limit 8
    ) x), '[]'),
  'visitors', (select count(distinct visitor_id) from v),
  'sessions', (select count(distinct session_id) from v),
  'views', (select count(*) from v),
  'checkout_sessions', (select count(distinct session_id) from v where path like '/checkout%'),
  'orders', (select count(*) from paid),
  'revenue', (select coalesce(sum(total), 0) from paid),
  'prev', json_build_object(
    'visitors', (select count(distinct visitor_id) from pv),
    'views', (select count(*) from pv),
    'orders', (select count(*) from prev_paid),
    'revenue', (select coalesce(sum(total), 0) from prev_paid)
  ),
  'bounce_sessions', (
    select count(*) from (select session_id from v group by session_id having count(*) = 1) x
  ),
  'series', coalesce((
    select json_agg(json_build_object('bucket', bucket, 'views', views, 'visitors', visitors)) from series
  ), '[]'),
  'top_pages', coalesce((
    select json_agg(x) from (
      select path, count(*) as views, count(distinct visitor_id) as visitors
      from v group by path order by views desc limit 10
    ) x), '[]'),
  'top_products', coalesce((
    select json_agg(x) from (
      select p.id, p.name, count(*) as views, count(distinct v.visitor_id) as visitors
      from v join products p on v.path = '/product/' || p.id::text
      group by p.id, p.name order by views desc limit 8
    ) x), '[]'),
  'referrers', coalesce((
    select json_agg(x) from (
      select coalesce(nullif(referrer, ''), 'Direct') as source, count(distinct session_id) as sessions
      from (select distinct on (session_id) session_id, referrer from v order by session_id, created_at) f
      group by 1 order by sessions desc limit 8
    ) x), '[]'),
  'devices', coalesce((
    select json_agg(x) from (
      select coalesce(device, 'Unknown') as device, count(distinct visitor_id) as visitors
      from v group by 1 order by visitors desc
    ) x), '[]'),
  'countries', coalesce((
    select json_agg(x) from (
      select coalesce(country, 'XX') as country, count(distinct visitor_id) as visitors
      from v group by 1 order by visitors desc limit 8
    ) x), '[]')
);
$$;

revoke all on function analytics_summary(int) from public, anon, authenticated;
