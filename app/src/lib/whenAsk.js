// 맡길 일을 적은 글에서 자동 실행을 켠 채 제안해도 되는지(when.js 가 읽은 때와 함께 써요).
// 부탁하지 않은 일이 날마다 도는 것이 못 켜는 것보다 훨씬 나빠서, "때 + 아는 자료 + 봇에게 하는 부탁"으로 처음부터 끝까지 읽히는 문장이 하나 있고, 나머지는 어떻게 해 달라는 덧붙임일 때만 켜요.
// 모르는 말이 하나라도 남으면 꺼 둬요. 글만 보고 정해서, 한 번에 붙여넣든 이어 적든 같아요. 꺼 두어도 때는 한 줄로 보이니, 예외를 더하지 말고 표만 넓혀요.
// hangul-ok-start: 사람이 적은 부탁 읽기
import { t } from '../../core/i18n/index.mjs';

const MAX = 120; // 이보다 길면 짧고 분명한 부탁이 아니에요
const all = (...res) => res.map((re) => new RegExp(`^(?:${re})$`));

// 아는 자료와, 그것을 꾸미는 말
const DATA = '(?:이슈|pr|풀 ?리퀘스트|메일|이메일|일정|캘린더|뉴스|날씨|댓글|커밋|문의|알림|멘션|메시지|로그|오류|배포 결과|라이브러리 새 버전|[할한] ?일|회의록|매출|리뷰|대화|(?:서버|배포|서비스) 상태)(?: 목록)?';
const OF = '(?:새|새로운|오늘|오늘의|어제|어제의|전날|밤사이|지난 ?주|지난 ?주에|이번 ?주|읽지 않은|안 읽은|받은|새로 (?:올라온|들어온|온|받은|생긴|열린|등록된)|실패한|주요|중요한|밀린|내|제|팀|우리 팀|고객|서버|채널|it|ai|경제|업계|github|깃허브|gitlab|slack|슬랙|gmail|지메일)';
const CAME = '(?:(?:어제|오늘|전날|밤사이|지난 ?주|이번 ?주)(?:에)? (?:바뀐|온|들어온|올라온|받은|열린|닫힌|병합된))'; // 스스로 때가 있어, 되풀이하는 때가 걸릴 수 없어요
const DATA_EN = '(?:issues?|prs?|pull requests?|e?-?mails?|inbox|messages|mentions|news|calendar|commits|comments|tickets|alerts|notifications|logs|errors|weather|tasks|to-?do list|schedule|meeting notes|sales|reviews|conversations?|(?:server|service|deployment) status)';
const OF_EN = "(?:new|latest|recent|open|unread|failed|overnight|closed|merged|top|important|overdue|today's|yesterday's|last week's|this week's|team|channel|github|gitlab|slack|gmail|support|customer|server|error|tech)";
// 매출·리뷰·회의록은 한 번 보려는 말일 때가 많아요("매일 매출을 보여 줘"는 날짜별 매출): 도는 때가 따로 있을 때만 켜요. "on Fridays"는 도는 때가 아니에요
const LOOKED = /매출|리뷰|회의록|\b(?:sales|reviews|meeting notes)\b/;
// 자료의 날이 되풀이하는 때보다 길면 꺼요: 어제의 것을 시간마다, 지난주의 것을 날마다 새로 볼 일은 없어요
const LONGER = { hour: /오늘|어제|전날|밤사이|(?:지난|이번) ?주|today|yesterday|overnight|(?:last|this) week|주간 보고|weekly/, day: /지난 ?주|주간 보고|last week|weekly/ };

// ---------- 한국어
const PART = '(?:아침|오전|새벽|점심|저녁|밤|오후|낮)';
const TIME = '(?:(?:\\d{1,2}|열한|열두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?시(?: ?(?:\\d{1,2} ?분|반|정각))?|\\d{1,2}:\\d{2}|정오|자정)';
const DAY = '[일월화수목금토]';
const DAYS = `(?:매주 ?)?(?:${DAY}요일(?:(?: ?[,·/] ?|과 |와 )${DAY}요일){0,6}|${DAY}(?: ?[,·/]? ?${DAY}){1,6}(?:요일)?|주말)`;
// 요일이나 시각 뒤에는 조사까지 있어야 해요: "평일 아침 뉴스"·"매일 9시 뉴스"는 그런 뉴스일 수 있어요. 스스로 때가 있는 자료와 주간 보고는 그럴 수 없어요
const WHEN = `(?:매일(?: ?${PART})?|날마다|매 ?${PART}|매주|매시간|(?:한|1) ?시간마다|${PART}마다|매일 퇴근 전에|퇴근 전에 매일|(?:매일|(?:매 ?)?평일|${DAYS})(?: ?${PART})?(?: ?${TIME})?(?: ?쯤)?(?:에|에는|마다|,|(?= (?:오늘|어제|전날|밤사이|지난 ?주|이번 ?주|주간 보고))))`;
const DOES = '(?:정리|요약|확인|점검|검토|분류|공유|보고|브리핑)';
const AT = new RegExp(`${PART}(?!사이)|${TIME}(?!간)|퇴근|(?:요일|[,·/] ?${DAY})에`);
// "매일 할 일"·"매일 이슈 정리"는 이름일 수 있고, "매일 받은 메일"·"월요일에 새로 온 문의"는 그때 온 것일 수 있어요
const NAMED = `(?!(?:매일|날마다|매주|매시간) (?:[할한] ?일|받은 |(?!${PART} ).*${DOES}$)|.*(?:[시분반]|요일|정오|자정|${PART})(?: ?쯤)?에 (?:받은|새로) )`;
const PLACE = '(?:(?:팀 |우리 팀 )?채널에|슬랙에|슬랙으로|메일로|이메일로)';
const HOW = `(?:(?:나에게|내게|${PLACE}|짧게|간단히|간단하게|[한세] ?줄로) )?`;
const GIVE = ' ?(?:줘요?|주세요|(?:줄래요?|주실래요)\\??)';
const FIRST = `(?:${DOES}(?:해서|하고)|읽고|모아서?|추려서?|골라서?) ${HOW}`;
const GET = `(?:${DOES}해|알려|보내|모아|추려|골라|보여|읽어)`;
// "매출을 올려 줘"는 다른 뜻이라, 올려 달라는 말은 올릴 곳이나 하는 일이 앞에 있을 때만
const ASK = `(?:${HOW}(?:${FIRST})?${GET}|${HOW}${FIRST}올려|${PLACE} 올려|(?:확인|점검)하고 (?:문제|이상)[가이] 있으면 알려)${GIVE}`;
const ONE = `(?:${CAME} (?:것|${DATA})|(?:${OF} ){0,3}${DATA}|(?:어제 )?실패한 배포(?: 목록)?)`;
const WHAT = `${ONE}(?:(?:과|와|,|이?랑) ${ONE})?(?: (?:\\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(?:개|건|가지)(?:만|씩|(?=를)))?`;
const NEW = `(?:${OF} )?(?:새|새로운|읽지 않은|안 읽은) (?:${OF} )?${DATA}`; // "있으면 알려 줘"는 새로 온 것을 살피라는 뜻일 때만
const THERE = `(?:${WHAT}[이가]? 있는지 (?:확인|점검)해(?:서 ?알려)?|${NEW}[이가]? 있으면 알려)${GIVE}`;
const KO = all(`${NAMED}${WHEN} (?:${WHAT}(?:[을를]|만)? ${ASK}|${PLACE} ${WHAT}[을를]? (?:올려|${GET})${GIVE}|${WHAT} ${DOES}|주간 보고서?를 (?:써|작성해|만들어)${GIVE}|${THERE})`, `${WHAT}[을를] ${WHEN} ${ASK}`);

// ---------- 영어
const ON_DAY = '(?:sun|mon|tues|wednes|thurs|fri|satur)days?';
const CLOCK = "(?:\\d{1,2}(?::\\d{2})?(?: ?[ap]m| o'clock)?|noon|midnight)";
const AT_EN = '(?:morning|afternoon|evening|night)';
const EVERY = `(?:(?:every|each) (?:hour|day|week|weekend|${AT_EN}|(?:weekday|${ON_DAY}(?:(?:,? and |, )${ON_DAY}){0,6})(?: ${AT_EN})?)|(?:on )?(?:weekdays|weekends|(?:sun|mon|tues|wednes|thurs|fri|satur)days)|daily|weekly|hourly)(?:,? at ${CLOCK})?`;
const KIND = '(?:(?:please|can you|could you)(?: please)? )?';
const THING = `(?:what changed (?:yesterday|last week|overnight)|what i did (?:today|yesterday|last week|this week)|(?:a list of )?(?:(?:my|the|our|all|any|all my|all the) )?(?:${OF_EN} ){0,3}(?:${DATA_EN}|(?<=failed )deployments?))`;
const THINGS = `${THING}(?: and ${THING})?`;
const REPORT = '(?:short |quick |brief )?(?:recap|summary|report|digest)';
const DO = `(?:(?:sum up|summari[sz]e|check|review|read|share|list|collect|check for|let me know about|tell me about|remind me of|(?:send|give|show|tell|email) me) ${THINGS}|check ${THINGS} and tell me if (?:something|anything) is wrong|post ${THINGS} (?:to|in) (?:the|our) (?:team )?channel|(?:send me|give me|email me|write|prepare) an? (?:(?:weekly )?${REPORT} of ${THINGS}|weekly report))`;
const EN = all(`${EVERY},? ${KIND}${DO}`, `${KIND}${DO} ${EVERY}(?:,? please)?\\??`, `${KIND}(?:send|give|email) me an? (?:daily|weekly) ${REPORT}(?: of ${THINGS}(?: at ${CLOCK})?| at ${CLOCK})`);

const AT_IN_EN = new RegExp(`${AT_EN}|\\bat ${CLOCK}|\\b(?:every|each) ${ON_DAY}`);
const ON_DAYS = /(?<!\b(?:every|each) )\b(?:weekdays|weekends|(?:sun|mon|tues|wednes|thurs|fri|satur)days)\b/;
// "check for … on Sundays"는 그날의 것을 찾아 달라는 말일 수 있어요
const LOOK_EN = /\b(?:check for|(?:tell me|let me know) about)\b/;

// ---------- 덧붙임: 결과를 어떻게 써 달라는 말. 여기서도 아는 말만 받아요. "아직 켜지 마"·"이번 주만"·"내가 부를 때만"·"라는 문장"처럼 모르는 말이면 꺼져요
const LANG = '(?:한국어|한글|영어|일본어|중국어|스페인어|프랑스어|독일어|베트남어)';
const FEW = '(?:\\d{1,2}|한|두|세|네|다섯|여섯|열)';
// STYLE 은 되풀이돼요: 앞머리("꼭")를 여기에도 두면 한 말이 두 가지로 읽혀, 되풀이할 때마다 시간이 두 배가 돼요
const KEEN = '(?:(?:제일|가장) )?(?:급한|중요한|새로운|최신|최근|오래된|밀린)';
const STYLE = `(?:(?:더|좀|아주|최대한|가능하면|되도록|꼭) )?(?:짧게|짧고 쉽게|간단히|간단하게|간결하게|자세히|자세하게|쉽게|쉬운 말로|친절하게|정중하게|보기 좋게|(?:너무 )?(?:길|어렵|딱딱하)지 않게|핵심만|요점만|제목만|${FEW} ?(?:줄|문장|개)(?: ?이내| ?안)?(?:으?로|만|씩)|${LANG}로만?|(?:존댓말|높임말|반말|해요체|표|목록|글머리표|마크다운)(?:으?로)|(?:이모지|이모티콘|인사말) (?:없이|빼고)|${KEEN} (?:것|일|${DATA})(?:부터|만)|(?:${KEEN}|중요도|날짜|시간|이름|우선순위) ?순(?:서)?(?:으?로))`;
// 결과에 넣고 빼는 것과, 그것을 꾸미는 말
const PART_KO = `(?:${DATA}|것|일|담당자|작성자|보낸 사람|마감일|기한|날짜|시간|링크|주소|원문|출처|제목|이름|번호|순서|우선순위|상태|개수|숫자|까닭|이유|첨부 파일|개인 정보|이모지|이모티콘|광고|인사말|결과|요약|답|프로젝트|어려운 말|똑같은 말)`;
const PARTS = `(?:(?:새|새로운|읽지 않은|안 읽은|받은|실패한|주요|중요한|밀린|내|팀|고객|영어|(?:제일 |가장 )?급한|급하지 않은|중요하지 않은|닫힌|열린|끝난|완료된|병합된|답장해야 하는|광고) ){0,2}${PART_KO}(?: ${PART_KO})?`;
const PUT = `(?:적어|써|붙여|넣어|달아|매겨|묶어|나눠|가려|빼|올려|보내|알려|보여|봐|덧붙여|굵게 해|(?:추가|포함|표시|강조|정렬|설명|공유|답|말|${DOES.slice(3, -1)})해)`;
const HERE = `(?:같이|함께|꼭|따로|(?:맨 )?(?:위|아래|앞|뒤|옆)에|숫자로|${STYLE}|${PLACE})`;
const LANG_EN = '(?:korean|english|japanese|chinese|spanish|french|german|vietnamese)';
const STYLE_EN = `(?:(?:keep|make) (?:it|them) )?(?:(?:be|very) )?(?:short|brief|concise|simple|detailed|briefly|concisely)|(?:(?:write|answer|reply)(?: it)? )?in ${LANG_EN}|(?:in |use |as )?(?:(?:\\d|one|two|three|four|five) (?:short )?(?:bullets?|bullet points|lines?|sentences?)(?: max| each)?|bullets|bullet points|a (?:short )?(?:table|list)|plain language)|(?:(?:put|show|list) )?(?:the )?(?:most )?(?:urgent|important|newest|oldest|latest)(?: ones| issues| items)? first`;
const PARTS_EN = `(?:(?:the|a|an|all|any) )?(?:(?:${OF_EN}|(?:most )?urgent|most important|finished|merged|draft) ){0,2}(?:${DATA_EN}|ones|items|assignees?|authors?|owners?|senders?|due dates?|dates?|links?|titles?|names?|labels?|priority|sources?|numbers?|drafts?|newsletters?|ads|emojis?|jargon)`;
const ADD = new RegExp(`^(?:${[
  `${STYLE}(?:,? ${STYLE})*(?: (?:${PUT}|만들어|해)${GIVE})?`,
  `(?:${PARTS}(?:(?:과|와|,|이?랑) ${PARTS})?(?:[은는을를도만]|별로)? |${HERE} )(?:${HERE} ){0,2}${PUT}${GIVE}`,
  `(?:${PARTS}[은는을를도]? ?(?:넣|붙이|적|달|섞)|(?:이모지|이모티콘|링크|인사말|어려운 말|똑같은 말|(?:너무 )?길게)[은는을를도]? ?쓰|(?:추측|과장|(?:똑)?같은 말(?:은|을)? ?반복)(?:은|을)? ?하)지 ?(?:마요?|마세요|말아 ?(?:줘요?|주세요))`,
  `${PARTS}[은는을를도]? (?:맨 )?(?:위|앞)에`,
  `안녕(?:하세요)?|부탁(?:이|할 ?게|드릴 ?게) ?있어요?|고마워요?|고맙습니다|감사(?:합니다|해요)|(?:잘 |${LANG}로 )?부탁(?:해요?|드려요|드립니다|합니다)`,
  `(?:please )?(?:${STYLE_EN})(?:,? please)?|hi|hello|hey|please|thanks(?: a lot)?|thank you(?: so much| very much)?|much appreciated`,
  `(?:please )?(?:also |always )?(?:(?:include|add|mention|show|list|highlight|mark|skip|ignore|leave out|start with|focus on|do not (?:use|include|add|mention)|don't (?:use|include|add|mention)|no) (?:${PARTS_EN}(?: and ${PARTS_EN})?|anything (?:urgent|important))|(?:group|sort)(?: them| it)? by ${PARTS_EN}|(?:send|post|share) (?:it|them) (?:to|in|on|by) (?:slack|e?-?mail|(?:the |our )?(?:team )?channel))(?: too| as well| to each| at the top)?(?:,? please)?`,
].join('|')})$`);
const added = (x) => ADD.test(x) || (x.includes(', ') && x.split(/, (?:and |but |그리고 )?/).every((y) => ADD.test(y)));

/** 되풀이해 달라는 부탁 하나로 처음부터 끝까지 읽히는지 */
function asks(x, every) {
  if (x.length > MAX || (every !== 'week' && (LONGER[every] || LONGER.day).test(x))) return false;
  if (LOOKED.test(x) && (!(AT.test(x) || AT_IN_EN.test(x)) || ON_DAYS.test(x))) return false;
  if (LOOK_EN.test(x) && ON_DAYS.test(x)) return false;
  return [...KO, ...EN].some((re) => re.test(x));
}
/** 문장 하나가 부탁이거나, 쉼표나 띄어쓰기로 덧붙임을 이은 부탁인지("…정리해 줘, 짧게", "Hi, please …") */
function asksWithMore(x, every) {
  if (asks(x, every)) return true;
  if (x.length > MAX * 2) return false;
  return [...x.matchAll(/,? (?:and |but |그리고 )?/g)].some((m) => {
    const [a, b] = [x.slice(0, m.index), x.slice(m.index + m[0].length)];
    return (added(b) && asks(a, every)) || (added(a) && asks(b, every));
  });
}
/** s(소문자로 고른 글)가 되풀이해 달라는 부탁 하나와 덧붙임만으로 읽히는지. every: 읽은 되풀이(when.js) */
export function asksRepeat(s, every) {
  const parts = s.trim().replace(/(\d ?[ap])\.m\b\.?/g, '$1m').split(/[.!]+(?:\s+|$)|\n|(?<=\?)\s+/).map((x) => x.trim()).filter(Boolean);
  const rest = parts.filter((x) => !added(x));
  return rest.length === 1 ? asksWithMore(rest[0], every) : !rest.length && parts.some((x, i) => asksWithMore(x, every) && parts.every((y, k) => k === i || added(y)));
}
/** 스스로 때를 말하는 템플릿의 글 그대로인지: 봇이 되풀이할 일을 우리가 적은 글이에요 */
export const isOurs = (text) => ['weekly', 'deps'].some((id) => t(`bots.template.${id}.purpose`) === text.trim());
// hangul-ok-end
