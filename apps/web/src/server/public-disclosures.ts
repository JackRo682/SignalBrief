import 'server-only';
import { z } from 'zod';
import { filingReceipt } from '@/lib/disclosure-navigation';

const filing = z.object({
  receipt: z.string().regex(filingReceipt), company_name: z.string().min(1),
  ticker: z.string().nullable(), title: z.string().min(1),
  filing_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source_url: z.string(),
  summary_lines: z.array(z.string().min(1)).max(3), summary_kind: z.enum(['editorial', 'approved', 'metadata']),
}).refine(row => row.source_url === 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + row.receipt);
const result = z.object({items: z.array(filing).max(30)});
type Filing = z.infer<typeof filing>;

async function rpc(name: string, args: Record<string, unknown>, timeout: number) {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !key) throw new Error('filing_configuration_missing');
  const response = await fetch(new URL('/rest/v1/rpc/' + name, base), {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(timeout),
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error('filing_request_failed');
  return response;
}

export async function publicFilings(options: {query?: string; receipt?: string; reviewedOnly?: boolean} = {}): Promise<Filing[] | null> {
  try {
    const response = await rpc('sb_public_filings', {
      p_query: options.query ?? '', p_receipt: options.receipt ?? null,
      p_reviewed_only: options.reviewedOnly ?? false, p_limit: options.receipt || options.reviewedOnly ? 1 : 12,
    }, 6000);
    return result.parse(await response.json()).items;
  } catch {
    return null;
  }
}

export async function countDisclosureArrival() {
  const token = process.env.SB_DISCLOSURE_ARRIVAL_TOKEN;
  if (process.env.VERCEL_ENV !== 'production' || !token) return;
  try {
    await rpc('sb_record_disclosure_landing_with_token', { p_token: token }, 3500);
  } catch {
    console.error('disclosure_arrival_record_failed');
  }
}
