import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { after } from 'next/server';
import FilingsView from '@/components/disclosures/filings-view';
import { countDisclosureArrival, publicFilings } from '@/server/public-disclosures';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '내 종목에 무슨 공시가 떴지?', robots: { index: false, follow: false } };

export default async function DisclosureAd() {
  const [requestHeaders, items] = await Promise.all([headers(), publicFilings()]);
  let featured = items?.find(item => item.summary_lines.length === 3) ?? null;
  if (items?.length && !featured) featured = (await publicFilings({reviewedOnly: true}))?.[0] ?? null;
  if (items?.length && requestHeaders.get('x-sb-disclosure-document') === '1') after(countDisclosureArrival);
  return <FilingsView mode="home" items={items ?? []} featured={featured} unavailable={items === null}/>;
}
