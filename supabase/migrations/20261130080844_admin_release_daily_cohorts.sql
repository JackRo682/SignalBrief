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
    select w.period,a.visitor_id,a.session_id,(a.created_at at time zone 'Asia/Seoul')::date as day,
      bool_or(e.step='view' and e.page<>a.page) as moved,
      bool_or(e.step='view' and e.page='signup') as signup_view,
      bool_or(e.step='view' and e.page='public_filing_detail') as read_detail
    from windows w join entries a on a.created_at>=w.starts and a.created_at<w.ends
    join app_private.prelogin_events e on e.visitor_id=a.visitor_id and e.session_id=a.session_id
      and e.created_at>=a.created_at and e.created_at<w.ends
    group by w.period,a.visitor_id,a.session_id,(a.created_at at time zone 'Asia/Seoul')::date
  ), daily as (
    select day,case when period='baseline' then 'before' else 'after' end as side,
      count(*) as sessions,count(*) filter(where moved) as next_screen,count(*) filter(where signup_view) as signup,
      case when period='after' then count(*) filter(where read_detail) end as detail
    from sessions where period in ('baseline','after') group by day,period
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
    'daily',(select coalesce(jsonb_agg(to_jsonb(d) order by d.day, d.side desc),'[]'::jsonb) from daily d),
    'prism',(select jsonb_build_object('as_of',snap.as_of,'rows',coalesce((
      select jsonb_agg(x) from jsonb_array_elements(snap.rows) x where p_source='all' or x->>'source'=p_source
    ),'[]'::jsonb)) from app_private.prism_release_snapshot snap where singleton)) into result from periods;
  return result;
end $report$;
