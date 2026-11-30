import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {chooseConsent,deliverTraffic,readConsent,recordAcquisition,syncTrafficAccount} from '../src/acquisition/client';

beforeEach(()=>{
 vi.useFakeTimers();localStorage.clear();sessionStorage.clear();
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}')));
 vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
 syncTrafficAccount(null,false);chooseConsent(true);
});
afterEach(()=>{
 chooseConsent(false);vi.clearAllTimers();vi.useRealTimers();
 vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();sessionStorage.clear();
});
const records=()=>vi.mocked(fetch).mock.calls.map(([,init])=>JSON.parse(String(init?.body))).filter(body=>body.action==='record');

it('replays an unacknowledged arrival on reconnect with its original ID and only then acknowledges it',async()=>{
 vi.mocked(fetch).mockResolvedValue(new Response(null,{status:503}));
 const onDelivered=vi.fn(),onDiscarded=vi.fn();
 const first=recordAcquisition('page_view','home',null,{onDelivered,onDiscarded});
 await vi.advanceTimersByTimeAsync(300);
 expect(await first).toBe(false);expect(onDelivered).not.toHaveBeenCalled();
 expect(records()).toHaveLength(2);
 vi.mocked(fetch).mockResolvedValue(new Response('{}'));
 window.dispatchEvent(new Event('online'));await vi.advanceTimersByTimeAsync(0);
 expect(records()).toHaveLength(3);
 expect(new Set(records().map(record=>record.id)).size).toBe(1);
 expect(onDelivered).toHaveBeenCalledTimes(1);expect(onDiscarded).not.toHaveBeenCalled();
 window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('pagehide'));
 await vi.advanceTimersByTimeAsync(5000);expect(records()).toHaveLength(3);
});

it('cancels queued retries immediately when withdrawal cannot be written to storage',async()=>{
 vi.mocked(fetch).mockRejectedValue(new Error('offline'));
 const pending=recordAcquisition('page_view','home');
 await vi.advanceTimersByTimeAsync(300);await pending;
 const writes=vi.spyOn(Storage.prototype,'setItem').mockImplementation(()=>{throw new Error('denied');});
 expect(chooseConsent(false)).toBe(false);
 const count=records().length;
 window.dispatchEvent(new Event('online'));await vi.advanceTimersByTimeAsync(10_000);
 expect(await recordAcquisition('page_view','features')).toBe(false);
 expect(records()).toHaveLength(count);writes.mockRestore();
});

it('drops delayed work across logout even if the same token later returns',async()=>{
 syncTrafficAccount('old-token',false);
 vi.mocked(fetch).mockResolvedValue(new Response(null,{status:503}));
 const onDiscarded=vi.fn();
 const pending=recordAcquisition('page_view','home','old-token',{onDiscarded});
 await vi.advanceTimersByTimeAsync(300);await pending;
 syncTrafficAccount(null,false);syncTrafficAccount('old-token',false);
 vi.mocked(fetch).mockResolvedValue(new Response('{}'));
 window.dispatchEvent(new Event('online'));await vi.advanceTimersByTimeAsync(5000);
 expect(records()).toHaveLength(2);expect(onDiscarded).toHaveBeenCalledTimes(1);
});

it('lets an eight-second collector request finish without blocking OAuth beyond 2.5 seconds',async()=>{
 let complete!:(response:Response)=>void;
 vi.mocked(fetch).mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));
 const onDelivered=vi.fn();
 const attempt=recordAcquisition('signup_start','signup',null,{onDelivered});
 await vi.advanceTimersByTimeAsync(2500);
 expect(await attempt).toBe(false);expect(onDelivered).not.toHaveBeenCalled();
 const signal=vi.mocked(fetch).mock.calls[0][1]?.signal;
 expect(signal?.aborted).toBe(false);
 await vi.advanceTimersByTimeAsync(5500);expect(signal?.aborted).toBe(false);
 complete(new Response('{}'));await vi.advanceTimersByTimeAsync(0);
 expect(onDelivered).toHaveBeenCalledTimes(1);expect(records()).toHaveLength(1);
});

it('bounds offline retention and discards it after two minutes',async()=>{
 vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
 const onDiscarded=vi.fn();
 expect(await recordAcquisition('page_view','home',null,{onDiscarded})).toBe(false);
 await vi.advanceTimersByTimeAsync(120_001);
 expect(onDiscarded).toHaveBeenCalledTimes(1);
 vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
 window.dispatchEvent(new Event('online'));await vi.advanceTimersByTimeAsync(0);
 expect(records()).toEqual([]);
});

it('caps memory at 48 unacknowledged events and never persists their payloads',async()=>{
 vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
 const consent=readConsent();if(consent?.choice!=='yes')throw new Error('grant missing');
 const onDiscarded=vi.fn();
 for(let index=0;index<49;index++)await deliverTraffic({action:'record',...consent.identity,id:crypto.randomUUID(),kind:'page_view',page:'home',source:'direct'},()=>true,null,{onDiscarded});
 expect(onDiscarded).toHaveBeenCalledTimes(1);expect(records()).toEqual([]);
 expect(localStorage.length).toBe(1);expect(sessionStorage.length).toBe(0);
});

it('honors a rate-limit cooldown even when foreground and reconnect events repeat',async()=>{
 vi.mocked(fetch).mockResolvedValueOnce(new Response(null,{status:429,headers:{'Retry-After':'10'}}));
 expect(await recordAcquisition('page_view','home')).toBe(false);
 for(const event of ['online','focus','pagehide'])window.dispatchEvent(new Event(event));
 await vi.advanceTimersByTimeAsync(9999);expect(records()).toHaveLength(1);
 await vi.advanceTimersByTimeAsync(1);expect(records()).toHaveLength(2);
 expect(records()[1].id).toBe(records()[0].id);
});

it('also bounds events waiting behind a slow ordered acquisition request',async()=>{
 let complete!:(response:Response)=>void;
 vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));
 const pending=Array.from({length:50},()=>recordAcquisition('page_view','home'));
 await vi.advanceTimersByTimeAsync(0);expect(records()).toHaveLength(1);
 complete(new Response('{}'));await vi.advanceTimersByTimeAsync(0);
 const result=await Promise.all(pending);
 expect(result.filter(Boolean)).toHaveLength(48);
 expect(result.filter(value=>!value)).toHaveLength(2);expect(records()).toHaveLength(48);
});

it('expires an acquisition while it is still waiting for an earlier transport',async()=>{
 let complete!:(response:Response)=>void;
 vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;}));
 const first=recordAcquisition('page_view','home');
 const onDiscarded=vi.fn();const next=recordAcquisition('page_view','features',null,{onDiscarded});
 await vi.advanceTimersByTimeAsync(120_001);
 expect(onDiscarded).toHaveBeenCalledTimes(1);
 complete(new Response('{}'));await vi.advanceTimersByTimeAsync(0);
 expect(await first).toBe(false);expect(await next).toBe(false);expect(records()).toHaveLength(1);
});
