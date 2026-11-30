import {act, cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
const auth = vi.hoisted(() => ({token: 'synthetic-admin-token' as string | null, me: {id: 'synthetic-admin', is_admin: true}, loading: false, error: null as string | null}));
vi.mock('@/components/auth', () => ({useAuth: () => auth}));
import ArrivalsPanel from '../src/acquisition/arrivals-panel';
import AcquisitionPanel from '../src/acquisition/panel';
import {arrivalsCsv, arrivalsReport, type ArrivalsReport} from '../src/acquisition/arrivals-report';

const range = {from: '2026-11-29', to: '2026-11-30'};
function report(patch: Partial<ArrivalsReport> = {}): ArrivalsReport {
  return {
    measurement_started_at: '2026-11-30T00:00:00Z', generated_at: '2026-11-30T08:30:00Z', last_received_at: '2026-11-30T08:29:00Z', total: 410,
    days: [{day: '2026-11-29', requests: 0}, {day: '2026-11-30', requests: 410}],
    pages: [{page: 'home', requests: 310}, {page: 'signup', requests: 100}],
    sources: [{source: 'kakao', requests: 330}, {source: 'direct', requests: 80}], ...patch,
  };
}
const counts = {visitors: 6, pageviews: 16, starts: 1, requests: 0, signups: 0, onboarded: 0};
const summary = {generated_at: '2026-11-30T08:30:00Z', totals: counts, daily: [], sources: [],
  journeys: [{source: 'kakao', sessions: 6, auth_cta: 1, auth_arrived: 1, auth_attempt: 0, closed: 4, closed_without_attempt: 4, direct_auth_entries: 0}]};
const arrivalCalls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/traffic/arrivals'));
const denied = vi.fn();
beforeEach(() => {
  auth.token = 'synthetic-admin-token'; auth.me = {id: 'synthetic-admin', is_admin: true}; auth.loading = false; auth.error = null;
  denied.mockReset(); vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json(report())));
});
afterEach(() => {cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();});

describe('server-arrival contract', () => {
  it('rejects inconsistent totals and duplicated buckets rather than displaying plausible but false counts', () => {
    expect(arrivalsReport.safeParse(report()).success).toBe(true);
    expect(arrivalsReport.safeParse(report({total: 411})).success).toBe(false);
    expect(arrivalsReport.safeParse(report({days: [{day: '2026-11-30', requests: 400}, {day: '2026-11-30', requests: 10}]})).success).toBe(false);
    expect(arrivalsReport.safeParse(report({pages: [{page: 'home', requests: 200}, {page: 'home', requests: 210}]})).success).toBe(false);
    expect(arrivalsReport.safeParse(report({sources: [{source: 'kakao', requests: 200}, {source: 'kakao', requests: 210}]})).success).toBe(false);
    expect(arrivalsReport.safeParse(report({total: -1})).success).toBe(false);
  });
  it('exports source-scoped requests and measurement metadata without labeling them as people', () => {
    const csv = arrivalsCsv(report(), range, 'all');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"measurement_started_at","2026-11-30T00:00:00Z"');
    expect(csv).toContain('"total","2026-11-29","2026-11-30","all","","","410"');
    expect(csv).toContain('not visitors, sessions, clicks or confirmed renders');
    expect(csv).toContain('"request_source","kakao","330"');
    expect(csv).not.toContain(auth.token!);
  });
});

describe('arrival report presentation and access', () => {
  it('shows hundreds of received requests and six consenting sessions as distinct measured quantities', async () => {
    vi.mocked(fetch).mockImplementation(async url => Response.json(String(url).startsWith('/api/traffic/arrivals') ? report() : summary));
    render(<AcquisitionPanel {...range}/>);
    const arrivals = await screen.findByRole('region', {name: '사이트 도착 요청'});
    await waitFor(() => expect(arrivals.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('410회'));
    expect(screen.getByRole('article', {name: '방문 브라우저'}).querySelector('strong')?.textContent).toBe('6개');
    expect(screen.getByRole('article', {name: '로그인 전 세션'}).querySelector('strong')?.textContent).toBe('6세션');
    expect(arrivals.textContent).toContain('광고 관리자의 클릭 수');
    expect(arrivals.textContent).toContain('화면 표시 완료나 실제 사람 수를 뜻하지 않습니다');
    expect(arrivals.textContent).toContain('동의율·전환율로 해석하지 않습니다');
    expect(within(arrivals).getByRole('table', {name: '일별 도착 요청 수'}).textContent).toContain('측정 전');
    expect(within(arrivals).getByRole('table', {name: '유입별 도착 요청'}).textContent).toContain('330회');
    expect(arrivalCalls()[0][0]).toBe('/api/traffic/arrivals?from=2026-11-29&to=2026-11-30&source=all');
    expect(arrivalCalls()[0][1]).toMatchObject({headers: {Authorization: 'Bearer synthetic-admin-token'}, credentials: 'omit', redirect: 'error', cache: 'no-store'});
  });
  it('clears stale totals immediately for a changed source and applies the same date range', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(report())).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    render(<ArrivalsPanel {...range} onAccessDenied={denied}/>);
    await screen.findByRole('table', {name: '페이지별 도착 요청'});
    fireEvent.change(screen.getByRole('combobox', {name: '도착 요청의 유입 경로'}), {target: {value: 'kakao'}});
    expect(document.querySelector('.traffic-arrivals-total')).toBeNull();
    expect(screen.getByRole('button', {name: '도착 요청 CSV'}).hasAttribute('disabled')).toBe(true);
    expect(arrivalCalls().at(-1)?.[0]).toBe('/api/traffic/arrivals?from=2026-11-29&to=2026-11-30&source=kakao');
    await act(async () => finish(Response.json(report({total: 330, days: [{day: '2026-11-30', requests: 330}], pages: [{page: 'home', requests: 330}], sources: [{source: 'kakao', requests: 330}]}))));
    expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('330회');
  });
  it('does not turn an unmeasured historic period into zero visits', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json(report({total: 0, last_received_at: null, days: [{day: '2026-11-29', requests: 0}], pages: [], sources: []})));
    render(<ArrivalsPanel from='2026-11-29' to='2026-11-29' onAccessDenied={denied}/>);
    await waitFor(() => expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('측정 전'));
    expect(screen.getByText('선택한 기간은 측정 시작 전입니다. 과거 방문 수를 복원하거나 0으로 간주하지 않습니다.', {exact: false})).toBeTruthy();
    expect(screen.queryByRole('table', {name: '일별 도착 요청 수'})).toBeNull();
  });
  it('shows expired history as unavailable rather than zero requests', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json(report({measurement_started_at: '2026-01-01T00:00:00Z', total: 0, last_received_at: null, days: [], pages: [], sources: []})));
    render(<ArrivalsPanel from='2026-01-01' to='2026-01-31' onAccessDenied={denied}/>);
    await waitFor(() => expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('보관 기간 밖'));
    expect(screen.getByText(/요청이 0회였다는 뜻은 아닙니다/)).toBeTruthy();
  });
  it('renders an unavailable or invalid report as an error, never as zero requests', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(report({total: 500}))).mockResolvedValueOnce(Response.json(report()));
    render(<ArrivalsPanel {...range} onAccessDenied={denied}/>);
    expect((await screen.findByRole('alert')).textContent).toContain('응답을 확인하지 못했습니다');
    expect(document.querySelector('.traffic-arrivals-total')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: '도착 요청 새로 조회'}));
    await waitFor(() => expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('410회'));
  });
  it.each(['token', 'admin', 'loading', 'error'])('does not read or show protected counts when %s authorization is unavailable', condition => {
    if (condition === 'token') auth.token = null;
    if (condition === 'admin') auth.me.is_admin = false;
    if (condition === 'loading') auth.loading = true;
    if (condition === 'error') auth.error = 'synthetic-auth-error';
    render(<ArrivalsPanel {...range} onAccessDenied={denied}/>);
    expect(fetch).not.toHaveBeenCalled(); expect(screen.queryByRole('region')).toBeNull();
  });
  it('aborts a stale request and ignores its response after identity or dates change', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;})).mockResolvedValueOnce(Response.json(report()));
    const view = render(<ArrivalsPanel {...range} onAccessDenied={denied}/>);
    const signal = arrivalCalls()[0][1]?.signal;
    auth.token = 'synthetic-other-admin';
    view.rerender(<ArrivalsPanel from='2026-11-30' to='2026-11-30' onAccessDenied={denied}/>);
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(Response.json({error: 'private-sql'}, {status: 403})));
    await waitFor(() => expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('410회'));
    expect(denied).not.toHaveBeenCalled(); expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('arrival background refresh and fail-closed integration', () => {
  beforeEach(() => {vi.useFakeTimers(); vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');});
  const advance = (ms: number) => act(async () => {await vi.advanceTimersByTimeAsync(ms);});
  it('avoids overlap, retains the last successful count after a temporary error, and respects refresh settings', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(report())).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;})).mockImplementation(async () => Response.json(report()));
    let view!: ReturnType<typeof render>;
    await act(async () => {view = render(<ArrivalsPanel {...range} onAccessDenied={denied}/>);});
    await advance(30000); expect(fetch).toHaveBeenCalledTimes(2);
    await advance(60000); expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => finish(Response.json({error: 'temporary'}, {status: 502})));
    expect(screen.getByRole('alert').textContent).toContain('마지막으로 성공한 조회 결과');
    expect(document.querySelector('.traffic-arrivals-total strong')?.textContent).toBe('410회');
    await act(async () => view.rerender(<ArrivalsPanel {...range} autoRefresh={false} onAccessDenied={denied}/>));
    await advance(30000); expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => view.rerender(<ArrivalsPanel {...range} autoRefresh onAccessDenied={denied}/>));
    await advance(30000); expect(fetch).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
    view.unmount(); await advance(60000); expect(fetch).toHaveBeenCalledTimes(3);
  });
  it.each([401, 403])('removes both arrival and consented data when the arrival refresh returns %i', async status => {
    let arrivalNumber = 0;
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url).startsWith('/api/traffic/arrivals')) return ++arrivalNumber === 1 ? Response.json(report()) : Response.json({error: 'private-sql'}, {status});
      return Response.json(summary);
    });
    await act(async () => {render(<AcquisitionPanel {...range} onDenied={denied}/>);});
    expect(screen.getByRole('article', {name: '방문 브라우저'})).toBeTruthy();
    await advance(30000);
    expect(denied).toHaveBeenCalledWith(status);
    expect(screen.queryByRole('region', {name: '사이트 도착 요청'})).toBeNull();
    expect(screen.queryByRole('article', {name: '방문 브라우저'})).toBeNull();
    expect(screen.getByRole('button', {name: 'CSV 저장'}).hasAttribute('disabled')).toBe(true);
    expect(document.body.textContent).not.toContain('private-sql');
    const requests = vi.mocked(fetch).mock.calls.length;
    await advance(60000); expect(fetch).toHaveBeenCalledTimes(requests);
  });
  it('discards a pending arrival refresh after the consented summary independently loses authorization', async () => {
    let arrivalNumber = 0, summaryNumber = 0, finish!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url).startsWith('/api/traffic/arrivals')) return ++arrivalNumber === 1 ? Response.json(report()) : new Promise<Response>(resolve => {finish = resolve;});
      return ++summaryNumber === 1 ? Response.json(summary) : Response.json({error: 'denied'}, {status: 403});
    });
    await act(async () => {render(<AcquisitionPanel {...range} onDenied={denied}/>);});
    await advance(30000);
    expect(denied).toHaveBeenCalledWith(403);
    expect(arrivalCalls().at(-1)?.[1]?.signal?.aborted).toBe(true);
    await act(async () => finish(Response.json(report())));
    expect(screen.queryByRole('region', {name: '사이트 도착 요청'})).toBeNull();
    expect(screen.queryByRole('article', {name: '방문 브라우저'})).toBeNull();
  });
  it('skips background requests while hidden and follows the parent refresh toggle', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    vi.mocked(fetch).mockImplementation(async url => Response.json(String(url).startsWith('/api/traffic/arrivals') ? report() : summary));
    await act(async () => {render(<AcquisitionPanel {...range}/>);});
    visibility.mockReturnValue('hidden'); await advance(60000); expect(arrivalCalls()).toHaveLength(1);
    visibility.mockReturnValue('visible'); await advance(30000); expect(arrivalCalls()).toHaveLength(2);
    fireEvent.click(screen.getByRole('checkbox', {name: '30초마다 방문 통계 갱신'}));
    await advance(60000); expect(arrivalCalls()).toHaveLength(2);
  });
});
