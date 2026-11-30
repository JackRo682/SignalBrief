/** Fixed analytics labels only. Identifiers and URL queries never leave the browser. */
export function disclosureScreen(path:string){
 if(path==='/disclosures/kakao')return {page:'public_filings_ad',analyticsPath:'/disclosures/kakao'} as const;
 if(path==='/disclosures')return {page:'public_filings',analyticsPath:'/disclosures'} as const;
 if(/^\/disclosures\/[0-9]{14}$/.test(path))return {page:'public_filing_detail',analyticsPath:'/disclosures/detail'} as const;
 return null;
}

