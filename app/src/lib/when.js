// "언제" 고르기의 계산: 앱의 되풀이 일(RoutineDialog)과 봇의 자동 실행(ServiceBotTriggers)이 함께 써요. 화면 없이 계산만 해요.
import { clock, dateText } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { asksRepeat, isOurs } from './whenAsk.js';

const pad = (n) => String(n).padStart(2, '0');
/** "09:00" → "오전 9:00" */
export const clockOf = (time) => { const [h, m] = String(time || '09:00').split(':').map(Number); return clock(new Date(2000, 0, 1, h, m)); };

// 사람이 적은 때의 말 → 그 말과 어울리는 시(24시간)로. 12 는 말마다 다르게 읽어요: 오전·새벽·밤 12시는 0시, 오후·낮·점심 12시는 12시.
// 어울리지 않는 시(아침 3시·저녁 12시·오전 15시)는 null: 짐작하지 않고 고르게 해요
const am = (from, to = 11) => (h) => (h === 12 && !from ? 0 : h >= from && h <= to ? h : null);
const pm = (from, to = 11) => (h) => (h > 12 ? (h - 12 >= from && h - 12 <= to ? h : null) : h >= from && h <= to ? h + 12 : null);
const noonish = (from, to) => (h) => (h >= from && h <= 12 ? h : pm(1, to)(h));
const PARTS = [
  [/^(?:오전|am)$/, am(0)], [/^(?:오후|pm|afternoon)$/, noonish(12, 11)], [/^새벽$/, am(0, 6)], [/^(?:아침|morning)$/, am(4)], // hangul-ok: 사람이 적은 시각 읽기
  [/^낮$/, noonish(10, 5)], [/^점심$/, noonish(11, 3)], [/^(?:저녁|evening)$/, pm(4)], [/^(?:밤|night)$/, (h) => (h === 12 ? 0 : h >= 1 && h <= 4 ? h : pm(6)(h))], // hangul-ok: 사람이 적은 시각 읽기
];
const COUNT = ['영', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두']; // hangul-ok: 사람이 적은 시각 읽기
const NOW_WORDS = { 정오: '12:00', 자정: '00:00', noon: '12:00', midday: '12:00', midnight: '00:00' }; // hangul-ok: 사람이 적은 시각 읽기
const HOUR = `\\d{1,2}|${[...COUNT].sort((a, b) => b.length - a.length).join('|')}`;
const BEFORE = '오전|오후|새벽|아침|점심|저녁|낮|밤|am|pm'; // hangul-ok: 사람이 적은 시각 읽기
const TIME = new RegExp(`^(?:(${BEFORE})\\s*)?(${HOUR})(?:\\s*[:.]\\s*(\\d{2})|\\s*시(?:\\s*(?:(\\d{1,2})(?:\\s*분)?|(반)|정각))?| (\\d{2})|\\s*o'?clock)?(?:\\s*(am|pm)| (?:in the (morning|afternoon|evening)|at (night)))?$`); // hangul-ok: 사람이 적은 시각 읽기
const SPOKEN = /^(half|quarter) (past|to) (\d{1,2})(?: ?(am|pm)| (?:in the (morning|afternoon|evening)|at (night)))?$/;

/**
 * 손으로 적은 시각을 읽어요 → "HH:MM", 못 읽거나 모르는 말이 섞였으면 ''(고르게 함).
 * "오후 3시 30분"·"저녁 7시"·"밤 11:30"·"9시 반"·"정오"·"15:30"·"0930"·"7pm"·"noon"·"half past 9" · 때를 적지 않으면 24시간으로 읽어요("9시 반" → 9:30)
 */
export function readClock(text) {
  const s = String(text ?? '').trim().toLowerCase().replace(/：/g, ':').replace(/([ap])\.? ?m\b\.?/g, '$1m').replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
    .replace(/^at /, '').replace(/([시분반각오정])에$/, '$1').replace(/^(?:12 ?(?=noon|midnight)|밤 ?(?=자정)|낮 ?(?=정오))/, ''); // hangul-ok: 사람이 적은 시각 읽기
  if (Object.hasOwn(NOW_WORDS, s)) return NOW_WORDS[s];
  const packed = s.match(/^(.*?)(\d{1,2})(\d{2})( ?[ap]m)?$/); // "0930"·"오후 0730"
  const said = s.match(SPOKEN);
  let part; let h; let m = 0;
  if (said) {
    part = said[4] || said[5] || said[6];
    h = Number(said[3]);
    m = said[1] === 'half' ? 30 : 15;
    if (said[2] === 'to') {
      if (h === 12 && said[4]) part = said[4] === 'am' ? 'pm' : 'am'; // am·pm 은 앞에 적은 12시의 것이라 그 15분 앞은 반대쪽("quarter to 12 pm" → 오전 11:45)
      h = h === 1 ? 12 : h - 1;
      m = 60 - m;
    }
    if (Number(said[3]) < 1 || Number(said[3]) > 12) return '';
  } else {
    const at = (packed ? `${packed[1]}${packed[2]}:${packed[3]}${packed[4] || ''}` : s).match(TIME);
    if (!at || (at[1] && (at[7] || at[8] || at[9]))) return '';
    part = at[1] || at[7] || at[8] || at[9];
    h = COUNT.includes(at[2]) ? COUNT.indexOf(at[2]) : Number(at[2]);
    m = at[5] ? 30 : Number(at[3] || at[4] || at[6] || 0);
  }
  if (part) h = PARTS.find(([is]) => is.test(part))[1](h);
  return h !== null && h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : '';
}

/** 폼 값 → cron 다섯 칸(글로 보일 때) */
export const cronOf = (f) => (f.every === 'hour' ? `${f.minute} * * * *` : `${Number(f.time.slice(3))} ${Number(f.time.slice(0, 2))} * * ${f.every === 'week' ? f.day : f.every === 'day' ? '*' : f.every === 'days' ? [...f.days].sort().join(',') : '1-5'}`);

const RUNS = { day: () => true, weekdays: (d) => d > 0 && d < 6, week: (d, f) => d === Number(f.day), days: (d, f) => (f.days || []).includes(d) };
/** 폼 값 → 다음에 할 때(Date), 모르면 null */
export function nextOf(f, now = Date.now()) {
  const base = new Date(now);
  if (f?.every === 'hour') {
    const at = new Date(base.getFullYear(), base.getMonth(), base.getDate(), base.getHours(), Number(f.minute) || 0);
    return at > base ? at : new Date(at.getTime() + 3600e3);
  }
  if (!RUNS[f?.every]) return null;
  const [h, m] = String(f.time || '').split(':').map(Number);
  for (let i = 0; i < 8; i++) {
    const at = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, h, m);
    if (at > base && RUNS[f.every](at.getDay(), f)) return at;
  }
  return null;
}
/** 다음에 할 날(시각은 앞에서 이미 말한 자리): "오늘"·"내일"·"12월 29일" */
export function dayOf(at, now = Date.now()) {
  const a = new Date(at), b = new Date(now);
  const days = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(b.getFullYear(), b.getMonth(), b.getDate())) / 864e5);
  return days === 0 ? t('common.today') : days === 1 ? t('common.tomorrow') : dateText(a);
}
/** 요일 여럿을 달력 차례(월요일부터)로: "월·수·금" */
export const daysText = (days = []) => [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => t(`bots.weekday.short.${d}`)).join(t('time.when.sep'));

// ---------- 적은 글에서 되풀이하는 때 찾기(봇을 만들 때 자동 실행을 함께 제안). 한국어·영어를 앱의 언어와 상관없이 읽어요
// hangul-ok-start: 사람이 적은 때 읽기
const DAYS = '일월화수목금토';
const DAY = `[${DAYS}]`;
const EN_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const EN_DAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?';
// 매달·격주·세 시간마다처럼 고르는 칸에 없는 되풀이: 다른 때로 바꿔 말하지 않고 제안하지 않아요
const OTHER_EVERY = /격주|매달|매월|매년|매분기|(?:\d+|두|세|네|다섯|여섯|몇)\s*(?:일|주|시간|분|개월|달)에?\s*(?:마다|한 ?번)|\bevery (?:other|\d+|two|three|four|six|few|month|quarter|year)\b|\b(?:monthly|yearly|annually|quarterly|bi-?weekly|fortnightly)\b/;
const NOT_EVERY = /(?:매일|매주|평일)\s*(?:말고|아니|은 아니)|\bnot (?:every|daily|weekly)\b/;
// 불러야 하는 일("매일 쌓이는 기록을 물으면 답해 줘"): 때를 또렷하게 적지 않았으면 제안하지 않아요
const ON_CALL = /답(?:해|하)|\banswers?\b|(?:부르|물으|물어보|시키|요청하|부탁하)면|(?:물을|부를|요청할) 때|\bwhen(?:ever)? (?:i|we|someone|anyone|people) (?:ask|call|mention)|\bwhen (?:asked|called|mentioned)\b|\bon request\b/;
const PART_AT = [ // 때를 하루의 어디쯤으로만 적었을 때의 시각. 끝의 1 이 없으면 짐작이에요
  [/아침|출근|\bmornings?\b/, '09:00', '아침', 1], [/오전/, '09:00', '오전', 1], [/새벽/, '06:00', '새벽'], [/점심|\blunch\b/, '12:00', '점심', 1],
  [/저녁|퇴근|\bevenings?\b/, '18:00', '저녁', 1], [/밤|\bnight(?:s|ly)?\b/, '21:00', '밤', 1], [/오후|낮|\bafternoons?\b/, '14:00', '오후'],
];
const CLOCK = new RegExp(`(?:(?:${BEFORE})\\s*)?(?:(?<!\\d)\\d{1,2}|${COUNT.slice(1).sort((a, b) => b.length - a.length).join('|')})\\s*시(?!간|[가-힣](?<!에|쯤|반|마|정|와|는|도|로|면|가|를|까|부|나))(?:\\s*(?:\\d{1,2}\\s*분|반|정각))?`
  + `|(?:(?:${BEFORE})\\s*)?(?<!\\d)\\d{1,2}:\\d{2}(?!\\d)(?:\\s*[ap]\\.?m\\b\\.?)?|정오|자정|\\b(?:noon|midnight)\\b|\\b\\d{1,2}\\s*[ap]\\.?m\\b\\.?|\\bat \\d{1,2}(?: o'clock)?(?: in the (?:morning|afternoon|evening)| at night)?(?![\\d:]|\\s*(?:%|percent|[ap]\\.?m\\b))`, 'g');
// 때를 말하는 대목에 걸린 부정·지난 일이면 제안하지 않아요. "읽지 않은 메일"·"늦지 않게"·"잊지 말고"처럼 다른 것을 꾸미는 부정은 빼요
const NOT_KO = /지\s*(?:는|도|를|좀)?\s*(?:마(?![가-힣])|마세요|마요|마라|말(?!씀)|않(?:아|고|습|는다|음|네))|(?<![가-힣])안\s*(?:해|하(?:고|니|지|기|면)|보내(?!는|온)|돼|되(?:고|니|지|요))|필요(?:는|가|도)?\s*없(?!는(?!데)|던)|금지|그만/;
const NOT_KO_REMIND = /(?:잊|까먹|빠뜨리|빠트리|빼먹|빼놓|놓치|거르|빠지)지\s*(?:말고?|마\S*|않고)/g;
const NOT_EN = /\b(?:don't|do not|never|stop|no need|no longer|shouldn't|should not|needn't|need not|won't|without|avoid)\b|\bno (?:more |longer )?$/;
const NOT_EN_REMIND = /\b(?:don't|do not|never) (?:forget|miss|skip|fail)\b/g;
const PAST_BEFORE = /(?:예전|옛날|작년|그동안|지난\s?(?:달|주|해|번|분기|학기))(?:에는|에|엔|까지는|까지|은|는)?\s*$|\b(?:used to|previously|formerly|until (?:last|recently|now)|i (?:was|had|did|ran|sent))\b/;
const PAST_AFTER = /^(?:[가-힣]+(?:을|를|이|가|으로)\s+)?[가-힣]*던(?=\s)|[했었았였](?:는데|지만|어요|습니다|다(?=\s|$)|었)/;
const KO_CLAUSE = /(?:줘요?|세요|(?<![보광재창신권경사최참])고|며|지만|는데|은데|해서|하되|면)(?=[\s,]|$)|,\s/; // 한 문장 안에서 때를 말하는 대목이 끝나는 자리
const SENTENCE = /[.!?;](?=\s|$)|\n/;
// 때가 하는 일이 아니라 다른 것을 꾸미거나 사정을 말함("매일 쓰는 스크립트", "매일 아침 회의가 있어서", "the nightly build"): 사람이 정해요
const ADORNS = /^(?:[가-힣]*(?:하|오|되|나|가|쓰|보|리|이|있|열|뜨|뀌|쉬)는\s|[^,]{0,20}[이가]\s*있(?:어|습|고|는데|음))/;
// 되풀이를 하는 이가 봇이 아님("우리 팀은 매일 스크럼을 해", "We deploy every day"): 바라는 말("받고 싶어", "I want")이 없을 때만
const KO_WHO = /^\s*(?:(?:우리|저희)\s*)?(?:우리|저희|나|저|내|제|[가-힣]*(?:팀|회사|부서))(?:에서는|에서|는|은|가|이)\s/;
const KO_WISH = /줘|주세요|바라|바랍|부탁|싶|원해|원합|필요|하자/;
const EN_WHO = /^\s*(?:we|i|they|our \w+|my \w+)\s/;
const EN_WISH = /\b(?:want|need|like|love|wish|expect|prefer)\b/;
// daily·weekly 가 이름을 꾸밈: 봇이 만들 것("send me a daily summary")이면 하는 일이고, 이미 있는 것("review weekly reports")이면 사정이에요
const EN_ADJ = /^(?:daily|weekly|nightly|hourly)$/;
const EN_MAKES = /(?:^|\b(?:send|write|give|post|make|create|prepare|share|publish|email|draft|deliver|produce|compile|want|need|get|do|run)\b(?: \w+){0,3}?)\s*(?:an?\s)?\s*$/;
const EN_MADE = /^ (?:\w+ ){0,2}(?:reports?|summar(?:y|ies)|digests?|recaps?|reviews?|updates?|briefs?|briefings?|roundups?|reminders?|check-?ins?|checks?|newsletters?|overviews?)\b(?! (?:templates?|scripts?|formats?|forms?|pages?|bots?|tools?|files?|docs?)\b)/;
const EN_NOUN = /^ (?!(?:at|on|in|by|from|for|and|or|but|when|if|with|to|the|an?|about|around|before|after|please|then|so)\b)[a-z]/;
const EN_ADORNS = /\b(?:the|our|my|your|this) (?:daily|weekly|nightly|hourly)$/;
const TWICE = /(?<![가-힣\d])(?:(?:두|세|네)\s*(?:번|차례|회)(?!째)|[2-9]\s*(?:번씩|차례|회(?![가-힣])))|\b(?:twice|(?:two|three|\d+) times)\b/;
const PART_WORD = '(?:아침|오전|새벽|점심|저녁|밤|오후|낮|출근|퇴근|mornings?|afternoons?|evenings?|nights?)';
const TWO_PARTS = new RegExp(`${PART_WORD}(?:에)?\\s*(?:과|와|,|·|/|및|하고|and|&)?\\s*(?:(?:아침|점심|저녁|밤)으로|(?<=[과와,·/및고&]\\s*|and\\s)${PART_WORD}(?!\\s*\\d))`);
const DAY_RANGE = new RegExp(`(?<![가-힣])${DAY}(?:요일)?\\s*(?:부터|~|-)\\s*${DAY}(?:요일|까지|(?=\\s|$))|\\b${EN_DAY} ?(?:to|through|-|–) ?${EN_DAY}\\b`);
const TIME_RANGE = /시(?:\s*\d+분|\s*반)?\s*(?:부터|에서|~|-)|\b(?:from|between) \d/;
// 매시간에 함께 있으면 고르는 칸(매시간 몇 분)으로 나타낼 수 없는 말
const HOUR_LIMIT = new RegExp(`요일|평일|주말|업무|근무|\\d\\s*시(?!간)|${PART_WORD}|\\b(?:weekdays?|weekends?|between|until|during|(?:business|work|working|office) hours|from \\d|${EN_DAY}s?)\\b`);
const NOT_START = /^\s*(?:이후|이전|부터|까지|전에?|뒤|넘|before|after|until|or later)/; // "18시 이후의 이메일": 시작하는 때가 아니에요

// 숫자로 적은 시각으로 보이는 것. 이 가운데 읽지 못한 것이 있으면 다른 시각으로 채우지 않아요("오후 6시로 맞춰", "8.30am", "half past 8")
const CLOCK_LIKE = /(?<!\d)\d{1,2}\s*시(?!간)|(?<!\d)\d{1,2}:\d{2}(?!\d)|(?<!\d)\d{1,4}\s*[ap]\.?m\b|(?<=\bat )\d{1,4}(?!\d)|\b(?:half|quarter) (?:past|to)\b|\bo'clock\b/g;
const CLOCK_MORE = /^(?:\.\d|\s*\d{1,2}\s*분|\s\d{2}(?=\s|에|$)|\s*전|\s*(?:or|and|to|-) ?\d{1,2}\b)/; // 시각을 읽은 뒤에 남은 말이 그 시각을 바꿈("9시 15분 전", "9시 30에", "at 9 or 10")
const CLOCK_LESS = /\d ?[~,·-] ?$/; // 앞에 다른 시각이 붙음("9~10시")
const AWAY = /(?:\d{1,2}|한|두|세)\s*(?:분|시간)\s*(?:전|뒤|후)|\b(?:\d{1,2}|an?|half an) ?(?:min(?:ute)?s?|hours?) (?:before|after)\b/; // 적힌 때에서 떨어진 시각("10시 회의 30분 전에")
const READ_MAX = 1000; // 맡길 일을 적는 칸보다 넉넉한 만큼만 읽어요

// 되풀이하는 말에 이어지는 때와 조사까지("매일" 뒤의 " 아침 9시에는")
const WHEN_REST = new RegExp(`^(?:(?:에는|에|엔|의|은|는|마다|,)?\\s*(?:${PART_WORD}|때|정각|${CLOCK.source}))*(?:에는|에도|에만|에|엔|은|는|마다|쯤에?)*[\\s,]*`);

/** 때를 말하는 대목이 부정이나 지난 일이면 'no', 다른 것을 꾸미는 말이면 'unsure', 아니면 '' */
function aboutWhen(s, x) {
  const head = s.slice(0, x.at).split(SENTENCE).at(-1).split(/[,:]\s|\b(?:and|but|so|then|just|instead)\b/).at(-1).replace(NOT_EN_REMIND, '');
  const rest = WHEN_REST.exec(s.slice(x.end))[0];
  let after = s.slice(x.end + rest.length);
  after = after.slice(0, SENTENCE.exec(after)?.index);
  const stop = KO_CLAUSE.exec(after);
  const part = (stop ? after.slice(0, stop.index + stop[0].length) : after).replace(NOT_KO_REMIND, '');
  if (NOT_EN.test(head) || PAST_BEFORE.test(head) || /^(?:please )?(?:don't|do not|never|no longer|is not|isn't)\b/.test(after)) return 'no';
  if (/^(?:말고|빼고|제외|아니)/.test(after)) return 'no';
  if (!/어제|전날|지난/.test(part) && PAST_AFTER.test(part)) return 'no';
  const not = NOT_KO.exec(part);
  // "매일 아침 메일은 보내지 말고 정리만 해 줘": 하지 말라는 것이 때인지 메일인지 또렷하지 않아요
  if (not) return /말$|않고?$/.test(not[0]) && !/[은는엔]\s*$/.test(rest) && /[은는을를]\s/.test(part.slice(0, not.index)) ? 'unsure' : 'no';
  if (ADORNS.test(after) || EN_ADORNS.test(s.slice(0, x.end))) return 'unsure';
  if ((KO_WHO.test(head) || KO_WHO.test(after)) && !KO_WISH.test(after.slice(0, stop ? stop.index + stop[0].length + 4 : undefined))) return 'unsure';
  if ((EN_WHO.test(head) && !EN_WISH.test(head)) || (EN_WHO.test(after) && !EN_WISH.test(part))) return 'unsure';
  const next = s.slice(x.end);
  return EN_ADJ.test(s.slice(x.at, x.end)) && EN_NOUN.test(next) && !(EN_MADE.test(next) && EN_MAKES.test(head)) && ![...s.matchAll(CLOCK)].length ? 'unsure' : '';
}

// 요일·평일·주말 뒤의 "(아침·9시·출근 때)마다", 영어의 "mornings"·"in the mornings": 새 되풀이가 아니라 그 되풀이의 한 부분.
// "아침 9시"는 시각 하나로만 읽어요: 같은 자리를 두 가지로 읽으면 같은 말이 이어진 글에서 창이 멈춰요
const EACH = `(?:\\s*(?:${CLOCK.source}|${PART_WORD}(?:\\s*때)?(?!\\s*(?:${CLOCK.source}))))*\\s*마다`;
const EN_PARTS = '(?:mornings|afternoons|evenings|nights)';
const PART_OF = new RegExp(`^(?:에는|에|의)?(?:\\s*매일(?=\\s))?${EACH}|^(?:에는|에|의)?\\s*매일(?=\\s)|^ (?:in the |at )?${EN_PARTS}\\b|^ every (?:day|morning|afternoon|evening|night)\\b`);
const PART_BEFORE = /\b(?:every|each) (?:day|morning|afternoon|evening|night) (?:on )?$/;

/** 되풀이를 적은 자리 → { every, day?, days?, at, end, sure } · 없으면 null */
function everyIn(s) {
  const hit = (re) => { const m = re.exec(s); return m && { m, at: m.index, end: m.index + m[0].length }; };
  const picked = (list, x) => { const days = [...new Set(list)].sort(); return { ...x, sure: true, ...(days.length > 1 ? { every: 'days', days } : { every: 'week', day: days[0] }) }; };
  let x = hit(/매시간|매시(?=\s|$)|(?<![\d가-힣])(?:한|1)\s*시간\s*마다|(?<!\S)시간마다|\bevery hour\b|\bhourly\b/);
  if (x) return { ...x, every: 'hour', sure: true };
  const list = `${DAY}요일(?:\\s*(?:(?:[,·/]|과|와|및|하고)\\s*)?${DAY}요일)*|${DAY}(?:\\s*[,·/]\\s*${DAY})+(?:요일)?`;
  x = hit(new RegExp(`매주\\s*(?:${list}|${DAY}{2,7}(?=요일|\\s|에|마다|$))|(?:${list})(?=${EACH})`));
  if (x && new RegExp(`${DAY}요일(?:\\s*${PART_WORD})?(?:에)?\\s*(?:[,·/]|과|와|및)?\\s*$`).test(s.slice(0, x.at))) return { ...x, mixed: true }; // "월요일 아침, 목요일 저녁마다"
  if (x) return picked([...x.m[0].replace(/매주|요일/g, '')].map((c) => DAYS.indexOf(c)).filter((d) => d >= 0), x);
  x = hit(new RegExp(`\\b(?:every|each) (?:${EN_DAY})(?:(?:\\s*,\\s*(?:and )?|\\s+and\\s+|\\s*/\\s*)${EN_DAY})*\\b|\\bon (?:sun|mon|tues|wednes|thurs|fri|satur)days(?:(?:\\s*,\\s*(?:and )?|\\s+and\\s+)(?:sun|mon|tues|wednes|thurs|fri|satur)days)*\\b`
    + `|\\b(?:sun|mon|tues|wednes|thurs|fri|satur)days(?=,? at \\d)|\\b${EN_DAY}(?:(?:\\s*,\\s*(?:and )?|\\s+and\\s+|\\s*/\\s*)${EN_DAY})* ${EN_PARTS}\\b`));
  if (x && new RegExp(`^(?: (?:morning|afternoon|evening|night))?\\s*(?:,|and|&)\\s*(?:every )?${EN_DAY}\\b`).test(s.slice(x.end))) return { ...x, mixed: true };
  if (x) return picked((x.m[0].replace(/^(?:every|each|on) /, '').match(new RegExp(EN_DAY, 'g')) || []).map((d) => EN_DAYS.indexOf(d.slice(0, 3))), x);
  x = hit(new RegExp(`주말(?=${EACH})|매주\\s*주말|\\b(?:every|each) weekend\\b|\\bon weekends\\b|\\bweekend ${EN_PARTS}\\b`));
  if (x) return { ...x, every: 'days', days: [0, 6], sure: true };
  x = hit(new RegExp(`평일(?=${EACH})|평일\\s*매일|매\\s*평일|\\b(?:every|each) (?:weekday|workday|business day)\\b|\\b(?:on )?weekdays\\b|\\bweekday ${EN_PARTS}\\b`));
  if (x) return { ...x, every: 'weekdays', sure: true };
  x = hit(/평일(?:에는?|의)?/); // "평일 아침"처럼 바로 뒤에 때가 있을 때만(whenInText 가 봐요)
  if (x) return { ...x, every: 'weekdays', sure: true, needTime: true };
  x = hit(/매일(?!경제|신문)|날마다|하루에?\s*한\s*번|매\s*(?:아침|저녁|밤|새벽|점심)|(?:아침|저녁|밤|새벽|점심|출근|퇴근)(?:\s*때)?\s*마다|\bevery ?day\b|\beach day\b|\bdaily\b|\bonce a day\b|\b(?:every|each) (?:morning|afternoon|evening|night)\b|\bnightly\b|\b(?:in the )?(?:mornings|afternoons|evenings)\b(?! (?:are|were|is|was)\b)/);
  if (x) return { ...x, every: 'day', sure: true };
  x = hit(/매주|주\s*마다|(?:일주일|한\s*주|주)에\s*한\s*번|\b(?:every|each) week\b|\bweekly\b|\bonce a week\b/);
  return x && { ...x, every: 'week', day: 1, sure: false }; // 어느 요일인지 적지 않았어요
}

/**
 * 맡길 일을 적은 글에 되풀이하는 때가 있으면 그 때 → { when: WhenPicker 의 값, sure: 되풀이해 달라는 부탁이 또렷해 켠 채 제안해도 되는지(whenAsk.js), exact, full }, 없으면 null.
 * "매일 아침 …" → 매일 오전 9:00 · "매주 월·수 오후 3시" → 그대로 · "매주 …"처럼 요일이나 시각이 빠졌으면 월요일·9시로 채워요(full: 채우거나 짐작한 것이 없는지, exact: full 이고 되풀이가 봇에게 시키는 말인지도 또렷한지)
 * 숫자로 적은 시각이 여럿이거나, 오전인지 오후인지 모르거나, 읽지 못했으면 채우지 않고 비워 둬요(when.time ''). 비운 때는 켠 채 제안하지 않아요. 시각이 하나로 또렷하면 꺼 둘 때도 채워요
 */
export function whenInText(text) {
  const whole = String(text || '');
  const s = whole.slice(0, READ_MAX).normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n');
  if (OTHER_EVERY.test(s.replace(/(?:하루|일주일|한 ?주)에 ?한 ?번/g, '')) || NOT_EVERY.test(s)) return null;
  const x = everyIn(s);
  if (!x || x.mixed) return null;
  const about = aboutWhen(s, x);
  if (about === 'no' || TWICE.test(s) || TWO_PARTS.test(s) || DAY_RANGE.test(s)) return null;
  const asked = isOurs(whole) || (!about && whole.length <= READ_MAX && asksRepeat(s, x.every));
  // 되풀이가 하나 더 있으면(꾸미는 "daily notes" 는 빼고) 하나만 보이지 않아요
  const before = s.slice(0, x.at).replace(PART_BEFORE, '');
  const wide = x.every !== 'day' && x.every !== 'hour';
  const other = everyIn(`${wide ? before : s.slice(0, x.at)}|${s.slice(x.end).replace(wide ? PART_OF : new RegExp(`^${EACH}`), '')}`.replace(/\b(?:daily|weekly|nightly|hourly)\b/g, ''));
  if (other?.mixed || other?.sure && !other.needTime && !(x.every === 'hour' && other.every === 'day')) return null;
  const base = { every: x.every, time: '09:00', minute: 0, day: x.day ?? 1, ...(x.days ? { days: x.days } : {}) };
  if (x.every === 'hour') {
    const m = /^(?:마다)?\s*(\d{1,2})분|^ at :(\d{2})\b/.exec(s.slice(x.end)); // "매시간 30분에"
    const minute = Number(m?.[1] ?? m?.[2] ?? 0);
    return minute > 59 || HOUR_LIMIT.test(s) || (about && ON_CALL.test(s)) ? null : { when: { ...base, minute }, sure: asked, exact: true, full: true };
  }
  const near = `${/퇴근 ?전에 $/.exec(s.slice(0, x.at))?.[0] || ''}${s.slice(wide ? before.length : x.at, x.end + 8)}${/^ (?:afternoon|evening|morning)s?\b/.exec(s.slice(x.end))?.[0] || ''}`;
  const part = PART_AT.find(([re]) => re.test(near)) || null;
  // 시작하는 시각: 되풀이하는 말의 바로 뒤 → 바로 앞("9시에 매일") → 더 뒤(또렷하지 않음)
  const all = [...s.matchAll(CLOCK)];
  const lost = all.filter((m) => CLOCK_LESS.test(s.slice(0, m.index)) || CLOCK_MORE.test(s.slice(m.index + m[0].length)) || !readClock(m[0].trim().replace(/^at /, '')));
  const unread = lost.length > 0 || [...s.matchAll(CLOCK_LIKE)].some((n) => !all.some((m) => m.index <= n.index && m.index + m[0].length >= n.index + n[0].length));
  const clocks = all.filter((m) => !lost.includes(m)).filter((m) => !NOT_START.test(s.slice(m.index + m[0].length)))
    .map((m) => ({ text: m[0].trim(), at: m.index, end: m.index + m[0].length, gap: m.index >= x.end - 3 ? m.index - x.end : m.index < x.at && x.at - m.index < 14 ? 1 : 99 })).sort((a, b) => a.gap - b.gap);
  const c = clocks.find((y) => y.gap <= 12 || !part) || null;
  // 시작하는 때가 하나 더: 이어 적었거나("9시와 18시"), 같은 문장에서 그때에 하는 일이 또 있음. "9시에 오후 3시 회의를 준비"의 3시는 아니에요
  let unclear = AWAY.test(`${s.slice(0, x.at).split(SENTENCE).at(-1)}${s.slice(x.at).split(SENTENCE)[0]}`) || (!!c && clocks.some((y) => {
    if (y === c) return false;
    const [a, b] = y.at < c.at ? [y, c] : [c, y];
    const between = s.slice(a.end, b.at);
    return /^\s*(?:에)?\s*(?:와|과|,|·|\/|및|하고|이?나|이랑|또는|and|&|or)\s*(?:at )?$/.test(between) || /^\s*에도/.test(s.slice(y.end)) || (!SENTENCE.test(between) && (/^\s*에(?!서)/.test(s.slice(y.end)) || y.text.startsWith('at ') || /\bat $/.test(s.slice(0, y.at))));
  }));
  let time = '';
  let full = x.sure;
  if (c) {
    const bare = c.text.replace(/^at /, '');
    const own = new RegExp(`^(?:${BEFORE})|[ap]\\.?m|in the|at night|정오|자정|noon|midnight`).test(bare);
    const said = part && !own ? (/[시:]/.test(bare) ? readClock(`${part[2]} ${bare}`) : readClock(`${bare}${{ 아침: ' in the morning', 오후: ' in the afternoon', 저녁: ' in the evening', 밤: ' at night' }[part[2]] || ''}`)) : '';
    time = said || readClock(bare);
    if (c.gap > 12) full = false;
    // "3시"처럼 오전인지 오후인지 모르는 이른 시각은 채우지 않고 고르게 해요
    if (time && !own && !said && !/^0\d:/.test(bare) && Number(time.slice(0, 2)) >= 1 && Number(time.slice(0, 2)) <= 6) unclear = true;
  }
  if (unclear || (!time && unread)) return ON_CALL.test(s) || TIME_RANGE.test(s) ? null : { when: { ...base, time: '' }, sure: false, exact: false, full: false };
  if (!time && part) { time = part[1]; full = full && !!part[3]; }
  if (!time && x.needTime) return null;
  if (!time) full = false;
  const exact = full && !about;
  if (!exact && (ON_CALL.test(s) || TIME_RANGE.test(s))) return null;
  return { when: { ...base, time: time || base.time }, sure: asked, exact, full };
}
// hangul-ok-end
