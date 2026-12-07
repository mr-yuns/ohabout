// 방의 참고 링크(이 방의 일에 참고할 주소. 한 줄에 하나씩 여러 개, 종류는 정하지 않음) 검사. 화면(src/lib/roomLink.js)과 잠그는 곳(content.mjs)이 같이 씁니다.
// 링크로 바로 열 수 있어야 하므로 http·https 주소만 받습니다(javascript: 같은 다른 스킴, 아이디·비밀번호가 든 주소는 받지 않음).
// 이 파일의 사본이 server/test/support/roomLink.mjs 에 있습니다(앱 시험이 같은지 확인).
import { koT } from './i18n/index.mjs';

export const LINK_MAX = 2000;
const BAD = { key: 'core.link.scheme' };
// 문제는 { key, params } 로 만들어 issue 에 싣고, problem 은 t(기본 한국어)로 그린 글이에요(던지는 쪽은 issue 를 오류에 싣습니다).
const bad = (issue, t) => ({ value: '', problem: t(issue.key, issue.params), issue });

/** @returns {{ value: string, problem: string, issue?: {key: string, params?: object} }} 빈 값은 지우기(value '', problem ''). */
export function cleanLink(input, t = koT) {
  const text = String(input ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!text) return { value: '', problem: '' };
  if (text.length > LINK_MAX) return bad({ key: 'core.link.tooLong', params: { max: LINK_MAX } }, t);
  if (/\s/.test(text) || !/^https?:\/\//i.test(text)) return bad(BAD, t);
  let u;
  try { u = new URL(text); } catch { return bad(BAD, t); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return bad(BAD, t);
  if (u.username || u.password) return bad({ key: 'core.link.credentials' }, t);
  return { value: text, problem: '' };
}

export const LINKS_MAX = 5; // 한 방에 넣을 수 있는 링크 수
export const LINKS_TEXT_MAX = 4000; // 링크를 모두 합친 글자 수(잠근 값이 방 서버의 상한 안에 들게)

/** 잠근 링크 값(한 줄에 주소 하나)을 주소 목록으로 나눕니다. 예전 방의 주소 하나도 그대로 한 개짜리 목록입니다. */
export const linkList = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);

/**
 * 링크 여러 개(줄마다 하나) 검사. 빈 줄과 같은 주소는 빼고, 하나라도 틀리면 몇째 주소인지 알립니다.
 * @returns {{ value: string, list: string[], problem: string }} value: 줄바꿈으로 이은 값(빈 값은 지우기)
 */
export function cleanLinks(input, t = koT) {
  const lines = String(input ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const list = [];
  for (const [i, line] of lines.entries()) {
    const { value, problem, issue } = cleanLink(line, t);
    if (problem) {
      if (lines.length < 2) return { value: '', list: [], problem, issue };
      const nth = { key: `${issue.key}Nth`, params: { ...issue.params, n: i + 1 } }; // 몇째 주소인지 붙인 문구(사전에 짝 키가 있음)
      return { value: '', list: [], problem: t(nth.key, nth.params), issue: nth };
    }
    if (value && !list.includes(value)) list.push(value);
  }
  if (list.length > LINKS_MAX) return { ...bad({ key: 'core.link.tooMany', params: { max: LINKS_MAX } }, t), list: [] };
  const value = list.join('\n');
  if (value.length > LINKS_TEXT_MAX) return { ...bad({ key: 'core.link.totalTooLong', params: { max: LINKS_TEXT_MAX } }, t), list: [] };
  return { value, list, problem: '' };
}
