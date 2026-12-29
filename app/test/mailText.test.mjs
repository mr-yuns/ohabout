// 바깥 사람이 보낸 메일을 읽는 식: 긴 메일에서도 길이에 비례하는 시간만 걸리고, 결과는 예전 식과 한 글자도 다르지 않아요(숨긴 글을 거르는 것이 느슨해지지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mailPlain } from '../core/hookPresets/google.mjs';
import { addressOf, nameOf, parseMessage } from '../electron/serviceBots/google/gmail.mjs';

// ---------- 예전 식(견줄 기준). 고치지 마세요
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function oldMailPlain(html) {
  let t = String(html);
  t = t.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|title|template|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const hidden = /<([a-z][a-z0-9]*)\b(?=[^>]*(?:\bhidden\b|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9])|opacity\s*:\s*0(?![.\d]*[1-9])|max-height\s*:\s*0(?![.\d]*[1-9])))[^>]*>[\s\S]*?<\/\1\s*>/gi;
  for (let i = 0; i < 5 && hidden.test(t); i++) t = t.replace(hidden, ' ');
  t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section)>/gi, '\n').replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return t.trim();
}
const oldAddressOf = (v) => (/<([^<>\s@]+@[^<>\s]+)>/.exec(String(v || ''))?.[1] || /[^\s<>"]+@[^\s<>"]+/.exec(String(v || ''))?.[0] || '').toLowerCase();
const oldNameOf = (v) => String(v || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim() || oldAddressOf(v);

const HIDE = ['hidden', ' hidden', 'HIDDEN=""', 'xhidden', 'hidden-x', 'data-hidden="1"', 'style="display:none"', "style='display : NONE'", 'style="visibility:hidden"', 'style="font-size:0"', 'style="font-size:0.0px"', 'style="font-size:0.5em"', 'style="font-size:010"',
  'style="opacity:0"', 'style="opacity : 0.9"', 'style="max-height:0;overflow:hidden"', 'style="max-height:00"', 'style="display:\nnone"', 'style="display:block"'];
const MAILS = [
  '', '<', '>', '<>', '< >', '<!-->', '<!--->', '<!---->', '<!--a', '<!--a-->b-->c', '<!--<!--a-->b', '<!-- <div hidden> -->보임</div>', '<div hidden><!-- </div> -->숨김</div>보임',
  '<script>a</script>b', '<script>a</script >b', '<script>a</script x>b', '<script a</script>b', '<scripts>a</scripts>b', '<script-x>a</script>b', '<SCRIPT>a</Script>b', '<style><script></style>a</script>b', '<head><title>a</title></head>b', '<svg><title>a</svg>b</title>c', '<script>a',
  '<visibility:hidden>a</visibility>b', '<display:none>a</display>b', '<hidden>a</hidden>b', '<div hidden', '<div hidden>a', '<div hidden>a</div', '<div hidden>a</div\n>b', '<div hidden>a</p>b</div>c',
  '<div a="<b>" hidden>x</div>y', '<div a=">" hidden>x</div>y', '<div <p hidden>x</p>y</div>z', '<p <p hidden>x</p>y</p>z', '<b <i hidden>x</i>y', '<div/hidden>a</div>b', '<div_a hidden>a</div>b', '<h1 hidden>a</h1>b</h>c', '<h hidden>a</h1>b</h>c',
  '<div hidden><div hidden>a</div>b</div>c', '<div hidden>1<div hidden>2<div hidden>3<div hidden>4<div hidden>5<div hidden>6</div>5</div>4</div>3</div>2</div>1</div>0',
  ...['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'object'].map((n) => `<${n} a>숨김</${n}>보임`),
  // 안쪽을 지워야 닫는 꼬리가 되는 것이 겹침: 다섯 번까지만 되풀이해요
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => Array.from({ length: n }).reduce((inner, _, i) => `<b${i} hidden>숨김${i}</b${i} ${inner}>`, '') + '보임'),
  '<a hidden><b hidden></a>x</b>y', '<div hidden></div><div>보임</div><span hidden>숨김</span>', '&lt;div hidden&gt;a&lt;/div&gt;', '&#60;b&#x3e; &#0; &#x110000; &#xffffffffff; &nope; &AMP; &amp;lt;', '<p>a&nbsp;&nbsp;b</p>\u200b<br/>c<br >d<BR\n/>e<li>f<li class="x">g<lis>h<li', '가<나>다</나>', '<\u017fcript>a</\u017fcript>b', '\ud83d<b>\ude00</b>',
  ...HIDE.flatMap((h) => [`<div ${h}>숨김</div>보임`, `<div class="x" ${h} id=y>숨김<p>또</p></div>보임`, `<div>${h}</div>`, `<span ${h}><span>a</span>b</span>c`, `<div${h}>a</div>b`]),
];
const TOKENS = ['<div>', '<div ', '<div', '</div>', '</div ', '</div >', '<p>', '<p ', '</p>', '<b ', '</b>', '<h1 ', '</h1>', '<li>', '<li ', '<li', '</li>', '<br>', '<br', '<br/>', '<script>', '<script ', '</script>', '<style>', '</style >', '<title', '</title>', '<svg ', '</svg>', '</', '<', '>', '>', '>', '"', "'", '=', '/',
  '<!--', '-->', '--', '!', ...HIDE, 'visibility:', 'display:', 'none', ': ', '0', '.5', '1', 'a', '_', '글', '\n', ' ', '\t', '\u00a0', '\u200b', '\u00ad', '&lt;', '&#62;', '&#x3c;', '&nbsp;', '&', ';', '<x>', '</x>', '<DIV ', '</DIV>'];
// 같은 씨앗이면 같은 글(떨어지면 다시 만들어 볼 수 있게)
function randomTexts(tokens, count, max, seed) {
  let s = seed;
  const next = (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  return Array.from({ length: count }, () => Array.from({ length: 1 + next(max) }, () => tokens[next(tokens.length)]).join(''));
}
const same = (now, before, texts) => { for (const t of texts) if (now(t) !== before(t)) assert.equal(now(t), before(t), JSON.stringify(t)); };

test('메일 HTML 을 글로 바꾼 결과가 예전 식과 같아요(숨긴 글·겹친 꼬리·닫지 않은 꼬리·주석·엔티티)', () => {
  const texts = [...MAILS, ...MAILS.flatMap((a) => MAILS.map((b) => a + b)), ...randomTexts(TOKENS, 60000, 24, 20261226), ...randomTexts(TOKENS, 1500, 400, 7)];
  same(mailPlain, oldMailPlain, texts);
  const hid = texts.filter((t) => oldMailPlain(t) !== oldMailPlain(t.replace(/hidden|none|:\s*0/gi, 'x'))).length;
  assert.ok(hid > 5000, `숨긴 글을 거른 메일이 넉넉히 섞여 있음(${hid})`);
});

test('보낸 사람의 주소와 이름도 예전 식과 같아요', () => {
  const parts = ['<', '>', '"', '@', 'a', 'b@c.d', 'Kim', ' ', '\t', '<a@b.c>', '<a@>', '@@', '김', ',', '\u00a0', 'A@B'];
  const texts = ['', undefined, null, 'Kim <kim@x.com>', '"Kim, A" <KIM@x.com>', 'kim@x.com', '<kim@x.com', '<<kim@x.com>>', '@a', 'a@', '@a@b', ...randomTexts(parts, 40000, 10, 99)];
  same(addressOf, oldAddressOf, texts);
  same(nameOf, oldNameOf, texts);
});

test('10만 자짜리 메일에서도 길이의 제곱으로 느려지지 않아요', () => {
  const long = (unit, before = '', after = '') => before + unit.repeat(Math.ceil(100000 / unit.length)) + after;
  const read = (html) => parseMessage({ payload: { mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } } }).body;
  const cases = [ // 예전 식으로는 하나에 0.3초 ~ 27초
    ...['<', '<<', '<li', '<p', '<br', '<br ', '<title', '<div', '<div ', '<style', '<a ', '<!--', '<script>', '<div hidden>', '<div hidden', '</div '].map((u) => [read, long(u, '', 'x')]),
    [read, long('<b ', '<script>', '>')], [read, long('hidden ', '<div ')], [read, long('<i hidden>', '', '</b>')], [read, long('<b hidden><i hidden></b>')],
    [addressOf, long('a')], [addressOf, long('<a@')], [addressOf, long('a@ ')], [nameOf, long('<')], [nameOf, long('가')],
  ];
  for (const [fn, t] of cases) {
    let best = Infinity;
    for (let i = 0; i < 12 && best > 60; i++) { const at = performance.now(); fn(t); best = Math.min(best, performance.now() - at); }
    assert.ok(best < 60, `${JSON.stringify(t.slice(0, 24))}…: ${Math.round(best)}ms`);
  }
});
