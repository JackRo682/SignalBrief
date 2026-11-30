import {z} from 'zod';
import {pages, sources} from './contracts';
import {csvCell, type ReportRange} from './report';
import {TrafficReportError} from './report-client';

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({offset: true});
export const arrivalsReport = z.object({
  measurement_started_at: timestamp,
  generated_at: timestamp,
  last_received_at: timestamp.nullable(),
  total: count,
  days: z.array(z.object({day: z.iso.date(), requests: count})).max(90),
  pages: z.array(z.object({page: z.enum(pages), requests: count})).max(pages.length),
  sources: z.array(z.object({source: z.enum(sources), requests: count})).max(sources.length),
}).superRefine((value, ctx) => {
  for (const dimension of ['days', 'pages', 'sources'] as const) {
    if (value[dimension].reduce((sum, row) => sum + row.requests, 0) !== value.total) {
      ctx.addIssue({code: 'custom', path: [dimension], message: 'Arrival totals do not reconcile.'});
    }
  }
  for (const [dimension, keys] of [
    ['days', value.days.map(row => row.day)],
    ['pages', value.pages.map(row => row.page)],
    ['sources', value.sources.map(row => row.source)],
  ] as const) {
    if (new Set(keys).size !== keys.length) ctx.addIssue({code: 'custom', path: [dimension], message: 'Duplicate arrival buckets.'});
  }
});
export type ArrivalsReport = z.infer<typeof arrivalsReport>;
export type ArrivalSource = typeof sources[number] | 'all';

export async function fetchArrivalsReport(token: string, range: ReportRange, source: ArrivalSource, signal: AbortSignal): Promise<ArrivalsReport> {
  const params = new URLSearchParams({...range, source});
  const response = await fetch(`/api/traffic/arrivals?${params}`, {
    headers: {Authorization: `Bearer ${token}`},
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  if (!response.ok) throw new TrafficReportError(response.status,
    response.status === 401 ? '로그인이 만료되었습니다. 다시 로그인해 주세요.'
      : response.status === 403 ? '관리자 권한 또는 추가 인증을 확인해 주세요.'
        : response.status === 429 ? '도착 요청 조회가 집중되었습니다. 잠시 후 다시 시도해 주세요.'
          : '사이트 도착 요청을 불러오지 못했습니다. 다시 조회해 주세요.');
  const parsed = arrivalsReport.safeParse(await response.json());
  if (!parsed.success) throw new TrafficReportError(502, '사이트 도착 요청 응답을 확인하지 못했습니다. 다시 조회해 주세요.');
  return parsed.data;
}

export function arrivalsCsv(data: ArrivalsReport, range: ReportRange, source: ArrivalSource) {
  const rows: Array<Array<string | number | null>> = [
    ['section', 'from_kst', 'to_kst', 'source_filter', 'dimension', 'value', 'requests', 'note'],
    ['metadata', range.from, range.to, source, 'measurement_started_at', data.measurement_started_at, '', 'Only received document requests; not visitors, sessions, clicks or confirmed renders.'],
    ['metadata', range.from, range.to, source, 'generated_at', data.generated_at, '', 'No historical backfill.'],
    ['metadata', range.from, range.to, source, 'last_received_at', data.last_received_at, '', 'Within the selected period and source.'],
    ['total', range.from, range.to, source, '', '', data.total, 'Repeated loads count again; no browser identifier is stored.'],
  ];
  for (const row of data.days) rows.push(['daily', range.from, range.to, source, 'day_kst', row.day, row.requests, 'KST request date; dates before collection are not measured.']);
  for (const row of data.pages) rows.push(['page', range.from, range.to, source, 'page', row.page, row.requests, 'Fixed page category; document IDs and query text are not stored.']);
  for (const row of data.sources) rows.push(['source', range.from, range.to, source, 'request_source', row.source, row.requests, 'Source of this request; not the first-touch session source.']);
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
}
