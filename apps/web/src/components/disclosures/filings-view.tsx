import Link from 'next/link';
import { BrandMark, Icon } from '@/components/icons';
import './filings.css';

export interface PublicFiling {
  receipt: string;
  company_name: string;
  ticker: string | null;
  title: string;
  filing_date: string;
  source_url: string;
  summary_lines: string[];
  summary_kind: 'editorial' | 'approved' | 'metadata';
}

export interface FilingsViewProps {
  items: PublicFiling[];
  mode: 'home' | 'detail';
  query?: string;
  unavailable?: boolean;
  featured?: PublicFiling | null;
}

const basePath = '/disclosures';
const receiptPattern = /^\d{14}$/;

function sourceUrl(filing: PublicFiling) {
  const canonical = `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${filing.receipt}`;
  try {
    const supplied = new URL(filing.source_url);
    if (
      supplied.origin === 'https://dart.fss.or.kr' &&
      supplied.pathname === '/dsaf001/main.do' &&
      supplied.searchParams.get('rcpNo') === filing.receipt
    ) {
      const documentId = supplied.searchParams.get('dcmNo');
      if (documentId && /^\d+$/.test(documentId)) return canonical + '&dcmNo=' + documentId;
    }
  } catch {
    // Every valid DART receipt also has a stable document URL.
  }
  return canonical;
}

function FilingDate({ value }: { value: string }) {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:$|[T ])/.exec(value);
  if (!match) return null;
  const [, year, month, day] = match;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== iso) return null;
  return <time dateTime={iso}>{year}년 {Number(month)}월 {Number(day)}일 공시</time>;
}

function SearchBox({ query = '', standalone = false }: { query?: string; standalone?: boolean }) {
  return (
    <form className="sb-filing-search" action={basePath} method="get" role="search" aria-label="공시 검색">
      <label htmlFor="filing-search">{standalone ? '회사명 또는 종목코드' : '다른 종목 공시 찾기'}</label>
      <div className="sb-filing-search-row">
        <div className="sb-filing-search-input">
          <Icon name="search" size={18} />
          <input id="filing-search" name="q" type="search" defaultValue={query} placeholder="회사명 또는 종목코드" enterKeyHint="search" />
        </div>
        <button type="submit">검색</button>
      </div>
    </form>
  );
}

function WatchAction({ filing }: { filing: PublicFiling }) {
  const ticker = filing.ticker?.trim().toUpperCase();
  if (!ticker || !/^[A-Z0-9]{6}$/.test(ticker)) return null;
  const next = '/watchlist?company=' + encodeURIComponent(ticker);
  return (
    <div className="sb-filing-watch">
      <span className="sb-filing-watch-icon"><Icon name="star" size={20} /></span>
      <div>
        <h2>{filing.company_name}의 다음 공시도 보고 싶다면</h2>
        <p>가입 후 이 회사를 관심종목에 추가할 수 있어요.</p>
      </div>
      <Link href={'/signup?next=' + encodeURIComponent(next)} prefetch={false} className="sb-filing-watch-link">
        관심종목에 추가하기 <Icon name="arrow" size={16} />
      </Link>
    </div>
  );
}

function FilingCard({ filing, detail }: { filing: PublicFiling; detail: boolean }) {
  const Heading = detail ? 'h1' : 'h2';
  const SummaryHeading = detail ? 'h2' : 'h3';
  const hasSummary = filing.summary_kind === 'editorial' || filing.summary_kind === 'approved';
  const lines = hasSummary ? filing.summary_lines.map(line => line.trim()).filter(Boolean).slice(0, 3) : [];
  const companyQuery = filing.ticker?.trim() || filing.company_name;
  return (
    <article className="sb-filing-card" aria-labelledby="filing-title"
      data-sb-public-detail={detail ? `${basePath}/${filing.receipt}` : undefined}>
      <header>
        <div className="sb-filing-meta">
          <span className="sb-filing-company">{filing.company_name}</span>
          {filing.ticker && <span className="sb-filing-ticker">{filing.ticker}</span>}
          <FilingDate value={filing.filing_date} />
        </div>
        <Heading id="filing-title">{filing.title}</Heading>
      </header>
      {lines.length > 0 ? (
        <section className="sb-filing-summary" aria-label="공시 주요 내용">
          <SummaryHeading>공시 주요 내용</SummaryHeading>
          <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </section>
      ) : (
        <p className="sb-filing-metadata-note">접수된 공시의 기본 정보입니다. 공시의 세부 내용은 DART 원문에서 확인하세요.</p>
      )}
      <div className="sb-filing-actions">
        {!detail && (
          <Link href={`${basePath}/${filing.receipt}`} prefetch={false} className="sb-filing-primary">
            공시 자세히 읽기 <Icon name="arrow" size={17} />
          </Link>
        )}
        <a className={detail ? 'sb-filing-primary' : 'sb-filing-source'} href={sourceUrl(filing)} target="_blank" rel="noopener noreferrer">
          DART 원문 보기 <span aria-hidden="true">↗</span><span className="sb-filing-sr"> (새 창)</span>
        </a>
        {detail && <Link href={basePath + '?q=' + encodeURIComponent(companyQuery)} prefetch={false} className="sb-filing-source">이 회사의 다른 공시</Link>}
      </div>
      {detail && <WatchAction filing={filing} />}
    </article>
  );
}

function FilingList({ items, title }: { items: PublicFiling[]; title: string }) {
  if (!items.length) return null;
  return (
    <section className="sb-filing-list" aria-labelledby="filing-list-title">
      <h2 id="filing-list-title">{title}</h2>
      <ul>
        {items.map(filing => (
          <li key={filing.receipt}>
            <Link href={`${basePath}/${filing.receipt}`} prefetch={false}>
              <div>
                <div className="sb-filing-row-meta"><strong>{filing.company_name}</strong><FilingDate value={filing.filing_date} /></div>
                <span className="sb-filing-row-title">{filing.title}</span>
              </div>
              <Icon name="arrow" size={18} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EmptyState({ unavailable, search, detail }: { unavailable: boolean; search: boolean; detail: boolean }) {
  const title = unavailable ? '공시를 불러오지 못했습니다' : search ? '검색 결과가 없습니다' : detail ? '공시를 찾을 수 없습니다' : '아직 표시할 공시가 없습니다';
  return (
    <div className="sb-filing-empty">
      <h2>{title}</h2>
      {unavailable && <p>잠시 후 다시 확인해 주세요. DART에서도 기업 공시를 찾아볼 수 있습니다.</p>}
      {!unavailable && search && <p>회사명의 일부나 종목코드로 다시 검색해 보세요.</p>}
      <div className="sb-filing-actions">
        {detail && <Link href={basePath} prefetch={false} className="sb-filing-source">전체 공시 보기</Link>}
        <a href="https://dart.fss.or.kr/" className="sb-filing-source" target="_blank" rel="noopener noreferrer">DART에서 공시 찾기 <span aria-hidden="true">↗</span><span className="sb-filing-sr"> (새 창)</span></a>
      </div>
    </div>
  );
}

export default function FilingsView({ items, mode, query = '', unavailable = false, featured }: FilingsViewProps) {
  const detail = mode === 'detail';
  const search = !detail && Boolean(query.trim());
  const records = items.filter(item => receiptPattern.test(item.receipt));
  const lead = featured && receiptPattern.test(featured.receipt) ? featured : records[0];
  const remaining = search ? records : records.filter(item => item.receipt !== lead?.receipt);
  return (
    <div className="sb-filings">
      <a href="#filings-main" className="sb-filing-skip">본문으로 건너뛰기</a>
      <header className="sb-filing-masthead">
        <div className="sb-filing-wrap sb-filing-nav">
          <Link href="/" className="sb-filing-brand" aria-label="SignalBrief 홈"><BrandMark />SignalBrief</Link>
          <nav aria-label="주 메뉴"><a href="#filing-search">공시 검색</a><Link href="/about">서비스 소개</Link></nav>
        </div>
      </header>
      <main id="filings-main" className="sb-filing-wrap sb-filing-main">
        {detail ? (
          <Link href={basePath} prefetch={false} className="sb-filing-back"><span aria-hidden="true">←</span> 공시 목록</Link>
        ) : (
          <h1 className="sb-filing-headline">{search ? '기업 공시 검색' : '내 종목에 무슨 공시가 떴을까?'}</h1>
        )}
        {detail && !lead && <h1 className="sb-filing-headline">공시 상세</h1>}
        {search ? (
          <>
            <div className="sb-filing-query"><SearchBox query={query} standalone /><Link href={basePath} prefetch={false} className="sb-filing-source">전체 공시 보기</Link></div>
            {records.length ? (
              <FilingList items={records} title={`‘${query}’ 검색 결과`} />
            ) : <EmptyState unavailable={unavailable} search detail={false} />}
          </>
        ) : (
          <>
            <div className="sb-filing-grid">
              {lead ? <FilingCard filing={lead} detail={detail} /> : <EmptyState unavailable={unavailable} search={false} detail={detail} />}
              <aside className="sb-filing-sidebar" aria-label="다른 종목 공시 검색"><SearchBox /></aside>
            </div>
            <FilingList items={remaining} title={detail ? '다른 공시 읽기' : '최근 접수된 공시'} />
          </>
        )}
        {unavailable && (search ? records.length > 0 : Boolean(lead)) && <p className="sb-filing-status" role="status">최신 공시를 불러오는 데 지연이 있습니다.</p>}
      </main>
      <footer className="sb-filing-footer">
        <div className="sb-filing-wrap">
          <span>SignalBrief</span>
          <nav aria-label="하단 안내"><Link href="/sources">데이터 출처</Link><Link href="/privacy">개인정보처리방침</Link><Link href="/terms">이용약관</Link></nav>
        </div>
      </footer>
    </div>
  );
}
