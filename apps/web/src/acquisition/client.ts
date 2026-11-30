import {sources,trafficSource,type TrafficKind,type TrafficPage} from './contracts';
import {enqueueTraffic} from './queue';
export const CONSENT_KEY='sb.acquisition.v1';
const MAX_AGE=90*86400000;
let runtimeRevoked=false;
type Identity={visitor_id:string;secret:string};
// Retain a withdrawal in this document even when the browser refuses storage writes.
let pendingErasure:Identity|undefined;
export type Consent={choice:'yes';at:number;identity:Identity;source:typeof sources[number];surfaceVersion?:string;journeyVersion?:string}|{choice:'no';at:number;erase?:Identity};
function qaVisit(){
 if(typeof window==='undefined')return false;
 const requested=new URLSearchParams(window.location.search).get('sb_qa');
 try{
  if(requested==='1')sessionStorage.setItem('sb.analytics.qa','1');
  else if(requested==='0')sessionStorage.removeItem('sb.analytics.qa');
  return requested==='1'||sessionStorage.getItem('sb.analytics.qa')==='1';
 }catch{return requested==='1';}
}
const browserProtection=()=>qaVisit()||typeof navigator!=='undefined'&&(navigator.doNotTrack==='1'||(navigator as Navigator&{globalPrivacyControl?:boolean}).globalPrivacyControl===true);
export const privacySignal=()=>runtimeRevoked||browserProtection();
const validIdentity=(v:unknown):v is Identity=>!!v&&typeof v==='object'&&'visitor_id' in v&&'secret' in v&&typeof v.visitor_id==='string'&&typeof v.secret==='string'&&/^[a-f0-9-]{36}$/i.test(v.visitor_id)&&/^[a-f0-9]{64}$/.test(v.secret);
export function readConsent():Consent|null{
 try{const v=JSON.parse(localStorage.getItem(CONSENT_KEY)??'null');
  if(!v||!Number.isFinite(v.at)||v.at>Date.now()||Date.now()-v.at>=MAX_AGE)return null;
  if(v.choice==='yes'&&validIdentity(v.identity)&&(sources as readonly string[]).includes(v.source))return v;
  if(v.choice==='no'&&(!v.erase||validIdentity(v.erase)))return v;
 }catch{}return null;
}
function save(value:Consent){try{localStorage.setItem(CONSENT_KEY,JSON.stringify(value));window.dispatchEvent(new Event('sb:traffic-consent'));return true;}catch{return false;}}
export async function erasePending(){
 const value=readConsent(),identity=pendingErasure??(value?.choice==='no'?value.erase:undefined);if(!identity)return;
 pendingErasure=identity;
 try{const response=await fetch('/api/traffic',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'erase',...identity}),keepalive:true,signal:AbortSignal.timeout(4000)});
  if(response.ok){
   if(pendingErasure?.visitor_id===identity.visitor_id)pendingErasure=undefined;
   const current=readConsent();
   if(current?.choice==='no'&&current.erase?.visitor_id===identity.visitor_id)save({choice:'no',at:current.at});
   else if(runtimeRevoked&&current?.choice==='yes'&&current.identity.visitor_id===identity.visitor_id)save({choice:'no',at:Date.now()});
  }
 }catch{}
}
export const JOURNEY_CONSENT_VERSION='2026-11-27.prelogin' as const;
export const SURFACE_CONSENT_VERSION='2026-11-26' as const;
type Source=typeof sources[number];
let firstSource:Source|undefined;
export function rememberEntrySource(){
 if(typeof window!=='undefined'&&!privacySignal()&&!readConsent())firstSource??=trafficSource(location.href,document.referrer);
}
export function chooseConsent(allow:boolean):boolean{
 const before=readConsent();
 if(!allow){runtimeRevoked=true;clearTrafficDeliveries();firstSource=undefined;const identity=before?.choice==='yes'?before.identity:before?.erase??pendingErasure;pendingErasure=identity;const saved=save({choice:'no',at:Date.now(),...(identity?{erase:identity}:{})});void erasePending();return saved;}
 if(browserProtection())return false;
 const wasRevoked=runtimeRevoked;runtimeRevoked=false;
 if(before?.choice==='yes'&&!wasRevoked&&pendingErasure?.visitor_id!==before.identity.visitor_id){const saved=before.surfaceVersion===SURFACE_CONSENT_VERSION&&before.journeyVersion===JOURNEY_CONSENT_VERSION||save({...before,surfaceVersion:SURFACE_CONSENT_VERSION,journeyVersion:JOURNEY_CONSENT_VERSION});if(!saved)runtimeRevoked=wasRevoked;return saved;}
 const bytes=crypto.getRandomValues(new Uint8Array(32)),secret=Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('');
 const saved=save({choice:'yes',at:Date.now(),identity:{visitor_id:crypto.randomUUID(),secret},source:firstSource??trafficSource(location.href,document.referrer),surfaceVersion:SURFACE_CONSENT_VERSION,journeyVersion:JOURNEY_CONSENT_VERSION});if(!saved)runtimeRevoked=wasRevoked;return saved;
}
type DeliveryCallbacks={onDelivered?:()=>void;onDiscarded?:()=>void;requireRecorded?:boolean};
type Delivery={key:string;body:string;token?:string|null;eligible:()=>boolean;callbacks:DeliveryCallbacks;expires:number;attempts:number;retryAt:number;rateLimitedUntil?:number;pending:Promise<boolean>|null;controller?:AbortController};
// No persistent outbox: closing the document discards unacknowledged measurements.
// Replays retain the event ID, so a timeout after a committed insert cannot add a visit.
const deliveries=new Map<string,Delivery>();
const waitingAcquisitions=new Map<string,{expires:number;eligible:()=>boolean;callbacks:DeliveryCallbacks}>();
const DELIVERY_TTL=120_000, MAX_DELIVERIES=48, MAX_ATTEMPTS=4;
let retryTimer:ReturnType<typeof setTimeout>|undefined, listenersReady=false;
let accountToken:string|null|undefined, accountAdmin=false, accountRevision=0;
function discardDelivery(job:Delivery){
 if(deliveries.get(job.key)!==job)return;
 deliveries.delete(job.key);job.controller?.abort();job.callbacks.onDiscarded?.();
}
function clearTrafficDeliveries(){
 if(retryTimer!==undefined){clearTimeout(retryTimer);retryTimer=undefined;}
 for(const job of deliveries.values())discardDelivery(job);
 for(const [id,job] of waitingAcquisitions){waitingAcquisitions.delete(id);job.callbacks.onDiscarded?.();}
}
/** The root tracker publishes account transitions before effects enqueue events. */
export function syncTrafficAccount(token:string|null,admin:boolean){
 if(accountToken!==token||accountAdmin!==admin){accountToken=token;accountAdmin=admin;accountRevision++;clearTrafficDeliveries();}
}
function permittedDelivery(job:Delivery){return !runtimeRevoked&&!privacySignal()&&Date.now()<job.expires&&job.eligible();}
function scheduleDeliveryRetry(){
 if(retryTimer!==undefined){clearTimeout(retryTimer);retryTimer=undefined;}
 const now=Date.now();let next=Infinity;
 for(const job of deliveries.values()){
  if(!permittedDelivery(job)||!job.pending&&job.attempts>=MAX_ATTEMPTS){discardDelivery(job);continue;}
  if(!job.pending)next=Math.min(next,job.retryAt,job.expires);
 }
 for(const [id,job] of waitingAcquisitions){
  if(now>=job.expires||!job.eligible()){waitingAcquisitions.delete(id);job.callbacks.onDiscarded?.();}
  else next=Math.min(next,job.expires);
 }
 if(Number.isFinite(next))retryTimer=setTimeout(()=>{retryTimer=undefined;flushTrafficDeliveries();},Math.max(250,next-now));
}
function flushTrafficDeliveries(force=false){
 for(const job of deliveries.values()){
  if(!permittedDelivery(job)){discardDelivery(job);continue;}
  if(!job.pending&&(force||job.retryAt<=Date.now()))void attemptDelivery(job);
 }
 scheduleDeliveryRetry();
}
function setupDeliveryListeners(){
 if(listenersReady||typeof window==='undefined')return;listenersReady=true;
 const resume=()=>flushTrafficDeliveries(true);
 for(const event of ['online','pageshow','focus','pagehide'])window.addEventListener(event,resume);
 document.addEventListener('visibilitychange',resume);
 // Consent/account guards are rechecked before every replay, including hidden-page flushes.
 for(const event of ['storage','sb:traffic-consent','sb:product-consent'])window.addEventListener(event,()=>flushTrafficDeliveries());
}
function attemptDelivery(job:Delivery,rounds=1):Promise<boolean>{
 if(job.pending)return job.pending;
 if(!permittedDelivery(job)||job.attempts>=MAX_ATTEMPTS){discardDelivery(job);return Promise.resolve(false);}
 if(job.rateLimitedUntil&&Date.now()<job.rateLimitedUntil)return Promise.resolve(false);
 if(navigator.onLine===false){job.retryAt=Date.now()+5000;scheduleDeliveryRetry();return Promise.resolve(false);}
 const request=(async()=>{
  for(let round=0;round<rounds&&job.attempts<MAX_ATTEMPTS;round++){
   if(!permittedDelivery(job)||deliveries.get(job.key)!==job){discardDelivery(job);return false;}
   job.attempts++;job.controller=new AbortController();
   const timeout=setTimeout(()=>job.controller?.abort(),10_000);
   try{
    const response=await fetch('/api/traffic',{method:'POST',headers:{'Content-Type':'application/json',...(job.token?{Authorization:`Bearer ${job.token}`}:{})},body:job.body,keepalive:true,signal:job.controller.signal});
    if(!permittedDelivery(job)||deliveries.get(job.key)!==job){discardDelivery(job);return false;}
    if(response.ok){
     const recorded=job.callbacks.requireRecorded?(await response.json())?.recorded===true:true;
     if(!permittedDelivery(job)||deliveries.get(job.key)!==job){discardDelivery(job);return false;}
     deliveries.delete(job.key);job.callbacks.onDelivered?.();return recorded;
    }
    if(response.status<500&&response.status!==429){discardDelivery(job);return false;}
    if(response.status===429){job.retryAt=Date.now()+Math.min(60_000,Math.max(5000,Number(response.headers.get('retry-after'))*1000||5000));job.rateLimitedUntil=job.retryAt;return false;}
   }catch{/* An aborted response may follow a committed insert. Retry the same ID. */}
   finally{clearTimeout(timeout);}
   if(round+1<rounds)await new Promise(resolve=>setTimeout(resolve,250));
  }
  job.retryAt=Date.now()+(job.attempts<3?1000:5000);return false;
 })();
 job.pending=request;
 void request.finally(()=>{job.pending=null;job.controller=undefined;scheduleDeliveryRetry();});
 return request;
}
/** Bounded, memory-only retries for already-consented, fixed-schema events. */
export function deliverTraffic(payload:{id:string;visitor_id:string;active_ms?:number}&Record<string,unknown>,eligible:()=>boolean,token?:string|null,callbacks:DeliveryCallbacks={}):Promise<boolean>{
 const revision=accountRevision,visitor=payload.visitor_id;
 const permitted=()=>{const consent=readConsent();return accountRevision===revision&&!accountAdmin&&consent?.choice==='yes'&&consent.identity.visitor_id===visitor&&eligible();};
 if(runtimeRevoked||privacySignal()||!permitted()){callbacks.onDiscarded?.();return Promise.resolve(false);}
 setupDeliveryListeners();
 const key=payload.id+(payload.active_ms===undefined?'':':'+payload.active_ms);
 const existing=deliveries.get(key);if(existing)return attemptDelivery(existing);
 for(const job of deliveries.values())if(!permittedDelivery(job))discardDelivery(job);
 if(deliveries.size+waitingAcquisitions.size>=MAX_DELIVERIES){callbacks.onDiscarded?.();return Promise.resolve(false);}
 const job:Delivery={key,body:JSON.stringify(payload),token,eligible:permitted,callbacks,expires:Date.now()+DELIVERY_TTL,attempts:0,retryAt:Date.now(),pending:null};
 deliveries.set(key,job);return attemptDelivery(job,2);
}
/** Admission is bounded before waiting for the shared landing/product order. */
export function enqueueTrafficDelivery(event:{id:string;visitor_id:string}&Record<string,unknown>,permitted:()=>boolean,token?:string|null,callbacks:DeliveryCallbacks={}):Promise<boolean>{
 const revision=accountRevision;
 const eligible=()=>{const grant=readConsent();return !privacySignal()&&!accountAdmin&&accountRevision===revision&&grant?.choice==='yes'&&grant.identity.visitor_id===event.visitor_id&&permitted();};
 if(!eligible()){callbacks.onDiscarded?.();return Promise.resolve(false);}
 if(deliveries.size+waitingAcquisitions.size>=MAX_DELIVERIES){callbacks.onDiscarded?.();return Promise.resolve(false);}
 const expires=Date.now()+DELIVERY_TTL;
 waitingAcquisitions.set(event.id,{expires,eligible,callbacks});scheduleDeliveryRetry();
 return enqueueTraffic(async()=>{
  const admitted=waitingAcquisitions.delete(event.id);
  if(!admitted)return false;
  if(Date.now()>=expires||!eligible()){callbacks.onDiscarded?.();return false;}
  return deliverTraffic(event,()=>Date.now()<expires&&eligible(),token,callbacks);
 });
}
export function recordAcquisition(kind:TrafficKind,page:TrafficPage,token?:string|null,callbacks:DeliveryCallbacks={}):Promise<boolean>{
 const initial=readConsent();if(runtimeRevoked||initial?.choice!=='yes'||privacySignal()){callbacks.onDiscarded?.();return Promise.resolve(false);}
 const event={action:'record',...initial.identity,id:crypto.randomUUID(),kind,page,source:initial.source};
 const delivery=enqueueTrafficDelivery(event,()=>true,token,callbacks);
 // OAuth must remain usable when analytics is slow; its keepalive request continues.
 if(kind!=='signup_start')return delivery;
 return new Promise(resolve=>{const timer=setTimeout(()=>resolve(false),2500);void delivery.then(ok=>{clearTimeout(timer);resolve(ok);});});
}
