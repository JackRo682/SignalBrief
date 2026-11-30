import {z} from 'zod';
const count=z.number().int().nonnegative();
const cohort={landing_sessions:count,detail_sessions:count,public_sessions:count,public_detail_sessions:count};
function nested(value:{landing_sessions:number;detail_sessions:number;public_sessions:number;public_detail_sessions:number}){
 return value.detail_sessions<=value.landing_sessions&&value.public_detail_sessions<=value.public_sessions
  &&value.landing_sessions<=value.public_sessions&&value.detail_sessions<=value.public_detail_sessions
  &&value.public_detail_sessions-value.detail_sessions<=value.public_sessions-value.landing_sessions;
}
export const disclosureReport=z.object({
 measurement_started_at:z.iso.datetime({offset:true}),
 total:count,...cohort,
 days:z.array(z.object({day:z.iso.date(),requests:count,...cohort}).refine(nested,'Invalid session cohorts')).max(90),
}).refine(nested,'Invalid session cohorts');
export type DisclosureReport=z.infer<typeof disclosureReport>;
export function disclosureRate(n:number,d:number){return d===0?'—':(n/d*100).toFixed(1)+'%';}

