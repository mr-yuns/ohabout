// 사람에게 보이지 않는 글을 빼는 규칙. 방 핵심의 순수 함수만 둬요(server/src/hookPresets/seenText.mjs 는 같은 사본: hookPresets.test.mjs 가 견줌).
//   dropUnseen·hasUnseen  폭 없는 글자·방향 바꾸는 글자 같은 숨은 글자
//   dropHidden            GitHub·GitLab 이 그리지 않는 글(<!-- … --> 와 그 밖의 숨은 메모)
// AI 는 이런 글도 그대로 읽어서, 사람에게는 안 보이는 지시를 숨길 수 있어요. 서버는 봇 부르기를 찾기 전에, 앱은 승인 화면과 봇에게 줄 글을 만들 때(policy.mjs extParts) 여기를 지나요.
// 여기서 다 막지는 못해요(링크 주소·그림 설명·태그 속성). 그래서 승인 화면에서 봇이 받을 글을 그대로 펼쳐 볼 수 있어요.
// 시험: app/test/svcHiddenText.test.mjs

// ---------- 숨은 글자

// 태그 글자, 폭 없는 글자, 방향 바꾸는 글자, 빈칸으로만 보이는 채움 글자, 줄바꿈·탭이 아닌 제어 문자. 남기는 것(SEEN)은 셋이에요.
// 1. 그림 문자(이모지)를 잇거나 꾸미는 데 쓴 것. 태그 글자로 된 국기는 정해진 셋(잉글랜드·스코틀랜드·웨일스)만.
const PICTURE = '\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?';
const flag = (code) => `\\u{1F3F4}${[...code].map((c) => `\\u{E00${c.charCodeAt(0).toString(16)}}`).join('')}\\u{E007F}`;
// 2. 철자에 쓰는 이음 글자(RFC 5892 부록 A.1·A.2): 인도계는 virama 바로 뒤의 ZWNJ·ZWJ, 아랍계는 이어지는 두 글자 사이의 ZWNJ. 하나만 남겨요.
//    이음 글자인지부터 봐요: 앞을 되짚는 것을 글자마다 하면 발음 부호가 길게 이어진 글에서 제곱으로 느려져요.
//    벵골어의 র‍্য 는 ZWJ 가 virama 앞에 와요(유니코드 표준 12.2). 글자 목록은 유니코드 자료에서 뽑았어요: Canonical_Combining_Class=Virama, 아랍 문자의 Joining_Type L·D 와 R.
const VIRAMA = '\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D3B\u0D3C\u0D4D\u0DCA\u0E3A\u0EBA\u0F84\u1039\u103A\u1714\u1715\u1734\u17D2\u1A60\u1B44\u1BAA\u1BAB\u1BF2\u1BF3\u2D7F\uA806\uA82C\uA8C4\uA953\uA9C0\uAAF6\uABED\u{10A3F}\u{11046}\u{11070}\u{1107F}\u{110B9}\u{11133}\u{11134}\u{111C0}\u{11235}\u{112EA}\u{1134D}\u{113CE}-\u{113D0}\u{11442}\u{114C2}\u{115BF}\u{1163F}\u{116B6}\u{1172B}\u{11839}\u{1193D}\u{1193E}\u{119E0}\u{11A34}\u{11A47}\u{11A99}\u{11C3F}\u{11D44}\u{11D45}\u{11D97}\u{11F41}\u{11F42}\u{1612F}';
const JOINS_ON = '\u0620\u0626\u0628\u062A-\u062E\u0633-\u063F\u0641-\u0647\u0649\u064A\u066E\u066F\u0678-\u0687\u069A-\u06BF\u06C1\u06C2\u06CC\u06CE\u06D0\u06D1\u06FA-\u06FC\u06FF\u0750-\u0758\u075C-\u076A\u076D-\u0770\u0772\u0775-\u0777\u077A-\u077F\u0886\u0889-\u088D\u088F\u08A0-\u08A9\u08AF\u08B0\u08B3-\u08B8\u08BA-\u08C8';
const JOINS_BACK = '\u0622-\u0625\u0627\u0629\u062F-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06C0\u06C3-\u06CB\u06CD\u06CF\u06D2\u06D3\u06D5\u06EE\u06EF\u0759-\u075B\u076B\u076C\u0771\u0773\u0774\u0778\u0779\u0870-\u0882\u088E\u08AA-\u08AC\u08AE\u08B1\u08B2\u08B9';
const JOINERS = `(?=[\\u200C\\u200D])(?:(?<=[${VIRAMA}]).|(?<=[\\u09B0\\u09F0])\\u200D(?=\\u09CD\\u09AF)|(?=\\u200C)(?<=[${JOINS_ON}]\\p{Mn}*).(?=\\u200C*\\p{Mn}*[${JOINS_ON}${JOINS_BACK}]))`;
// 3. 유니코드는 서식 글자로 나누지만 눈에 보이는 글자(아랍어 절·쪽·해 표시 등, Prepended_Concatenation_Mark)
const VISIBLE = '[\\u0600-\\u0605\\u06DD\\u070F\\u0890\\u0891\\u08E2\\u{110BD}\\u{110CD}]';
const SEEN = `[0-9#*]\\uFE0F?\\u20E3|${['gbeng', 'gbsct', 'gbwls'].map(flag).join('|')}|${PICTURE}(?:\\u200D${PICTURE})*|${JOINERS}|${VISIBLE}`;
const UNSEEN = '[\\p{Cf}\\p{Default_Ignorable_Code_Point}\\p{Co}\\p{Cs}\\p{Zl}\\p{Zp}\\u2800]|[^\\P{Cc}\\n\\t]';
const SEEN_OR_NOT = new RegExp(`(${SEEN})|${UNSEEN}`, 'gu');
const ANY_UNSEEN = new RegExp(UNSEEN, 'u');
/** 보이지 않는 글자를 뺀 글. 빈 점자(U+2800)와 한글 채움 글자(U+3164·U+FFA0)는 빈칸으로 보여서 빈칸으로 바꿔요. */
export const dropUnseen = (text) => {
  const s = String(text ?? '');
  return ANY_UNSEEN.test(s) ? s.replace(SEEN_OR_NOT, (all, seen) => seen || (/[\u2800\u3164\uFFA0]/.test(all) ? ' ' : '')) : s;
};
/** 사람이 보고 확인할 수 없는 글자가 들어 있는지 */
export const hasUnseen = (text) => dropUnseen(text) !== String(text ?? '');

// ---------- 숨은 메모

// 주석의 닫는 표시를 헷갈리게 하지 않는 태그(다 쓴 것만). 다른 태그·선언·덜 쓴 태그가 앞에 있으면 여러 줄 주석의 끝을 믿지 않아요
const PLAIN_TAG = /<\/?(?:a|b|br|code|details|div|em|h[1-6]|hr|i|img|kbd|li|ol|p|picture|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul|video)(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'=<>`]+))?)*\s*\/?>/gi;
// 주석 말고 순전히 숨기는 데 쓰는 꼴과 그 닫는 표시. 닫는 표시 뒤는 보지 않아 긴 글에서도 느려지지 않아요
const NOTES = [[/<\?[^]*?\?>/g, '?>'], [/<!\[CDATA\[[^]*?\]\]>/g, ']]>'], [/<![A-Za-z][^>]*>/g, '>']];
// [//]: # (메모). 닫지 않았으면 문단 끝까지
const LINK_NOTE = /^[ \t>]*\[[^\]\n]+\]:[ \t]*(?:#|<>)[ \t]+["'(](?:.*[)"'][ \t]*$|.*(?:\n(?![ \t>]*$).+)*)/gm;

/** 줄 앞의 들여쓰기와 목록 표시(겹쳐도). 그 뒤에서 울타리나 인용이 열릴 수 있어요 */
export const LEAD = '(?:\\s{0,3}|\\s*(?:(?:[-*+]|\\d{1,9}[.)])\\s{1,4})+)';
const FENCE = new RegExp(`^(${LEAD})(\`{3,}|~{3,})([^]*)$`);
/** 코드 울타리(```·~~~)를 줄마다 따라가요. 부르기 찾기(github.mjs readable)와 dropHidden 의 lost 가 함께 써요. 무엇을 숨은 글로 볼지는 이것으로 정하지 않아요 */
export class Fence {
  open = null; // 열린 울타리 { mark, at: 목록 표시 뒤에서 열었으면 그 표시의 칸 + 1 }
  /** 이 줄이 울타리에 든 줄인지(여닫는 줄도) */
  has(line) {
    const from = line.search(/\S/);
    if (this.open && (from < 0 || from >= this.open.at)) {
      const end = /^(\s*)(`{3,}|~{3,})\s*$/.exec(line);
      if (end && (this.open.at || end[1].length < 4) && end[2].startsWith(this.open.mark)) this.open = null;
      return true;
    }
    this.open = null; // 목록이 끝나면 그 안에서 연 울타리도 끝나요
    const [, lead, mark, info] = FENCE.exec(line) || [];
    if (!mark || (mark[0] === '`' && info.includes('`'))) return false; // 한 줄에 다 쓴 ```…``` 는 줄 코드예요
    this.open = { mark, at: lead.trim() ? lead.trimEnd().length : 0 };
    return true;
  }
}

// GitLab 이 코드로 그리는 머리말 묶음을 여는 줄과 닫는 줄(GitLab 소스 lib/gitlab/front_matter.rb). 글 맨 위에서만 열리지만, 여기 오는 글은 제목 뒤에 이어 붙인 것도 있어 빈 줄 뒤도 봐요
const BLOCK = /^(?:---|\+\+\+|;;;)/;
const BLOCK_END = /^(?:---|\+\+\+|;;;|\.{3}\s*$)|\$\$|```/;
const AFTER = /^\s*$|coding:/; // 이런 줄 뒤에서도 묶음이 열려요
const dropNotes = (raw, notes = NOTES, seen = () => {}) => {
  let text = raw;
  for (const [re, close] of notes) { const n = text.lastIndexOf(close) + close.length; text = text.slice(0, n).replace(re, (m) => { seen(m); return ''; }) + text.slice(n); }
  return text.replace(LINK_NOTE, '');
};
/** 닫힌 주석과 메모만 뺀 글(닫지 않은 것은 남겨요). 코드로 쓴 여는 표시 뒤에서 부른 것이 있었는지 볼 때만 써요 */
export const dropClosed = (text) => dropNotes(text, [[/<!--[^]*?-->/g, '-->'], ...NOTES]);

/**
 * GitHub·GitLab 이 그리지 않는 글을 뺀 글 → { text, lost: 보이는 글도 함께 빠졌을 수 있음 }.
 * 코드 안인지는 가리지 않아요(가리는 규칙은 속일 길이 자꾸 나왔어요): 코드 안에 글로 쓴 주석도 빠져요.
 * 한 줄에서 닫힌 주석은 그것만 빼요. 여러 줄 주석은 줄 맨 앞에서 열렸고, 앞에 헷갈리는 태그가 없고, 사이에 다른 여는 표시가 없을 때만 닫는 표시를 믿어요. 아니면 끝까지 빼요.
 * 앞에 코드 블록이 있었으면 여는 표시가 글로 쓴 것일 수 있어서, 건너뛴 줄의 태그도 봐요.
 * GitLab(source)은 빈 줄 뒤의 --- 묶음과 $$ 수식도 코드로 그릴 수 있어요. 가름줄은 양식에 흔해서, 건너뛴 줄에서 그 묶음이 닫힐 때만 봐요.
 * 묶음이 닫히자마자 또 여는 줄에 적은 닫는 표시는 주석을 닫지 않으니 믿지 않아요.
 */
export function dropHidden(raw, source = '') {
  const src = String(raw ?? '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const out = [];
  let lost = false, html = false, odd = false; // html: 빈 줄까지 태그가 이어짐 · odd: 헷갈리는 태그가 있었음
  const code = new Fence(); // lost 를 정할 때만 써요
  let fenced = BLOCK.test(src); // 앞에 코드로 보이는 블록이 있었을 수 있음(GitLab 은 맨 위 --- 묶음도 코드로 그려요)
  let block = false; // 앞에 GitLab 의 --- 묶음이나 $$ 를 여는 줄이 있었음
  const tags = (l) => { html ||= /<[A-Za-z/]/.test(l); odd ||= /<[A-Za-z/?!]/.test(l.replace(PLAIN_TAG, '')); };
  const blank = (l) => { if (/^[ \t]*$/.test(l)) html = false; }; // 폼피드 같은 다른 빈 글자는 마크다운의 빈 줄이 아니에요
  const mayShow = (l) => !!code.open || /`|~~~|^(?: {4}|\t)/m.test(l);
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    let kept = '';
    let from = 0;
    code.has(line);
    block ||= source === 'gitlab' && ((AFTER.test(lines[i - 1] ?? '') && BLOCK.test(line)) || /^ {0,3}\$\$/.test(line));
    blank(line);
    if (line.includes('<!--')) lost ||= mayShow(line);
    for (let at; (at = line.indexOf('<!--', from)) >= 0;) {
      kept += line.slice(from, at);
      let end = line.indexOf('-->', at + 2);
      if (end < 0) {
        const mark = /<!--|-->|^ {0,3}>{3}/; // >>> 는 GitLab 의 여러 줄 인용
        let j = at || html || odd ? lines.length : i + 1;
        while (j < lines.length && !mark.test(lines[j])) j += 1;
        end = lines[j]?.search(mark) ?? -1;
        const inside = end >= 0 && (fenced || block) ? [line.slice(4), ...lines.slice(i + 1, j), lines[j].slice(0, end)] : [];
        const opens = block && BLOCK.test(lines[j]);
        let k = j - 1;
        while (opens && k > i && AFTER.test(lines[k])) k -= 1;
        if (end < 0 || (opens && k > i && BLOCK_END.test(lines[k])) || !lines[j].startsWith('-->', end)) { lost = true; line = ''; lines.length = i; break; }
        if (fenced || inside.some((l) => BLOCK_END.test(l))) inside.forEach((l, n) => { if (n < j - i) blank(l); tags(l); }); // 마지막 것은 --> 앞의 글이라 빈 줄이 아니에요
        i = j;
        line = lines[j];
      }
      if (at && line.slice(at, end).includes('|')) lost = true; // 표의 칸을 넘으면 화면에 보이던 글이에요
      from = end + 3;
    }
    kept += line.slice(from);
    tags(kept);
    fenced ||= /```|~~~/.test(line);
    out.push(kept);
  }
  const plain = out.join('\n');
  const text = dropNotes(plain, NOTES, (m) => { lost ||= m.includes('|'); });
  return { text, lost: lost || (text !== plain && mayShow(plain)) };
}
