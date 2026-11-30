import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { isDisclosureDocument, legacyDisclosureAd } from './lib/disclosure-navigation';
import { siteOrigin } from './lib/site-url';
import { trafficDocument } from './lib/traffic-document';
import { recordTrafficArrival } from './server/traffic-arrivals';

export function proxy(request: NextRequest, event?: NextFetchEvent) {
  const url = request.nextUrl;
  if (process.env.VERCEL_ENV === 'production') {
    const origin = siteOrigin(request.url, process.env.NEXT_PUBLIC_SITE_URL, true);
    if (url.origin !== origin) {
      const target = new URL(origin);
      target.pathname = url.pathname;
      target.search = url.search;
      return NextResponse.redirect(target, 307);
    }
  }
  if (legacyDisclosureAd(url)) {
    const target = url.clone();
    target.pathname = '/disclosures/kakao';
    return NextResponse.redirect(target, 307);
  }
  if (process.env.VERCEL_ENV === 'production' && event) {
    const arrival = trafficDocument(request, url);
    if (arrival) event.waitUntil(recordTrafficArrival(arrival));
  }
  if (url.pathname !== '/disclosures/kakao') return NextResponse.next();
  const inbound = new Headers(request.headers);
  inbound.delete('x-sb-disclosure-document');
  if (process.env.VERCEL_ENV === 'production' && isDisclosureDocument(request, url)) {
    inbound.set('x-sb-disclosure-document', '1');
  }
  return NextResponse.next({ request: { headers: inbound } });
}

export const config = { matcher: ['/((?!api|_next|reference-assets|favicon.ico).*)'] };

