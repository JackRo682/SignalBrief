import { describe, expect, it } from 'vitest';
import { isDisclosureDocument, legacyDisclosureAd } from '../src/lib/disclosure-navigation';
import { onboardingForReturn, safeSignInReturn } from '../src/lib/auth-return';

const base = 'https://signalbrief.online';
const url = new URL('/disclosures/kakao', base);
function doc(method = 'GET', extra: Record<string, string> = {}) {
  return new Request(url, {method, headers: {accept: 'text/html', ...extra}});
}

describe('public disclosure arrivals', () => {
  it('recognizes ordinary document requests, including in-app browsers without Fetch Metadata', () => {
    expect(isDisclosureDocument(doc(), url)).toBe(true);
    expect(isDisclosureDocument(doc('GET', {'sec-fetch-dest': 'document'}), url)).toBe(true);
  });
  it('excludes background navigation, previews, robots, QA and unsuccessful route candidates', () => {
    for (const request of [doc('HEAD'), doc('POST'), doc('GET', {purpose:'prefetch'}),
      doc('GET', {rsc:'1'}), doc('GET', {'next-router-prefetch':'1'}),
      doc('GET', {'sec-fetch-dest':'image'}), doc('GET', {'user-agent':'Googlebot/2.1'}),
      doc('GET', {accept:'text/x-component'})]) expect(isDisclosureDocument(request, url)).toBe(false);
    for (const path of ['/disclosures/kakao?sb_qa=1','/disclosures/kakao?_rsc=v','/disclosures']) {
      expect(isDisclosureDocument(doc(), new URL(path, base))).toBe(false);
    }
  });
  it('routes the existing Kakao campaign without changing organic navigation', () => {
    expect(legacyDisclosureAd(new URL('/?utm_source=kakao&utm_campaign=signalbrief_visit', base))).toBe(true);
    expect(legacyDisclosureAd(new URL('/?utm_source=kakao', base))).toBe(false);
    expect(legacyDisclosureAd(new URL('/about?utm_source=kakao&utm_campaign=signalbrief_visit', base))).toBe(false);
  });
  it('carries a valid requested company through authentication and onboarding', () => {
    expect(safeSignInReturn('/watchlist?company=005380')).toBe('/watchlist?company=005380');
    expect(onboardingForReturn('/watchlist?company=005380')).toBe('/onboarding?company=005380');
    for (const value of ['/watchlist?company=005380&next=https://example.com','/watchlist?company=invalid',
      '//example.com/watchlist?company=005380','/watchlist?company=%3005380']) {
      expect(safeSignInReturn(value)).toBe('/today');
      expect(onboardingForReturn(value)).toBe('/onboarding');
    }
  });
});
