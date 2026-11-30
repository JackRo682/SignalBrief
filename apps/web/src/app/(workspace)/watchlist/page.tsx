import Watchlist from '@/redesign/watchlist';
import {companyTicker} from '@/lib/disclosure-navigation';
export default async function Page({searchParams}: { searchParams: Promise<{company?: string | string[]}> }) {
  const {company} = await searchParams;
  const ticker = typeof company === 'string' && companyTicker.test(company) ? company : '';
  return <Watchlist key={ticker} initialCompany={ticker}/>;
}

