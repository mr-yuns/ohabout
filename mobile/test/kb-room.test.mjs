import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');

let kbRoom = null;
/** 칸 높이만 셈하는 화면: 목록은 띠·머리 둘째 줄·카드·입력칸이 쓰고 남은 자리예요. free: 띠를 뺀 높이(입력칸 포함). card: [내용 높이, 가장 낮은 높이]. pad: 대화가 다 가려져도 남는 목록의 위아래 여백 */
function screenOf({ free, bands = {}, sub = 0, rem = 16, line = 40, content = 2000, card = null, pad = 0 }) {
  const height = {};
  const calls = [];
  const fold = () => Number(screen.dataset.kbFold) || 0;
  const at = (name) => (fold() >= (name === 'ap-strip' ? 3 : 1) ? 0 : bands[name]);
  const above = () => Object.keys(bands).reduce((sum, n) => sum + at(n), 0) + (fold() >= 2 ? 0 : sub);
  let text = line; // 글이 다 보이는 높이
  const field = { value: '', get scrollHeight() { return Math.max(text, field.offsetHeight); }, get offsetHeight() { return height.field ?? line; } };
  let more = 0; // 입력칸 묶음에 붙은 것(사진·답장 줄)의 높이
  const left = () => free - above() - field.offsetHeight - more;
  const cardAt = () => (card ? Math.min(card[0], Math.max(card[1], left())) : 0);
  const box = {}; // card: 지금 떠 있는 카드(answer() 하면 없어짐)
  box.card = card && { minHeight: `${card[1]}px`, get offsetHeight() { return cardAt(); } };
  const area = { get offsetTop() { return 100 + above(); }, get offsetHeight() { return Math.max(0, left() - cardAt()); } };
  let top = 0;
  const list = {
    isConnected: true, parentNode: area, scrollHeight: content, dispatchEvent() {}, querySelectorAll: () => [],
    get clientHeight() { return Math.max(pad, area.offsetHeight); }, get offsetHeight() { return this.clientHeight; },
    get scrollTop() { return Math.min(top, this.scrollHeight - this.clientHeight); }, set scrollTop(v) { top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); calls.push(top); },
  };
  const dock = { contains: (el) => el === field, querySelector: () => field, get offsetTop() { return area.offsetTop + area.offsetHeight + cardAt(); }, get offsetHeight() { return field.offsetHeight + more; } };
  const bandOf = (n) => ({ get offsetHeight() { return n === 'ap-strip' && fold() >= 3 && 'kbAsk' in screen.dataset ? 40 : at(n); } }); // 새 승인의 띠는 접혀도 방패 단추(40)가 자리 없이 남아요(mobile.css)
  const strip = bandOf('ap-strip');
  const screen = { dataset: {}, clientHeight: 100 + free, querySelectorAll: () => Object.keys(bands).filter((n) => n !== 'ap-strip').map(bandOf), querySelector: (q) => (q.includes('ap-strip') ? ('ap-strip' in bands ? strip : null) : box.card) };
  const end = () => list.scrollHeight - list.clientHeight - list.scrollTop;
  list.scrollTop = 1e6;
  const fit = () => { height.field = Math.min(text, kbRoom.fieldRoom(field, 160)); }; // parts.jsx fitField(composerMax)
  // px: 글이 다 보이는 높이. 0 이면 빈 칸(보냄)
  return { screen, strip, list, field, dock, answer: () => { box.card = card = null; }, end, cardAt, bands, over: () => Math.max(0, dock.offsetTop + dock.offsetHeight - screen.clientHeight), attach: (px) => { more = px; }, parts: { area, list, dock }, fit, type: (px, tools = 0) => { field.value = px ? '글' : ''; text = px || line; free -= tools; fit(); free += tools; }, rem, line, calls };
}

/** 키보드를 올림: keyboard.js 처럼 접고 맨 아래에 맞춰요 */
const raise = (room, s) => { room.openRoom(s.screen, s.parts); room.makeRoom(); s.list.scrollTop = 1e6; };

async function withRoom(run) {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  const keep = {};
  const set = (name, value) => { keep[name] = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
  const frames = [];
  const seen = { on: 0, of: [], look: null };
  let now = null;
  set('document', { documentElement: {} });
  set('getComputedStyle', (el) => (el === globalThis.document.documentElement ? { fontSize: `${now.rem}px` } : el.minHeight ? { minHeight: el.minHeight } : { lineHeight: `${now.line - 12}px`, paddingTop: '8px', paddingBottom: '4px' }));
  set('requestAnimationFrame', (fn) => frames.push(fn));
  set('cancelAnimationFrame', () => {});
  set('window', { dispatchEvent(e) { assert.equal(e.type, kbRoom.ROOM_EVENT); now.fit(); } });
  set('ResizeObserver', class { constructor(fn) { seen.look = fn; } observe(el) { seen.on++; seen.of.push(el); } disconnect() { seen.on = 0; seen.of = []; } });
  try {
    const room = kbRoom = await server.ssrLoadModule('/src/ui/kbRoom.js');
    await run({ room, seen, frames, use: (s) => { now = s; return s; } });
  } finally {
    for (const [name, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, name, d); else delete globalThis[name]; }
    await server.close();
  }
}

test('키보드가 올라와도 대화가 세 줄 보이면 띠를 그대로 두고, 모자랄 때만 덜 급한 띠부터 접어요(S5P-36)', () => withRoom(({ room, use }) => {
  const wide = use(screenOf({ free: 330, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  room.openRoom(wide.screen, wide.parts);
  room.makeRoom();
  assert.equal(wide.screen.dataset.kbFold, undefined, '자리가 있으면 접지 않아요');
  room.closeRoom();

  const tight = use(screenOf({ free: 220, bands: { 'ap-strip': 52, 'room-chips': 52 }, line: 60 }));
  room.openRoom(tight.screen, tight.parts);
  room.makeRoom();
  assert.equal(tight.screen.dataset.kbFold, 1, '공지를 접어 108: 승인 띠는 남아요');
  assert.ok(tight.list.clientHeight >= 72);
  room.closeRoom();
  assert.equal(tight.screen.dataset.kbFold, undefined, '키보드를 내리면 돌아와요');

  // 움직이는 동안: 아직 줄지 않은 높이(due)까지 보고 미리 접어요
  const rising = use(screenOf({ free: 520, bands: { 'ap-strip': 52 } }));
  room.openRoom(rising.screen, rising.parts, 380);
  room.makeRoom(380);
  assert.equal(rising.screen.dataset.kbFold, 3);
  room.closeRoom();
}));

test('쓰는 동안 줄이 늘면 그 자리에서 접고, 그래도 모자라면 입력칸이 세 줄(자리가 적으면 반)을 남기고 안에서 굴러가요', () => withRoom(({ room, seen, frames, use }) => {
  const s = use(screenOf({ free: 217, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  room.openRoom(s.screen, s.parts);
  room.makeRoom();
  assert.equal(s.screen.dataset.kbFold, undefined, '한 줄일 때는 73');
  assert.equal(room.fieldRoom(s.field), 217 - 72, '접으면 생길 자리까지 셈해요');
  s.type(400);
  assert.equal(s.field.offsetHeight, 145);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 3);
  assert.equal(s.list.clientHeight, 72);
  assert.equal(s.end(), 0, '맨 아래를 보던 중이면 맨 아래');
  assert.equal(seen.on, 0, '바꾼 장면에는 다시 알리지 않게 쉬었다가');
  frames.pop()();
  assert.deepEqual(seen.of, [s.parts.area, s.dock, s.strip], '다음 장면부터 대화 칸과 입력칸 묶음·승인 띠를 다시 봐요');
  const moves = s.calls.length;
  seen.look([]);
  assert.equal(s.calls.length, moves, '더 바꿀 것이 없으면 건드리지 않아요');
  s.type(400, 60); // 글을 넣는 순간 아래 단추가 잠깐 두 줄이라 자리가 적었던 때
  assert.equal(s.field.offsetHeight, 85);
  seen.look([]);
  assert.equal(s.field.offsetHeight, 145, '돌아온 자리만큼 다시 커져요');
  s.type(68);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 3, '줄 하나를 오가는 동안 띠가 들락거리지 않아요');
  room.closeRoom();

  const big = use(screenOf({ free: 290, bands: { 'mac-row': 60 }, sub: 70, rem: 53, line: 97 }));
  room.openRoom(big.screen, big.parts);
  room.makeRoom();
  assert.equal(big.screen.dataset.kbFold, 2, '승인 띠가 없으면 거기까지');
  assert.equal(big.list.clientHeight, 193);
  assert.equal(room.fieldRoom(big.field), 145, '가장 큰 글자는 남은 자리를 반씩');
  room.closeRoom();
  assert.equal(room.fieldRoom(big.field), Infinity, '키보드가 없으면 한도도 없어요');
}));

test('승인 띠는 맨 나중에 접고, 글을 보내 자리가 나면 바로 돌아와요(재검토 P3-2)', () => withRoom(({ room, seen, frames, use }) => {
  // 세 줄이 띠를 둔 채 들어가면: 띠는 두고 입력칸이 안에서 굴러가요
  const wide = use(screenOf({ free: 230, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  raise(room, wide);
  wide.type(400);
  seen.look([]);
  assert.deepEqual([wide.screen.dataset.kbFold, wide.field.offsetHeight, wide.list.clientHeight], [1, 230 - 52 - 72, 72], '승인 띠는 남고 입력칸은 세 줄 넘게');
  room.closeRoom();

  const s = use(screenOf({ free: 200, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  raise(room, s);
  assert.equal(s.screen.dataset.kbFold, 1);
  s.type(400);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 3);
  s.type(0);
  seen.look([]);
  assert.deepEqual([s.screen.dataset.kbFold, s.list.clientHeight, s.end()], [2, 200 - 52 - 40, 0], '보낸 뒤: 승인 띠가 돌아오고 맨 아래 그대로');
  room.closeRoom();

  // 한 줄까지 지웠다가 보내면 칸의 높이가 그대로라, 지켜보던 것을 다시 걸어 살펴요
  const low = use(screenOf({ free: 185, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  raise(room, low);
  low.type(400);
  seen.look([]);
  low.type(40);
  seen.look([]);
  assert.equal(low.screen.dataset.kbFold, 3, '쓰던 글이 있으면 한 줄 더 남을 때만 펴요');
  frames.length = 0;
  low.type(0);
  assert.equal(frames.length, 1);
  frames.pop()();
  assert.equal(seen.on, 3);
  seen.look([]);
  assert.deepEqual([low.screen.dataset.kbFold, low.list.clientHeight], [2, 185 - 52 - 40]);
  room.closeRoom();
}));

test('키보드가 떠 있는 동안 새로 온 승인은 자리가 모자라도 보여요. 전부터 있던 승인은 접을 수 있어요(재검토 P3-2)', () => withRoom(({ room, seen, use }) => {
  const s = use(screenOf({ free: 200, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  room.seeAsks(['a1']);
  raise(room, s);
  s.type(400);
  seen.look([]);
  room.seeAsks(['a1']);
  assert.equal(s.screen.dataset.kbFold, 3, '다시 그려도 전부터 있던 승인이에요');
  room.seeAsks(['a1', 'a2']);
  assert.equal(s.screen.dataset.kbFold, 2, '새 승인이면 바로 펴요');
  assert.deepEqual([s.field.offsetHeight, s.list.clientHeight, s.end()], [96, 52, 0], '글은 세 줄, 모자란 자리는 대화가 내줘요');
  s.type(68);
  seen.look([]);
  s.type(400);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 2, '키보드가 떠 있는 동안 다시 접지 않아요');
  room.closeRoom();
  raise(room, s);
  s.type(400);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 3, '키보드를 다시 올리면 이미 본 승인이에요');
  room.closeRoom();
  const strip = read('../src/ui/Approvals.jsx');
  assert.match(strip, /const marks = \(list \|\| \[\]\)\.map\(askMark\)\.join\('\\n'\);\s*useLayoutEffect\(\(\) => \{ if \(marks\) seeAsks\(marks\.split\('\\n'\)\); \}, \[marks\]\);/, '승인 띠가 그려질 때 알려요');
  assert.match(strip, /new ApprovalQueue\(\{[^}]*onMac: remote === room\.remote \? askFrom : undefined \}\)/, '고른 Mac 의 목록만 알려요');
  // 띠가 접힌 뒤 새 승인으로 띠가 처음 생겨도
  const t = use(screenOf({ free: 200, bands: { 'room-chips': 52 } }));
  raise(room, t);
  t.type(400);
  seen.look([]);
  t.bands['ap-strip'] = 52;
  room.seeAsks(['a3']);
  assert.notEqual(t.screen.dataset.kbFold, 3);
  assert.equal(t.field.offsetHeight, 96);
  room.closeRoom();
}));

test('새 승인이어도 [보내기]를 키보드 뒤로 밀지 않아요: 방패만 남겼다가, 띠가 들어갈 자리가 나면 펴요(재검토 H)', () => withRoom(({ room, seen, use }) => {
  const open = () => { const s = use(screenOf({ free: 200, bands: { 'room-chips': 52 }, pad: 16 })); raise(room, s); return s; };
  const shape = (s) => [s.screen.dataset.kbFold, 'kbAsk' in s.screen.dataset, s.field.offsetHeight, s.over(), s.end()];
  let id = 0;
  const steps = { text: (s) => s.type(400), files: (s) => s.attach(130), ask: (s) => { s.bands['ap-strip'] = 52; room.seeAsks([`새 승인 ${++id}`]); } };
  for (const order of [['files', 'text', 'ask'], ['text', 'files', 'ask'], ['files', 'ask', 'text'], ['text', 'ask', 'files'], ['ask', 'files', 'text'], ['ask', 'text', 'files']]) {
    const s = open();
    for (const step of order) { steps[step](s); seen.look([]); }
    assert.deepEqual(shape(s), [3, true, 40, 0, 0], `${order}: 띠는 접히고 [보내기]와 방패가 보여요`);
    for (let i = 0; i < 3; i++) seen.look([]);
    assert.deepEqual(shape(s), [3, true, 40, 0, 0], '가만히 두면 그대로');
    s.attach(44); // 사진을 뗌: 답장 줄만 남아요
    seen.look([]);
    assert.deepEqual([shape(s), s.list.clientHeight], [[2, true, 68, 0, 0], 36], '다음 글자를 기다리지 않고 펴요');
    room.closeRoom();
    assert.deepEqual([s.screen.dataset.kbFold, s.screen.dataset.kbAsk], [undefined, undefined], '키보드를 내리면 함께 거둬요');
  }
  // 자리가 조금씩 오가도 문턱에서 떨리지 않아요
  const s = open();
  steps.ask(s);
  let turns = 0;
  const shut = () => s.screen.dataset.kbFold === 3;
  let was = shut();
  const to = (px) => { s.attach(px); seen.look([]); if (shut() !== was) { turns++; was = !was; } assert.ok(s.over() <= 1, String(px)); };
  for (let px = 40; px <= 150; px++) to(px);
  for (let px = 150; px >= 40; px--) to(px);
  assert.deepEqual([turns, was], [2, false], '한 번 접히고 한 번 펴져요');
  for (const near of [107, 108, 109, 110]) { to(near); const n = turns; for (let i = 0; i < 6; i++) to(near + (i % 2)); assert.ok(turns - n <= 1, `${near}: ${turns - n}번`); }
  room.closeRoom();
  // 키보드가 더 오를 만큼(이모지 자판)까지 보고 펴요
  const t = open();
  steps.ask(t);
  t.attach(130);
  seen.look([]);
  t.attach(104);
  room.openRoom(t.screen, t.parts, 14);
  room.makeRoom(14);
  assert.equal(t.screen.dataset.kbFold, 3, '곧 줄어들 자리에는 펴지 않아요');
  room.closeRoom();
}));

test('카드가 있는 동안 다른 곳의 새 승인이 온 뒤 카드에 답하면, 숨어 있던 띠가 나타나도 [보내기]가 보여요(재검토 H)', () => withRoom(({ room, seen, frames, use }) => {
  const s = use(screenOf({ free: 200, card: [180, 96], pad: 16 }));
  raise(room, s);
  s.attach(130);
  seen.look([]);
  s.bands['ap-strip'] = 0; // 카드가 있는 동안 띠는 숨어요(permit.css)
  room.seeAsks(['다른 곳의 승인']);
  for (const frame of frames.splice(0)) frame();
  assert.ok(seen.of.includes(s.strip), '방금 생긴 띠도 봐요: 대화와 입력칸의 높이는 띠가 나타나도 그대로라 저절로는 알려 주지 않아요');
  s.answer();
  s.bands['ap-strip'] = 52;
  assert.ok(s.over() > 0);
  seen.look([]);
  assert.deepEqual([s.screen.dataset.kbFold, s.over()], [3, 0]);
  room.closeRoom();
}));

test('승인 카드가 있는 작업 화면: 쓰는 글은 세 줄이 보이고, 모자란 자리는 카드가 안에서 굴러가며 내줘요(재검토 P3-3)', () => withRoom(({ room, seen, use }) => {
  const s = use(screenOf({ free: 300, card: [180, 96] }));
  raise(room, s);
  assert.deepEqual([s.cardAt(), s.list.clientHeight], [180, 80], '한 줄일 때는 카드가 다 보여요');
  s.type(400);
  seen.look([]);
  assert.deepEqual([s.field.offsetHeight, s.cardAt(), s.list.clientHeight, s.end()], [96, 180, 24, 0], '대화가 먼저 내주고');
  s.type(68);
  assert.equal(s.field.offsetHeight, 68, '짧은 글은 글만큼');
  room.closeRoom();
  // 키가 작은 폰: 그래도 모자라면 카드가 줄어요
  const low = use(screenOf({ free: 238, card: [158, 96] }));
  raise(room, low);
  assert.deepEqual([low.cardAt(), low.list.clientHeight], [158, 40]);
  low.type(400);
  seen.look([]);
  assert.deepEqual([low.field.offsetHeight, low.cardAt()], [96, 142]);
  room.closeRoom();
  // 카드가 가장 낮은 높이까지 줄어도 모자라면 그만큼만: 단추가 화면 밖으로 밀리지 않아요
  const least = use(screenOf({ free: 170, card: [180, 96] }));
  raise(room, least);
  least.type(400);
  seen.look([]);
  assert.deepEqual([least.field.offsetHeight, least.cardAt()], [74, 96]);
  room.closeRoom();
  // 가장 낮은 높이를 정하지 않은 화면(text-tight)은 6rem
  const tight = use(screenOf({ free: 238, card: [158, 0] }));
  raise(room, tight);
  tight.type(400);
  seen.look([]);
  assert.equal(tight.field.offsetHeight, 96);
  assert.ok(tight.cardAt() >= 96);
  room.closeRoom();
}));

test('카드가 있는 화면: 글을 먼저 쓰든 사진을 먼저 붙이든 같은 모양이고, [보내기]가 키보드 뒤로 가거나 카드가 눌리지 않아요(재검토 A)', () => withRoom(({ room, seen, use }) => {
  for (const [free, card] of [[238, [158, 96]], [262, [158, 96]], [320, [180, 96]], [420, [214, 102]], [238, [120, 0]]]) {
    const least = Math.min(card[0], card[1] || 96);
    const shape = (s) => [s.field.offsetHeight, s.cardAt(), s.list.clientHeight, s.over(), s.end()];
    const run = (steps) => {
      const s = use(screenOf({ free, card, pad: 16 }));
      raise(room, s);
      const out = steps.map((step) => { if (typeof step === 'number') s.type(step); else s.attach(step.photo); seen.look([]); return shape(s); });
      room.closeRoom();
      return out;
    };
    const [text, both, back, again] = run([400, { photo: 72 }, { photo: 0 }, { photo: 72 }]);
    assert.deepEqual(both, run([{ photo: 72 }, 400])[1], `${free}: 차례와 관계없이`);
    assert.deepEqual(back, text, `${free}: 사진을 떼면 다음 글자를 기다리지 않고 다시 커져요`);
    assert.deepEqual(again, both);
    if (free - 72 - 40 >= least) assert.deepEqual([both[3], both[1] >= least, both[4]], [0, true, 0], `${free}: ${both}`);
    assert.ok(both[0] >= 40);
  }
  // 카드의 내용이 가장 낮은 높이보다 짧고 대화가 남아 있으면, 눌린 것이 아니에요
  const small = use(screenOf({ free: 330, card: [60, 0], pad: 16 }));
  raise(room, small);
  small.type(400);
  seen.look([]);
  assert.ok(small.field.offsetHeight >= 96, String(small.field.offsetHeight));
  room.closeRoom();
}));

test('카드가 있는 화면에서 쓰기 시작할 때, 아래 단추가 두 줄이 됐다 같은 장면에 한 줄로 돌아와도 입력칸이 한 줄에 머물지 않아요', () => withRoom(({ room, seen, frames, use }) => {
  const s = use(screenOf({ free: 360, card: [280, 0], rem: 40, line: 76, pad: 16 }));
  raise(room, s);
  s.type(396, 58);
  assert.equal(s.field.offsetHeight, 76, '단추가 두 줄인 동안에는 자리가 없어요');
  assert.equal(seen.on, 0);
  for (const frame of frames.splice(0)) frame(); // 칸들의 높이는 앞 장면과 같아 저절로는 알려 주지 않아요
  assert.deepEqual(seen.of, [s.parts.area, s.dock], '다음 장면부터 다시 봐요');
  seen.look([]);
  assert.ok(s.field.offsetHeight > 76, String(s.field.offsetHeight));
  const now = frames.length;
  s.type(460);
  assert.ok(frames.length <= now + 1, '쓰는 동안 글자마다 다시 걸지는 않아요');
  room.closeRoom();
}));

test('세 줄이 소수여도(17px 글자에서 76.5) 목록 높이를 정수로 잰 1px 차이로는 승인 띠를 접지 않아요(재검토 E)', () => withRoom(({ room, seen, use }) => {
  const at = (free) => {
    const s = use(screenOf({ free, bands: { 'ap-strip': 47 }, rem: 17 }));
    raise(room, s);
    const fold = s.screen.dataset.kbFold;
    room.closeRoom();
    return [s.list.clientHeight, fold];
  };
  assert.deepEqual(at(47 + 40 + 76), [76, undefined]);
  assert.equal(at(47 + 40 + 75)[1], 3, '정말 모자라면 접어요');
}));

test('승인 번호는 Mac 앱을 켤 때마다 1부터라, 생긴 시각과 Mac 까지 보고 새 승인인지 알아요(재검토 D)', () => withRoom(({ room, seen, use }) => {
  const s = use(screenOf({ free: 200, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  const ask = (id, createdAt, more) => ({ id, kind: 'tool', tool: 'Bash', scope: { kind: 'solo', key: 'k' }, summary: 'npm test', ...(createdAt ? { createdAt } : {}), ...more });
  /** 키보드를 올려 띠가 접힌 뒤 이 승인이 띠에 그려지면 펴지는지 */
  const opens = (a, before = () => {}) => {
    raise(room, s);
    s.type(400);
    seen.look([]);
    assert.equal(s.screen.dataset.kbFold, 3);
    before();
    room.seeAsks([room.askMark(a)]);
    const open = s.screen.dataset.kbFold !== 3;
    s.type(0);
    room.closeRoom();
    return open;
  };
  const T1 = '2026-12-28T01:00:00.000Z'; const T2 = '2026-12-28T02:00:00.000Z';
  room.askFrom('mac-a');
  assert.equal(opens(ask(1, T1)), true);
  assert.equal(opens(ask(1, T1)), false, '이미 본 승인');
  assert.equal(opens({ ...ask(1, T1), summary: '방식이 바뀐 계획' }), false, '내용만 바뀐 같은 카드');
  assert.equal(opens(ask(1, T2)), true, 'Mac 앱을 다시 켠 뒤의 같은 번호');
  assert.equal(opens(ask(1, T2), () => { room.askFrom(null); room.askFrom('mac-a'); }), false, '같은 Mac 이 잠깐 끊겼다 붙음');
  assert.equal(opens(ask(1, T2), () => room.askFrom('mac-b')), true, '다른 Mac·계정');
  // 시각을 보내지 않는 옛 Mac: 묻는 내용으로 알아보고, Mac 이 꺼졌다 켜지면 새로 봐요
  assert.equal(opens(ask(1)), true);
  assert.equal(opens(ask(1)), false);
  assert.equal(opens(ask(1, '', { summary: 'npm run build' })), true);
  assert.equal(opens(ask(1), () => { room.askFrom(null); room.askFrom('mac-b'); }), true);
}));

test('입력칸이 160 한도에 닿은 긴 글에서는 목록 칸이 바뀌어도 헛되이 다시 맞추지 않아요(재검토 P4)', () => withRoom(({ room, seen, use }) => {
  const s = use(screenOf({ free: 600 }));
  raise(room, s);
  s.type(900);
  assert.equal(s.field.offsetHeight, 160);
  let n = 0;
  const { fit } = s;
  s.fit = () => { n++; fit(); };
  seen.look([]);
  assert.equal(n, 0);
  room.closeRoom();
}));

test('올려 읽던 글은 띠를 접어도 화면에서 움직이지 않아요', () => withRoom(({ room, seen, use }) => {
  const s = use(screenOf({ free: 217, bands: { 'ap-strip': 52, 'room-chips': 52 } }));
  s.list.scrollTop = 900;
  room.openRoom(s.screen, s.parts);
  room.makeRoom();
  seen.look([]);
  s.type(120);
  seen.look([]);
  assert.equal(s.screen.dataset.kbFold, 3);
  assert.equal(s.list.scrollTop, 900 - 104);
  room.closeRoom();
}));

test('작업 화면에서 쓰는 동안 자리가 모자라면 붙인 사진은 옆으로 미는 한 줄이라, 사진 네 장에도 카드의 단추와 [보내기]가 보여요(재검토 J)', () => {
  assert.match(css, /\n\.ai-screen\[data-kb-fold\] \.composer-files \{ flex-wrap: nowrap; overflow-x: auto;/);
  // 네 번째 사진이 걸쳐 보이는 폭: 375·390·430 폭, 글자 16~23px 에서 세 장과 사이(8) 셋을 두고도 네 번째가 3할 넘게
  const [, rem, vw] = css.match(/\n\.ai-screen\[data-kb-fold\] \.composer-files > \.is-image \{ --tile: min\(([\d.]+)rem, ([\d.]+)vw\); \}/).map(Number);
  for (const width of [375, 390, 430]) for (const font of [16, 17, 19, 21, 23]) {
    const tile = Math.min(rem * font, vw * width / 100);
    const seen = width - 46 - 3 * (tile + 8); // 46: 화면·입력칸의 좌우 여백
    assert.ok(seen >= tile || (seen > tile * .3 && seen < tile * .95), `${width}·${font}: ${seen.toFixed(1)}/${tile.toFixed(1)}`);
  }
});

test('단추·입력칸은 56 에서 멈추고(S5P-42) 보통 글자에서는 그대로, 접는 모양은 모든 대화 화면이 같아요', () => {
  assert.match(css, /--tap: min\(2\.75rem, 56px\);/);
  for (const src of [css, read('../src/ui/home.css')]) assert.match(src, /--composer-control: clamp\(44px, 2\.75rem, 56px\);/);
  assert.match(css, /\.screen\[data-kb-fold\] > :is\(\.mac-row, \.room-chips, \.limit-note\), \.screen\[data-kb-fold="3"\]:not\(\[data-kb-ask\]\) > \.ap-strip \{ display: none; \}/);
  const shield = css.match(/\.screen\[data-kb-fold="3"\]\[data-kb-ask\] > button\.ap-strip \{([^}]*)\}/)[1];
  assert.match(shield, /width: 44px; height: 40px; min-height: 0; margin-block: 0 -40px;/, '방패만 남은 단추는 자리를 차지하지 않아요');
  assert.match(shield, /top: 2px;/, '머리가 낮아 방패가 뒤로 단추를 덮지 않고 머리 아래에 있어요');
  assert.match(css, /\.screen\[data-kb-fold="3"\]\[data-kb-ask\] > \.ap-strip > :not\(\.ap-strip-icon\) \{ display: none; \}/);
  assert.match(css, /\.large-text \.screen:is\(\[data-kb-fold="2"\], \[data-kb-fold="3"\]\) > \.bar :is\(\.bar-title p, \.room-details-trigger-sub\) \{ display: none; \}/);
  assert.match(css, /\.to-bottom \{[^}]*min-height: var\(--tap\)/, '글이 든 단추는 글자만큼 커져요');
});
