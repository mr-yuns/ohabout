const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'; // hangul-ok: Korean initial consonant table

function initialOf(char) {
  const code = char.codePointAt(0);
  if (code < HANGUL_BASE || code > HANGUL_END) return null;
  return INITIALS[Math.floor((code - HANGUL_BASE) / 588)];
}

export function isInitial(char) {
  return INITIALS.includes(char);
}

export function findQueryMatch(text, query) {
  const source = String(text || '').normalize('NFC');
  const wanted = String(query || '').normalize('NFC').trim();
  if (!wanted) return null;
  const lowerWanted = wanted.toLowerCase();
  if (![...wanted].some(isInitial)) {
    const start = source.toLowerCase().indexOf(lowerWanted);
    return start === -1 ? null : { start, end: start + wanted.length };
  }
  for (let start = 0; start <= source.length - wanted.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < wanted.length; offset += 1) {
      const queryChar = lowerWanted[offset];
      const sourceChar = source[start + offset];
      const initial = initialOf(sourceChar);
      const literalMatch = sourceChar.toLowerCase() === queryChar;
      const initialMatch = isInitial(queryChar) && initial === queryChar;
      if (!literalMatch && !initialMatch) {
        matched = false;
        break;
      }
    }
    if (matched) return { start, end: start + wanted.length };
  }
  return null;
}

const escapeRegExp = (char) => char.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

/**
 * 같은 말로 많은 글을 훑을 때 쓰는 찾기 함수를 만듭니다(searchIndex.mjs).
 * 돌려주는 함수는 **이미 NFC·소문자로 바꿔 둔 글**을 받아 { start, end } 또는 null 을 돌려줍니다.
 * 글마다 정규화·소문자 변환을 다시 하지 않고, 초성이 든 말은 정규식 하나로 바꿔 한 번에 찾습니다
 * (초성 ㄱ 은 "ㄱ 자신 또는 초성이 ㄱ 인 음절" 묶음이 됩니다. findQueryMatch 와 같은 규칙).
 */
export function queryMatcher(query) {
  const wanted = String(query || '').normalize('NFC').trim().toLowerCase();
  if (!wanted) return () => null;
  if (![...wanted].some(isInitial)) {
    return (low) => {
      const start = low.indexOf(wanted);
      return start === -1 ? null : { start, end: start + wanted.length };
    };
  }
  const pattern = new RegExp([...wanted].map((char) => {
    const at = INITIALS.indexOf(char);
    if (at === -1) return escapeRegExp(char);
    const from = HANGUL_BASE + at * 588;
    return `[${char}${String.fromCharCode(from)}-${String.fromCharCode(from + 587)}]`;
  }).join(''));
  return (low) => {
    const found = pattern.exec(low);
    return found ? { start: found.index, end: found.index + found[0].length } : null;
  };
}

/** 메시지·작업 기록 내용에서 찾을 말: 한 글자부터 찾아요. 아직 치는 중인 낱자 하나('ㅂ')로는 찾지 않고 '' 를 줘요. */
export function contentQuery(query) {
  const q = String(query || '').normalize('NFC').trim();
  return /^[ㄱ-ㅎㅏ-ㅣ]$/.test(q) ? '' : q; // hangul-ok: matches a lone jamo while typing
}

export function matchesQuery(text, query) {
  return findQueryMatch(text, query) !== null;
}

/** 이름으로 찾는 말: 맨 앞의 # 은 채널만, @ 은 사람·봇만 찾겠다는 뜻이라 떼고 견줘요. → { text, only: 'channel' | 'person' | '' } */
export function nameNeedle(query) {
  const q = String(query || '').trim();
  const mark = q[0] === '#' ? 'channel' : q[0] === '@' ? 'person' : '';
  return { text: mark ? q.slice(1).trim() : q, only: mark };
}

const bareName = (name) => String(name || '').normalize('NFC').replace(/^[#\s]+/, '').trim();
/** 이름이 찾는 말과 얼마나 맞는지: 0 똑같음 · 1 앞부분이 맞음(초성도) · 2 그 밖 */
export function nameRank(name, text) {
  const own = bareName(name);
  const want = bareName(text);
  if (!want) return 2;
  if (own.toLowerCase() === want.toLowerCase()) return 0;
  return findQueryMatch(own, want)?.start === 0 ? 1 : 2;
}
/** 잘 맞는 이름부터(같은 정도면 받은 차례 그대로). 몇 줄만 보여 줄 목록은 자르기 전에 이것으로 차례를 정해요. */
export function bestFirst(list, text, nameOf = (x) => x) {
  return list.map((x) => [nameRank(nameOf(x), text), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
}
