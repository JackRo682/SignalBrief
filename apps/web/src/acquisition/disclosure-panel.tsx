'use client';
import {useEffect,useState} from 'react';
import {useAuth} from '@/components/auth';
import {initializeSupabase} from '@/lib/supabase';
import {disclosureReport,disclosureRate,type DisclosureReport} from './disclosure-report';
import {koreanTime} from './report';
export default function DisclosurePanel({from,to,revision=0,authorizationLost=false,onAccessDenied}:{from:string;to:string;revision?:number;authorizationLost?:boolean;onAccessDenied?:(message:string,status?:number)=>void}){
 const {token,me,loading,error:authError}=useAuth();
 const [attempt,setAttempt]=useState(0);
 const allowed=Boolean(token&&me?.is_admin&&!loading&&!authError&&!authorizationLost);
 const scope=JSON.stringify([from,to,revision,token,me?.id,allowed]);
 const [requested,setRequested]=useState<string|null>(null),[denied,setDenied]=useState<string|null>(null);
 const expanded=allowed&&requested===scope&&denied!==scope;
 const key=JSON.stringify([scope,attempt]);
 const [result,setResult]=useState<{key:string;data?:DisclosureReport;error?:string}>({key:''});
 useEffect(()=>{
  if(!expanded)return;
  const controller=new AbortController();
  void Promise.resolve().then(async()=>{
   try{
    if(controller.signal.aborted)return;
    const client=await initializeSupabase();
    if(controller.signal.aborted)return;
    const {data,error,status}=await client.rpc('sb_disclosure_landing_report',{p_from:from,p_to:to}).abortSignal(AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));
    if(controller.signal.aborted)return;
    if(error){
     if(status===401||status===403){setDenied(scope);onAccessDenied?.('관리자 인증을 다시 확인해 주세요.',status);return;}
     throw new Error(status===401||status===403?'관리자 인증을 다시 확인해 주세요.':'공개 공시 통계를 불러오지 못했습니다.');
    }
    const parsed=disclosureReport.safeParse(data);
    if(!parsed.success)throw new Error('공개 공시 통계 응답을 확인하지 못했습니다.');
    setResult({key,data:parsed.data});
   }catch(error){if(!controller.signal.aborted)setResult({key,error:error instanceof Error?error.message:'공개 공시 통계를 불러오지 못했습니다.'});}
  });
  return()=>controller.abort();
 },[expanded,key,scope,from,to,onAccessDenied]);
 if(!allowed||denied===scope)return null;
 const current=expanded&&result.key===key?result:undefined,data=current?.data;
 return <section className="traffic-report-card" aria-labelledby="disclosure-traffic-title">
  <div className="traffic-card-heading"><div><h3 id="disclosure-traffic-title">공개 공시 방문과 상세 열람</h3><p>{from} ~ {to} · 한국 날짜 · 위 기간 선택 적용</p></div><button type="button" className="button secondary" aria-expanded={expanded} onClick={()=>{setRequested(expanded?null:scope);if(!expanded)setAttempt(v=>v+1);}}>{expanded?'공개 공시 통계 닫기':'공개 공시 통계 보기'}</button></div>
  {expanded&&<button type="button" className="button secondary" onClick={()=>setAttempt(v=>v+1)}>공개 공시 통계 새로 조회</button>}
  {expanded&&!current&&<p role="status">공개 공시 통계를 불러오는 중입니다.</p>}
  {current?.error&&<p role="alert">{current.error}</p>}
  {data&&<>
   <p>측정 시작: <time dateTime={data.measurement_started_at}>{koreanTime(data.measurement_started_at)}</time>. 이전 방문은 소급 추정하지 않습니다.</p>
   <dl className="traffic-outcomes"><div><dt>광고 랜딩 HTML 요청<small>전용 주소의 성공한 HTML GET · 반복 요청 포함</small></dt><dd>{data.total.toLocaleString('ko-KR')}<small>회</small></dd></div></dl>
   <div className="traffic-table-scroll"><table aria-label="공개 공시 세션별 상세 열람"><thead><tr><th>진입 집단</th><th>시작 세션</th><th>상세 열람 세션</th><th>상세 열람 비율</th></tr></thead><tbody>
    <tr><th scope="row">광고 전용 랜딩 진입</th><td>{data.landing_sessions}</td><td>{data.detail_sessions}</td><td>{disclosureRate(data.detail_sessions,data.landing_sessions)}</td></tr>
    <tr><th scope="row">전체 공개 진입</th><td>{data.public_sessions}</td><td>{data.public_detail_sessions}</td><td>{disclosureRate(data.public_detail_sessions,data.public_sessions)}</td></tr>
    <tr><th scope="row">광고 전용 랜딩 외 진입</th><td>{data.public_sessions-data.landing_sessions}</td><td>{data.public_detail_sessions-data.detail_sessions}</td><td>{disclosureRate(data.public_detail_sessions-data.detail_sessions,data.public_sessions-data.landing_sessions)}</td></tr>
   </tbody></table></div>
   <p className="overview-note">세션은 동의한 로그인 전 방문만 포함합니다. 전체 공개 진입은 홈·목록·광고 랜딩·상세 직접 진입입니다. 실제 상세 내용이 화면에 보인 경우만 열람으로 기록하며, 직접 상세 진입도 포함합니다. 광고 전용 주소 외 진입은 자연 유입만을 뜻하지 않습니다.</p>
   <p className="overview-note">각 비율은 같은 진입 집단의 상세 열람 세션 ÷ 시작 세션입니다. 분모가 0이면 —로 표시합니다. HTML 요청은 사람·광고 클릭·세션 수가 아니며 전환율의 분모로 사용하지 않습니다. 동의 거절·차단·전송 실패로 누락될 수 있습니다.</p>
   <details className="traffic-data-details"><summary>일별 수치 보기</summary><div className="traffic-table-scroll"><table><thead><tr><th>시작일 · 한국</th><th>HTML 요청</th><th>광고 진입</th><th>광고 상세</th><th>전체 공개 진입</th><th>전체 상세</th></tr></thead><tbody>{data.days.map(day=><tr key={day.day}><th scope="row">{day.day}</th><td>{day.requests}</td><td>{day.landing_sessions}</td><td>{day.detail_sessions}</td><td>{day.public_sessions}</td><td>{day.public_detail_sessions}</td></tr>)}</tbody></table></div></details>
  </>}
 </section>;
}

