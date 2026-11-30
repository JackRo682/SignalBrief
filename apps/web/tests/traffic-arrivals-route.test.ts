// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }) }));
import { GET } from '../src/app/api/traffic/arrivals/route';

const report = { measurement_started_at: '2026-11-30T11:00:00Z', generated_at: '2026-11-30T12:00:00Z',
  total: 2, days: [{ day: '2026-11-30', requests: 2 }], pages: [{ page: 'home', requests: 2 }],
  sources: [{ source: 'kakao', requests: 2 }], last_received_at: '2026-11-30T11:59:00Z' };
const request = (query = 'from=2026-11-30&to=2026-11-30', token: string | null = 'synthetic-authenticated-token', extra = {}) =>
  new Request('https://fixture.test/api/traffic/arrivals?' + query, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra } });
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'verified-admin' } }, error: null });
  mocks.rpc.mockResolvedValue({ data: report, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe('private arrival report transport', () => {
  it('requires a valid bearer and verified user before querying private aggregates', async () => {
    expect((await GET(request(undefined, null))).status).toBe(401);
    expect((await GET(request(undefined, 'bad'))).status).toBe(401);
    expect(mocks.getUser).not.toHaveBeenCalled();
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await GET(request())).status).toBe(401); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('preserves database administrator/MFA denial without exposing details', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PT403', message: 'private-detail' }, status: 403 });
    const response = await GET(request()); expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'traffic_arrivals_unavailable' });
  });
  it('forwards bounded KST date/source filters and prevents caching', async () => {
    const response = await GET(request('from=2026-11-30&to=2026-11-30&source=kakao'));
    expect(response.status).toBe(200); expect(await response.json()).toEqual(report);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('sb_traffic_arrivals', { p_from: '2026-11-30', p_to: '2026-11-30', p_source: 'kakao' });
    expect(response.headers.get('cache-control')).toContain('no-store'); expect(response.headers.get('vary')).toBe('Authorization');
  });
  it.each(['from=2026-02-30&to=2026-11-30', 'from=2026-12-01&to=2026-11-30', 'from=2026-01-01&to=2026-11-30',
    'from=2026-11-30&to=2026-11-30&source=private@example.test', 'from=2026-11-30&from=2026-11-29&to=2026-11-30',
    'from=2026-11-30&to=2026-11-30&visitor_id=private'])('rejects invalid or excess filters %s', async query => {
    expect((await GET(request(query))).status).toBe(422); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('rejects cross-site reads, malformed results and failed upstream responses', async () => {
    expect((await GET(request(undefined, undefined, { Origin: 'https://outside.test' }))).status).toBe(403);
    mocks.rpc.mockResolvedValueOnce({ data: { ...report, total: 999 }, error: null });
    expect((await GET(request())).status).toBe(502);
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PT429' }, status: 429 });
    expect((await GET(request())).headers.get('retry-after')).toBe('30');
    mocks.rpc.mockRejectedValueOnce(new Error('private failure')); expect((await GET(request())).status).toBe(503);
  });
});
