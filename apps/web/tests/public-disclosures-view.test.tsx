import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import FilingsView, { type PublicFiling } from '../src/components/disclosures/filings-view';

const item: PublicFiling = {
  receipt: '20261130000001', company_name: '테스트기업', ticker: '000001', title: '합성 공시',
  filing_date: '2026-11-30', source_url: 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261130000001',
  summary_kind: 'editorial', summary_lines: ['검증한 첫 줄', '검증한 둘째 줄', '검증한 셋째 줄'],
};
describe('public filing before signup', () => {
  it('renders the source, date and fact lines in the initial HTML with searchable filings', () => {
    const html = renderToStaticMarkup(<FilingsView mode="home" items={[item]} featured={item}/>);
    for (const text of [item.company_name, item.filing_date, item.source_url, ...item.summary_lines,
      '/disclosures/' + item.receipt, 'name="q"']) expect(html).toContain(text);
  });
  it('carries the selected ticker to signup only after the detail reader chooses to follow', () => {
    const html = renderToStaticMarkup(<FilingsView mode="detail" items={[item]}/>);
    expect(html).toContain('/signup?next=' + encodeURIComponent('/watchlist?company=000001'));
    expect(html).toContain('data-sb-public-detail="/disclosures/' + item.receipt + '"');
    expect(html).toContain(item.source_url);
  });
  it('withholds unreviewed text and distinguishes outages from no matches', () => {
    const metadata = renderToStaticMarkup(<FilingsView mode="detail" items={[{...item, summary_kind:'metadata'}]}/>);
    expect(metadata).not.toContain('검증한 첫 줄');
    expect(metadata).toContain(item.source_url);
    expect(renderToStaticMarkup(<FilingsView mode="home" items={[]} query="다른회사"/>)).toContain('검색 결과가 없습니다');
    expect(renderToStaticMarkup(<FilingsView mode="home" items={[]} unavailable/>)).toContain('공시를 불러오지 못했습니다');
  });
});
