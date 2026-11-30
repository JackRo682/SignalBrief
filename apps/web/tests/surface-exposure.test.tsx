import {act, cleanup, renderHook} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {chooseConsent, readConsent} from '../src/acquisition/client';
import {useSurfaceTracking} from '../src/acquisition/surface-tracker';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();});
it('sends cumulative time for a quick exit while the opening checkpoint is unacknowledged',async()=>{
  let now=10;
  vi.spyOn(performance,'now').mockImplementation(()=>now);
  vi.spyOn(document,'hasFocus').mockReturnValue(true);
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
  let resolveOpen!:(value:Response)=>void;
  const opening=new Promise<Response>(resolve=>{resolveOpen=resolve;});
  const transport=vi.fn<typeof fetch>().mockReturnValueOnce(opening)
    .mockResolvedValue(new Response(JSON.stringify({ok:true,recorded:true})));
  vi.stubGlobal('fetch',transport);
  chooseConsent(true);
  const consent=readConsent();
  const view=renderHook(()=>useSurfaceTracking('/',consent,null,false,false,null));
  expect(transport).toHaveBeenCalledTimes(1);
  now=2010;
  view.unmount();
  expect(transport).toHaveBeenCalledTimes(2);
  const [start,end]=transport.mock.calls.map(([,init])=>JSON.parse(String(init?.body)));
  expect(start.active_ms).toBe(0);
  expect(end).toMatchObject({id:start.id,surface:'home',active_ms:2000});
  resolveOpen(new Response(JSON.stringify({ok:true,recorded:true})));
  await opening;
  expect(transport).toHaveBeenCalledTimes(2);
});

it('records a visible unfocused exposure at zero without inventing active time',async()=>{
 let now=0,focused=false;
 vi.spyOn(performance,'now').mockImplementation(()=>now);
 vi.spyOn(document,'hasFocus').mockImplementation(()=>focused);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 const transport=vi.fn<typeof fetch>().mockImplementation(async()=>new Response('{}'));vi.stubGlobal('fetch',transport);
 chooseConsent(true);const view=renderHook(()=>useSurfaceTracking('/',readConsent(),null,false,false,null));
 await Promise.resolve();await Promise.resolve();
 expect(transport).toHaveBeenCalledTimes(1);
 now=5000;focused=true;window.dispatchEvent(new Event('focus'));
 now=6500;window.dispatchEvent(new Event('pagehide'));
 const sent=transport.mock.calls.map(([,init])=>JSON.parse(String(init?.body)));
 expect(sent[0].active_ms).toBe(0);expect(sent.at(-1).active_ms).toBe(1500);
 expect(new Set(sent.map(event=>event.id)).size).toBe(1);view.unmount();
});

it('saves an early five-second checkpoint before the normal fifteen-second cadence',async()=>{
 vi.useFakeTimers();let now=0;
 vi.spyOn(performance,'now').mockImplementation(()=>now);
 vi.spyOn(document,'hasFocus').mockReturnValue(true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 const transport=vi.fn<typeof fetch>().mockImplementation(async()=>new Response('{}'));vi.stubGlobal('fetch',transport);
 chooseConsent(true);const view=renderHook(()=>useSurfaceTracking('/',readConsent(),null,false,false,null));
 await vi.advanceTimersByTimeAsync(0);
 now=5000;await vi.advanceTimersByTimeAsync(5000);
 const sent=transport.mock.calls.map(([,init])=>JSON.parse(String(init?.body)));
 expect(sent.map(event=>event.active_ms)).toEqual([0,5000]);
 expect(sent[1].id).toBe(sent[0].id);
 view.unmount();chooseConsent(false);vi.clearAllTimers();vi.useRealTimers();
});

it('measures successful disclosure content and resumes the same exposure after it is hidden',async()=>{
 let now=0;
 vi.spyOn(performance,'now').mockImplementation(()=>now);
 vi.spyOn(document,'hasFocus').mockReturnValue(true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 const transport=vi.fn<typeof fetch>().mockImplementation(async()=>new Response('{}'));vi.stubGlobal('fetch',transport);
 chooseConsent(true);
 const view=renderHook(({ready})=>useSurfaceTracking('/disclosures/20261130000001',readConsent(),null,false,false,null,ready),{initialProps:{ready:false}});
 expect(transport).not.toHaveBeenCalled();
 view.rerender({ready:true});await act(async()=>{await Promise.resolve();});
 now=1000;view.rerender({ready:false});
 now=2000;view.rerender({ready:true});
 now=3000;view.unmount();
 const payloads=transport.mock.calls.map(([,init])=>JSON.parse(String(init?.body)));
 expect(payloads.length).toBeGreaterThan(1);
 expect(payloads.every(event=>event.surface==='public_filing_detail')).toBe(true);
 expect(new Set(payloads.map(event=>event.id)).size).toBe(1);
 expect(payloads.at(-1).active_ms).toBe(2000);
 expect(JSON.stringify(payloads)).not.toContain('20261130000001');
});
