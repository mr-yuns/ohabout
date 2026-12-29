// 폰 시트의 초점·말, 다른 작업의 승인 띠, 키보드가 떠 있는 낮은 화면의 승인 카드와 한도 카드
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone } from './support/screen.mjs';
import { en } from './support/dict.mjs';

const h = React.createElement;
const noop = () => {};
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** iPhone 처럼 단추를 눌러도 초점은 비어 있고, 문서가 누른 것만 알려요 */
function touches(s) {
  const on = [];
  const add = s.doc.addEventListener;
  s.doc.addEventListener = (type, fn, ...rest) => { if (type === 'pointerdown') on.push(fn); return add?.call(s.doc, type, fn, ...rest); };
  return (el) => { s.doc.activeElement = s.doc.body; for (const fn of on) fn({ type: 'pointerdown', target: el }); };
}

test('시트를 닫으면 초점이 연 단추로 돌아가요(iPhone 은 단추를 눌러도 초점을 주지 않아요)', async (t) => {
  const { Sheet } = await load('ui/parts.jsx');
  const s = await phone(t); const press = touches(s);
  const Page = ({ one = false, two = false }) => h(React.Fragment, null, h('button', { type: 'button' }, '더 보기'), h('button', { type: 'button' }, '다른 단추'),
    h(Sheet, { open: one, onClose: noop, title: '메뉴' }, h('button', { type: 'button' }, '이름 바꾸기')), h(Sheet, { open: two, onClose: noop, title: '이름' }, h('p', null, '글')));
  const at = () => (s.doc.activeElement === s.doc.body ? '' : s.doc.activeElement?.textContent);
  const show = async (p) => { await s.open(Page, p); await s.run(() => wait(60)); };
  await show({});
  press(s.button('더 보기'));
  await show({ one: true });
  assert.equal(s.doc.activeElement.closest('.sheet')?.getAttribute('aria-label'), '메뉴');
  await show({});
  assert.equal(at(), '더 보기');
  // 메뉴 시트의 줄로 연 시트: 아래 시트가 먼저 닫혀도 처음 단추로
  press(s.button('더 보기'));
  await show({ one: true });
  await show({ one: true, two: true });
  await show({ two: true });
  await s.run(() => wait(500));
  await show({});
  assert.equal(at(), '더 보기');
});

test('시트 안 칸이 스스로 초점을 잡아도(autoFocus) 닫으면 연 단추로 돌아가고 멈추지 않아요', { timeout: 20000 }, async (t) => {
  const { Sheet } = await load('ui/parts.jsx');
  const s = await phone(t); const press = touches(s);
  const Page = ({ open = false }) => h(React.Fragment, null, h('button', { type: 'button' }, '이름 바꾸기'), h(Sheet, { open, onClose: noop, title: '이름' }, h('input', { ref: (el) => { el?.focus(); } })));
  const show = async (p) => { await s.open(Page, p); await s.run(() => wait(60)); };
  await show({});
  press(s.button('이름 바꾸기'));
  await show({ open: true });
  await show({});
  assert.equal(s.doc.activeElement?.textContent, '이름 바꾸기');
});

test('시트가 닫힐 때: 위에 뜬 시트에서 쓰는 중이면 초점을 뺏지 않고, 확인 시트만 닫으면 열려 있는 아래 시트에 남아요', async (t) => {
  const { Sheet } = await load('ui/parts.jsx');
  const s = await phone(t); const press = touches(s);
  const Page = ({ one = false, two = false }) => h(React.Fragment, null, h('button', { type: 'button' }, '열기'),
    h(Sheet, { open: one, onClose: noop, title: '아래' }, h('button', { type: 'button' }, '삭제')), h(Sheet, { open: two, onClose: noop, title: '위' }, h('input', { type: 'text' })));
  const show = async (p) => { await s.open(Page, p); await s.run(() => wait(60)); };
  const sheetOf = () => s.doc.activeElement?.closest?.('.sheet')?.getAttribute('aria-label');
  await show({});
  press(s.button('열기'));
  await show({ one: true });
  press(s.button('삭제'));
  await show({ one: true, two: true });
  await show({ one: true });
  await s.run(() => wait(500));
  assert.equal(sheetOf(), '아래', '위 시트를 닫으면 아래 시트로');
  await show({ one: true, two: true });
  s.all('input')[0].focus();
  await show({ two: true });
  await s.run(() => wait(500));
  assert.equal(sheetOf(), '위', '아래가 닫혀도 쓰던 칸에 그대로');
});

test('작업 화면의 승인 띠: 다른 작업의 것이면 몇 건인지와 그 작업 이름을, 목록 위에서는 묻는 말 그대로', async (t) => {
  const { ApprovalStrip } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  const ask = (id, roomTitle) => ({ id, kind: 'tool', tool: 'Bash', canRespond: true, scope: { kind: 'solo', key: `k${id}` }, roomTitle, summary: 'npm test', detail: 'npm test' });
  const text = async (list, more) => { await s.open(ApprovalStrip, { list, onOpen: noop, ...more }); return s.all('.ap-strip-text')[0].children.map((x) => [x.textContent, x.getAttribute('class') || '']); };
  assert.deepEqual(await text([ask(1, '에이전트 · 장바구니 합계')], { elsewhere: true }), [['다른 작업 1개가 답을 기다려요', ''], ['장바구니 합계', '']], 'Mac 이 붙이는 "에이전트 · "는 뗌');
  assert.equal(s.all('.ap-strip')[0].getAttribute('aria-label'), '다른 작업 1개가 답을 기다려요, 장바구니 합계, 열기');
  // 채널·서비스 봇의 것이나 질문은 "다른 작업의 승인"이 아니에요: 묻는 글과 온 곳
  const room = { ...ask(3, '배포 준비'), scope: { kind: 'room', roomId: 7 } };
  assert.deepEqual(await text([room], { elsewhere: true, rooms: [{ id: 7, title: '배포 준비' }] }), [['이 명령을 실행할까요?', ''], ['‘배포 준비’ 채널', '']]);
  assert.deepEqual((await text([{ ...ask(4, ''), svcBot: { botId: 2, botName: '리뷰 봇' } }], { elsewhere: true }))[1], ['리뷰 봇', '']);
  const question = await text([{ ...ask(5, '에이전트 · 색 정하기'), kind: 'choice', questions: [{ question: '어느 색?' }] }], { elsewhere: true });
  assert.doesNotMatch(question[0][0], /승인/);
  assert.equal(question[1][0], '색 정하기');
  assert.deepEqual(await text([ask(1, '가'), room], { elsewhere: true }), [['다른 작업 2개가 답을 기다려요', '']]);
  assert.deepEqual(await text([ask(1, '가'), ask(2, '나')], { elsewhere: true }), [['다른 작업 2개가 답을 기다려요', '']]);
  // 질문이 섞이면 승인이라고 하지 않아요(다른 작업의 것이든 여기 것이든)
  const answer = { ...ask(6, '색 정하기'), kind: 'choice', questions: [{ question: '어느 색?' }] };
  assert.deepEqual(await text([ask(1, '가'), answer], { elsewhere: true }), [['다른 작업 2개가 답을 기다려요', '']]);
  assert.deepEqual(await text([ask(1, '가'), answer]), [['답을 기다리는 작업 2개', '']]);
  assert.deepEqual(await text([ask(1, '장바구니 합계')]), [['이 명령을 실행할까요?', ''], ['npm test', 'mono']]);
  assert.equal(en('mobile.approvals.otherTasks', { n: 1 }), '1 other task is waiting on you');
  assert.equal(en('mobile.approvals.otherTasks', { n: 3 }), '3 other tasks are waiting on you');
  // 지금 보는 작업·서비스 봇의 것은 띠에서 빠지므로(stripApprovals) 그 화면에 남은 것은 모두 다른 작업의 것이에요
  assert.match(read('ui/MobileApp.jsx'), /<ApprovalStrip list=\{stripList\} elsewhere=\{!!seen\} rooms=\{rooms\}/);
});

test('칸 이름에 "(선택)"을 같은 크기로 붙이지 않아요: 새 워크스페이스는 작은 글, 계정은 Mac 처럼 이름만(DP-13)', () => {
  const space = read('ui/Workspace.jsx');
  for (const key of ['descLabel', 'initialMembers']) assert.match(space, new RegExp(`\\{t\\('space\\.\\w+\\.${key}'\\)\\} <small>\\{t\\('ui\\.optional'\\)\\}</small>`));
  assert.match(read('ui/Me.jsx'), /label=\{t\('account\.profile\.title'\)\}[^]*label=\{t\('account\.profile\.status'\)\}/);
});

test('키보드가 떠 있는 동안: 한도 카드는 한 줄, Mac 에서만 답하는 카드의 단추도 아래에 붙어 잘리지 않아요', () => {
  const tasks = read('ui/tasks.css'); const permit = read('ui/permit.css');
  assert.match(tasks, /html\.kb-fit :is\(\.ai-limit-line2, \.ai-limit-note, \.ai-limit-actions\) \{ display: none; \}/);
  assert.match(tasks, /html\.kb-fit \.ai-limit-body > b \{[^}]*white-space: nowrap/);
  assert.match(permit, /\.ai-dock > \.pm-card > \.ap-btns \{ position: sticky; bottom: 0;/);
  assert.match(read('ui/Approvals.jsx'), /<div className="ap-btns one"><button type="button" className=\{`btn ap-card-open/);
  assert.match(permit, /\.pm-card > :is\(\.ap-card-sum, \.ap-card-mac\) \{ flex: 0 1 auto; min-height: 0; overflow-y: auto; \}/, '글은 감추지 않고 굴러가요');
  assert.match(permit, /\.large-text\.kb-fit \.ai-composer \.composer-tools \{ flex-wrap: nowrap; \}/);
});

test('날짜·시각 칸은 다른 칸과 같은 모양: iOS 기본 모양을 걷어 줄 폭을 따르고 글은 왼쪽(S2I-09)', () => {
  const css = read('mobile.css');
  const rule = css.match(/input:is\(\[type="date"\], \[type="time"\], \[type="datetime-local"\]\) \{([^}]*)\}/)?.[1] || '';
  for (const line of ['appearance: none', '-webkit-appearance: none', 'min-width: 0', 'max-width: 100%', 'text-align: start']) assert.ok(rule.includes(`${line};`), line);
  assert.match(css, /input::-webkit-date-and-time-value \{ margin: 0; text-align: start; \}/);
  assert.match(css, /\.time-row label \{ flex: 1; min-width: 0;/, '시작·끝 두 칸이 반씩');
});

test('입력칸 카드의 초점 테두리는 글 칸에 쓰는 동안만: ＋ 단추로 초점이 돌아와도 켜지지 않아요(S2I-05)', () => {
  const css = read('ui/composer.css');
  assert.match(css, /\.composer-card:has\(textarea:focus\) \{ border-color: var\(--accent\);/);
  assert.doesNotMatch(css, /\.composer-card:focus-within/);
  for (const file of ['ui/Composer.jsx', 'ui/MobileMessageEdit.jsx', 'ui/Ask.jsx', 'ui/AiParts.jsx', 'ui/SvcBots.jsx']) assert.match(read(file).split('className={`composer-card').at(-1).split('className="composer-card"').at(-1), /<(?:Auto)?[tT]extarea/, file);
});

test('처음 설정의 견본 알림: 뒤 카드의 바탕은 비치지 않고 글만 흐려요(S2I-01)', () => {
  const css = read('ui/setupm.css');
  for (const rule of css.match(/\.m-pushdemo \.pn(?::nth-child\(\d\))? \{[^}]*\}/g)) assert.doesNotMatch(rule, /opacity/, rule);
  assert.match(css, /\.m-pushdemo \.pn \{[^}]*background: var\(--m-card\);/);
  assert.match(css, /\.m-pushdemo \.pn:nth-child\(1\) > \* \{ opacity: \.55; \}/);
});

test('승인 띠는 떠 있는 카드: 옆의 공지 칩·Mac 꺼짐 띠와 같은 좌우 여백과 둥글기(D-46)', () => {
  const css = read('mobile.css'); const room = read('ui/room.css');
  const rule = (src, sel) => src.match(new RegExp(`(?:^|\\n)${sel.replace(/[.+*()[\]]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] || '';
  const strip = rule(css, '.ap-strip');
  assert.doesNotMatch(strip, /width: 100%/, '화면 끝까지 차지 않아요');
  for (const line of ['min-height: var(--tap)', 'border-radius: var(--r-band)', 'margin: 0 calc(var(--gut) + var(--right)) 8px calc(var(--gut) + var(--left))']) assert.ok(strip.includes(`${line};`), line);
  assert.match(rule(css, '.mac-banner'), /min-height: var\(--tap\); margin: 0 calc\(var\(--gut\) \+ var\(--right\)\) 8px calc\(var\(--gut\) \+ var\(--left\)\);[^}]*border-radius: var\(--r-band\);/);
  assert.match(rule(css, '.ap-strip:has(+ .mac-row)'), /margin-bottom: 0;/);
  assert.match(rule(css, 'html.kb-fit .ai-screen > :is(.ap-strip, .mac-banner):has(+ .msg-area)'), /margin-bottom: 0;/, '키보드가 떠 있을 때 띠가 차지하는 높이는 전과 같아 승인 카드가 줄지 않아요');
  // 채널·DM·스레드도 에이전트·서비스 봇 대화와 같은 상자 없는 머리: 띠·공지 칩은 같은 여백, 머리에 따로 둔 카드·여백 없음
  assert.ok(rule(room, '.room-screen > .room-chips').includes('margin: 0 calc(var(--gut) + var(--right)) 8px calc(var(--gut) + var(--left));'));
  for (const src of [css, room, read('ui/chatsFidelity.css')]) assert.doesNotMatch(src, /(?:^|\n)\.room-screen (?:> )?\.(?:bar(?:::before|\.solid)?|ap-strip)[ ,]/);
  assert.match(css, /\.bar\.solid:has\(\+ :is\(\.ap-strip, \.room-chips, \.mac-banner\)\) \{ background: transparent;/);
  // 에이전트 탭 목록 위의 띠도 같은 둥글기(따로 정하지 않아요)
  assert.doesNotMatch(rule(css, '.ap-strip.inline'), /radius|padding/);
});

test('머리 아래 띠가 생기거나 사라져도 올려 읽던 글은 그 자리, 맨 아래를 보던 중이면 맨 아래(D-46)', async () => {
  const { followGrowth, holdTop } = await load('ui/followGrowth.js');
  let top = 300; // 브라우저처럼 끝에 걸려요
  const box = { get scrollTop() { return (top = Math.min(top, 1300 - this.clientHeight)); }, set scrollTop(v) { top = v; }, scrollHeight: 1300, offsetHeight: 600, clientHeight: 600, parentNode: { offsetTop: 121 }, getBoundingClientRect: () => ({ top: 121 }) };
  const heights = new WeakMap();
  const strip = (on, near) => { box.parentNode.offsetTop = on ? 173 : 121; box.offsetHeight = box.clientHeight = on ? 548 : 600; followGrowth(box, [{ target: box }], heights, near); };
  followGrowth(box, [{ target: box }], heights, false);
  assert.equal(box.scrollTop, 300, '처음 잰 것은 옮겨진 것이 아님');
  strip(true, false); assert.equal(box.scrollTop, 352);
  strip(false, false); assert.equal(box.scrollTop, 300);
  box.scrollTop = 700; strip(true, true); assert.equal(box.scrollTop, 752, '맨 아래 글이 가리지 않게');
  strip(false, true); assert.equal(box.scrollTop, 700, '늘어난 칸의 맨 아래 그대로');
  box.offsetHeight = box.clientHeight = 400; box.scrollTop = 500; followGrowth(box, [{ target: box }], heights, false);
  assert.equal(box.scrollTop, 500, '아래에서 줄면(여러 줄 입력) 그대로');
  holdTop({ ...box, parentNode: null }); // 화면에서 빠진 목록
  // 에이전트 작업·작업 공간·서비스 봇 화면도 같은 함수로
  for (const file of ['ui/AiParts.jsx', 'ui/SvcBots.jsx']) assert.match(read(file), /holdTop\(el\); if \(near(?:Bottom)?\.current\) toEnd\(el\);/, file);
});

test('숫자 배지: 큰 글씨에서 숫자가 동그라미 아래로 밀리지 않게 글자를 따라 커져요', () => {
  for (const [file, sel] of [['ui/chatsFidelity.css', '.bar-side .bar-back-n'], ['mobile.css', '.sheet-item-n']]) {
    const css = read(file); const rule = css.slice(css.indexOf(`\n${sel} {`)).split('}')[0];
    assert.match(rule, / min-width: var\(--h-count\); height: var\(--h-count\);/, sel);
    assert.match(rule, / line-height: 1;/, sel); // 줄 높이가 동그라미보다 크면 아래로 넘쳐요(28px 에서 20 안에 31)
  }
});
