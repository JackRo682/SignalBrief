export const filingReceipt = /^\d{14}$/;
export const companyTicker = /^\d{6}$/;

type PageRequest = Pick<Request, 'method' | 'headers'>;

export function isDisclosureDocument(request: PageRequest, url: URL): boolean {
  if (request.method !== 'GET' || url.pathname !== '/disclosures/kakao' ||
      url.searchParams.has('sb_qa') || url.searchParams.has('_rsc')) return false;
  const headers = request.headers;
  if (!headers.get('accept')?.includes('text/html') || headers.has('rsc') ||
      headers.has('next-router-prefetch') || headers.has('next-router-segment-prefetch') ||
      /prefetch|prerender/i.test([headers.get('purpose'), headers.get('sec-purpose'), headers.get('x-purpose')].join(' '))) return false;
  const dest = headers.get('sec-fetch-dest');
  if (dest && dest !== 'document') return false;
  return !/bot\b|crawler|spider|headless|lighthouse|facebookexternalhit|kakaotalk-scrap|kakaoscrap|vkshare|slackbot|vercel-screenshot/i.test(headers.get('user-agent') ?? '');
}

export function legacyDisclosureAd(url: URL): boolean {
  return url.pathname === '/' && url.searchParams.get('utm_source')?.toLowerCase() === 'kakao' &&
    url.searchParams.get('utm_campaign') === 'signalbrief_visit';
}
