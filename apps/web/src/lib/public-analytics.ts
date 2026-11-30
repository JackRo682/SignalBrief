import {disclosureScreen} from '@/acquisition/disclosure-routes';
import {privacySignal,readConsent} from '@/acquisition/client';
// Only explicit public routes and fixed event names cross the Google boundary.
export const CONSENT_KEY='sb.public.analytics.v1';
export const INTERACTION_CONSENT_KEY='sb.public.interactions.v1';
export const INTERACTION_CONSENT_VERSION='2026-11-30.public-interactions';
export const PUBLIC_SCROLL_THRESHOLDS=[25,50,75,90] as const;
export type PublicLinkArea='header'|'footer'|'navigation'|'content';
export type PublicLinkKind='navigation'|'cta'|'section';
const SIGNUP_KEY='sb.public.signup.v1';
const PENDING_KEY='sb.public.signup-confirmed.v1';
const ORIGIN='https://signalbrief.online';
let consentRevision=0;
export const publicScreens:Record<string,string>={'/':'home','/sources':'sources','/customers':'customers','/disclaimer':'disclaimer','/features':'features','/about':'about','/pricing':'pricing','/privacy':'privacy','/terms':'terms','/signup':'signup','/login':'login'};
type AnalyticsWindow=Window & {dataLayer?:unknown[];gtag?:(...args:unknown[])=>void};
function browser(){return typeof window==='undefined'?null:window as AnalyticsWindow;}
export function measurementId(){const id=process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID??'';return /^G-[A-Z0-9]+$/.test(id)?id:null;}
export function consentChoice():string|null{try{return browser()?.localStorage.getItem(CONSENT_KEY)??null;}catch{return null;}}
function optedOut(){return !browser()||privacySignal();}
export function mayMeasure(){return !optedOut()&&consentChoice()==='granted'&&readConsent()?.choice==='yes';}
// Older Google grants cover pageviews/signup only. The expanded event scope
// remains off until the visitor accepts the updated optional disclosure.
export function hasPublicInteractionConsent(){
 try{return mayMeasure()&&browser()?.localStorage.getItem(INTERACTION_CONSENT_KEY)===INTERACTION_CONSENT_VERSION;}catch{return false;}
}
function store(key:string,value:string|null){try{if(value===null)browser()?.localStorage.removeItem(key);else browser()?.localStorage.setItem(key,value);}catch{/* Storage denial fails closed. */}}
export function setMeasurementConsent(granted:boolean){
 consentRevision++;
 store(INTERACTION_CONSENT_KEY,granted?INTERACTION_CONSENT_VERSION:null);
 store(CONSENT_KEY,granted?'granted':'denied');
 if(!granted){store(SIGNUP_KEY,null);store(PENDING_KEY,null);}
 browser()?.dispatchEvent(new Event('sb:google-consent'));
 const w=browser(),id=measurementId(),allowed=granted&&mayMeasure();if(w&&id){Reflect.set(w,'ga-disable-'+id,!allowed);
  w.gtag?.('consent','update',{analytics_storage:allowed?'granted':'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  if(!allowed)for(const cookie of document.cookie.split(';')){const name=cookie.split('=')[0].trim();if(name==='_ga'||name.startsWith('_ga_'))document.cookie=name+'=; Max-Age=0; Path=/; SameSite=Lax';}
 }
}
export function resumeMeasurement(){return Boolean(start());}
export function pauseMeasurement(){const w=browser(),id=measurementId();if(w&&id)Reflect.set(w,'ga-disable-'+id,true);}
function start(additionalConsent?:()=>boolean){
 const w=browser(),id=measurementId();if(!w||!id)return null;
 const grant=readConsent();
 if(!mayMeasure()||grant?.choice!=='yes'){pauseMeasurement();return null;}
 if(additionalConsent&&!additionalConsent())return null;
 Reflect.set(w,'ga-disable-'+id,false);
 if(!document.getElementById('sb-google-analytics')){
  w.dataLayer=w.dataLayer??[];
  // Google requires the native Arguments object, not a rest array.
  // valueOf() preserves that object for the vendor command-queue protocol.
  w.gtag=function(){w.dataLayer?.push(arguments.valueOf());};
  w.gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
  w.gtag('js',new Date());
  w.gtag('config',id,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,cookie_domain:'none',page_location:ORIGIN+'/',page_referrer:'',page_title:'SignalBrief'});
  const script=document.createElement('script');script.onload=()=>{script.dataset.ready='1';};script.id='sb-google-analytics';script.async=true;script.src='https://www.googletagmanager.com/gtag/js?id='+id;document.head.appendChild(script);
 }
 const tag=document.getElementById('sb-google-analytics') as HTMLScriptElement;
 // A withdrawal/regrant in another tab does not increment this tab's revision.
 // Bind queued events to the original grant; its identity stays in memory only.
 return (...args:unknown[])=>{const revision=consentRevision;const send=()=>{const current=readConsent();if(revision===consentRevision&&current?.choice==='yes'&&current.identity.visitor_id===grant.identity.visitor_id&&current.at===grant.at&&mayMeasure()&&(!additionalConsent||additionalConsent())&&Reflect.get(w,'ga-disable-'+id)!==true)w.gtag?.(...args);};if(tag.dataset.ready==='1')send();else tag.addEventListener('load',send,{once:true});};
}
export function safeReferrer(value:string){try{const u=new URL(value);return u.protocol==='https:'||u.protocol==='http:'?u.origin+'/':'';}catch{return '';}}
export function publicScreen(path:string){
 const disclosure=disclosureScreen(path);
 return disclosure?{screen:disclosure.page,path:disclosure.analyticsPath}:Object.hasOwn(publicScreens,path)?{screen:publicScreens[path],path}:null;
}
export function trackPublicPage(path:string,referrer:string){
 const route=publicScreen(path);if(!route){pauseMeasurement();return;}
 const screen=route.screen;
 start()?.('event','page_view',{page_location:ORIGIN+route.path,page_title:'SignalBrief · '+screen,page_referrer:safeReferrer(referrer)});
}
export function trackSignupClick(){start()?.('event','signup_click',{page_location:ORIGIN+'/signup',page_title:'SignalBrief · signup',page_referrer:''});}
function interactionParameters(path:string){
 const consent=readConsent(),screen=Object.hasOwn(publicScreens,path)?publicScreens[path]:null;
 if(!screen||consent?.choice!=='yes')return null;
 return {page_location:ORIGIN+path,page_title:'SignalBrief · '+screen,page_referrer:'',source_screen:screen,first_touch_source:consent.source};
}
export function trackPublicInteraction(path:string,destination:string,area:PublicLinkArea,kind:PublicLinkKind){
 if(!hasPublicInteractionConsent()||!Object.hasOwn(publicScreens,destination)||!(['header','footer','navigation','content'] as const).includes(area)||!(['navigation','cta','section'] as const).includes(kind))return;
 const parameters=interactionParameters(path);if(!parameters)return;
 // Preserve the existing signup-click series without emitting a second click
 // for the same action. No link text, query, fragment or arbitrary URL is sent.
 const event=destination==='/signup'?'signup_click':kind==='navigation'?'public_navigation':'public_cta_click';
 start(hasPublicInteractionConsent)?.('event',event,{...parameters,destination_screen:publicScreens[destination],link_area:area,link_kind:kind});
}
export function trackPublicScroll(path:string,threshold:typeof PUBLIC_SCROLL_THRESHOLDS[number]){
 if(!hasPublicInteractionConsent()||!PUBLIC_SCROLL_THRESHOLDS.includes(threshold))return;
 const parameters=interactionParameters(path);if(!parameters)return;
 start(hasPublicInteractionConsent)?.('event','scroll_depth',{...parameters,percent_scrolled:threshold});
}
export function markSignupAttempt(){if(mayMeasure())store(SIGNUP_KEY,String(Date.now()));}
export function isNewSignup(createdAt:string|undefined,attempt:number,now:number){
 const created=Date.parse(createdAt??'');return Number.isFinite(attempt)&&attempt>0&&Number.isFinite(created)&&attempt<=now&&now-attempt<=7*86400000&&created>=attempt-1000&&created<=now;
}
// Call only after Supabase has returned a verified session/user, never on a CTA.
export function recordVerifiedSignup(user:{created_at?:string}|null|undefined){
 if(!user||!mayMeasure())return;
 let attempt=0;try{attempt=Number(browser()?.localStorage.getItem(SIGNUP_KEY));}catch{return;}
 if(!isNewSignup(user.created_at,attempt,Date.now())){store(SIGNUP_KEY,null);return;}
 store(SIGNUP_KEY,null);store(PENDING_KEY,'1');
}
export function flushVerifiedSignup(pauseAfter=false){
 if(!mayMeasure())return false;let pending=false;try{pending=browser()?.localStorage.getItem(PENDING_KEY)==='1';}catch{return false;}
 if(!pending)return false;const send=start();if(!send)return false;
 store(PENDING_KEY,null);send('event','sign_up',{method:'supabase',page_location:ORIGIN+'/signup',page_title:'SignalBrief · signup',page_referrer:'',...(pauseAfter?{event_callback:()=>{if(!publicScreen(browser()?.location.pathname??''))pauseMeasurement();},event_timeout:1000}:{})});return true;
}

