'use client';
import {useEffect,useState,type ReactNode} from 'react';
import {disclosureScreen} from './disclosure-routes';

/** Wrap actual, successfully loaded production detail content only.
 * Never render this marker for a skeleton, error, not-found, demo or stale result.
 * The path stays in the DOM; it is never included in an analytics payload.
 */
export function PublicDisclosureContent({path,children}:{path:string;children:ReactNode}){
 return <section data-sb-public-detail={disclosureScreen(path)?.page==='public_filing_detail'?path:undefined}>{children}</section>;
}
export function disclosureContentVisible(path:string){
 if(document.visibilityState!=='visible')return false;
 const screen=disclosureScreen(path);
 if(screen?.page!=='public_filing_detail')return true;
 const node=Array.from(document.querySelectorAll<HTMLElement>('[data-sb-public-detail]')).find(el=>el.dataset.sbPublicDetail===path);
 if(!node||node.hidden||node.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
 const style=getComputedStyle(node),rect=node.getBoundingClientRect();
 return style.display!=='none'&&style.visibility!=='hidden'&&style.opacity!=='0'&&rect.width>0&&rect.height>0
  &&rect.bottom>0&&rect.right>0&&rect.top<window.innerHeight&&rect.left<window.innerWidth;
}
/** Hidden/prerendered or failed details are not views, including at consent time. */
export function useDisclosureViewReady(path:string){
 const [observed,setObserved]=useState({path,ready:false});
 if(observed.path!==path)setObserved({path,ready:false});
 const isDisclosure=Boolean(disclosureScreen(path));
 useEffect(()=>{
  if(!isDisclosure)return;
  const check=()=>{const ready=disclosureContentVisible(path);setObserved(current=>current.path===path&&current.ready===ready?current:{path,ready});};
  check();
  const observer=new MutationObserver(check);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-sb-public-detail','hidden','inert','aria-hidden','style','class']});
  document.addEventListener('visibilitychange',check);
  window.addEventListener('scroll',check,{passive:true});
  window.addEventListener('resize',check);
  return()=>{observer.disconnect();document.removeEventListener('visibilitychange',check);window.removeEventListener('scroll',check);window.removeEventListener('resize',check);};
 },[path,isDisclosure]);
 return !isDisclosure||observed.path===path&&observed.ready;
}

