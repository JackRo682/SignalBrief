import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import PublicAnalytics from '../src/components/public-analytics';
import {chooseConsent,CONSENT_KEY as TRAFFIC_CONSENT_KEY,readConsent} from '../src/acquisition/client';
import {CONSENT_KEY,hasPublicInteractionConsent,INTERACTION_CONSENT_KEY,INTERACTION_CONSENT_VERSION,setMeasurementConsent,trackPublicInteraction,trackPublicScroll,type PublicLinkArea} from '../src/lib/public-analytics';

const route=vi.hoisted(()=>({path:'/'}));
vi.mock('next/navigation',()=>({usePathname:()=>route.path}));
type GAWindow=Window & {dataLayer?:unknown[];gtag?:(...args:unknown[])=>void};
const w=window as GAWindow;
const commands=()=>Array.from(w.dataLayer??[],value=>Array.from(value as ArrayLike<unknown>));
const events=()=>commands().filter(value=>value[0]==='event');
const interactions=()=>events().filter(value=>value[1]!=='page_view');
function loadGoogle(){act(()=>document.getElementById('sb-google-analytics')!.dispatchEvent(new Event('load')));}
function scrollTo(y:number){Object.defineProperty(window,'scrollY',{configurable:true,value:y});fireEvent.scroll(window);}
function Links(){return <><PublicAnalytics/><header><a href="/features?code=PRIVATE_QUERY" onClick={event=>event.preventDefault()}>Features</a><a href="/signup?next=/questions/PRIVATE_ACCOUNT" onClick={event=>event.preventDefault()}>Signup</a></header><main>
 <a href="/login" onClick={event=>event.preventDefault()}>Login</a>
 <a href="/pricing" className="public-info-button" onClick={event=>event.preventDefault()}>Pricing CTA</a>
 <a href="#PRIVATE_FRAGMENT" className="public-info-button" onClick={event=>event.preventDefault()}>Section CTA</a>
 <a href="https://other.example/features?PRIVATE_EXTERNAL" onClick={event=>event.preventDefault()}>External</a>
 <a href="/questions/PRIVATE_QUESTION" onClick={event=>event.preventDefault()}>Private route</a>
 <a href="mailto:PRIVATE_EMAIL@example.test" onClick={event=>event.preventDefault()}>Email</a>
 <a href="/features" download onClick={event=>event.preventDefault()}>Download</a>
 </main></>;}

beforeEach(()=>{
 vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','G-TEST123');
 localStorage.clear();sessionStorage.clear();
 window.history.replaceState({},'','/');route.path='/';
 document.getElementById('sb-google-analytics')?.remove();delete w.gtag;delete w.dataLayer;
 chooseConsent(true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 vi.spyOn(document.documentElement,'scrollHeight','get').mockReturnValue(2000);
 vi.spyOn(document.body,'scrollHeight','get').mockReturnValue(2000);
 vi.stubGlobal('innerHeight',1000);Object.defineProperty(window,'scrollY',{configurable:true,value:0});
});
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('explicitly renewed public Google interaction scope',()=>{
 it('keeps the old page/signup scope until the updated optional choice is accepted',()=>{
  localStorage.setItem(CONSENT_KEY,'granted');
  expect(hasPublicInteractionConsent()).toBe(false);
  render(<Links/>);loadGoogle();
  fireEvent.click(screen.getByText('Features'));scrollTo(900);
  expect(interactions()).toEqual([]);
  fireEvent.click(screen.getByText('Signup'));
  expect(interactions().map(value=>value[1])).toEqual(['signup_click']);
  expect(interactions()[0][2]).toEqual({page_location:'https://signalbrief.online/signup',page_title:'SignalBrief · signup',page_referrer:''});
  act(()=>setMeasurementConsent(true));
  expect(localStorage.getItem(INTERACTION_CONSENT_KEY)).toBe(INTERACTION_CONSENT_VERSION);
  expect(hasPublicInteractionConsent()).toBe(true);
  fireEvent.click(screen.getByText('Features'));
  expect(interactions().map(value=>value[1])).toEqual(['signup_click','public_navigation']);
  expect(events().filter(value=>value[1]==='page_view')).toHaveLength(1);
 });

 it('emits one bounded event per allowed link without text, queries, private paths or external URLs',()=>{
  setMeasurementConsent(true);render(<Links/>);loadGoogle();
  for(const label of ['Features','External','Private route','Email','Download'])fireEvent.click(screen.getByText(label));
  expect(interactions()).toHaveLength(1);
  expect(interactions()[0]).toEqual(['event','public_navigation',{
   page_location:'https://signalbrief.online/',page_title:'SignalBrief · home',page_referrer:'',source_screen:'home',first_touch_source:'direct',
   destination_screen:'features',link_area:'header',link_kind:'navigation',
  }]);
  expect(JSON.stringify(commands())).not.toMatch(/PRIVATE|other\.example|mailto:|utm_/);
 });

 it('keeps signup as one legacy event and identifies other CTA/section actions without fragment values',()=>{
  setMeasurementConsent(true);render(<Links/>);loadGoogle();
  for(const label of ['Signup','Login','Pricing CTA','Section CTA'])fireEvent.click(screen.getByText(label));
  expect(interactions().map(value=>value[1])).toEqual(['signup_click','public_cta_click','public_cta_click','public_cta_click']);
  expect(interactions().map(value=>(value[2] as Record<string,string>).destination_screen)).toEqual(['signup','login','pricing','home']);
  expect(interactions()[3][2]).toMatchObject({link_kind:'section',link_area:'content'});
  expect(JSON.stringify(interactions())).not.toMatch(/PRIVATE|next=|#/);
 });

 it('includes only the existing allowlisted first-touch source, not raw campaign text',()=>{
  localStorage.clear();window.history.replaceState({},'','/?utm_source=kakao&utm_campaign=PRIVATE_EMAIL@example.test');
  chooseConsent(true);setMeasurementConsent(true);render(<Links/>);loadGoogle();
  fireEvent.click(screen.getByText('Features'));
  expect(interactions()[0][2]).toMatchObject({first_touch_source:'kakao'});
  expect(JSON.stringify(commands())).not.toMatch(/PRIVATE|utm_|campaign/);
 });

 it.each(['dnt','gpc','qa'] as const)('loads nothing and emits no expanded events when %s is active',signal=>{
  setMeasurementConsent(true);
  if(signal==='qa')sessionStorage.setItem('sb.analytics.qa','1');
  else vi.stubGlobal('navigator',{doNotTrack:signal==='dnt'?'1':undefined,globalPrivacyControl:signal==='gpc'});
  render(<Links/>);fireEvent.click(screen.getByText('Features'));scrollTo(900);
  expect(hasPublicInteractionConsent()).toBe(false);
  expect(document.getElementById('sb-google-analytics')).toBeNull();
  expect(commands()).toEqual([]);
 });

 it('keeps an already loaded Google tag disabled when a new choice is blocked by a privacy signal',()=>{
  setMeasurementConsent(true);render(<Links/>);loadGoogle();
  sessionStorage.setItem('sb.analytics.qa','1');
  act(()=>setMeasurementConsent(true));
  expect(Reflect.get(w,'ga-disable-G-TEST123')).toBe(true);
  const updates=commands().filter(value=>value[0]==='consent'&&value[1]==='update');
  expect(updates.at(-1)?.[2]).toMatchObject({analytics_storage:'denied'});
  fireEvent.click(screen.getByText('Features'));scrollTo(900);
  expect(interactions()).toEqual([]);
 });

 it('rejects non-allowlisted paths, parameter categories and scroll thresholds',()=>{
  setMeasurementConsent(true);
  trackPublicInteraction('/ops','/features','content','cta');
  trackPublicInteraction('/','/questions/PRIVATE','content','cta');
  trackPublicInteraction('/','/features','PRIVATE' as PublicLinkArea,'cta');
  trackPublicScroll('/',99 as 25);trackPublicScroll('/companies/PRIVATE',25);
  expect(commands()).toEqual([]);
 });

 it('clears expanded permission on refusal and drops previously queued interaction events',()=>{
  setMeasurementConsent(true);render(<Links/>);
  fireEvent.click(screen.getByText('Features'));
  act(()=>{setMeasurementConsent(false);setMeasurementConsent(true);});
  loadGoogle();
  expect(interactions()).toEqual([]);
  act(()=>setMeasurementConsent(false));
  expect(localStorage.getItem(INTERACTION_CONSENT_KEY)).toBeNull();
  fireEvent.click(screen.getByText('Features'));scrollTo(900);
  expect(interactions()).toEqual([]);
 });

 it('rechecks the expanded scope when a queued Google script finally loads',()=>{
  setMeasurementConsent(true);render(<Links/>);fireEvent.click(screen.getByText('Features'));
  localStorage.removeItem(INTERACTION_CONSENT_KEY);loadGoogle();
  expect(interactions()).toEqual([]);
  expect(events().filter(value=>value[1]==='page_view')).toHaveLength(1);
 });

 it('drops an old grant’s queued events after another tab withdraws and grants again',()=>{
  setMeasurementConsent(true);render(<Links/>);fireEvent.click(screen.getByText('Features'));
  const previous=readConsent();if(previous?.choice!=='yes')throw new Error('grant missing');
  // Another tab updates shared storage, without invoking this tab’s setter or
  // incrementing its local consentRevision before the delayed script loads.
  act(()=>{
   localStorage.setItem(TRAFFIC_CONSENT_KEY,JSON.stringify({choice:'no',at:Date.now()}));
   localStorage.setItem(CONSENT_KEY,'denied');localStorage.removeItem(INTERACTION_CONSENT_KEY);
   window.dispatchEvent(new StorageEvent('storage',{key:TRAFFIC_CONSENT_KEY}));
  });
  act(()=>{
   localStorage.setItem(TRAFFIC_CONSENT_KEY,JSON.stringify({...previous,at:Date.now(),identity:{visitor_id:crypto.randomUUID(),secret:'b'.repeat(64)}}));
   localStorage.setItem(CONSENT_KEY,'granted');localStorage.setItem(INTERACTION_CONSENT_KEY,INTERACTION_CONSENT_VERSION);
   window.dispatchEvent(new StorageEvent('storage',{key:TRAFFIC_CONSENT_KEY}));
  });
  fireEvent.click(screen.getByText('Login'));loadGoogle();
  expect(interactions().map(value=>value[1])).toEqual(['public_cta_click']);
  expect(events().filter(value=>value[1]==='page_view')).toHaveLength(1);
 });
});

describe('consented scroll depth',()=>{
 it('records 25/50/75/90 once per page view only after actual downward scrolling',()=>{
  setMeasurementConsent(true);const view=render(<Links/>);loadGoogle();
  fireEvent.scroll(window);fireEvent.resize(window);
  expect(interactions()).toEqual([]);
  scrollTo(249);expect(interactions()).toEqual([]);
  scrollTo(250);scrollTo(510);scrollTo(900);scrollTo(900);scrollTo(300);scrollTo(950);
  expect(interactions().map(value=>[value[1],(value[2] as Record<string,number>).percent_scrolled])).toEqual([
   ['scroll_depth',25],['scroll_depth',50],['scroll_depth',75],['scroll_depth',90],
  ]);
  act(()=>window.dispatchEvent(new Event('sb:google-consent')));scrollTo(1000);
  expect(interactions()).toHaveLength(4);
  window.history.replaceState({},'','/pricing');route.path='/pricing';scrollTo(0);view.rerender(<Links/>);scrollTo(250);
  expect(interactions()).toHaveLength(5);
  expect(interactions()[4][2]).toMatchObject({source_screen:'pricing',percent_scrolled:25});
 });

 it('does not collect scroll milestones on hidden or non-scrollable pages',()=>{
  setMeasurementConsent(true);render(<Links/>);loadGoogle();
  vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');scrollTo(900);
  expect(interactions()).toEqual([]);
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
  vi.spyOn(document.documentElement,'scrollHeight','get').mockReturnValue(500);
  vi.spyOn(document.body,'scrollHeight','get').mockReturnValue(500);scrollTo(1000);
  expect(interactions()).toEqual([]);
 });

 it('removes interaction listeners on private routes and unmount',()=>{
  setMeasurementConsent(true);const view=render(<Links/>);loadGoogle();
  window.history.replaceState({},'','/questions/PRIVATE');route.path='/questions/PRIVATE';view.rerender(<Links/>);
  fireEvent.click(screen.getByText('Features'));scrollTo(900);
  expect(interactions()).toEqual([]);
  view.unmount();scrollTo(1000);
  expect(interactions()).toEqual([]);
 });

 it('starts a fresh scroll observation when returning from a private route',()=>{
  setMeasurementConsent(true);const view=render(<Links/>);loadGoogle();scrollTo(250);
  window.history.replaceState({},'','/ops');route.path='/ops';view.rerender(<Links/>);
  window.history.replaceState({},'','/');route.path='/';scrollTo(0);view.rerender(<Links/>);scrollTo(250);
  expect(interactions().map(value=>[value[1],(value[2] as Record<string,number>).percent_scrolled])).toEqual([
   ['scroll_depth',25],['scroll_depth',25],
  ]);
  expect(events().filter(value=>value[1]==='page_view')).toHaveLength(2);
 });
});
