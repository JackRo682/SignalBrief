-- Keep consented journeys, acquisition and screen-time metrics consistent on the
-- public disclosure routes. No account, consent or withdrawal checks change.
alter table app_private.traffic_events drop constraint traffic_events_page_check;
alter table app_private.traffic_events add constraint traffic_events_page_check check (
  page in ('home','about','features','sources','pricing','customers','privacy','terms',
    'disclaimer','signup','login','onboarding','public_filings_ad','public_filings','public_filing_detail')
);
alter table app_private.traffic_surface_views drop constraint traffic_surface_views_surface_check;
alter table app_private.traffic_surface_views add constraint traffic_surface_views_surface_check check (
  surface in ('home','about','features','sources','pricing','customers','privacy','terms',
    'disclaimer','signup','login','search','calendar','app_home','today','event_detail',
    'public_filings_ad','public_filings','public_filing_detail')
);
do $migration$
declare original text; old_guard text; new_guard text;
begin
  original := pg_get_functiondef('app_private.sb_traffic_acquisition_v20261110(jsonb)'::regprocedure);
  old_guard := 'page_name NOT IN (''home'',''about'',''features'',''sources'',''pricing'',''customers'',''privacy'',''terms'',''disclaimer'',''signup'',''login'',''onboarding'')';
  new_guard := 'page_name NOT IN (''home'',''about'',''features'',''sources'',''pricing'',''customers'',''privacy'',''terms'',''disclaimer'',''signup'',''login'',''onboarding'',''public_filings_ad'',''public_filings'',''public_filing_detail'')';
  if strpos(original,old_guard) = 0 then raise exception 'Unexpected acquisition page validator'; end if;
  execute replace(original,old_guard,new_guard);

  original := pg_get_functiondef('app_private.sb_record_surface(jsonb)'::regprocedure);
  old_guard := 'screen NOT IN (''home'',''about'',''features'',''sources'',''pricing'',''customers'',''privacy'',''terms'',''disclaimer'',''signup'',''login'',''search'',''calendar'',''app_home'',''today'',''event_detail'')';
  new_guard := 'screen NOT IN (''home'',''about'',''features'',''sources'',''pricing'',''customers'',''privacy'',''terms'',''disclaimer'',''signup'',''login'',''search'',''calendar'',''app_home'',''today'',''event_detail'',''public_filings_ad'',''public_filings'',''public_filing_detail'')';
  if strpos(original,old_guard) = 0 then raise exception 'Unexpected surface page validator'; end if;
  execute replace(original,old_guard,new_guard);
end $migration$;

-- Anonymous document-request counts are a separate operational measure. Only
-- fixed categories and aggregate counters are stored: no visitor/session/account
-- ID, IP, cookie, full URL, query, user-agent or referrer is accepted or retained.
create schema sb_traffic_api;
revoke all on schema sb_traffic_api from public,anon,authenticated,service_role;
grant usage on schema sb_traffic_api to anon,authenticated;

create table app_private.traffic_arrival_measurement (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null default statement_timestamp()
);
insert into app_private.traffic_arrival_measurement(singleton) values (true);

create table app_private.traffic_arrival_rollups (
  hour_utc timestamptz not null check (
    hour_utc = (date_trunc('hour',hour_utc at time zone 'UTC') at time zone 'UTC')
  ),
  page text not null check (page in (
    'home','about','features','sources','pricing','customers','privacy','terms','disclaimer',
    'signup','login','public_filings_ad','public_filings','public_filing_detail'
  )),
  source text not null check (source in (
    'direct','google','naver','kakao','disquiet','geeknews','youtube','x','other'
  )),
  release text not null check (release ~ '^([0-9a-f]{7,40}|unversioned)$'),
  requests bigint not null check (requests > 0),
  last_received_at timestamptz not null,
  primary key (hour_utc,page,source,release)
);
alter table app_private.traffic_arrival_rollups enable row level security;
alter table app_private.traffic_arrival_measurement enable row level security;
revoke all on app_private.traffic_arrival_rollups,app_private.traffic_arrival_measurement
  from public,anon,authenticated,service_role;

-- Reuse the server-only, rotatable capability already provisioned for disclosure
-- arrivals. An unprovisioned/missing/wrong capability always fails closed.
create function sb_traffic_api.record_arrival(p jsonb,gateway_token text)
returns void language plpgsql volatile security definer set search_path='' as $writer$
declare expected_hash bytea; supplied_hash bytea; difference integer;
  stamp timestamptz := statement_timestamp();
begin
  if gateway_token is null or octet_length(gateway_token) <> 64
     or gateway_token !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_gateway_token' using errcode='PT403';
  end if;
  select token_sha256 into expected_hash
    from app_private.sb_disclosure_gateway_credential where singleton;
  if expected_hash is null then raise exception 'invalid_gateway_token' using errcode='PT403'; end if;
  supplied_hash := sha256(convert_to(gateway_token,'UTF8'));
  select bit_or(get_byte(expected_hash,i) # get_byte(supplied_hash,i)) into difference
    from generate_series(0,31) as bytes(i);
  if difference is distinct from 0 then raise exception 'invalid_gateway_token' using errcode='PT403'; end if;

  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 512
     or (p - array['page','source','release']) <> '{}'::jsonb
     or jsonb_typeof(p->'page') is distinct from 'string'
     or jsonb_typeof(p->'source') is distinct from 'string'
     or jsonb_typeof(p->'release') is distinct from 'string'
     or p->>'page' not in ('home','about','features','sources','pricing','customers','privacy','terms',
       'disclaimer','signup','login','public_filings_ad','public_filings','public_filing_detail')
     or p->>'source' not in ('direct','google','naver','kakao','disquiet','geeknews','youtube','x','other')
     or p->>'release' !~ '^([0-9a-f]{7,40}|unversioned)$' then
    raise exception 'invalid_arrival' using errcode='PT422';
  end if;

  -- One call means one request. Do not retry an uncertain committed request:
  -- there is deliberately no browser or request identifier for deduplication.
  insert into app_private.traffic_arrival_rollups as r
    (hour_utc,page,source,release,requests,last_received_at)
  values (date_trunc('hour',stamp at time zone 'UTC') at time zone 'UTC',
    p->>'page',p->>'source',p->>'release',1,stamp)
  on conflict (hour_utc,page,source,release) do update
    set requests=r.requests+1,last_received_at=greatest(r.last_received_at,excluded.last_received_at);
end $writer$;
create function public.sb_record_traffic_arrival(p jsonb,gateway_token text)
returns void language sql volatile security invoker set search_path='' as $$
  select sb_traffic_api.record_arrival(p,gateway_token);
$$;
revoke all on function sb_traffic_api.record_arrival(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.sb_record_traffic_arrival(jsonb,text) from public,anon,authenticated,service_role;
grant execute on function sb_traffic_api.record_arrival(jsonb,text) to anon;
grant execute on function public.sb_record_traffic_arrival(jsonb,text) to anon;

create function sb_traffic_api.arrivals_report(p_from date,p_to date,p_source text default 'all')
returns jsonb language plpgsql volatile security definer set search_path='' as $report$
declare stamp timestamptz := statement_timestamp(); measurement_at timestamptz;
  today_kst date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  first_day date; from_at timestamptz; to_at timestamptz; result jsonb;
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
     or p_from < date '2000-01-01' or p_from > p_to or p_to > today_kst
     or p_to-p_from > 89 then raise exception 'invalid_dates' using errcode='PT422'; end if;
  if p_source is null or p_source not in (
    'all','direct','google','naver','kakao','disquiet','geeknews','youtube','x','other'
  ) then raise exception 'invalid_source' using errcode='PT422'; end if;

  -- Reuse the established verified-account, current-session, owner, MFA and
  -- report rate-limit checks. Anonymous table reads remain impossible.
  perform app_private.sb_traffic_acquisition_v20261110(
    jsonb_build_object('action','summary','from',p_from,'to',p_to)
  );
  select started_at into strict measurement_at from app_private.traffic_arrival_measurement where singleton;
  first_day := greatest(p_from,(measurement_at at time zone 'Asia/Seoul')::date,today_kst-89);
  from_at := first_day::timestamp at time zone 'Asia/Seoul';
  to_at := least((p_to+1)::timestamp at time zone 'Asia/Seoul',stamp);

  with measured as materialized (
    select r.*,(r.hour_utc at time zone 'Asia/Seoul')::date as day
    from app_private.traffic_arrival_rollups r
    where r.hour_utc >= from_at and r.hour_utc < to_at
      and (p_source='all' or r.source=p_source)
  ), daily as (
    select day,sum(requests) as requests from measured group by day
  ), histogram as (
    select first_day+i as day,coalesce(d.requests,0) as requests
    from generate_series(0,p_to-first_day) i left join daily d on d.day=first_day+i
  ), by_page as (
    select page,sum(requests) as requests from measured group by page
  ), by_source as (
    select source,sum(requests) as requests from measured group by source
  )
  select jsonb_build_object(
    'measurement_started_at',measurement_at,'generated_at',stamp,
    'total',coalesce((select sum(requests) from measured),0),
    'days',coalesce((select jsonb_agg(to_jsonb(h) order by h.day) from histogram h),'[]'::jsonb),
    'pages',coalesce((select jsonb_agg(to_jsonb(p) order by p.requests desc,p.page) from by_page p),'[]'::jsonb),
    'sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.requests desc,s.source) from by_source s),'[]'::jsonb),
    'last_received_at',(select max(last_received_at) from measured)
  ) into result;
  return result;
end $report$;
create function public.sb_traffic_arrivals(p_from date,p_to date,p_source text default 'all')
returns jsonb language sql volatile security invoker set search_path='' as $$
  select sb_traffic_api.arrivals_report(p_from,p_to,p_source);
$$;
revoke all on function sb_traffic_api.arrivals_report(date,date,text) from public,anon,authenticated,service_role;
revoke all on function public.sb_traffic_arrivals(date,date,text) from public,anon,authenticated,service_role;
grant execute on function sb_traffic_api.arrivals_report(date,date,text) to authenticated;
grant execute on function public.sb_traffic_arrivals(date,date,text) to authenticated;

-- Retain at most 90 days of aggregate buckets, independently of consented
-- visitor retention. The report covers at most 90 KST calendar dates.
do $$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('signalbrief-traffic-arrival-retention','45 18 * * *',
      $job$delete from app_private.traffic_arrival_rollups where hour_utc < now()-interval '90 days'$job$);
  end if;
end $$;
notify pgrst,'reload schema';
