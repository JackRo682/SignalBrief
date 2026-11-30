'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useAuth} from '@/components/auth';
import {initializeSupabase} from '@/lib/supabase';
import {change,impactReport,prismPeriods,rate,shiftDay,sumPrism,type ImpactReport,type PrismCounts} from './release-impact';
import './release-impact.css';

const timeFormat=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const time=(s:string)=>timeFormat.format(new Date(s));
const num=(n:number)=>n.toLocaleString('ko-KR');
type Row={label:string;a:number|null;b:number|null;note?:string};
function Metrics({rows,a,b,eligible}:{rows:Row[];a:number|null;b:number|null;eligible:boolean}) {
  const value=(n:number|null,base:number|null)=>n===null||base===null?'—':num(n)+' / '+num(base)+' ('+rate(n,base)+')';
  return <div className="ri-scroll"><table><caption>방문 세션 중 각 행동을 한 세션</caption><thead><tr><th>행동</th><th>업데이트 전</th><th>업데이트 후</th><th>전환율 차이</th></tr></thead><tbody>
    <tr><th scope="row">방문 세션</th><td>{a===null?'—':num(a)}</td><td>{b===null?'—':num(b)}</td><td>—</td></tr>
    {rows.map(row=><tr key={row.label}><th scope="row">{row.label}</th><td>{row.note||value(row.a,a)}</td><td>{value(row.b,b)}</td><td>{change(row.a,a??0,row.b,b??0,eligible)}</td></tr>)}
  </tbody></table></div>;
}
const periodLabel=(p:ImpactReport['periods']['before'])=>time(p.from)+' ~ '+time(p.to);
function SignalReport({report}:{report:ImpactReport}) {
  const {before,after,baseline}=report.periods;
  const full=before.coverage==='full'&&after.coverage==='full';
  const sides=[{label:'이전',p:before},{label:'이후',p:after}];
  return <section aria-labelledby="ri-signal"><h2 id="ri-signal">공시를 읽기 전에 어디까지 이동했나요?</h2>
    <p>일반 소개 화면을 실제 공시 요약·원문·검색으로 바꾼 시점은 <strong>{time(report.released_at)}</strong>입니다. 방문이 시작된 시각으로 기간을 나누고, 각 기간이 끝나기 전에 관측된 행동을 집계합니다.</p>
    <div className="ri-periods">{sides.map(({label,p})=><div key={label}><strong>{label}</strong><span>{periodLabel(p)}</span><small>{p.coverage==='full'?'측정 범위 안':p.coverage==='partial'?'일부 기간만 측정':'측정 범위 밖'}</small></div>)}</div>
    <Metrics a={before.coverage==='none'?null:before.sessions} b={after.coverage==='none'?null:after.sessions} eligible={full} rows={[
      {label:'다른 화면을 열었음',a:before.next_screen,b:after.next_screen},
      {label:'가입 화면을 열었음',a:before.signup,b:after.signup},
      {label:'가입 전 공시 상세를 읽음',a:null,b:after.detail,note:'당시 미측정'},
    ]}/>
    <p>직접 연 공시 상세도 포함합니다. 전후 기간은 선택한 일수와 배포 후 경과 시간 중 짧은 쪽에 맞춥니다. 공통 행동의 확인 가능한 시작은 {time(report.available_from)}입니다.</p>
    <p>업데이트 직전 {report.days}일 기준으로 관측된 방문은 <strong>{baseline.coverage==='none'?'미측정':num(baseline.sessions)+'세션'}</strong>입니다.{baseline.coverage==='partial'&&' 이 기준에는 측정 시작 전 기간이 포함됩니다.'}</p>
    <details><summary>날짜별 집계 로그 보기</summary>{report.daily.length?<div className="ri-scroll"><table><caption>한국 날짜·업데이트 구분별 관측 세션</caption><thead><tr><th>날짜</th><th>구분</th><th>방문 세션</th><th>다른 화면</th><th>가입 화면</th><th>공시 상세</th></tr></thead><tbody>
      {[...report.daily].reverse().map(d=><tr key={d.day+d.side}><th scope="row">{d.day}</th><td>{d.side==='before'?'이전':'이후'}</td><td>{d.sessions}</td><td>{d.next_screen}</td><td>{d.signup}</td><td>{d.detail??'당시 미측정'}</td></tr>)}
    </tbody></table></div>:<p>선택한 유입 경로와 기간에 관측된 세션이 없습니다.</p>}
    <p>날짜별 로그는 선택한 이전 기준 기간과 배포 후 관측 기간에서 세션이 기록된 날을 표시합니다. 배포일은 시각 기준으로 나눕니다.</p></details>
    <p className="ri-foot">자체 분석에 동의한 로그인 전 세션 기준입니다. 카카오는 브라우저에서 처음 확인한 유입 경로입니다. 조회 {time(report.as_of)} · 한국시간</p>
  </section>;
}
function PrismReport({report}:{report:ImpactReport}) {
  if (!report.prism) return <section><h2>첫 질문과 첫 답변</h2><p role="status">Prism 운영 로그의 첫 집계를 기다리고 있습니다.</p></section>;
  const snap=report.prism,p=prismPeriods(snap,report.days);
  const keys:[string,keyof PrismCounts][]=[['입력창을 눌렀음','focus'],['질문을 입력했음','input'],['첫 질문을 보냈음','sent'],['첫 답변을 받았음','answered']];
  const stale=Date.parse(report.as_of)-Date.parse(snap.as_of)>30*3600000 && Date.parse(snap.as_of)<Date.parse('2026-12-15T00:00:00+09:00');
  return <section aria-labelledby="ri-prism"><h2 id="ri-prism">무료 채팅을 연 방문자가 첫 답변까지 받았나요?</h2>
    <p>11월 30일 주황색 카카오 광고의 첫 화면을 요금제에서 무료 채팅으로 바꿨습니다. 변경 당일은 아래에서 실제 첫 화면별로 확인할 수 있습니다.</p>
    <div className="ri-periods"><div><strong>이전</strong><span>{p.beforeStart} ~ 2026-11-29</span><small>{p.paired ? p.paired+'일':'비교 가능한 이전 기간'}</small></div>
      <div><strong>이후</strong><span>{p.after?'2026-12-01 ~ '+shiftDay(p.through,-1):'12월 1일부터 완료된 날 집계'}</span><small>{p.paired?p.paired+'일':'첫 온전한 날짜 대기'}</small></div></div>
    <Metrics a={p.before.sessions} b={p.after?.sessions??null} eligible={p.paired>0}
      rows={keys.map(([label,k])=>({label,a:p.before[k],b:p.after?.[k]??null}))}/>
    <p>첫 화면까지 일관되게 측정한 첫 온전한 날은 11월 27일입니다. 양쪽에서 같은 수의 완료된 한국 날짜를 비교합니다. 선택한 기간 중 변경일 이후 완료된 {p.availableAfter}일 전체에서는 방문 {p.availableAfter?num(p.allAfter.sessions)+'세션':'—'}, 첫 질문 {p.availableAfter?num(p.allAfter.sent)+'세션':'—'}, 첫 답변 {p.availableAfter?num(p.allAfter.answered)+'세션':'—'}입니다.</p>
    <h3>11월 30일 실제 첫 화면별 행동</h3><div className="ri-scroll"><table><caption>변경일에 각 화면에서 시작한 세션</caption><thead><tr><th>첫 화면</th><th>방문 세션</th><th>첫 질문</th><th>첫 답변</th></tr></thead><tbody>
      {([['upgrade','요금제'],['chat','채팅'],['other','기타']] as const).map(([k,label])=>{const x=sumPrism(p.transition.filter(r=>r.landing===k));return <tr key={k}><th scope="row">{label}</th><td>{num(x.sessions)}</td><td>{num(x.sent)} ({rate(x.sent,x.sessions)})</td><td>{num(x.answered)} ({rate(x.answered,x.sessions)})</td></tr>;})}
    </tbody></table></div>
    <p>같은 세션·같은 한국 날짜의 행동을 한 번씩 세며, 첫 답변은 첫 전송 후 관측된 경우만 포함합니다. 첫 화면별 집계에는 카카오의 다른 링크를 통한 방문도 포함될 수 있습니다. 고급 추론 예시는 별도 배포 항목입니다.</p>
    <details><summary>날짜별 집계 로그 보기</summary><div className="ri-scroll"><table><caption>한국시간 방문 시작일과 첫 질문·답변 세션</caption><thead><tr><th>날짜</th><th>구분</th><th>방문 세션</th><th>첫 질문</th><th>첫 답변</th></tr></thead><tbody>
      {Array.from(new Set(snap.rows.map(r=>r.day))).sort().reverse().map(day=>{const v=sumPrism(snap.rows.filter(r=>r.day===day));return <tr key={day}><th scope="row">{day}</th><td>{day==='2026-11-30'?'변경 당일':day<'2026-11-30'?'이전':'이후'}{day==='2026-11-26'?' · 일부':''}</td><td>{v.sessions}</td><td>{v.sent}</td><td>{v.answered}</td></tr>;})}
    </tbody></table></div></details>
    <p className="ri-foot" role={stale?'status':undefined}>Prism 운영 로그 집계 {time(snap.as_of)} · 한국시간{stale?' · 최근 동기화 지연':''} · <a href="https://getopenprism.com/analytics" target="_blank" rel="noreferrer">Prism 원본 통계 ↗</a></p>
  </section>;
}
export default function ReleaseImpact({initialSite='signal'}:{initialSite?:'signal'|'prism'}) {
  const {token,me,loading,error:authError}=useAuth();
  const [site,setSite]=useState<'signal'|'prism'>(initialSite);
  const [source,setSource]=useState<'kakao'|'all'>('kakao'),[days,setDays]=useState(7),[revision,refresh]=useState(0);
  const allowed=Boolean(token&&me?.is_admin&&!loading&&!authError);
  const key=JSON.stringify([token,me?.id,allowed,source,days,revision]);
  const [result,setResult]=useState<{key:string;data?:ImpactReport;error?:string}>({key:''});
  useEffect(()=>{
    if (!allowed) return;
    const controller=new AbortController();
    void (async()=>{
      try {
        const client=await initializeSupabase();
        if(controller.signal.aborted)return;
        const response=await client.rpc('sb_release_impact',{p_days:days,p_source:source})
          .abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
        if(controller.signal.aborted)return;
        if(response.error){setResult({key,error:response.status===401||response.status===403?'관리자 로그인과 2단계 인증을 확인해 주세요.':'통계를 불러오지 못했습니다. 다시 조회해 주세요.'});return;}
        const parsed=impactReport.safeParse(response.data);
        if(!parsed.success||parsed.data.source!==source||parsed.data.days!==days)throw new Error();
        setResult({key,data:parsed.data});
      } catch {if(!controller.signal.aborted)setResult({key,error:'통계를 확인할 수 없습니다. 다시 조회해 주세요.'});}
    })();
    return ()=>controller.abort();
  },[allowed,key,source,days]);
  const current=allowed&&result.key===key?result:null;
  return <main className="release-impact"><Link href="/ops#traffic-analytics">← 방문자 통계</Link><header><h1>업데이트 전후 비교</h1>
    <p>같은 유입 경로에서 화면이 바뀐 뒤 방문자의 다음 행동이 어떻게 달라졌는지 확인합니다.</p></header>
    {loading?<p role="status">관리자 권한 확인 중…</p>:!allowed?<p role="alert">관리자 계정으로 로그인해 주세요.</p>:<>
      <nav aria-label="비교할 서비스">{([['signal','SignalBrief'],['prism','GetOpenPrism']] as const).map(([id,label])=><button type="button" key={id} aria-pressed={site===id} onClick={()=>{
        setSite(id);
        const url=new URL(window.location.href);
        if(id==='prism')url.searchParams.set('service','prism');else url.searchParams.delete('service');
        window.history.replaceState(window.history.state,'',url.toString());
      }}>{label}</button>)}</nav>
      <div className="ri-filters"><label>유입 경로<select value={source} onChange={e=>setSource(e.target.value==='all'?'all':'kakao')}><option value="kakao">카카오</option><option value="all">전체 유입</option></select></label>
        <label>비교 기간<select value={days} onChange={e=>setDays(Number(e.target.value))}>{[1,3,7,14].map(d=><option value={d} key={d}>최대 {d}일</option>)}</select></label>
        <button type="button" onClick={()=>refresh(x=>x+1)}>다시 조회</button></div>
      {!current?<p role="status">운영 로그를 불러오는 중…</p>:current.error?<p role="alert">{current.error}</p>:current.data&&<>
        {site==='signal'?<SignalReport report={current.data}/>:<PrismReport report={current.data}/>}
        <p className="ri-foot">행동 세션 수 / 방문 세션 수와 전환율을 함께 표시합니다. 분모가 0이거나 기간을 온전히 비교할 수 없으면 차이는 —로 표시합니다. 유입 구성이나 요일도 결과에 영향을 줍니다.</p>
      </>}
    </>}
  </main>;
}
