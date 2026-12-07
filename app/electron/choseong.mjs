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

export function matchesQuery(text, query) {
  return findQueryMatch(text, query) !== null;
}
