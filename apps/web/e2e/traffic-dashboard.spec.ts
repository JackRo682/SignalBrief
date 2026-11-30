import {readFile} from 'node:fs/promises';
import {expect,test,type Page} from '@playwright/test';
import {mobileFixture,fixtureNow} from './mobile-fixture';
import {emptyActivityFixture,overviewFixture} from './admin-overview-fixture';
import {operationMetricKeys,operationsSnapshotSchema} from '../src/admin-logs/operations-contracts';
import {trafficRequest,trafficSessions,trafficSummary} from '../src/acquisition/contracts';
import {previousRange} from '../src/acquisition/report';
import {arrivalsReport} from '../src/acquisition/arrivals-report';

// All accounts and measurements are isolated fixtures. mobileFixture blocks
// any unhandled external transport; this suite never contacts production.
async function dashboardFixture(page:Page){
 const fixture=await mobileFixture(page);fixture.state.profile.is_admin=true;
 const control={sessionStatus:200,arrivalStatus:200,calls:[] as Record<string,unknown>[],arrivalCalls:[] as Record<string,string>[]};
 await page.route('**/api/admin/overview',route=>route.fulfill({json:overviewFixture(route.request().postDataJSON(),false,fixtureNow)}));
 await page.route('**/api/admin/user-logs',route=>route.fulfill({json:emptyActivityFixture(fixtureNow)}));
 await page.route('**/api/traffic/arrivals?**',async route=>{
  const request=route.request();expect(request.method()).toBe('GET');expect(request.headers().authorization).toMatch(/^Bearer /);
  const params=Object.fromEntries(new URL(request.url()).searchParams);control.arrivalCalls.push(params);
  if(control.arrivalStatus!==200){await route.fulfill({status:control.arrivalStatus,json:{error:'synthetic-denial'}});return;}
  const total=params.source==='all'?410:params.source==='kakao'?330:0;
  await route.fulfill({json:arrivalsReport.parse({measurement_started_at:'2026-07-01T00:00:00Z',generated_at:fixtureNow,last_received_at:total?fixtureNow:null,total,
   days:[{day:params.from,requests:total}],pages:total?[{page:'public_filings_ad',requests:total}]:[],
   sources:params.source==='all'?[{source:'kakao',requests:330},{source:'direct',requests:80}]:total?[{source:'kakao',requests:330}]:[],
  })});
 });
 await page.route('**/api/traffic',async route=>{
  expect(route.request().headers().authorization).toMatch(/^Bearer /);
  const body=trafficRequest.parse(route.request().postDataJSON());control.calls.push(body);
  if(body.action==='sessions'){
   if(control.sessionStatus!==200){await route.fulfill({status:control.sessionStatus,json:{error:'synthetic-denial'}});return;}
   await route.fulfill({json:trafficSessions.parse({generated_at:fixtureNow,total:body.source==='google'?0:1,rows:body.source==='google'?[]:[{
    session_id:'10000000-1111-4111-8111-111111111111',source:'kakao',device:'unknown',started_at:fixtureNow,last_at:fixtureNow,entry_page:'home',last_page:'signup',last_step:'signup_submit',events:3,closed:false,any_auth_attempt:true,steps_truncated:false,
    steps:[{seq:1,page:'home',step:'view',at:fixtureNow},{seq:2,page:'home',step:'signup_cta',at:fixtureNow},{seq:3,page:'signup',step:'signup_submit',at:fixtureNow}],
   }]})});return;
  }
  if(body.action!=='summary')throw new Error('The administrator must not emit customer traffic');
  const counts={visitors:12,pageviews:30,starts:4,requests:2,signups:1,onboarded:1};
  const journey={source:'kakao',sessions:10,auth_cta:6,auth_arrived:5,auth_attempt:3,closed:8,closed_without_attempt:5,direct_auth_entries:0};
  await route.fulfill({json:trafficSummary.parse({generated_at:fixtureNow,totals:counts,daily:[{day:body.from,...counts}],sources:[{source:'kakao',...counts}],journeys:[journey],journey_daily:[{day:body.from,...journey}],journey_devices:[{device:'unknown',sessions:7},{device:'mobile',sessions:3}],journey_exits:[],journey_actions:[],surface_times:[],feature_actions:[],measurement:{first_acquisition_at:'2026-07-01T00:00:00Z',first_journey_at:'2026-07-01T00:00:00Z',first_surface_at:null,retained_from:'2026-07-08T00:00:00Z'}})});
 });
 await page.route('https://test-project.supabase.co/rest/v1/rpc/sb_reference_*',async route=>{
  const request=route.request(),name=new URL(request.url()).pathname.split('/').at(-1);
  if(name!=='sb_reference_ops'&&name!=='sb_reference_users'){await route.fallback();return;}
  const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':request.headers()['access-control-request-headers']??'authorization,apikey,content-type,x-client-info'};
  if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
  expect(request.headers().authorization).toMatch(/^Bearer /);
  if(name==='sb_reference_users'){await route.fulfill({headers,json:[]});return;}
  const {p}=request.postDataJSON();
  await route.fulfill({headers,json:operationsSnapshotSchema.parse({metrics:Object.fromEntries(operationMetricKeys.map(key=>[key,{value:0,delta:null,spark:[],note:'Synthetic dashboard fixture'}])),since:`${p.start}T00:00:00+09:00`,until:`${p.end}T23:59:59+09:00`,review:[],failures:[],citations:[],duplicates:[],reports:[]})});
 });
 await page.route('**/v1/ops/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  expect(route.request().headers().authorization).toMatch(/^Bearer /);
  if(path.endsWith('/queues'))await route.fulfill({json:{failed_runs:[]}});
  else if(path.endsWith('/documents')||path.endsWith('/audit'))await route.fulfill({json:[]});
  else throw new Error(`Unexpected administrator fixture endpoint: ${path}`);
 });
 return {fixture,control};
}

test('admin analytics compares periods, exports CSV and explores consented paths on desktop and mobile',async({page},info)=>{
 const {fixture,control}=await dashboardFixture(page);
 await page.goto('/ops');
 const panel=page.getByRole('region',{name:'사람들이 어디까지 이용했나요?',exact:true});
 await expect(panel).toBeVisible();
 const arrivals=panel.getByRole('region',{name:'사이트 도착 요청',exact:true});
 await expect(arrivals.locator('.traffic-arrivals-total strong')).toHaveText('410회');
 await expect(panel.getByRole('article',{name:'방문 브라우저',exact:true}).locator('strong')).toHaveText('12개');
 await expect(panel.getByRole('article',{name:'로그인 전 세션',exact:true}).locator('strong')).toHaveText('10세션');
 await expect(arrivals).toContainText('화면 표시 완료나 실제 사람 수를 뜻하지 않습니다');
 await expect(arrivals.getByRole('table',{name:'페이지별 도착 요청'})).toContainText('공개 공시 광고 랜딩');
 await arrivals.getByRole('combobox',{name:'도착 요청의 유입 경로'}).selectOption('kakao');
 await expect(arrivals.locator('.traffic-arrivals-total strong')).toHaveText('330회');
 expect(control.arrivalCalls.at(-1)).toEqual({from:await page.getByLabel('시작일',{exact:true}).inputValue(),to:await page.getByLabel('종료일',{exact:true}).inputValue(),source:'kakao'});
 const arrivalsDownloadPromise=page.waitForEvent('download');
 await arrivals.getByRole('button',{name:'도착 요청 CSV'}).click();
 const arrivalsDownload=await arrivalsDownloadPromise,arrivalsPath=await arrivalsDownload.path();expect(arrivalsPath).not.toBeNull();
 const arrivalsCsv=await readFile(arrivalsPath!,'utf8');expect(arrivalsCsv).toContain('"request_source","kakao","330"');expect(arrivalsCsv).toContain('not visitors, sessions, clicks or confirmed renders');
 await arrivals.screenshot({path:info.outputPath(`synthetic-arrivals-${info.project.name}.png`),animations:'disabled'});
 for(const label of ['방문 브라우저','로그인 전 세션','순차 인증 시도','인증된 신규 가입'])await expect(panel.getByText(label,{exact:true}).first()).toBeVisible();
 const initialSummaries=control.calls.filter(call=>call.action==='summary');
 expect(initialSummaries.length).toBeGreaterThan(0);
 // Development Strict Mode can restart a read; no previous-period query may
 // occur until the comparison control is opened.
 for(const query of initialSummaries)expect(query).toEqual(initialSummaries[0]);
 expect(control.calls.filter(call=>call.action==='sessions')).toHaveLength(0);
 const current=control.calls[0] as {from:string;to:string};
 await panel.getByRole('button',{name:'이전 기간 비교',exact:true}).click();
 await expect(panel.getByRole('table',{name:'동일한 길이의 이전 기간과 현재 기간'})).toBeVisible();
 expect(control.calls.filter(call=>call.action==='summary').at(-1)).toEqual({action:'summary',...previousRange(current)});
 const downloadPromise=page.waitForEvent('download');
 await panel.getByRole('button',{name:'CSV 저장',exact:true}).click();
 const download=await downloadPromise,localPath=await download.path();expect(localPath).not.toBeNull();
 const csv=await readFile(localPath!);
 expect(csv.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf]))).toBe(true);
 expect(csv.toString('utf8')).toContain('"current"');expect(csv.toString('utf8')).toContain('"previous"');
 await panel.getByRole('button',{name:'세션별 경로 보기',exact:true}).click();
 await expect(panel.getByRole('button',{name:'10000000 세션 경로 보기'})).toBeVisible();
 await panel.getByRole('button',{name:'10000000 세션 경로 보기'}).click();
 await expect(panel.getByRole('list',{name:'세션의 관측 순서'}).getByRole('listitem')).toHaveCount(3);
 await expect(panel.getByRole('region',{name:'익명 세션 경로 목록'})).toContainText('미측정');
 await panel.getByRole('combobox',{name:'세션의 최초 유입'}).selectOption('google');
 await expect(panel.getByText('선택한 기간과 유입 경로에 측정된 세션이 없습니다.')).toBeVisible();
 expect(control.calls.at(-1)).toMatchObject({action:'sessions',source:'google',offset:0,limit:20});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await panel.screenshot({path:info.outputPath(`synthetic-traffic-dashboard-${info.project.name}.png`),animations:'disabled'});
 expect(fixture.state.unexpected).toEqual([]);expect(fixture.state.runtimeErrors).toEqual([]);
});

test('a denied arrival report clears every protected operations panel',async({page})=>{
 const {fixture,control}=await dashboardFixture(page);
 await page.goto('/ops');
 const arrivals=page.getByRole('region',{name:'사이트 도착 요청',exact:true});
 await expect(arrivals.locator('.traffic-arrivals-total strong')).toHaveText('410회');
 control.arrivalStatus=403;
 await arrivals.getByRole('button',{name:'도착 요청 새로 조회'}).click();
 await expect(page.getByRole('main').getByRole('alert')).toContainText('사용자 로그에 접근할 수 없습니다');
 await expect(arrivals).toHaveCount(0);
 for(const name of ['사람들이 어디까지 이용했나요?','핵심 지표','상세 활동 로그','수집·AI 처리 현황','검토·실패 기록','원문·모델 실행','가입 사용자','운영 감사 로그'])await expect(page.getByRole('region',{name,exact:true})).toHaveCount(0);
 expect(fixture.state.unexpected).toEqual([]);expect(fixture.state.runtimeErrors).toEqual([]);
});

test('a denied session lookup clears every protected operations panel',async({page})=>{
 const {fixture,control}=await dashboardFixture(page);
 await page.goto('/ops');
 const panel=page.getByRole('region',{name:'사람들이 어디까지 이용했나요?',exact:true});
 await expect(panel.getByRole('button',{name:'CSV 저장',exact:true})).toBeEnabled();
 control.sessionStatus=403;
 await panel.getByRole('button',{name:'세션별 경로 보기',exact:true}).click();
 await expect(page.getByRole('main').getByRole('alert')).toContainText('사용자 로그에 접근할 수 없습니다');
 await expect(panel).toHaveCount(0);
 await expect(page.getByRole('button',{name:'CSV 저장',exact:true})).toHaveCount(0);
 for(const name of ['핵심 지표','상세 활동 로그','수집·AI 처리 현황','검토·실패 기록','원문·모델 실행','가입 사용자','운영 감사 로그']){
  await expect(page.getByRole('region',{name,exact:true})).toHaveCount(0);
 }
 expect(fixture.state.unexpected).toEqual([]);expect(fixture.state.runtimeErrors).toEqual([]);
});


test('the release comparison opens from operations and keeps the transition day separate on desktop and mobile', async ({page}) => {
  const {fixture}=await dashboardFixture(page);
  const stamp='2026-11-30T07:14:58.434Z';
  const period={from:stamp,to:stamp,coverage:'full',sessions:7,next_screen:2,signup:1,detail:null};
  await page.route('https://test-project.supabase.co/rest/v1/rpc/sb_release_impact', async route => {
    const request=route.request();
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':request.headers()['access-control-request-headers']??'authorization,apikey,content-type,x-client-info'};
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
    expect(request.headers().authorization).toMatch(/^Bearer /);
    const {p_days,p_source}=request.postDataJSON();
    await route.fulfill({headers,json:{released_at:stamp,as_of:stamp,available_from:stamp,source:p_source,days:p_days,daily:[],periods:{before:period,after:{...period,detail:1},baseline:period},prism:{as_of:stamp,rows:[{day:'2026-11-30',source:'kakao',landing:'chat',sessions:3,focus:2,input:2,sent:1,answered:1}]}}});
  });
  await page.goto('/ops');
  await page.getByRole('link',{name:'업데이트 전후 비교 보기'}).click();
  await expect(page.getByText('당시 미측정')).toBeVisible();
  await page.getByRole('button',{name:'GetOpenPrism',exact:true}).click();
  await expect(page).toHaveURL(/service=prism/);
  const mixed=page.getByRole('table',{name:'변경일에 각 화면에서 시작한 세션'});
  await expect(mixed.getByRole('row',{name:/채팅/})).toContainText('33.33%');
  await page.reload();
  await expect(page.getByRole('button',{name:'GetOpenPrism',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(mixed).toBeVisible();
  expect(fixture.state.runtimeErrors).toEqual([]);
});
