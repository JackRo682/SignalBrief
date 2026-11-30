import {describe,expect,it} from 'vitest';
import {trafficSource} from '../src/acquisition/contracts';

describe('bounded Kakao landing attribution',()=>{
 it.each(['https://kakao.com/','https://m.kakao.com/path?private=value','https://m.daum.net/','https://kakao.co.kr/'])('recognizes %s without storing the referrer',referrer=>{
  expect(trafficSource('https://signalbrief.online/',referrer)).toBe('kakao');
 });
 it.each(['https://kakao.com.evil.example/','https://notkakao.com/','https://daum.net.evil.example/'])('does not trust a lookalike host: %s',referrer=>{
  expect(trafficSource('https://signalbrief.online/',referrer)).toBe('other');
 });
 it('preserves explicit campaign source priority',()=>{
  expect(trafficSource('https://signalbrief.online/?utm_source=naver','https://m.daum.net/')).toBe('naver');
  expect(trafficSource('https://signalbrief.online/disclosures/kakao?utm_source=naver','')).toBe('naver');
 });
 it('recognizes the dedicated Kakao entry when an in-app browser omits its referrer and tags',()=>{
  expect(trafficSource('https://signalbrief.online/disclosures/kakao','')).toBe('kakao');
  expect(trafficSource('https://signalbrief.online/disclosures/kakao','https://signalbrief.online/')).toBe('kakao');
  expect(trafficSource('https://signalbrief.online/disclosures','')).toBe('direct');
 });
});
