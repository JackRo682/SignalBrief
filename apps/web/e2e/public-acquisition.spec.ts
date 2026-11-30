import {openPublicMenu} from './public-navigation';
import {test,expect,type Page} from '@playwright/test';
async function anonymous(page:Page){
 await page.route('**/v1/config',r=>r.fulfill({json:{auth_mode:'supabase',demo_mode:false,demo_admin_enabled:false}}));
 await page.route('**/api/auth-config',r=>r.fulfill({json:{url:'https://test-project.supabase.co',publishableKey:'sb_publishable_isolated_fixture'}}));
 await page.route('**/api/traffic',r=>r.fulfill({json:{ok:true}}));
 await page.route('**/api/public-stats',r=>r.fulfill({json:{}}));
 // Inspect the real command queue without sending synthetic visits to Google.
 await page.route('https://www.googletagmanager.com/**',r=>r.fulfill({contentType:'application/javascript',body:'/* isolated external transport */'}));
}
test('public indexing, consent, client navigation and refusal protect private content',async({page,request},testInfo)=>{
 await anonymous(page);
 const sitemap=await request.get('/sitemap.xml');expect(sitemap.status()).toBe(200);expect(await sitemap.text()).toContain('https://signalbrief.online/features');
 const robots=await request.get('/robots.txt');expect(robots.status()).toBe(200);expect(await robots.text()).toContain('Sitemap: https://signalbrief.online/sitemap.xml');
 await page.goto('/');await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content','index, follow');await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href','https://signalbrief.online/');
 const consent=page.getByRole('complementary',{name:'선택적 방문 통계'});
 await expect(consent).toBeVisible();expect(await page.locator('#sb-google-analytics').count()).toBe(0);
 await consent.getByRole('button',{name:'동의',exact:true}).click();await expect(page.locator('#sb-google-analytics')).toHaveCount(1);
 await openPublicMenu(page);await page.locator('.public-info-nav').getByRole('link',{name:'주요 기능',exact:true}).click();
 await expect(page).toHaveURL(/\/features$/);
 await expect.poll(()=>page.evaluate(()=>JSON.stringify((window as Window & {dataLayer?:unknown[]}).dataLayer))).toContain('SignalBrief · features');
 await page.goto('/privacy');await page.getByRole('button',{name:'방문 통계 설정',exact:true}).click();
 await consent.getByRole('button',{name:'거절 / 동의 철회',exact:true}).click();
 await page.goto('/login?next=%2Fcompanies%2FPRIVATE_RECORD');
 await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content','noindex, nofollow');
 expect(await page.locator('#sb-google-analytics').count()).toBe(0);
 await page.screenshot({path:testInfo.outputPath('public-consent-refused.png'),fullPage:true});
});

test('public indexing measures consented pre-login CTA and arrival in order on real links',async({page})=>{
 await anonymous(page);
 const events:{id:string;session:string;seq:number;page:string;step:string;source:string}[]=[];
 await page.route('**/api/traffic',async route=>{
  const body=route.request().postDataJSON();
  if(body.action==='prelogin')events.push(body);
  await route.fulfill({json:{ok:true,recorded:true}});
 });
 await page.goto('/?utm_source=kakao');
 const banner=page.getByRole('complementary',{name:'선택적 방문 통계'});
 await expect(banner).toBeVisible();
 expect(events).toHaveLength(0);
 await banner.getByRole('button',{name:'동의',exact:true}).click();
 await expect.poll(()=>events.filter(e=>e.step==='view').length).toBe(1);
 await page.getByRole('link',{name:'서비스 둘러보기',exact:true}).click();
 await expect.poll(()=>events.some(e=>e.step==='view'&&e.page==='features')).toBe(true);
 const ordered=[...events].sort((a,b)=>a.seq-b.seq);
 expect(ordered.map(e=>[e.page,e.step])).toEqual([['home','view'],['home','features_cta'],['features','view']]);
 expect(new Set(ordered.map(e=>e.session)).size).toBe(1);
 expect(new Set(ordered.map(e=>e.id)).size).toBe(3);
 expect(ordered.every(e=>e.source==='kakao')).toBe(true);
 await page.goto('/privacy');await page.getByRole('button',{name:'방문 통계 설정',exact:true}).click();
 await banner.getByRole('button',{name:'거절 / 동의 철회',exact:true}).click();
 const before=events.length;
 await page.goto('/pricing');await expect(page.getByRole('heading',{level:1})).toBeVisible();
 expect(events).toHaveLength(before);
});

test('public interaction detail requires consent, deduplicates scroll depth and excludes QA visits',async({page})=>{
 await anonymous(page);
 await page.goto('/?utm_source=kakao&private=do_not_collect');
 const consent=page.getByRole('complementary',{name:'선택적 방문 통계'});
 await expect(consent).toBeVisible();
 expect(await page.locator('#sb-google-analytics').count()).toBe(0);
 await consent.getByRole('button',{name:'동의',exact:true}).click();
 await expect(page.locator('#sb-google-analytics')).toHaveCount(1);
 await openPublicMenu(page);
 await page.locator('.public-info-nav').getByRole('link',{name:'주요 기능',exact:true}).click();
 await expect(page).toHaveURL(/\/features$/);
 const events=()=>page.evaluate(()=>{
  const queue=(window as Window & {dataLayer?:Array<ArrayLike<unknown>>}).dataLayer??[];
  return queue.map(row=>Array.from(row)).filter(row=>row[0]==='event');
 });
 await expect.poll(async()=>(await events()).some(row=>row[1]==='public_navigation')).toBe(true);
 await page.mouse.wheel(0,20000);
 await expect.poll(async()=>(await events()).filter(row=>row[1]==='scroll_depth').map(row=>(row[2] as {percent_scrolled:number}).percent_scrolled)).toEqual([25,50,75,90]);
 await page.mouse.wheel(0,-20000);
 await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0);
 await page.mouse.wheel(0,20000);
 await expect.poll(()=>page.evaluate(()=>Math.max(document.documentElement.scrollHeight,document.body.scrollHeight)-window.innerHeight-window.scrollY)).toBeLessThanOrEqual(1);
 expect((await events()).filter(row=>row[1]==='scroll_depth')).toHaveLength(4);
 expect(JSON.stringify(await events())).not.toContain('do_not_collect');
 await page.goto('/?sb_qa=1');
 await expect(page.getByRole('heading',{level:1})).toBeVisible();
 await expect(page.locator('#sb-google-analytics')).toHaveCount(0);
});

test('public consent notice keeps signup reachable and disclosure accessible before a choice',async({page},testInfo)=>{
 await anonymous(page);
 const mobile=testInfo.project.name==='mobile';
 if(mobile)await page.setViewportSize({width:320,height:740});
 let signupRequests=0,trafficRequests=0;
 await page.route('**/api/traffic',async route=>{trafficRequests++;await route.fulfill({json:{ok:true,recorded:true}});});
 await page.route('https://test-project.supabase.co/auth/v1/signup**',async route=>{
  signupRequests++;
  await route.fulfill({json:{id:'00000001-0000-4000-8000-000000000001',email:'fixture@example.com'},headers:{'Access-Control-Allow-Origin':'*'}});
 });
 await page.goto('/signup');
 const notice=page.getByRole('complementary',{name:'선택적 방문 통계'}),details=notice.locator('details');
 const disclosure=notice.getByText('수집 항목 자세히 보기',{exact:true});
 await expect(notice).toBeVisible();await expect(details).not.toHaveAttribute('open','');
 if(mobile)await expect.poll(()=>notice.evaluate(element=>{
  const required=element.getBoundingClientRect().height+24;
  const inset=parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
  const space=parseFloat(getComputedStyle(document.body).paddingBottom);
  return Math.min(inset,space)-required;
 })).toBeGreaterThanOrEqual(0);
 await page.screenshot({path:testInfo.outputPath('consent-notice-collapsed.png')});
 await disclosure.click();await expect(details).toHaveAttribute('open','');
 await expect(notice.locator('.traffic-consent-disclosure')).toContainText('스크롤 도달률(25·50·75·90%)');
 await notice.getByRole('button',{name:'거절 / 동의 철회',exact:true}).click({trial:true});
 await notice.getByRole('button',{name:'동의',exact:true}).click({trial:true});
 await page.screenshot({path:testInfo.outputPath('consent-notice-expanded.png')});
 await disclosure.focus();await page.keyboard.press('Enter');await expect(details).not.toHaveAttribute('open','');
 if(mobile){
  await page.setViewportSize({width:740,height:320});
  await expect.poll(async()=>Math.ceil((await notice.boundingBox())?.height??0)).toBeLessThanOrEqual(144);
  await notice.getByRole('button',{name:'거절 / 동의 철회',exact:true}).click({trial:true});
  await notice.getByRole('button',{name:'동의',exact:true}).click({trial:true});
  await page.screenshot({path:testInfo.outputPath('consent-notice-landscape.png')});
  await page.setViewportSize({width:320,height:740});
 }
 await page.getByLabel('이메일',{exact:true}).fill('fixture@example.com');
 await page.getByLabel('비밀번호',{exact:true}).fill('fixture-password-123');
 await page.getByLabel('비밀번호 확인',{exact:true}).fill('fixture-password-123');
 await page.getByRole('checkbox').check();
 // Consent remains unanswered; a real pointer click must still reach signup.
 await page.getByRole('button',{name:'무료로 시작하기',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('가입 요청을 접수');
 expect(signupRequests).toBe(1);await expect(notice).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('sb.acquisition.v1'))).toBeNull();
 expect(trafficRequests).toBe(0);await expect(page.locator('#sb-google-analytics')).toHaveCount(0);
 await page.screenshot({path:testInfo.outputPath('signup-with-consent-unanswered.png')});
});
