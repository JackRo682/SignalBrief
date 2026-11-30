// @vitest-environment node
import {randomBytes, randomUUID} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {afterAll, beforeAll, beforeEach, expect, it} from 'vitest';

const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const admin = '10000000-0000-4000-8000-000000000001';
const member = '10000000-0000-4000-8000-000000000002';
const session = '20000000-0000-4000-8000-000000000001';
const secret = 'a'.repeat(64);
let db: PGlite, gateway: string;
type ArrivalReport = {
  measurement_started_at: string; generated_at: string; total: number;
  days: {day: string; requests: number}[];
  pages: {page: string; requests: number}[];
  sources: {source: string; requests: number}[]; last_received_at: string | null;
};
async function identity(user: string | null = null) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
    [user ?? '', JSON.stringify(user ? {session_id: session} : {})]);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
}
const payload = (extra: Record<string, unknown> = {}) => ({page: 'public_filings_ad', source: 'kakao', release: 'abcdef1', ...extra});
const arrival = (p: unknown = payload(), token: string | null = gateway) =>
  db.query('select public.sb_record_traffic_arrival($1::jsonb,$2)', [JSON.stringify(p), token]);
async function report(source = 'all') {
  return (await db.query<{value: ArrivalReport}>(`
    select public.sb_traffic_arrivals(day,day,$1) as value
    from (select (now() at time zone 'Asia/Seoul')::date as day) d
  `, [source])).rows[0].value;
}
async function traffic(p: Record<string, unknown>) {
  return (await db.query<{value: {recorded: boolean}}>(
    'select public.sb_traffic($1::jsonb) as value', [JSON.stringify(p)])).rows[0].value;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema app_private; create schema auth;
    create table auth.users(id uuid primary key,created_at timestamptz default now(),
      email_confirmed_at timestamptz default now(),deleted_at timestamptz,banned_until timestamptz);
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    create table public.users(id text primary key,onboarding_completed boolean default false,analytics_consent boolean);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as
      $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    create function app_private.sb_is_admin() returns boolean language sql stable as
      $$select auth.uid()='${admin}'::uuid$$;
    create function public.sb_require_mfa() returns void language sql as $$select null::void$$;
    create function public.sb_rate_limit() returns void language sql as $$select null::void$$;
    create table app_private.sb_disclosure_gateway_credential (
      singleton boolean primary key default true check(singleton),
      token_sha256 bytea not null check(octet_length(token_sha256)=32)
    );
    alter table app_private.sb_disclosure_gateway_credential enable row level security;
    revoke all on app_private.sb_disclosure_gateway_credential from public,anon,authenticated,service_role;
  `);
  const next = readdirSync(migrations).filter(name => name.endsWith('_traffic_arrival_observability.sql'));
  expect(next).toHaveLength(1);
  for (const name of [
    '20261110064509_launch_acquisition_analytics.sql',
    '20261120043507_product_funnel_analytics.sql',
    '20261126063502_kakao_surface_measurement.sql',
    '20261126064808_prelogin_session_funnel.sql',
    '20261127075639_prelogin_analytics_dashboard.sql',
    ...next,
  ]) await db.exec(readFileSync(new URL(name, migrations), 'utf8'));
}, 90000);
beforeEach(async () => {
  gateway = randomBytes(32).toString('hex');
  await db.exec(`
    reset role; set time zone 'UTC';
    truncate app_private.traffic_arrival_rollups,app_private.sb_disclosure_gateway_credential,
      app_private.traffic_visitors,auth.sessions,auth.users,public.users cascade;
    update app_private.traffic_arrival_measurement set started_at=now();
    create or replace function public.sb_require_mfa() returns void language sql as $$select null::void$$;
    create or replace function public.sb_rate_limit() returns void language sql as $$select null::void$$;
    insert into auth.users(id) values('${admin}'),('${member}');
    insert into auth.sessions values('${session}','${admin}',null);
  `);
  await db.query("insert into app_private.sb_disclosure_gateway_credential values(true,sha256(convert_to($1,'UTF8')))", [gateway]);
  await identity();
});
afterAll(async () => {await db?.close();});

it('counts fixed-category requests atomically by UTC hour without storing any identifier', async () => {
  await db.exec("set time zone 'America/Los_Angeles'");
  await arrival(); await arrival();
  await arrival(payload({page: 'home'}));
  await arrival(payload({source: 'naver'}));
  await arrival(payload({release: 'abcdef2'}));
  await db.exec('reset role');
  const rows = await db.query<{requests: number; whole_hour: boolean}>(`
    select requests::int, hour_utc=(date_trunc('hour',now() at time zone 'UTC') at time zone 'UTC') as whole_hour
    from app_private.traffic_arrival_rollups order by requests desc
  `);
  expect(rows.rows).toEqual([{requests: 2, whole_hour: true}, ...Array.from({length: 3}, () => ({requests: 1, whole_hour: true}))]);
  const columns = (await db.query<{column_name: string}>(`
    select column_name from information_schema.columns where table_schema='app_private'
      and table_name='traffic_arrival_rollups' order by ordinal_position
  `)).rows.map(row => row.column_name);
  expect(columns).toEqual(['hour_utc','page','source','release','requests','last_received_at']);
  expect((await db.query('select count(*)::int as n from app_private.traffic_visitors')).rows).toEqual([{n: 0}]);
  await identity(admin);
  expect(await report()).toMatchObject({total: 5, sources: [{source: 'kakao', requests: 4}, {source: 'naver', requests: 1}]});
});

it('fails closed for absent, malformed, wrong or rotated capabilities', async () => {
  for (const token of [null, '', 'a', 'z'.repeat(64), randomBytes(32).toString('hex')]) {
    await expect(arrival(payload(), token)).rejects.toMatchObject({code: 'PT403'});
  }
  await db.exec('reset role; truncate app_private.sb_disclosure_gateway_credential; set role anon');
  await expect(arrival()).rejects.toMatchObject({code: 'PT403'});
  await db.exec('reset role');
  const replacement = randomBytes(32).toString('hex');
  await db.query("insert into app_private.sb_disclosure_gateway_credential values(true,sha256(convert_to($1,'UTF8')))", [replacement]);
  await identity();
  await expect(arrival()).rejects.toMatchObject({code: 'PT403'});
  await arrival(payload(), replacement);
});

it.each([
  null, [], {}, payload({page: null}), payload({page: '/disclosures/123?private=1'}),
  payload({page: 'search'}), payload({source: 'person@example.invalid'}),
  payload({release: 'a'}), payload({release: null}), payload({release: 'x'.repeat(1000)}),
  payload({visitor_id: randomUUID()}), payload({ip: '192.0.2.1'}), payload({cookie: 'private'}),
  payload({user_agent: 'private'}), payload({referrer: 'https://private.invalid'}),
  payload({requests: 999}), payload({created_at: '2020-01-01'}),
])('rejects unsupported pages and undeclared/private/counter fields %j', async value => {
  await expect(arrival(value)).rejects.toMatchObject({code: 'PT422'});
});

it('keeps tables inaccessible and exposes only capability writes and admin-guarded reports', async () => {
  for (const name of ['traffic_arrival_rollups','traffic_arrival_measurement','sb_disclosure_gateway_credential']) {
    await expect(db.query(`select * from app_private.${name}`)).rejects.toMatchObject({code: '42501'});
  }
  await expect(report()).rejects.toMatchObject({code: '42501'});
  await db.exec('reset role');
  await db.query('update auth.sessions set user_id=$1', [member]);
  await identity(member);
  await expect(report()).rejects.toMatchObject({code: 'PT403'});
  await expect(arrival()).rejects.toMatchObject({code: '42501'});
  await db.exec('reset role');
  const permissions = await db.query<{role: string; allowed: boolean; rls: boolean}>(`
    select role,has_table_privilege(role,'app_private.traffic_arrival_rollups','SELECT,INSERT,UPDATE,DELETE') as allowed,
      (select relrowsecurity from pg_class where oid='app_private.traffic_arrival_rollups'::regclass) as rls
    from unnest(array['anon','authenticated','service_role']) as role
  `);
  expect(permissions.rows).toEqual(['anon','authenticated','service_role'].map(role => ({role, allowed: false, rls: true})));
});

it.each([
  "delete from auth.sessions",
  "update auth.sessions set not_after=now()-interval '1 minute'",
  "update auth.users set email_confirmed_at=null",
  "update auth.users set deleted_at=now()",
  "update auth.users set banned_until=now()+interval '1 day'",
])('rejects stale or invalid administrator sessions: %s', async change => {
  await db.exec('reset role;' + change);
  await identity(admin);
  await expect(report()).rejects.toMatchObject({code: 'PT401'});
});

it.each([['sb_require_mfa','PT403'], ['sb_rate_limit','PT429']])('retains the %s gate', async (name, code) => {
  await db.exec(`reset role; create or replace function public.${name}() returns void language plpgsql as
    $$begin raise exception 'fixture_guard' using errcode='${code}'; end$$;`);
  await identity(admin);
  await expect(report()).rejects.toMatchObject({code});
});

it('uses KST midnight boundaries, consistent totals and a same-scope source filter', async () => {
  await db.exec(`reset role;
    update app_private.traffic_arrival_measurement set started_at=now()-interval '5 days';
    with bounds as (select ((now() at time zone 'Asia/Seoul')::date::timestamp at time zone 'Asia/Seoul') as today)
    insert into app_private.traffic_arrival_rollups(hour_utc,page,source,release,requests,last_received_at)
      select today-interval '1 hour','home','kakao','abcdef1',3,today-interval '30 minutes' from bounds
      union all select today,'public_filings_ad','kakao','abcdef1',5,today from bounds
      union all select today,'public_filings','naver','abcdef1',7,today from bounds;
  `);
  await identity(admin);
  const result = await report();
  expect(result.total).toBe(12);
  expect(result.days).toEqual([{day: result.days[0].day, requests: 12}]);
  expect(result.pages).toEqual([{page: 'public_filings', requests: 7}, {page: 'public_filings_ad', requests: 5}]);
  expect(result.sources).toEqual([{source: 'naver', requests: 7}, {source: 'kakao', requests: 5}]);
  expect(result.last_received_at).not.toBeNull();
  const kakao = await report('kakao');
  expect(kakao).toMatchObject({total: 5, pages: [{page: 'public_filings_ad', requests: 5}], sources: [{source: 'kakao', requests: 5}]});
  const none = await report('google');
  expect(none).toMatchObject({total: 0, pages: [], sources: [], last_received_at: null, days: [{day: result.days[0].day, requests: 0}]});
  expect(JSON.stringify(result)).not.toContain('visitor_id');
});

it('does not invent pre-installation or expired observations and bounds request dates', async () => {
  await identity(admin);
  const empty = await report();
  expect(empty).toMatchObject({total: 0, pages: [], sources: [], last_received_at: null});
  const old = (await db.query<{value: ArrivalReport}>("select public.sb_traffic_arrivals('2020-01-01','2020-01-02') as value")).rows[0].value;
  expect(old.days).toEqual([]);
  for (const [from, to, source] of [
    [null, '2026-01-01', 'all'], ['2026-01-01', null, 'all'],
    ['infinity', 'infinity', 'all'], ['2026-01-02','2026-01-01','all'],
    ['1999-01-01','1999-01-02','all'], ['2026-01-01','2026-04-01','all'],
    ['2099-01-01','2099-01-01','all'], ['2020-01-01','2020-01-01','bad'],
    ['2020-01-01','2020-01-01',null],
  ]) {
    await expect(db.query('select public.sb_traffic_arrivals($1::date,$2::date,$3)', [from,to,source]))
      .rejects.toMatchObject({code: 'PT422'});
  }
});

it('includes disclosure-only browsers in the acquisition summary and surface report, with idempotency and erasure', async () => {
  const visitor = randomUUID();
  for (const page of ['public_filings_ad','public_filings','public_filing_detail']) {
    const view = {action: 'record', visitor_id: visitor, secret, id: randomUUID(), kind: 'page_view', page, source: 'kakao'};
    expect(await traffic(view)).toMatchObject({recorded: true});
    expect(await traffic(view)).toMatchObject({recorded: false});
    const exposure = {action: 'surface', visitor_id: visitor, secret, id: randomUUID(),
      source: 'kakao', surface: page, release: 'abcdef1', active_ms: 0, consent_version: '2026-11-26'};
    expect(await traffic(exposure)).toMatchObject({recorded: true});
    expect(await traffic({...exposure, active_ms: 1000})).toMatchObject({recorded: true});
  }
  await identity(admin);
  const summary = (await db.query<{value: {totals: {visitors: number; pageviews: number}; surface_times: {surface: string; views: number}[]}}>(`
    select public.sb_traffic(jsonb_build_object('action','summary','from',day,'to',day)) as value
    from (select (now() at time zone 'Asia/Seoul')::date as day) d
  `)).rows[0].value;
  expect(summary.totals).toMatchObject({visitors: 1, pageviews: 3});
  expect(summary.surface_times.map(row => [row.surface, row.views])).toEqual([
    ['public_filing_detail',1], ['public_filings',1], ['public_filings_ad',1],
  ]);
  await identity();
  await traffic({action: 'erase', visitor_id: visitor, secret});
  expect(await traffic({action: 'record', visitor_id: visitor, secret, id: randomUUID(), kind: 'page_view', page: 'public_filings_ad', source: 'kakao'}))
    .toMatchObject({recorded: false});
  await db.exec('reset role');
  expect((await db.query('select count(*)::int as n from app_private.traffic_surface_views')).rows).toEqual([{n: 0}]);
});
