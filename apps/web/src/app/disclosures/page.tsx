import type { Metadata } from 'next';
import FilingsView from '@/components/disclosures/filings-view';
import { publicFilings } from '@/server/public-disclosures';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: '최근 공시 찾기', description: '회사명이나 종목코드로 공개된 최근 공시와 DART 원문을 확인하세요.',
  alternates: { canonical: '/disclosures' }, robots: { index: false, follow: true },
};

export default async function Disclosures({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const value = (await searchParams).q;
  const query = (typeof value === 'string' ? value : '').trim().slice(0, 80);
  const items = await publicFilings({ query });
  let featured = query || !items ? null : items.find(item => item.summary_lines.length === 3) ?? null;
  if (!query && items?.length && !featured) featured = (await publicFilings({ reviewedOnly: true }))?.[0] ?? null;
  return <FilingsView mode="home" query={query} items={items ?? []} featured={featured} unavailable={items === null}/>;
}
