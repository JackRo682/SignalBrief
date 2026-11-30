import {z} from 'zod';

const count = z.number().int().nonnegative();
const instant = z.iso.datetime({offset:true});
const period = z.object({
  from:instant, to:instant, coverage:z.enum(['full','partial','none']),
  sessions:count, next_screen:count, signup:count, detail:count.nullable(),
}).refine(p => Math.max(p.next_screen,p.signup,p.detail ?? 0) <= p.sessions);
const prismRow = z.object({
  day:z.iso.date(), source:z.enum(['kakao','other']), landing:z.enum(['upgrade','chat','other']),
  sessions:count, focus:count, input:count, sent:count, answered:count,
}).refine(r => Math.max(r.focus,r.input,r.sent) <= r.sessions && r.answered <= r.sent);
export const impactReport = z.object({
  released_at:instant, as_of:instant, available_from:instant,
  source:z.enum(['kakao','all']), days:z.number().int(),
  periods:z.object({before:period,after:period,baseline:period}),
  daily:z.array(z.object({day:z.iso.date(),side:z.enum(['before','after']),sessions:count,
    next_screen:count,signup:count,detail:count.nullable()}).refine(r=>Math.max(r.next_screen,r.signup,r.detail??0)<=r.sessions)).max(32),
  prism:z.object({as_of:instant,rows:z.array(prismRow).max(114)}).nullable(),
});
export type ImpactReport = z.infer<typeof impactReport>;
type PrismRow = z.infer<typeof prismRow>;
export type PrismCounts = Pick<PrismRow,'sessions'|'focus'|'input'|'sent'|'answered'>;
export const shiftDay = (day:string,n:number) => new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function sumPrism(rows:PrismRow[]):PrismCounts {
  const result = {sessions:0,focus:0,input:0,sent:0,answered:0};
  for (const r of rows) for (const key of Object.keys(result) as (keyof PrismCounts)[]) result[key] += r[key];
  return result;
}
export function prismPeriods(snapshot:NonNullable<ImpactReport['prism']>,limit:number) {
  const switchDay='2026-11-30', firstNew='2026-12-01', firstFull='2026-11-27';
  const todayKst=new Date(Date.parse(snapshot.as_of)+9*3600000).toISOString().slice(0,10);
  const previousStart=shiftDay(switchDay,-limit);
  const baselineStart=previousStart < firstFull ? firstFull : previousStart;
  const newEnd=[todayKst,shiftDay(firstNew,limit)].sort()[0];
  const daysBetween=(a:string,b:string) => Math.max(0,Math.round((Date.parse(b)-Date.parse(a))/86400000));
  const availableBefore=daysBetween(baselineStart,switchDay),availableAfter=daysBetween(firstNew,newEnd);
  const paired=Math.min(availableBefore,availableAfter);
  const beforeStart=paired ? shiftDay(switchDay,-paired) : baselineStart;
  const through=shiftDay(firstNew,paired);
  const within=(a:string,b:string) => sumPrism(snapshot.rows.filter(r=>r.day>=a && r.day<b));
  return {paired,availableBefore,availableAfter,beforeStart,through,
    before:within(beforeStart,switchDay),after:paired ? within(firstNew,through) : null,
    allAfter:within(firstNew,newEnd),transition:snapshot.rows.filter(r=>r.day===switchDay)};
}
export function rate(n:number,d:number) {
  return d ? (100*n/d).toFixed(2)+'%' : '—';
}
export function change(a:number|null,baseA:number,b:number|null,baseB:number,eligible:boolean) {
  if (!eligible || a===null || b===null || !baseA || !baseB) return '—';
  const v=100*(b/baseB-a/baseA);
  return (v>0?'+':'')+v.toFixed(2)+'%p';
}
