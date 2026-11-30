'use client';
import {useEffect, useRef, useState} from 'react';
import {useAuth} from '@/components/auth';
import {sources} from './contracts';
import {arrivalsCsv, fetchArrivalsReport, type ArrivalSource, type ArrivalsReport} from './arrivals-report';
import {TrafficReportError} from './report-client';
import {downloadCsv, koreanTime, pageLabels, sourceLabels} from './report';

export default function ArrivalsPanel({from, to, revision = 0, autoRefresh = true, authorizationLost = false, onAccessDenied}: {
  from: string; to: string; revision?: number; autoRefresh?: boolean; authorizationLost?: boolean;
  onAccessDenied: (message: string, status?: number) => void;
}) {
  const {token, me, loading, error: authError} = useAuth();
  const [source, setSource] = useState<ArrivalSource>('all'), [attempt, setAttempt] = useState(0);
  const enabled = useRef(autoRefresh), denied = useRef<string | null>(null);
  useEffect(() => {enabled.current = autoRefresh;}, [autoRefresh]);
  const allowed = !!token && !!me?.is_admin && !loading && !authError && !authorizationLost;
  const key = JSON.stringify([from, to, revision, source, attempt, token, me?.id, allowed]);
  const [result, setResult] = useState<{key: string; data?: ArrivalsReport; error?: string; denied?: boolean}>({key: ''});
  useEffect(() => {
    if (!allowed || !token) return;
    const controller = new AbortController();
    let inFlight = false;
    const refresh = async (background = false) => {
      if (controller.signal.aborted || inFlight || denied.current === key
        || background && (!enabled.current || document.visibilityState !== 'visible')) return;
      inFlight = true;
      try {
        const data = await fetchArrivalsReport(token, {from, to}, source, controller.signal);
        if (!controller.signal.aborted && denied.current !== key) setResult({key, data});
      } catch (cause) {
        if (!controller.signal.aborted && denied.current !== key) {
          const message = cause instanceof TrafficReportError ? cause.message : '사이트 도착 요청을 불러오지 못했습니다. 다시 조회해 주세요.';
          if (cause instanceof TrafficReportError && (cause.status === 401 || cause.status === 403)) {
            denied.current = key;
            setResult({key, error: message, denied: true});
            onAccessDenied(message, cause.status);
          } else setResult(current => ({key, data: background && current.key === key ? current.data : undefined, error: message}));
        }
      } finally {inFlight = false;}
    };
    void refresh();
    const timer = window.setInterval(() => {void refresh(true);}, 30_000);
    return () => {controller.abort(); window.clearInterval(timer);};
  }, [allowed, token, key, from, to, source, onAccessDenied]);
  if (!allowed || result.key === key && result.denied) return null;
  const current = result.key === key ? result : undefined, data = current?.data;
  const dayFormat = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'});
  const beforeMeasurement = !!data && Date.parse(to + 'T23:59:59.999+09:00') < Date.parse(data.measurement_started_at);
  const startedDay = data ? dayFormat.format(new Date(data.measurement_started_at)) : '';
  const retainedDay = data ? new Date(Date.parse(dayFormat.format(new Date(data.generated_at)) + 'T00:00:00Z') - 89 * 86400000).toISOString().slice(0, 10) : '';
  const availableDay = startedDay > retainedDay ? startedDay : retainedDay;
  const outsideRetention = !!data && to < retainedDay;
  const unavailable = beforeMeasurement || outsideRetention;
  const max = Math.max(1, ...data?.days.map(day => day.requests) ?? []);
  return <section className="traffic-report-card traffic-arrivals" aria-labelledby="traffic-arrivals-title">
    <div className="traffic-card-heading"><div><p className="traffic-eyebrow">SERVER ARRIVALS</p><h3 id="traffic-arrivals-title">사이트 도착 요청</h3><p>공개 페이지를 열기 위해 서버에 도착한 문서 요청 · {from} ~ {to} · 한국 날짜</p></div>
      <button type="button" className="button secondary" disabled={!data || !!current?.error || unavailable} onClick={() => data && downloadCsv(arrivalsCsv(data, {from, to}, source), `signalbrief-arrivals-${from}-${to}-${source}.csv`)}>도착 요청 CSV</button></div>
    <div className="traffic-arrivals-controls"><label className="traffic-session-filter">도착 요청의 유입 경로<select value={source} onChange={event => setSource(event.currentTarget.value as ArrivalSource)}><option value="all">전체 유입</option>{sources.map(value => <option key={value} value={value}>{sourceLabels[value]}</option>)}</select></label>
      <button type="button" className="traffic-text-button" onClick={() => setAttempt(value => value + 1)}>도착 요청 새로 조회</button></div>
    {!data && !current?.error && <p role="status">사이트 도착 요청을 불러오는 중입니다.</p>}
    {current?.error && <div className="traffic-arrivals-error" role="alert"><p>{current.error}</p>{data && <p>아래 수치는 마지막으로 성공한 조회 결과입니다. 최신 수치는 확인하지 못했습니다.</p>}</div>}
    {data && <>
      <div className="traffic-arrivals-summary"><div className="traffic-arrivals-total"><span>{source === 'all' ? '전체 공개 페이지' : sourceLabels[source]} 도착 요청</span><strong>{beforeMeasurement ? '측정 전' : outsideRetention ? '보관 기간 밖' : data.total.toLocaleString('ko-KR')}{!unavailable && <small>회</small>}</strong><p>반복해서 열거나 새로고침한 요청도 각각 집계합니다.</p></div>
        <dl className="traffic-arrivals-definitions"><div><dt>카카오 광고 클릭</dt><dd>광고 관리자의 클릭 수입니다. 이 보고서로 가져온 값은 없습니다.</dd></div><div><dt>서버 도착 요청</dt><dd>문서 요청을 받은 시점의 수치입니다. 화면 표시 완료나 실제 사람 수를 뜻하지 않습니다.</dd></div><div><dt>동의한 세션·행동</dt><dd>아래 보고서의 별도 표본입니다. 분석에 동의하고 브라우저에서 전송한 활동만 포함합니다.</dd></div></dl></div>
      <p className="overview-note">식별 쿠키나 방문자 ID 없이 요청 수만 합산합니다. 알려진 봇·미리 가져오기 요청, QA 표시가 있는 요청과 개인정보 보호 신호가 있는 요청 등은 제외합니다. 요청 수와 동의한 세션 수를 나누어 동의율·전환율로 해석하지 않습니다.</p>
      <p className="overview-note">측정 시작: <time dateTime={data.measurement_started_at}>{koreanTime(data.measurement_started_at)}</time> · {beforeMeasurement ? '선택한 기간은 측정 시작 전입니다. 과거 방문 수를 복원하거나 0으로 간주하지 않습니다.' : '시작일은 일부 시간만 포함하며, 이전 방문은 소급 추정하지 않습니다.'}</p>
      <p className="overview-note">최근 90일을 보관합니다.{from < retainedDay && <> 선택한 날짜 중 {retainedDay} 이전은 보관 기간 밖이며, 요청이 0회였다는 뜻은 아닙니다.</>}</p>
      {!unavailable && <>
        <div className="traffic-arrivals-daily"><h4>일별 도착 요청</h4><ol className="traffic-chart" aria-label="날짜별 서버 도착 요청">{data.days.filter(day => day.day >= availableDay).map((day, index, rows) => <li key={day.day} aria-label={`${day.day}: ${day.requests}회`}><div className="traffic-chart-track"><span title={`${day.day} · ${day.requests}회`} style={{height: `${day.requests / max * 100}%`}}/></div><small>{index % Math.ceil(rows.length / 12) === 0 || index === rows.length - 1 ? day.day.slice(5).replace('-', '/') : ''}</small></li>)}</ol>
          <details className="traffic-data-details"><summary>날짜별 요청 수 보기</summary><div className="traffic-table-scroll"><table aria-label="일별 도착 요청 수"><thead><tr><th>한국 날짜</th><th>도착 요청</th></tr></thead><tbody>{data.days.map(day => <tr key={day.day}><th scope="row">{day.day}</th><td>{day.day < startedDay ? '측정 전' : day.day < retainedDay ? '보관 기간 밖' : day.requests.toLocaleString('ko-KR') + '회'}</td></tr>)}</tbody></table></div></details></div>
        <div className="traffic-report-grid traffic-arrivals-breakdown"><div><h4>도착한 페이지</h4>{data.pages.length ? <div className="traffic-table-scroll"><table aria-label="페이지별 도착 요청"><thead><tr><th>페이지</th><th>요청</th></tr></thead><tbody>{data.pages.map(row => <tr key={row.page}><th scope="row">{pageLabels[row.page] ?? row.page}</th><td>{row.requests.toLocaleString('ko-KR')}회</td></tr>)}</tbody></table></div> : <p>선택한 범위에 기록된 요청이 없습니다.</p>}</div>
          <div><h4>요청의 유입 분류</h4>{data.sources.length ? <div className="traffic-table-scroll"><table aria-label="유입별 도착 요청"><thead><tr><th>유입</th><th>요청</th></tr></thead><tbody>{data.sources.map(row => <tr key={row.source}><th scope="row">{sourceLabels[row.source]}</th><td>{row.requests.toLocaleString('ko-KR')}회</td></tr>)}</tbody></table></div> : <p>유입 분류 기록이 없습니다.</p>}</div></div>
      </>}
      <p className="overview-note">유입 분류는 각 요청의 허용된 출처 정보로 판단합니다. 세션의 최초 유입과는 다르며 전체 URL·검색어·원문 참조 주소는 보관하지 않습니다. 앱 안에서만 화면을 전환한 활동은 아래 동의 기반 경로 기록에서 확인하세요.</p>
      <p className="overview-note">선택한 범위의 마지막 수신: {data.last_received_at ? <time dateTime={data.last_received_at}>{koreanTime(data.last_received_at)}</time> : '기록 없음'} · 조회: <time dateTime={data.generated_at}>{koreanTime(data.generated_at)}</time></p>
    </>}
  </section>;
}
