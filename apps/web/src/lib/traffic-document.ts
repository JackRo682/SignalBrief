import { trafficPage, trafficSource } from '@/acquisition/contracts';

type DocumentRequest = Pick<Request, 'method' | 'headers'>;

/** Fixed public labels only. Never retain the URL, query, referrer, IP or user agent. */
export function trafficDocument(request: DocumentRequest, url: URL) {
  const page = trafficPage(url.pathname);
  if (!page || request.method !== 'GET' || url.searchParams.has('sb_qa') || url.searchParams.has('_rsc')) return null;
  const headers = request.headers;
  if (!headers.get('accept')?.includes('text/html') || headers.has('rsc') ||
      headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch') ||
      /prefetch|prerender/i.test([headers.get('purpose'), headers.get('sec-purpose'), headers.get('x-purpose')].join(' '))) return null;
  const destination = headers.get('sec-fetch-dest');
  if (destination && destination !== 'document') return null;
  if (headers.get('dnt') === '1' || headers.get('sec-gpc') === '1') return null;
  if (/bot\b|crawler|spider|headless|lighthouse|facebookexternalhit|kakaotalk-scrap|kakaoscrap|vkshare|slackbot|vercel-screenshot/i.test(headers.get('user-agent') ?? '')) return null;
  return { page, source: trafficSource(url.href, headers.get('referer') ?? '') };
}
