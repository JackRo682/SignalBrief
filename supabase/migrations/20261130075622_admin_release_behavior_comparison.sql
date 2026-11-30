-- Aggregate only consented signed-out sessions. Release time is the Vercel
-- production READY time for d2dcc630 (dpl_Dtdkj49V28GXn9sN5GihNgwhNqNS).
-- Prism's separate production service exports aggregate counts only. There
-- is no browser or PostgREST writer and no cross-site session identifier.
create table if not exists app_private.prism_release_snapshot (
  singleton boolean primary key default true check (singleton),
  as_of timestamptz not null,
  rows jsonb not null check (jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) <= 114)
);
alter table app_private.prism_release_snapshot enable row level security;
revoke all on table app_private.prism_release_snapshot from public,anon,authenticated,service_role;

create or replace function app_private.store_prism_release_snapshot(observed timestamptz, counters jsonb)
returns void language plpgsql security invoker set search_path='' as $sync$
begin
  if observed is null or not isfinite(observed) or observed<'2026-11-30 00:00+09'
     or observed>clock_timestamp()+interval '1 minute' or jsonb_typeof(counters) is distinct from 'array'
     or jsonb_array_length(counters) not between 1 and 114 then raise exception 'invalid snapshot'; end if;
  if exists(select 1 from jsonb_array_elements(counters) v where jsonb_typeof(v)<>'object'
    or not(v ?& array['day','source','landing','sessions','focus','input','sent','answered'])
    or (v-array['day','source','landing','sessions','focus','input','sent','answered'])<>'{}'::jsonb
    or jsonb_typeof(v->'day')<>'string' or v->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (v->>'day')::date not between date '2026-11-26' and least(date '2026-12-14',(observed at time zone 'Asia/Seoul')::date)
    or coalesce(v->>'source','') not in ('kakao','other') or coalesce(v->>'landing','') not in ('chat','upgrade','other')
    or exists(select 1 from unnest(array['sessions','focus','input','sent','answered']) k
      where jsonb_typeof(v->k)<>'number' or v->>k !~ '^[0-9]{1,9}$')
    or (v->>'sessions')::int < greatest((v->>'focus')::int,(v->>'input')::int,(v->>'sent')::int,1)
    or (v->>'sent')::int < (v->>'answered')::int)
    or exists(select 1 from jsonb_array_elements(counters) v group by v->>'day',v->>'source',v->>'landing' having count(*)>1)
  then raise exception 'invalid aggregate rows'; end if;
  insert into app_private.prism_release_snapshot as s(singleton,as_of,rows) values(true,observed,counters)
    on conflict(singleton) do update set as_of=excluded.as_of,rows=excluded.rows where s.as_of<excluded.as_of;
end $sync$;
revoke all on function app_private.store_prism_release_snapshot(timestamptz,jsonb) from public,anon,authenticated,service_role;

create or replace function sb_disclosure_api.release_impact(p_days integer, p_source text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $report$
declare
  released constant timestamptz := '2026-11-30 07:14:58.434+00';
  -- Earliest verified retained session start under the shared pre-login schema.
  first_observation constant timestamptz := '2026-11-26 22:05:43.136943+00';
  observed_at timestamptz := statement_timestamp();
  floor_at timestamptz := greatest(first_observation, observed_at - interval '90 days');
  duration interval;
  result jsonb;
begin
  if p_days is null or p_days not in (1,3,7,14) or p_source is null or p_source not in ('all','kakao') then
    raise exception 'invalid_report_filter' using errcode = 'PT422';
  end if;
  -- Reuse the existing active-session, verified user, admin, MFA and rate-limit gate.
  perform app_private.sb_traffic_acquisition_v20261110(jsonb_build_object(
    'action','summary','from',(observed_at at time zone 'Asia/Seoul')::date,
    'to',(observed_at at time zone 'Asia/Seoul')::date));
  duration := least(make_interval(days => p_days), greatest(interval '0', observed_at - released));
  with windows(period,starts,ends) as (values
    ('before', released-duration, released),
    ('after', released, released+duration),
    ('baseline', released-make_interval(days => p_days), released)
  ), entries as materialized (
    select e.visitor_id,e.session_id,e.created_at,e.page
    from app_private.prelogin_events e
    join app_private.traffic_visitors v on v.id=e.visitor_id and v.withdrawn_at is null
    where e.seq=1 and e.step='view'
      and e.created_at>=greatest(released-make_interval(days => p_days),floor_at)
      and e.created_at<released+duration and (p_source='all' or v.source=p_source)
  ), sessions as (
    select w.period,a.visitor_id,a.session_id,
      bool_or(e.step='view' and e.page<>a.page) as moved,
      bool_or(e.step='view' and e.page='signup') as signup_view,
      bool_or(e.step='view' and e.page='public_filing_detail') as read_detail
    from windows w join entries a on a.created_at>=w.starts and a.created_at<w.ends
    join app_private.prelogin_events e on e.visitor_id=a.visitor_id and e.session_id=a.session_id
      and e.created_at>=a.created_at and e.created_at<w.ends
    group by w.period,a.visitor_id,a.session_id
  ), periods as (
    select w.period,jsonb_build_object(
      'from',w.starts,'to',w.ends,
      'coverage',case when w.ends<=floor_at or w.ends<=w.starts then 'none'
        when w.starts<floor_at then 'partial' else 'full' end,
      'sessions',count(s.session_id),'next_screen',count(*) filter(where s.moved),
      'signup',count(*) filter(where s.signup_view),
      'detail',case when w.period='after' then count(*) filter(where s.read_detail) end
    ) as stats from windows w left join sessions s using(period)
    group by w.period,w.starts,w.ends
  )
  select jsonb_build_object('released_at',released,'as_of',observed_at,'available_from',floor_at,
    'source',p_source,'days',p_days,'periods',jsonb_object_agg(period,stats),
    'prism',(select jsonb_build_object('as_of',snap.as_of,'rows',coalesce((
      select jsonb_agg(x) from jsonb_array_elements(snap.rows) x where p_source='all' or x->>'source'=p_source
    ),'[]'::jsonb)) from app_private.prism_release_snapshot snap where singleton)) into result from periods;
  return result;
end $report$;

create or replace function public.sb_release_impact(p_days integer,p_source text)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select sb_disclosure_api.release_impact(p_days,p_source);
$$;
revoke all on function sb_disclosure_api.release_impact(integer,text) from public,anon,authenticated,service_role;
revoke all on function public.sb_release_impact(integer,text) from public,anon,authenticated,service_role;
grant execute on function sb_disclosure_api.release_impact(integer,text) to authenticated;
grant execute on function public.sb_release_impact(integer,text) to authenticated;
