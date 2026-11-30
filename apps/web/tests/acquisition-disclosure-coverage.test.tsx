import {cleanup,render,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {chooseConsent,syncTrafficAccount} from '../src/acquisition/client';
import AcquisitionTracker from '../src/acquisition/tracker';

const state=vi.hoisted(()=>({path:'/disclosures/kakao',ready:false}));
vi.mock('next/navigation',()=>({usePathname:()=>state.path}));
vi.mock('@/components/auth',()=>({useAuth:()=>({token:null,me:null,loading:false,config:{demo_mode:false}})}));
vi.mock('@/lib/public-analytics',()=>({consentChoice:()=>null,hasPublicInteractionConsent:()=>false,measurementId:()=>'',setMeasurementConsent:vi.fn()}));
vi.mock('@/acquisition/disclosure-visible',()=>({useDisclosureViewReady:()=>state.ready}));
vi.mock('@/acquisition/prelogin-journey',()=>({usePreloginJourney:vi.fn()}));
vi.mock('@/acquisition/surface-tracker',()=>({useSurfaceTracking:vi.fn()}));

const views=()=>vi.mocked(fetch).mock.calls.map(([,init])=>JSON.parse(String(init?.body))).filter(payload=>payload.action==='record'&&payload.kind==='page_view');
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();state.path='/disclosures/kakao';state.ready=false;
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({ok:true,recorded:true}))));
 syncTrafficAccount(null,false);
});
afterEach(()=>{cleanup();chooseConsent(false);vi.unstubAllGlobals();vi.restoreAllMocks();localStorage.clear();sessionStorage.clear();});

it('includes the actual Kakao landing in acquisition totals only after consent and content readiness',async()=>{
 const view=render(<AcquisitionTracker/>);
 state.ready=true;view.rerender(<AcquisitionTracker/>);
 expect(views()).toEqual([]);
 state.ready=false;chooseConsent(true);view.rerender(<AcquisitionTracker/>);
 expect(views()).toEqual([]);
 state.ready=true;view.rerender(<AcquisitionTracker/>);
 await waitFor(()=>expect(views()).toHaveLength(1));
 expect(views()[0]).toMatchObject({kind:'page_view',page:'public_filings_ad'});
});

it('counts distinct successful detail navigations with sanitized labels and no duplicate on visibility changes',async()=>{
 chooseConsent(true);state.path='/disclosures/20261130000001';state.ready=true;
 const view=render(<AcquisitionTracker/>);
 await waitFor(()=>expect(views()).toHaveLength(1));
 state.ready=false;view.rerender(<AcquisitionTracker/>);
 state.ready=true;view.rerender(<AcquisitionTracker/>);
 expect(views()).toHaveLength(1);
 state.path='/disclosures/20261130000002';state.ready=false;view.rerender(<AcquisitionTracker/>);
 expect(views()).toHaveLength(1);
 state.ready=true;view.rerender(<AcquisitionTracker/>);
 await waitFor(()=>expect(views()).toHaveLength(2));
 expect(views().every(payload=>payload.page==='public_filing_detail')).toBe(true);
 expect(new Set(views().map(payload=>payload.id)).size).toBe(2);
 expect(JSON.stringify(views())).not.toMatch(/2026113000000[12]/);
});
