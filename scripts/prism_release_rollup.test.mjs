import assert from 'node:assert/strict';
import test from 'node:test';
import {buildPrismRollup,readPrismSnapshot} from './prism_release_rollup.mjs';
const t=Date.parse('2026-11-30T14:59:00Z'), asOf='2026-12-01T02:00:00Z';
function event(name,seq,at=t){
  return {id:'event-'+seq,session_id:'synthetic',event_name:name,event_sequence:seq,occurred_at:at,received_at:at,source:'kakao',context:'upgrade',release:'2026-11-26-analytics-v2'};
}
test('deduplicates actions, assigns the observed entry, and stops at midnight Korea time',()=>{
  const result=buildPrismRollup([event('guest_first_response',2),event('guest_first_message',3),event('landing_view',1),
    event('guest_first_message',4),event('guest_first_response',5,t+60000)],asOf);
  assert.deepEqual(result.rows,[{day:'2026-11-30',source:'kakao',landing:'upgrade',sessions:1,focus:0,input:0,sent:1,answered:0}]);
});
test('rejects incomplete or inconsistent reads while accepting repeated rows in a shifting page',async()=>{
  const item=event('landing_view',1);
  const page=(rows)=>({table_name:'product_analytics_events',offset:0,has_more:false,model_projection:{truncated:false,omitted_rows:0},rows});
  assert.equal((await readPrismSnapshot(async()=>page([item,item]),asOf)).rows[0].sessions,1);
  let i=0;await assert.rejects(readPrismSnapshot(async()=>page(i++?[]:[item]),asOf),/changed/);
  await assert.rejects(readPrismSnapshot(async()=>({...page([]),model_projection:{truncated:true}}),asOf),/Incomplete/);
});
