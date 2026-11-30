-- Public DART metadata, source-bound summaries, and acquisition measurement.
-- Intentionally does not grant clients SELECT on the archive or analysis tables.
create schema if not exists sb_disclosure_api;
revoke all on schema sb_disclosure_api from public, anon, authenticated, service_role;
grant usage on schema sb_disclosure_api to anon, authenticated, service_role;

create table if not exists app_private.sb_public_filing_editorial (
  filing_id uuid primary key references public.dart_filings(id) on delete cascade,
  raw_sha256 text not null check (raw_sha256 ~ '^[0-9a-f]{64}$'),
  normalized_sha256 text not null check (normalized_sha256 ~ '^[0-9a-f]{64}$'),
  summary_lines text[] not null check (
    array_ndims(summary_lines) = 1 and cardinality(summary_lines) between 1 and 3
    and array_position(summary_lines, null) is null
  )
);
alter table app_private.sb_public_filing_editorial enable row level security;
revoke all on table app_private.sb_public_filing_editorial from public, anon, authenticated, service_role;

-- Curated directly against the official archived document, independent of model review.
-- The seed is optional on installations without this exact receipt and document revision.
insert into app_private.sb_public_filing_editorial(filing_id, raw_sha256, normalized_sha256, summary_lines)
select f.id, d.raw_sha256, d.normalized_sha256, array[
  '최영일 각자대표이사가 사임했습니다.',
  '이승조 재경본부장이 새 각자대표이사로 선임됐습니다.',
  '사임서 제출일은 11월 29일, 새 대표의 임기 시작일은 11월 30일입니다.'
]
from public.dart_filings f
join public.companies c on c.id = f.company_id and c.provider = 'dart' and c.is_demo is false
join public.dart_documents d on d.filing_id = f.id
where f.receipt = '20261130800361' and c.ticker = '005380' and f.filing_date = date '2026-11-30'
  and f.source_url = 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261130800361'
  and d.raw_sha256 = 'f552aa5baaf90a2b072dc58b6c9e7cb6f345d351341befc2d7ee320fe105c60c'
  and d.normalized_sha256 = '2805e818b1b54e347432deb9b29a8fc8e477233612a8651b65891a38828fe346'
on conflict (filing_id) do nothing;

create index if not exists sb_dart_filings_receipt_idx on public.dart_filings (receipt);

create or replace function sb_disclosure_api.read_filings(
  p_query text, p_receipt text, p_limit integer, p_reviewed_only boolean default false
)
returns jsonb language sql stable security definer set search_path = '' as $read$
  with input as (
    select lower(btrim(coalesce(p_query, ''))) as term,
           least(greatest(coalesce(p_limit, 12), 1), 30) as max_rows
  ), candidates as materialized (
    select f.receipt, f.title, f.filing_date, f.source_url,
           c.name as company_name, c.ticker, ed.summary_lines as editorial,
           a.result -> 'claims' as approved_claims
    from public.dart_filings f
    join public.companies c on c.id = f.company_id
    cross join input i
    left join public.dart_documents d on d.filing_id = f.id
    left join app_private.sb_public_filing_editorial ed
      on ed.filing_id = f.id and ed.raw_sha256 = d.raw_sha256 and ed.normalized_sha256 = d.normalized_sha256
    left join public.dart_analyses a
      on a.filing_id = f.id and a.status = 'approved'
      and a.source_sha256 = d.raw_sha256 and a.normalized_sha256 = d.normalized_sha256
    where c.provider = 'dart' and c.is_demo is false
      and btrim(c.name) <> '' and btrim(f.title) <> ''
      and f.receipt ~ '^[0-9]{14}$'
      and f.source_url = ('https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' || f.receipt)
      and f.filing_date <= (statement_timestamp() at time zone 'Asia/Seoul')::date
      and length(i.term) <= 80 and octet_length(coalesce(p_query, '')) <= 512
      and (p_receipt is null or (p_receipt ~ '^[0-9]{14}$' and p_receipt = f.receipt))
      and (i.term = '' or strpos(lower(c.name), i.term) > 0 or lower(c.ticker) = i.term)
      and (p_reviewed_only is not true or ed.filing_id is not null or a.filing_id is not null)
      and not exists (
        select 1 from public.dart_filings other
        where other.receipt = f.receipt and other.company_id <> f.company_id
      )
    order by f.filing_date desc, (ed.filing_id is not null) desc, (a.filing_id is not null) desc, f.receipt desc
    -- For a feature, test the reviewed candidates' facts before taking the limit.
    limit (case when p_reviewed_only is true then null else (select max_rows from input) end)
  ), shaped as (
    select c.*, coalesce(c.editorial, v.lines, array[]::text[]) as lines,
           case when c.editorial is not null then 'editorial'
                when v.lines is not null then 'approved' else 'metadata' end as kind
    from candidates c
    left join lateral (
      select array_agg(eligible.line order by eligible.ord) as lines
      from (
        select btrim(claim ->> 'text') as line, ord
        from jsonb_array_elements(
          case when jsonb_typeof(c.approved_claims) = 'array' then c.approved_claims else '[]'::jsonb end
        ) with ordinality as parts(claim, ord)
        where jsonb_typeof(claim -> 'text') = 'string'
          and length(btrim(claim ->> 'text')) between 1 and 350
          and jsonb_typeof(claim -> 'quote') = 'string' and length(btrim(claim ->> 'quote')) > 0
          and c.editorial is null
        order by ord limit 3
      ) eligible
    ) v on true
  ), ranked as (
    select s.*,
           case when p_reviewed_only is true and cardinality(lines) = 3 then 0 else 1 end as fact_rank,
           case kind when 'editorial' then 0 when 'approved' then 1 else 2 end as review_rank
    from shaped s
    where p_reviewed_only is not true or cardinality(lines) > 0
    order by filing_date desc, fact_rank, review_rank, receipt desc
    limit (select max_rows from input)
  )
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
    'receipt', receipt, 'company_name', company_name, 'ticker', ticker, 'title', title,
    'filing_date', to_char(filing_date, 'YYYY-MM-DD'), 'source_url', source_url,
    'summary_lines', lines, 'summary_kind', kind
  ) order by filing_date desc, fact_rank, review_rank, receipt desc), '[]'::jsonb))
  from ranked;
$read$;

create or replace function public.sb_public_filings(
  p_query text default '', p_receipt text default null, p_limit integer default 12,
  p_reviewed_only boolean default false
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select sb_disclosure_api.read_filings(p_query, p_receipt, p_limit, p_reviewed_only);
$$;
revoke all on function sb_disclosure_api.read_filings(text, text, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function public.sb_public_filings(text, text, integer, boolean) from public, anon, authenticated, service_role;
grant execute on function sb_disclosure_api.read_filings(text, text, integer, boolean) to anon, authenticated, service_role;
grant execute on function public.sb_public_filings(text, text, integer, boolean) to anon, authenticated, service_role;

-- Only the server rendering the ad route records a successful document response.
-- A single row is incremented atomically per Seoul day; no browser identifier is received.
create table if not exists app_private.sb_disclosure_arrivals (
  day date primary key,
  requests bigint not null check (requests > 0)
);
create table if not exists app_private.sb_disclosure_measurement (
  singleton boolean primary key default true check (singleton),
  started_at timestamptz not null default now()
);
insert into app_private.sb_disclosure_measurement(singleton) values (true) on conflict do nothing;
alter table app_private.sb_disclosure_arrivals enable row level security;
alter table app_private.sb_disclosure_measurement enable row level security;
revoke all on table app_private.sb_disclosure_arrivals, app_private.sb_disclosure_measurement
  from public, anon, authenticated, service_role;

create or replace function sb_disclosure_api.record_landing()
returns void language sql volatile security definer set search_path = '' as $$
  insert into app_private.sb_disclosure_arrivals as d (day, requests)
  values ((statement_timestamp() at time zone 'Asia/Seoul')::date, 1)
  on conflict (day) do update set requests = d.requests + 1;
$$;
create or replace function public.sb_record_disclosure_landing()
returns void language sql volatile security invoker set search_path = '' as $$
  select sb_disclosure_api.record_landing();
$$;
revoke all on function sb_disclosure_api.record_landing() from public, anon, authenticated, service_role;
revoke all on function public.sb_record_disclosure_landing() from public, anon, authenticated, service_role;
grant execute on function sb_disclosure_api.record_landing() to service_role;
grant execute on function public.sb_record_disclosure_landing() to service_role;

-- A server with a publishable Supabase key may increment only this counter with
-- a separately provisioned capability. Only its 32-byte SHA-256 digest is stored.
-- An empty table disables the capability. Rotation replaces the single digest.
create table if not exists app_private.sb_disclosure_gateway_credential (
  singleton boolean primary key default true check (singleton),
  token_sha256 bytea not null check (octet_length(token_sha256) = 32)
);
alter table app_private.sb_disclosure_gateway_credential enable row level security;
revoke all on table app_private.sb_disclosure_gateway_credential from public, anon, authenticated, service_role;

create or replace function sb_disclosure_api.record_landing_with_token(p_token text)
returns void language plpgsql volatile security definer set search_path = '' as $gateway$
declare
  expected_hash bytea;
  supplied_hash bytea;
  difference integer;
begin
  if p_token is null or octet_length(p_token) <> 64 or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_gateway_token' using errcode = 'PT403';
  end if;
  select token_sha256 into expected_hash
    from app_private.sb_disclosure_gateway_credential where singleton;
  if expected_hash is null then
    raise exception 'invalid_gateway_token' using errcode = 'PT403';
  end if;
  supplied_hash := sha256(convert_to(p_token, 'UTF8'));
  -- Compare every byte even when an earlier byte differs.
  select bit_or(get_byte(expected_hash, i) # get_byte(supplied_hash, i))
    into difference from generate_series(0, 31) as positions(i);
  if difference is distinct from 0 then
    raise exception 'invalid_gateway_token' using errcode = 'PT403';
  end if;
  perform sb_disclosure_api.record_landing();
end $gateway$;
create or replace function public.sb_record_disclosure_landing_with_token(p_token text)
returns void language sql volatile security invoker set search_path = '' as $$
  select sb_disclosure_api.record_landing_with_token(p_token);
$$;
revoke all on function sb_disclosure_api.record_landing_with_token(text) from public, anon, authenticated, service_role;
revoke all on function public.sb_record_disclosure_landing_with_token(text) from public, anon, authenticated, service_role;
grant execute on function sb_disclosure_api.record_landing_with_token(text) to anon;
grant execute on function public.sb_record_disclosure_landing_with_token(text) to anon;

-- Extend only the existing consented, revocable pre-login event vocabulary.
alter table app_private.prelogin_events drop constraint if exists prelogin_events_page_check;
alter table app_private.prelogin_events add constraint prelogin_events_page_check check (
  page in ('home','about','features','sources','pricing','customers','privacy','terms','disclaimer','signup','login',
           'public_filings','public_filings_ad','public_filing_detail')
);

CREATE OR REPLACE FUNCTION app_private.sb_record_prelogin(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE vid uuid; sid uuid; eid uuid; seq_n integer; stamp timestamptz:=now(); row_v app_private.traffic_visitors%ROWTYPE;
 digest text; src text:=p->>'source'; step_n text:=p->>'step'; screen text:=p->>'page';
 uuid_pattern text:='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
BEGIN
 IF (SELECT auth.uid()) IS NOT NULL THEN RAISE EXCEPTION 'signed_out_only' USING ERRCODE='PT403'; END IF;
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>4096 OR
  (p - ARRAY['action','visitor_id','secret','id','session','seq','page','step','source','consent_version','device'])<>'{}'::jsonb
  OR coalesce(p->>'consent_version','') NOT IN ('2026-11-26.prelogin','2026-11-27.prelogin')
  OR (p ? 'device' AND ((p->>'consent_version')<>'2026-11-27.prelogin'
   OR jsonb_typeof(p->'device') IS DISTINCT FROM 'string' OR p->>'device' NOT IN ('mobile','tablet','desktop')))
  OR coalesce(p->>'id','') !~* uuid_pattern OR coalesce(p->>'session','') !~* uuid_pattern OR coalesce(p->>'visitor_id','') !~* uuid_pattern
  OR coalesce(p->>'secret','') !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p->'seq') IS DISTINCT FROM 'number' OR coalesce(p->>'seq','') !~ '^[1-9][0-9]{0,5}$'
  OR src IS NULL OR src NOT IN ('direct','google','naver','kakao','disquiet','geeknews','youtube','x','other')
  OR screen IS NULL OR screen NOT IN ('home','about','features','sources','pricing','customers','privacy','terms','disclaimer','signup','login',
    'public_filings','public_filings_ad','public_filing_detail')
  OR step_n IS NULL OR step_n NOT IN ('view','features_cta','pricing_cta','signup_cta','login_cta','signup_submit','login_submit','google_start')
  OR (step_n='signup_submit' AND screen<>'signup') OR (step_n='login_submit' AND screen<>'login')
  OR (step_n='google_start' AND screen NOT IN ('signup','login'))
 THEN RAISE EXCEPTION 'invalid_prelogin_event' USING ERRCODE='PT422'; END IF;
 seq_n:=(p->>'seq')::integer;
 IF seq_n>100000 OR (seq_n=1 AND step_n<>'view') THEN RAISE EXCEPTION 'invalid_sequence' USING ERRCODE='PT422'; END IF;
 vid:=(p->>'visitor_id')::uuid; sid:=(p->>'session')::uuid; eid:=(p->>'id')::uuid;
 digest:=encode(sha256(convert_to(p->>'secret','UTF8')),'hex');
 IF NOT EXISTS(SELECT 1 FROM app_private.traffic_visitors WHERE id=vid) THEN
  PERFORM pg_advisory_xact_lock(1872601110);
  IF (SELECT count(*) FROM app_private.traffic_visitors WHERE created_at>=stamp-interval '1 day')>=20000 THEN RAISE EXCEPTION 'rate_limit' USING ERRCODE='PT429'; END IF;
  INSERT INTO app_private.traffic_visitors(id,secret_hash,source) VALUES(vid,digest,src) ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO STRICT row_v FROM app_private.traffic_visitors WHERE id=vid FOR UPDATE;
 IF row_v.secret_hash<>digest THEN RAISE EXCEPTION 'invalid_identity' USING ERRCODE='PT403'; END IF;
 IF row_v.withdrawn_at IS NOT NULL OR row_v.created_at<=stamp-interval '90 days' THEN RETURN jsonb_build_object('ok',true,'recorded',false); END IF;
 IF EXISTS(SELECT 1 FROM app_private.prelogin_events WHERE id=eid) THEN RETURN jsonb_build_object('ok',true,'recorded',false); END IF;
 IF (SELECT count(*) FROM app_private.prelogin_events WHERE visitor_id=vid AND created_at>=stamp-interval '1 hour')>=360 THEN RAISE EXCEPTION 'rate_limit' USING ERRCODE='PT429'; END IF;
 INSERT INTO app_private.prelogin_events(id,visitor_id,session_id,seq,page,step,device)
  VALUES(eid,vid,sid,seq_n,screen,step_n,p->>'device') ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('ok',true,'recorded',FOUND);
END $function$
;

create or replace function sb_disclosure_api.landing_report(p_from date, p_to date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $report$
declare
  start_at timestamptz;
  stop_at timestamptz;
  measurement_at timestamptz;
  today_kst date := (now() at time zone 'Asia/Seoul')::date;
  report jsonb;
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
     or p_from > p_to or p_to > today_kst or p_from < date '2000-01-01' then
    raise exception 'invalid_dates' using errcode = 'PT422';
  end if;
  if p_to - p_from > 89 then raise exception 'invalid_dates' using errcode = 'PT422'; end if;

  -- Existing owner, active-session, MFA and rate-limit checks used throughout /ops.
  perform app_private.sb_traffic_acquisition_v20261110(
    jsonb_build_object('action', 'summary', 'from', p_from, 'to', p_to)
  );
  select started_at into strict measurement_at from app_private.sb_disclosure_measurement where singleton;
  start_at := greatest(p_from::timestamp at time zone 'Asia/Seoul', measurement_at, now() - interval '90 days');
  stop_at := least((p_to + 1)::timestamp at time zone 'Asia/Seoul', now());

  with entries as (
    select e.visitor_id, e.session_id, e.page, (e.created_at at time zone 'Asia/Seoul')::date as day
    from app_private.prelogin_events e
    join app_private.traffic_visitors v on v.id = e.visitor_id and v.withdrawn_at is null
    where e.seq = 1 and e.step = 'view' and e.created_at >= start_at and e.created_at < stop_at
      and e.page in ('home','public_filings','public_filings_ad','public_filing_detail')
  ), sessions as (
    select entry.day, entry.page, exists (
      select 1 from app_private.prelogin_events detail
      where detail.visitor_id = entry.visitor_id and detail.session_id = entry.session_id
        and detail.page = 'public_filing_detail' and detail.step = 'view'
        and detail.created_at < stop_at
    ) as read_detail
    from entries entry
  ), daily as (
    select day,
           count(*) filter (where page = 'public_filings_ad') as landing_sessions,
           count(*) filter (where page = 'public_filings_ad' and read_detail) as detail_sessions,
           count(*) as public_sessions,
           count(*) filter (where read_detail) as public_detail_sessions
    from sessions group by day
  ), histogram as (
    select p_from + i as day, coalesce(a.requests, 0) as requests,
           coalesce(d.landing_sessions, 0) as landing_sessions, coalesce(d.detail_sessions, 0) as detail_sessions,
           coalesce(d.public_sessions, 0) as public_sessions, coalesce(d.public_detail_sessions, 0) as public_detail_sessions
    from generate_series(0, p_to - p_from) i
    left join app_private.sb_disclosure_arrivals a on a.day = p_from + i
    left join daily d on d.day = p_from + i
    where p_from + i >= (measurement_at at time zone 'Asia/Seoul')::date
  )
  select jsonb_build_object(
    'measurement_started_at', measurement_at,
    'total', coalesce(sum(requests), 0),
    'landing_sessions', coalesce(sum(landing_sessions), 0),
    'detail_sessions', coalesce(sum(detail_sessions), 0),
    'public_sessions', coalesce(sum(public_sessions), 0),
    'public_detail_sessions', coalesce(sum(public_detail_sessions), 0),
    'days', coalesce(jsonb_agg(to_jsonb(histogram) order by day), '[]'::jsonb)
  ) into report from histogram;
  return report;
end $report$;
create or replace function public.sb_disclosure_landing_report(p_from date, p_to date)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select sb_disclosure_api.landing_report(p_from, p_to);
$$;
revoke all on function sb_disclosure_api.landing_report(date, date) from public, anon, authenticated, service_role;
revoke all on function public.sb_disclosure_landing_report(date, date) from public, anon, authenticated, service_role;
grant execute on function sb_disclosure_api.landing_report(date, date) to authenticated;
grant execute on function public.sb_disclosure_landing_report(date, date) to authenticated;
