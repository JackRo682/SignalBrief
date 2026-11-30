import {act,cleanup,renderHook} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {disclosureScreen} from '../src/acquisition/disclosure-routes';
import {disclosureContentVisible,useDisclosureViewReady} from '../src/acquisition/disclosure-visible';
import {disclosureRate,disclosureReport} from '../src/acquisition/disclosure-report';
import {journeyRequest} from '../src/acquisition/contracts';
import {chooseConsent,readConsent,syncTrafficAccount} from '../src/acquisition/client';
import {usePreloginJourney} from '../src/acquisition/prelogin-journey';
import {publicScreen,setMeasurementConsent,trackPublicPage} from '../src/lib/public-analytics';

const detail='/disclosures/20261130000001';
afterEach(()=>{cleanup();chooseConsent(false);localStorage.clear();sessionStorage.clear();document.body.innerHTML='';document.getElementById('sb-google-analytics')?.remove();vi.restoreAllMocks();vi.unstubAllGlobals();vi.unstubAllEnvs();});
it.each([
 ['/disclosures/kakao','public_filings_ad','/disclosures/kakao'],
 ['/disclosures','public_filings','/disclosures'],
 [detail,'public_filing_detail','/disclosures/detail'],
])('maps %s to fixed labels', (path,page,analyticsPath)=>{
 expect(disclosureScreen(path)).toEqual({page,analyticsPath});
 expect(publicScreen(path)).toEqual({screen:page,path:analyticsPath});
});
it.each(['/disclosures/detail','/disclosures/123','/disclosures/20261130000001/','/disclosures/20261130000001?q=secret','/disclosures/kakao?receipt=secret','/disclosures/company/secret'])('rejects noncanonical path %s',path=>expect(disclosureScreen(path)).toBeNull());

function visibleNode(path=detail){
 const node=document.createElement('section');node.dataset.sbPublicDetail=path;
 vi.spyOn(node,'getBoundingClientRect').mockReturnValue({top:20,left:0,right:300,bottom:200,width:300,height:180,x:0,y:20,toJSON:()=>({})});
 document.body.append(node);return node;
}
it('requires real visible matching content, including direct entries and return navigation',()=>{
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 const hook=renderHook(({path})=>useDisclosureViewReady(path),{initialProps:{path:detail}});
 expect(hook.result.current).toBe(false);
 const node=visibleNode();
 act(()=>window.dispatchEvent(new Event('scroll')));
 expect(hook.result.current).toBe(true);
 hook.rerender({path:'/disclosures'});node.remove();
 hook.rerender({path:detail});
 expect(hook.result.current).toBe(false);
});
it('rejects hidden, offscreen, mismatching and absent successful detail markers',()=>{
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 expect(disclosureContentVisible(detail)).toBe(false);
 const node=visibleNode('/disclosures/20261130000002');
 expect(disclosureContentVisible(detail)).toBe(false);
 node.dataset.sbPublicDetail=detail;node.hidden=true;
 expect(disclosureContentVisible(detail)).toBe(false);node.hidden=false;
 vi.mocked(node.getBoundingClientRect).mockReturnValue({top:2000,left:0,right:300,bottom:2200,width:300,height:200,x:0,y:2000,toJSON:()=>({})});
 expect(disclosureContentVisible(detail)).toBe(false);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
 expect(disclosureContentVisible('/disclosures/kakao')).toBe(false);
});
it('records direct detail only after readiness and consent, with no raw identifiers',()=>{
 const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',transport);
 syncTrafficAccount(null,false);
 const hook=renderHook(({ready})=>usePreloginJourney(detail,readConsent(),true,false,ready),{initialProps:{ready:false}});
 expect(transport).not.toHaveBeenCalled();
 chooseConsent(true);hook.rerender({ready:false});
 expect(transport).not.toHaveBeenCalled();
 hook.rerender({ready:true});
 const payload=JSON.parse(String(transport.mock.calls[0][1]?.body));
 expect(payload).toMatchObject({page:'public_filing_detail',step:'view',seq:1});
 expect(journeyRequest.safeParse(payload).success).toBe(true);
 expect(JSON.stringify(payload)).not.toContain('20261130000001');
 hook.rerender({ready:true});expect(transport).toHaveBeenCalledTimes(1);
 chooseConsent(false);hook.rerender({ready:true});expect(transport).toHaveBeenCalledTimes(2); // consent erase only
 expect(JSON.parse(String(transport.mock.calls[1][1]?.body)).action).toBe('erase');
});
it('keeps ad landing and detail in one first-party session',()=>{
 const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',transport);
 syncTrafficAccount(null,false);chooseConsent(true);
 const hook=renderHook(({path})=>usePreloginJourney(path,readConsent(),true,false,true),{initialProps:{path:'/disclosures/kakao'}});
 hook.rerender({path:detail});
 const payloads=transport.mock.calls.map(([,init])=>JSON.parse(String(init?.body)));
 expect(payloads.map(p=>[p.page,p.seq])).toEqual([['public_filings_ad',1],['public_filing_detail',2]]);
 expect(payloads[1].session).toBe(payloads[0].session);
});
it('sends sanitized GA4 detail pageview only after both grants',()=>{
 vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','G-TEST');
 const tag=document.createElement('script');tag.id='sb-google-analytics';tag.dataset.ready='1';document.head.append(tag);
 const gtag=vi.fn();vi.stubGlobal('gtag',gtag);
 trackPublicPage(detail,'https://example.org/private?secret=one');expect(gtag).not.toHaveBeenCalled();
 chooseConsent(true);setMeasurementConsent(true);gtag.mockClear();
 trackPublicPage(detail,'https://example.org/private?secret=one');
 expect(gtag).toHaveBeenCalledWith('event','page_view',{page_location:'https://signalbrief.online/disclosures/detail',page_title:'SignalBrief · public_filing_detail',page_referrer:'https://example.org/'});
 expect(JSON.stringify(gtag.mock.calls)).not.toMatch(/20261130000001|secret|private/);
 setMeasurementConsent(false);gtag.mockClear();trackPublicPage(detail,'');expect(gtag).not.toHaveBeenCalled();
});
it('validates nested cohorts and never produces a zero-denominator percentage',()=>{
 const report={measurement_started_at:'2026-11-30T00:00:00Z',total:120,landing_sessions:10,detail_sessions:4,public_sessions:15,public_detail_sessions:7,days:[]};
 expect(disclosureReport.safeParse(report).success).toBe(true);
 expect(disclosureRate(4,10)).toBe('40.0%');expect(disclosureRate(0,0)).toBe('—');
 expect(disclosureReport.safeParse({...report,detail_sessions:11}).success).toBe(false);
 expect(disclosureReport.safeParse({...report,public_detail_sessions:2}).success).toBe(false);
 expect(disclosureReport.safeParse({...report,public_detail_sessions:14}).success).toBe(false);
});

