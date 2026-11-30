// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const migrations = new URL('../../../supabase/migrations/', import.meta.url);
const prior = [
  '20261110064509_launch_acquisition_analytics.sql',
  '20261120043507_product_funnel_analytics.sql',
  '20261126063502_kakao_surface_measurement.sql',
  '20261126064808_prelogin_session_funnel.sql',
  '20261127075639_prelogin_analytics_dashboard.sql',
];
const admin = '10000000-0000-4000-8000-000000000001';
const member = '10000000-0000-4000-8000-000000000002';
const session = '20000000-0000-4000-8000-000000000001';
const one = '20240102000001';
const three = '20240102000002';
const metadata = '20250103000012';
let db: PGlite;

type Filing = { receipt: string; summary_lines: string[]; summary_kind: string };
async function filings(query = '', receipt: string | null = null, count = 12, reviewed = false) {
  const r = await db.query<{ result: { items: Filing[] } }>(
    'select public.sb_public_filings($1,$2,$3,$4) as result', [query, receipt, count, reviewed],
  );
  return r.rows[0].result.items;
}
async function identity(user: string | null) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
    [user ?? '', JSON.stringify(user ? { session_id: session } : {})]);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
}
const counter = (token: string) => db.query('select public.sb_record_disclosure_landing_with_token($1)', [token]);
const report = () => db.query<{ value: Record<string, unknown> }>(`
  select public.sb_disclosure_landing_report(day,day) as value
  from (select (now() at time zone 'Asia/Seoul')::date as day) d
`);
async function visit(visitor: string, visitId: string, seq: number, page: string) {
  const payload = { action: 'prelogin', id: randomUUID(), visitor_id: visitor, session: visitId, seq,
    page, step: 'view', source: 'direct', secret: 'd'.repeat(64), consent_version: '2026-11-27.prelogin' };
  await db.query('select public.sb_traffic($1::jsonb)', [JSON.stringify(payload)]);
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
    create table public.companies(id text primary key,name text,ticker text,provider text,is_demo boolean);
    create table public.dart_filings(id uuid primary key default gen_random_uuid(),company_id text,receipt text,
      title text,filing_date date,source_url text,source_object_key text,unique(company_id,receipt));
    create table public.dart_documents(filing_id uuid primary key,raw_sha256 text,normalized_sha256 text);
    create table public.dart_analyses(filing_id uuid primary key,status text,source_sha256 text,
      normalized_sha256 text,result jsonb);
  `);
  const latest = readdirSync(migrations).filter(name => name.endsWith('_public_disclosure_landing.sql'));
  expect(latest).toHaveLength(1);
  for (const name of [...prior, ...latest]) await db.exec(readFileSync(new URL(name, migrations), 'utf8'));
  await db.exec(`
    insert into auth.users(id) values ('${admin}'), ('${member}');
    insert into auth.sessions values ('${session}','${admin}',null);
    insert into public.companies values ('test','테스트회사','000123','dart',false),('demo','데모','000456','dart',true);
    with archive(company,receipt,day) as (
      select 'test','20250103'||lpad(i::text,6,'0'),date '2025-01-03' from generate_series(1,15) i
      union all values ('test','${one}',date '2024-01-02'),('test','${three}',date '2024-01-02'),
        ('test','20250104000001',date '2025-01-04'),('demo','20250104000002',date '2025-01-04'),
        ('test','20250104000003',(now() at time zone 'Asia/Seoul')::date + 1)
    )
    insert into public.dart_filings(company_id,receipt,title,filing_date,source_url,source_object_key)
      select company,receipt,'테스트 공시',day,case when receipt='20250104000001' then 'https://example.invalid/'
        else 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo='||receipt end,'private-file' from archive;
    insert into public.dart_documents select id,repeat('a',64),repeat('b',64) from public.dart_filings;
    insert into public.dart_analyses
      select id,case when receipt='${metadata}' then 'needs_review' else 'approved' end,
        case when receipt='20250103000013' then repeat('c',64) else repeat('a',64) end,repeat('b',64),
        jsonb_build_object('private_note','private-analysis','claims',
          case when receipt='20250103000014' then '[{"text":"Uncited","quote":""}]'::jsonb
          else '[{"text":"Documented fact","quote":"source excerpt"}]'::jsonb end)
      from public.dart_filings where receipt in ('${one}','${metadata}','20250103000013','20250103000014');
    insert into app_private.sb_public_filing_editorial
      select id,repeat('a',64),repeat('b',64),array['Fact A','Fact B','Fact C'] from public.dart_filings where receipt='${three}';
  `);
}, 90000);
beforeEach(async () => {
  await db.exec('reset role; truncate app_private.sb_disclosure_arrivals, app_private.sb_disclosure_gateway_credential, app_private.traffic_visitors cascade;');
  await identity(null);
});
afterAll(async () => { await db?.close(); });

it('finds the newest fact-bearing feature beyond the default feed and prefers three facts on a tie', async () => {
  expect(await filings()).toHaveLength(12);
  expect((await filings()).every(f => f.summary_kind === 'metadata')).toBe(true);
  expect((await filings('', null, 1, true))[0]).toMatchObject({ receipt: three, summary_lines: ['Fact A','Fact B','Fact C'] });
  expect((await filings('테스트', null, 12, true)).map(f => f.receipt)).toEqual([three, one]);
  expect((await filings('000123', one))[0].summary_lines).toEqual(['Documented fact']);
});
it('keeps unreviewed, uncited, and changed documents metadata-only and publishes a narrow schema', async () => {
  for (const receipt of [metadata, '20250103000013', '20250103000014']) {
    const [f] = await filings('', receipt);
    expect(f.summary_lines).toEqual([]);
    expect(Object.keys(f).sort()).toEqual(['company_name','filing_date','receipt','source_url','summary_kind','summary_lines','ticker','title']);
    expect(await filings('', receipt, 1, true)).toEqual([]);
  }
  for (const receipt of ['20250104000001','20250104000002','20250104000003','bad']) expect(await filings('', receipt)).toEqual([]);
  expect(await filings('%_')).toEqual([]);
  await expect(db.query('select * from public.dart_analyses')).rejects.toMatchObject({ code: '42501' });
});
it('allows only provisioned gateway and trusted counter calls and stores only a daily total', async () => {
  const token = randomBytes(32).toString('hex');
  await expect(counter(token)).rejects.toMatchObject({ code: 'PT403' });
  await expect(db.query('select public.sb_record_disclosure_landing()')).rejects.toMatchObject({ code: '42501' });
  await db.exec('reset role');
  await db.query("insert into app_private.sb_disclosure_gateway_credential values (true,sha256(convert_to($1,'UTF8')))", [token]);
  await db.exec('set role anon');
  await expect(counter('')).rejects.toMatchObject({ code: 'PT403' });
  await expect(counter(randomBytes(32).toString('hex'))).rejects.toMatchObject({ code: 'PT403' });
  await expect(db.query('select * from app_private.sb_disclosure_gateway_credential')).rejects.toMatchObject({ code: '42501' });
  await counter(token);
  await db.exec('reset role; set role service_role; select public.sb_record_disclosure_landing(); reset role;');
  expect((await db.query('select requests::int as n from app_private.sb_disclosure_arrivals')).rows).toEqual([{ n: 2 }]);
});
it('reports consented session entries and successful detail once, separately from HTML requests', async () => {
  const guest = randomUUID(), ad = randomUUID();
  await visit(guest, ad, 1, 'public_filings_ad');
  await visit(guest, ad, 2, 'public_filing_detail');
  await visit(guest, ad, 3, 'public_filing_detail');
  await visit(guest, randomUUID(), 1, 'public_filings_ad');
  await visit(randomUUID(), randomUUID(), 1, 'public_filing_detail');
  await expect(report()).rejects.toMatchObject({ code: '42501' });
  await db.exec('reset role');
  await db.query('update auth.sessions set user_id=$1 where id=$2',[member,session]);
  await identity(member);
  await expect(report()).rejects.toMatchObject({ code: 'PT403' });
  await db.exec('reset role');
  await db.query('update auth.sessions set user_id=$1 where id=$2',[admin,session]);
  await identity(admin);
  expect((await report()).rows[0].value).toMatchObject({
    total: 0, landing_sessions: 2, detail_sessions: 1, public_sessions: 3, public_detail_sessions: 2,
    days: [expect.objectContaining({ requests: 0, landing_sessions: 2, detail_sessions: 1 })],
  });
});
