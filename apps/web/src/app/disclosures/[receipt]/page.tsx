import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PublicDisclosureContent } from '@/acquisition/disclosure-visible';
import FilingsView from '@/components/disclosures/filings-view';
import { filingReceipt } from '@/lib/disclosure-navigation';
import { publicFilings } from '@/server/public-disclosures';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '공시 상세', robots: { index: false, follow: true } };

export default async function FilingDetail({ params }: {params: Promise<{receipt: string}>}) {
  const { receipt } = await params;
  if (!filingReceipt.test(receipt)) notFound();
  const rows = await publicFilings({ receipt });
  if (rows === null) return <FilingsView mode="detail" items={[]} unavailable/>;
  const entry = rows.find(item => item.receipt === receipt);
  if (!entry) notFound();
  return <PublicDisclosureContent path={'/disclosures/' + receipt}>
    <FilingsView mode="detail" items={[entry]} featured={entry}/>
  </PublicDisclosureContent>;
}
