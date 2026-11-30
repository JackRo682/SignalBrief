import ReleaseImpact from '@/acquisition/release-impact-page';

export const metadata = {title:'업데이트 전후 비교 · 운영 통계'};
export default async function Page({searchParams}:{searchParams:Promise<{service?:string|string[]}>}) {
  return <ReleaseImpact initialSite={(await searchParams).service==='prism'?'prism':'signal'}/>;
}
