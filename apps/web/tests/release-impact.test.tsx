import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import ReleaseImpact from '../src/acquisition/release-impact-page';
import {change,prismPeriods} from '../src/acquisition/release-impact';

const mock=vi.hoisted(()=>({rpc:vi.fn(),admin:true}));
vi.mock('@/components/auth',()=>({useAuth:()=>({token:'fixture',me:{id:'fixture',is_admin:mock.admin},loading:false,error:null})}));
vi.mock('@/lib/supabase',()=>({initializeSupabase:async()=>({rpc:(name:string,p:unknown)=>({abortSignal:()=>mock.rpc(name,p)})})}));
const at='2026-11-30T07:14:58.434Z';
const sample={from:at,to:at,coverage:'full',sessions:4,next_screen:1,signup:0,detail:null};
const row=(day:string,n:number)=>({day,source:'kakao' as const,landing:'chat' as const,sessions:n,focus:1,input:1,sent:1,answered:1});
const data={released_at:at,as_of:at,available_from:at,source:'kakao',days:7,daily:[],periods:{before:sample,after:{...sample,detail:0},baseline:sample},
  prism:{as_of:'2026-11-30T08:30:00Z',rows:[row('2026-11-29',10),row('2026-11-30',80),row('2026-12-01',15)]}};
afterEach(()=>{cleanup();mock.admin=true;mock.rpc.mockReset();});
it('separates change day, waits for the first completed KST day, and pairs equal periods',()=>{
  const a=prismPeriods(data.prism,7);expect(a.before.sessions).toBe(10);expect(a.after).toBeNull();expect(a.transition[0].sessions).toBe(80);
  const b=prismPeriods({...data.prism,as_of:'2026-12-01T15:00:00Z'},7);
  expect(b.paired).toBe(1);expect(b.before.sessions).toBe(10);expect(b.after?.sessions).toBe(15);
  expect(change(1,10,1,15,true)).toBe('-3.33%p');expect(change(null,10,0,15,true)).toBe('—');expect(change(1,10,0,0,true)).toBe('—');
});
it('shows a genuinely unmeasured metric and clears the report when a filter gets a denial',async()=>{
  mock.rpc.mockResolvedValueOnce({data,error:null,status:200}).mockResolvedValueOnce({data:null,error:{},status:403});
  render(<ReleaseImpact/>);await screen.findByText('당시 미측정');expect(mock.rpc).toHaveBeenCalledWith('sb_release_impact',{p_source:'kakao',p_days:7});
  fireEvent.click(screen.getByRole('button',{name:'GetOpenPrism'}));await screen.findByText('11월 30일 실제 첫 화면별 행동');
  fireEvent.change(screen.getByLabelText('유입 경로'),{target:{value:'all'}});
  await screen.findByRole('alert');expect(screen.queryByRole('table')).toBeNull();
});
it('does not request or render either service for a non-admin',()=>{
  mock.admin=false;render(<ReleaseImpact/>);expect(screen.getByRole('alert')).toBeTruthy();
  expect(mock.rpc).not.toHaveBeenCalled();expect(screen.queryByRole('table')).toBeNull();
});
