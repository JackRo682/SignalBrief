import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {StrictMode} from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import DisclosurePanel from '../src/acquisition/disclosure-panel';
import AcquisitionPanel from '../src/acquisition/panel';

const mock=vi.hoisted(()=>({token:'synthetic-admin' as string|null,admin:true,rpc:vi.fn(),initialize:vi.fn()}));
vi.mock('@/components/auth',()=>({useAuth:()=>({token:mock.token,me:{id:'synthetic-id',is_admin:mock.admin},loading:false,error:null})}));
vi.mock('@/acquisition/arrivals-panel',()=>({default:()=>null}));
vi.mock('@/lib/supabase',()=>({initializeSupabase:mock.initialize}));
const range={from:'2026-11-20',to:'2026-11-26'};
const report={measurement_started_at:'2026-11-20T00:00:00Z',total:1234,landing_sessions:10,detail_sessions:4,public_sessions:20,public_detail_sessions:8,days:[]};
const response={status:200,error:null,data:report};
const open=()=>fireEvent.click(screen.getByRole('button',{name:'공개 공시 통계 보기'}));
beforeEach(()=>{mock.token='synthetic-admin';mock.admin=true;mock.rpc.mockReset().mockResolvedValue(response);mock.initialize.mockReset().mockResolvedValue({rpc:(name:string,args:unknown)=>({abortSignal:(signal:AbortSignal)=>mock.rpc(name,args,signal)})});});
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});

it('does not initialize or request until expanded, including Strict Mode and ordinary rerenders',async()=>{
 const view=render(<StrictMode><DisclosurePanel {...range}/></StrictMode>);
 await act(async()=>{});view.rerender(<StrictMode><DisclosurePanel {...range}/></StrictMode>);
 expect(mock.initialize).not.toHaveBeenCalled();expect(mock.rpc).not.toHaveBeenCalled();expect(screen.queryByRole('status')).toBeNull();
 open();await screen.findByRole('table',{name:'공개 공시 세션별 상세 열람'});
 expect(mock.rpc).toHaveBeenCalledTimes(1);expect(mock.rpc).toHaveBeenCalledWith('sb_disclosure_landing_report',{p_from:range.from,p_to:range.to},expect.any(AbortSignal));
 fireEvent.click(screen.getByRole('button',{name:'공개 공시 통계 닫기'}));
 expect(screen.queryByRole('table')).toBeNull();expect((mock.rpc.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
});
it.each(['date','revision','token'])('drops old data and requires a new deliberate request after %s changes',async change=>{
 const view=render(<DisclosurePanel {...range} revision={0}/>);open();await screen.findByRole('table',{name:'공개 공시 세션별 상세 열람'});
 if(change==='token')mock.token='new-synthetic-admin';
 view.rerender(<DisclosurePanel {...range} from={change==='date'?'2026-11-21':range.from} revision={change==='revision'?1:0}/>);
 expect(screen.queryByRole('table')).toBeNull();expect(screen.queryByText('1,234')).toBeNull();
 await act(async()=>{});expect(mock.rpc).toHaveBeenCalledTimes(1);
 open();await screen.findByRole('table',{name:'공개 공시 세션별 상세 열람'});expect(mock.rpc).toHaveBeenCalledTimes(2);
});
it('hides immediately and ignores a pending result after another panel loses authorization',async()=>{
 let finish!:(value:typeof response)=>void;mock.rpc.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 const view=render(<DisclosurePanel {...range}/>);open();await waitFor(()=>expect(mock.rpc).toHaveBeenCalledTimes(1));
 view.rerender(<DisclosurePanel {...range} authorizationLost/>);
 expect(screen.queryByRole('region')).toBeNull();expect((mock.rpc.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
 await act(async()=>finish(response));expect(screen.queryByRole('table')).toBeNull();
});
it('ignores an old denial after the date changes',async()=>{
 let finish!:(value:unknown)=>void;mock.rpc.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));const denied=vi.fn();
 const view=render(<DisclosurePanel {...range} onAccessDenied={denied}/>);open();await waitFor(()=>expect(mock.rpc).toHaveBeenCalledTimes(1));
 view.rerender(<DisclosurePanel {...range} from='2026-11-21' onAccessDenied={denied}/>);
 await act(async()=>finish({status:403,error:{message:'private sql'},data:null}));
 expect(denied).not.toHaveBeenCalled();expect(screen.queryByRole('alert')).toBeNull();
});
it.each([401,403])('propagates its own %s through parent report invalidation',async status=>{
 const counts={visitors:2,pageviews:3,starts:0,requests:0,signups:0,onboarded:0};
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({generated_at:'2026-11-26T00:00:00Z',totals:counts,daily:[],sources:[]})));
 mock.rpc.mockResolvedValue({status,error:{message:'private sql'},data:null});const denied=vi.fn();
 render(<AcquisitionPanel {...range} onDenied={denied}/>);
 await screen.findByRole('article',{name:'방문 브라우저'});open();
 await waitFor(()=>expect(denied).toHaveBeenCalledWith(status));
 expect(screen.queryByRole('article',{name:'방문 브라우저'})).toBeNull();expect(screen.queryByRole('region',{name:'공개 공시 방문과 상세 열람'})).toBeNull();
 expect(screen.getByRole('button',{name:'CSV 저장'}).hasAttribute('disabled')).toBe(true);
 expect(document.body.textContent).not.toContain('private sql');
});
