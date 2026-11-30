'use client';
import {useEffect,useReducer,useRef} from 'react';
import {usePathname} from 'next/navigation';
import {useDisclosureViewReady} from '@/acquisition/disclosure-visible';
import {readConsent} from '@/acquisition/client';
import {consentChoice,flushVerifiedSignup,hasPublicInteractionConsent,measurementId,pauseMeasurement,PUBLIC_SCROLL_THRESHOLDS,publicScreen,publicScreens,resumeMeasurement,trackPublicInteraction,trackPublicPage,trackPublicScroll,trackSignupClick,type PublicLinkArea,type PublicLinkKind} from '@/lib/public-analytics';
export default function PublicAnalytics(){
 const path=usePathname(),[revision,refresh]=useReducer((v:number)=>v+1,0),lastView=useRef('');
 const disclosureReady=useDisclosureViewReady(path);
 const scrollView=useRef({key:'',lastY:0,seen:new Set<number>()});
 useEffect(()=>{const sync=()=>refresh();for(const event of ['storage','sb:traffic-consent','sb:google-consent'])window.addEventListener(event,sync);return()=>{for(const event of ['storage','sb:traffic-consent','sb:google-consent'])window.removeEventListener(event,sync);};},[]);
 useEffect(()=>{
  if(!measurementId())return;
  const consent=readConsent(),isPublic=Boolean(publicScreen(path));
  if(consent?.choice!=='yes'||consentChoice()!=='granted'){lastView.current='';scrollView.current={key:'',lastY:0,seen:new Set()};pauseMeasurement();return;}
  const signupSent=flushVerifiedSignup(!isPublic);
  if(!isPublic){lastView.current='';scrollView.current={key:'',lastY:0,seen:new Set()};if(!signupSent)pauseMeasurement();return;}
  if(!disclosureReady){pauseMeasurement();return;}
  if(!resumeMeasurement())return;
  const key=path+'/'+consent.at;
  if(lastView.current!==key){lastView.current=key;trackPublicPage(path,document.referrer);}
  if(scrollView.current.key!==key)scrollView.current={key,lastY:window.scrollY,seen:new Set()};
  else scrollView.current.lastY=window.scrollY;
  const click=(event:MouseEvent)=>{
   const target=event.target;if(event.button!==0||!(target instanceof Element))return;
   const anchor=target.closest('a');if(!anchor||anchor.hasAttribute('download'))return;
   try{
    const url=new URL(anchor.href,location.href);
    if(url.origin!==location.origin||url.username||url.password||!Object.hasOwn(publicScreens,url.pathname))return;
    if(!hasPublicInteractionConsent()){if(url.pathname==='/signup')trackSignupClick();return;}
    const area:PublicLinkArea=anchor.closest('header')?'header':anchor.closest('footer')?'footer':anchor.closest('nav')?'navigation':'content';
    const kind:PublicLinkKind=url.pathname===path&&url.hash?'section':url.pathname==='/signup'||url.pathname==='/login'||anchor.matches('.public-info-button,.public-info-card-link,.d-card-link')?'cta':'navigation';
    trackPublicInteraction(path,url.pathname,area,kind);
   }catch{/* Invalid links are not events. */}
  };
  const scroll=()=>{
   const current=Math.max(0,window.scrollY),previous=scrollView.current.lastY;
   scrollView.current.lastY=current;
   if(document.visibilityState!=='visible'||current<=previous||!hasPublicInteractionConsent())return;
   const distance=Math.max(document.documentElement.scrollHeight,document.body?.scrollHeight??0)-window.innerHeight;
   if(distance<=0)return;
   const percentage=Math.min(100,100*current/distance);
   for(const threshold of PUBLIC_SCROLL_THRESHOLDS)if(percentage>=threshold&&!scrollView.current.seen.has(threshold)){
    scrollView.current.seen.add(threshold);trackPublicScroll(path,threshold);
   }
  };
  document.addEventListener('click',click);
  window.addEventListener('scroll',scroll,{passive:true});
  return()=>{document.removeEventListener('click',click);window.removeEventListener('scroll',scroll);pauseMeasurement();};
 },[path,revision,disclosureReady]);
 return null;
}

