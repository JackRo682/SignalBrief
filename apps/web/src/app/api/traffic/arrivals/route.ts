import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { sources } from '@/acquisition/contracts';
import { arrivalsReport } from '@/acquisition/arrivals-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const query = z.object({
  from: z.iso.date(), to: z.iso.date(), source: z.enum(['all', ...sources]).default('all'),
}).strict().refine(value => {
  const days = (Date.parse(value.to) - Date.parse(value.from)) / 86400000;
  return days >= 0 && days < 90;
});
const headers = {
  'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Authorization',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
};
const fail = (status: number, error: string) => Response.json({ error }, {
  status, headers: { ...headers, ...(status === 429 ? { 'Retry-After': '30' } : {}) },
});

export async function GET(req: Request) {
  const authorization = req.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(authorization)) return fail(401, 'authentication_required');
  if (req.headers.get('sec-fetch-site') === 'cross-site' ||
      req.headers.get('origin') && req.headers.get('origin') !== new URL(req.url).origin) return fail(403, 'origin_not_allowed');
  const params = new URL(req.url).searchParams;
  if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return fail(422, 'invalid_filter');
  const parsed = query.safeParse(Object.fromEntries(params));
  if (!parsed.success) return fail(422, 'invalid_filter');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return fail(503, 'traffic_configuration_missing');

  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(10000)]);
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization }, fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error', signal }) },
    });
    const user = await db.auth.getUser();
    if (user.error) return fail(user.error.status === 429 ? 429 : (user.error.status ?? 0) >= 500 || user.error.name === 'AuthRetryableFetchError' ? 503 : 401, 'authentication_unavailable');
    if (!user.data.user) return fail(401, 'invalid_session');
    // The RPC verifies current session, confirmed identity, administrator allowlist and MFA.
    const { data, error, status } = await db.rpc('sb_traffic_arrivals', {
      p_from: parsed.data.from, p_to: parsed.data.to, p_source: parsed.data.source,
    });
    if (error) {
      const resultStatus = status === 429 ? 429 : ['PGRST301', 'PGRST303'].includes(error.code) ? 401
        : /^PT(?:401|403|422|429)$/.test(error.code) ? Number(error.code.slice(2)) : error.code === '42501' ? 403 : 503;
      return fail(resultStatus, 'traffic_arrivals_unavailable');
    }
    const report = arrivalsReport.safeParse(data);
    if (!report.success) return fail(502, 'invalid_traffic_arrivals_response');
    return Response.json(report.data, { headers });
  } catch {
    return fail(503, 'traffic_arrivals_unavailable');
  }
}
