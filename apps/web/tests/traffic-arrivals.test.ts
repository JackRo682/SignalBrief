// @vitest-environment node
import { NextRequest, type NextFetchEvent } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trafficDocument } from '../src/lib/traffic-document';
import { recordTrafficArrival } from '../src/server/traffic-arrivals';
import { proxy } from '../src/proxy';

const origin = 'https://signalbrief.online';
const documentRequest = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Request(origin + path, { method, headers: { accept: 'text/html', ...headers } });

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('identifier-free document request classification', () => {
  it('counts a public document request before JavaScript or an account is available', () => {
    for (const [path, page] of [['/', 'home'], ['/features', 'features'], ['/disclosures/kakao', 'public_filings_ad'],
      ['/disclosures', 'public_filings'], ['/disclosures/20261130012345', 'public_filing_detail']]) {
      expect(trafficDocument(documentRequest(path), new URL(origin + path))?.page).toBe(page);
    }
  });
  it('retains fixed labels only, including untagged Kakao landings', () => {
    const path = '/disclosures/kakao?utm_campaign=private-campaign&email=private@example.test';
    expect(trafficDocument(documentRequest(path, { referer: 'https://ad.kakao.com/private?a=secret',
      cookie: 'user-id=private', 'x-forwarded-for': '192.0.2.1', 'user-agent': 'Mozilla/5.0 KAKAOTALK' }), new URL(origin + path)))
      .toEqual({ page: 'public_filings_ad', source: 'kakao' });
    expect(trafficDocument(documentRequest('/features', { referer: 'https://unrelated.example/secret' }), new URL(origin + '/features')))
      .toEqual({ page: 'features', source: 'other' });
  });
  it('excludes API, private screens, unknown documents, QA and RSC URLs', () => {
    for (const path of ['/api/traffic', '/ops', '/today', '/unknown', '/onboarding', '/disclosures/not-a-receipt',
      '/?sb_qa=1', '/?sb_qa=0', '/features?_rsc=1']) {
      expect(trafficDocument(documentRequest(path), new URL(origin + path))).toBeNull();
    }
  });
  it.each([
    { accept: 'text/x-component' }, { accept: '*/*' }, { rsc: '1' }, { 'next-router-prefetch': '1' },
    { 'next-router-segment-prefetch': '/_tree' }, { purpose: 'prefetch' }, { 'sec-purpose': 'prefetch;prerender' },
    { 'sec-fetch-dest': 'empty' }, { 'sec-fetch-dest': 'image' }, { dnt: '1' }, { 'sec-gpc': '1' },
    { 'user-agent': 'Googlebot/2.1' }, { 'user-agent': 'kakaotalk-scrap' }, { 'user-agent': 'HeadlessChrome' },
  ] as Record<string, string>[])('excludes background, automated and privacy-protected requests %j', headers => {
    expect(trafficDocument(documentRequest('/', headers), new URL(origin))).toBeNull();
  });
  it('accepts document fetch metadata and legacy WebViews but never POST or HEAD', () => {
    expect(trafficDocument(documentRequest('/', { 'sec-fetch-dest': 'document' }), new URL(origin))?.page).toBe('home');
    for (const method of ['HEAD', 'POST']) expect(trafficDocument(documentRequest('/', {}, method), new URL(origin))).toBeNull();
  });
});

describe('bounded server arrival delivery', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
    vi.stubEnv('SB_DISCLOSURE_ARRIVAL_TOKEN', 'server-only-test-capability');
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'a'.repeat(40));
  });
  it('sends only server-authenticated counters and returns no capability to clients', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetcher);
    await recordTrafficArrival({ page: 'home', source: 'direct' });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0];
    expect(String(url)).toBe('https://fixture.supabase.co/rest/v1/rpc/sb_record_traffic_arrival');
    expect(JSON.parse(options.body)).toEqual({ p: { page: 'home', source: 'direct', release: 'a'.repeat(40) }, gateway_token: 'server-only-test-capability' });
    expect(options.cache).toBe('no-store'); expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });
  it('does not emit from previews or without a configured capability', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('VERCEL_ENV', 'preview'); await recordTrafficArrival({ page: 'home', source: 'direct' });
    vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('SB_DISCLOSURE_ARRIVAL_TOKEN', '');
    await recordTrafficArrival({ page: 'home', source: 'direct' }); expect(fetcher).not.toHaveBeenCalled();
  });
  it('reports delivery failure without retrying an ambiguous counter increment or exposing secrets', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetcher = vi.fn().mockRejectedValue(new Error('private-network-detail'));
    vi.stubGlobal('fetch', fetcher);
    await expect(recordTrafficArrival({ page: 'home', source: 'direct' })).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledOnce(); expect(log).toHaveBeenCalledExactlyOnceWith('traffic_arrival_record_failed');
  });
  it('counts only the final canonical document and keeps the response independent of the write', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin);
    const fetcher = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', fetcher);
    const waitUntil = vi.fn(); const event = { waitUntil } as unknown as NextFetchEvent;
    const req = (url: string) => new NextRequest(url, { headers: { accept: 'text/html', 'sec-fetch-dest': 'document' } });
    expect(proxy(req('https://alias.vercel.app/features'), event).status).toBe(307);
    expect(proxy(req(origin + '/?utm_source=kakao&utm_campaign=signalbrief_visit'), event).status).toBe(307);
    expect(waitUntil).not.toHaveBeenCalled();
    const response = proxy(req(origin + '/disclosures/kakao'), event);
    expect(waitUntil).toHaveBeenCalledOnce();
    expect(response.status).toBe(200); expect(response.headers.get('set-cookie')).toBeNull();
    expect([...response.headers.values()].join()).not.toContain('server-only-test-capability');
    await waitUntil.mock.calls[0][0];
  });
});
