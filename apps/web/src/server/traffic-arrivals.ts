import type { trafficDocument } from '@/lib/traffic-document';

type Arrival = NonNullable<ReturnType<typeof trafficDocument>>;

/** One bounded, nonblocking write for a received HTML document, with no visitor identity. */
export async function recordTrafficArrival(arrival: Arrival): Promise<void> {
  if (process.env.VERCEL_ENV !== 'production') return;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = process.env.SB_DISCLOSURE_ARRIVAL_TOKEN;
  if (!base || !key || !token) {
    console.error('traffic_arrival_configuration_missing');
    return;
  }
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? '';
  const release = /^[0-9a-f]{7,40}$/.test(commit) ? commit : 'unversioned';
  try {
    const response = await fetch(new URL('/rest/v1/rpc/sb_record_traffic_arrival', base), {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ p: { ...arrival, release }, gateway_token: token }),
    });
    // Do not retry an ambiguous committed increment: requests are counters, not replayable events.
    if (!response.ok) console.error('traffic_arrival_record_failed', response.status);
  } catch {
    console.error('traffic_arrival_record_failed');
  }
}
