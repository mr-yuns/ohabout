// 설정 검색의 찾기 규칙(Mac 설정과 폰 설정이 함께 써요).
// - 띄어쓰기는 가리지 않아요: '글자크기'로 '글자 크기'를, '로그 아웃'으로 '로그아웃'을 찾아요.
// - 한글은 마지막 글자가 덜 된 채로 지나가요('강조색'은 강조 → 강좃 → 강조새 → 강조색). 그 글자로 맞는 것이 없으면 다음에 될 수 있는 글자로 찾아, 치는 동안 "검색 결과 없음"이 깜빡이지 않아요.
//   받침까지 쳤으면 그 글자의 소리는 정해졌다고 봐요(첫소리만 보면 '모델'이 '모드'에 맞았어요).
// - 영어 한두 글자는 낱말의 처음만 봐요(거의 모든 줄의 낱말 속에 a·e·on 이 있어요).
import { contentQuery, matchesQuery } from '../../electron/choseong.mjs';

const FIRST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'; // hangul-ok: 첫소리 차례표(글자를 나누는 데 씀)
const LAST = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'; // hangul-ok: 받침 차례표
const PAIR = { ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' }; // hangul-ok: 겹받침을 둘로
const TAP = ['ㄱㅋㄲ', 'ㄴㄹ', 'ㄷㅌㄸ', 'ㅂㅍㅃ', 'ㅅㅎㅆ', 'ㅈㅊㅉ', 'ㅇㅁ']; // hangul-ok: 천지인에서 한 단추를 여러 번 눌러 지나가는 차례
const VOWEL = /[ㅏ-ㅣㆍᆢ]$/; // hangul-ok: 끝에 홀로 남은 홀소리(천지인으로 치는 중)
const BASE = 0xac00;

/** 같은 단추를 더 누르면 될 닿소리들(천지인): '알링' 은 '알림' 으로 가는 중이에요 */
const taps = (c) => { const key = TAP.find((x) => x.includes(c)) || c; return [...key.slice(key.indexOf(c) + 1)]; };

/** 마지막 글자를 아직 치는 중이라고 볼 때 찾을 말들(가까운 것부터). 한글로 끝나지 않으면 빈 목록 */
export function typingQueries(query) {
  const head = query.slice(0, -1);
  if (VOWEL.test(query)) return head ? [head] : [];
  if (FIRST.includes(query.at(-1))) return head ? taps(query.at(-1)).map((c) => head + c) : []; // 닿소리만 친 글자(알ㄴ → 알ㄹ)
  const code = query.charCodeAt(query.length - 1) - BASE;
  if (!(code >= 0 && code < 11172)) return [];
  const last = LAST[code % 28];
  const open = BASE + code - (code % 28); // 받침을 뺀 글자
  const [keep, next] = PAIR[last] || ['', last];
  const out = [];
  const ending = (c) => head + String.fromCharCode(open + (c ? LAST.indexOf(c) : 0));
  if (!(code % 28)) { if (head) out.push(head + FIRST[Math.floor(code / 588)]); return out; }
  out.push(ending(keep) + next); // 받침은 다음 글자의 첫소리일 수 있어요
  for (const [pair, [first]] of Object.entries(PAIR)) if (first === last) out.push(ending(pair)); // 겹받침의 앞만 침(갑 → 값)
  for (const c of taps(next)) { // 같은 단추를 더 누름
    const whole = keep ? Object.keys(PAIR).find((k) => PAIR[k] === keep + c) : LAST.includes(c) && c;
    if (whole) out.push(ending(whole));
    out.push(ending(keep) + c);
  }
  return out;
}

const bare = (s) => s.replace(/\s+/g, '');

/** 띄어쓰기를 가리지 않고 맞는지. 띄어쓰기를 넘어 맞는 것은 낱말의 처음부터만 봐요(이웃한 낱말의 끝과 처음이 우연히 붙어 맞지 않게). 영어는 낱말의 끝까지 맞아야 해요('theme' 이 'the member' 에 맞지 않게). */
export function matchesSetting(text, query) {
  const short = /^[a-z]{1,2}$/i.exec(String(query || '').trim());
  if (short) return new RegExp(`(?:^|[^a-z0-9])${short[0]}`, 'i').test(String(text || ''));
  if (matchesQuery(text, query)) return true;
  const want = bare(String(query || '').normalize('NFC'));
  if (!want) return false;
  const words = String(text || '').normalize('NFC').split(/\s+/);
  if (/^[\x21-\x7e]+$/.test(want)) return words.some((_, i) => words.slice(i).some((__, n) => words.slice(i, i + n + 1).join('').toLowerCase() === want.toLowerCase()));
  return words.some((_, i) => matchesQuery(words.slice(i).join('').slice(0, want.length), want));
}

/**
 * 찾기: find(말) 이 찾은 줄의 목록을 돌려줘요. → 목록, 아직 찾을 말이 없으면 null(묶음을 그대로 보여요).
 * 한 글자로 맞는 것이 없으면 그 글자를 치는 중이라 보고 묶음을 그대로 둬요.
 */
export function searchSettings(query, find) {
  const q = contentQuery(query);
  if (!q) return null;
  for (const want of [q, ...typingQueries(q)]) {
    const found = find(want);
    if (found.length) return found;
  }
  return q.length === 1 && q.charCodeAt(0) >= BASE ? null : [];
}
