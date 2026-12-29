// 머리 ⋯ 에서 연 목록, 채널 둘러보기·초대·그룹 고르기·새 채널·메시지 수정·문장 다듬기·공지 시트의 작은 약속들
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';
import { en, ko } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const noop = () => {};
const remoteOf = (over = {}) => ({ macs: [], mac: null, picked: null, on: noop, off: noop, room: {}, ...over });

test('머리 ⋯ 에서 연 목록은 제 화면으로 쌓여 뒤로 가기가 있고, 아래 탭은 첫 화면에만 있어요', async (t) => {
  const { ROUTES } = await load('ui/routes.jsx');
  const s = await phone(t);
  const backs = [];
  const room = quietRoom({ api: async () => ({ threads: [], next: null, rooms: [], items: [], memos: [] }), remote: remoteOf(), bookmarks: { refs: () => [], list: async () => [] }, memos: { list: async () => [] } });
  const c = { counts: {}, rooms: [], user: { id: 1 }, me: { id: 1 }, spaces: [], space: null, turn: { status: 'ready', list: { decisions: [], questions: [] } }, alertThreads: [], alertTasks: [], alertAgents: [], asks: [], room, go: noop, toast: noop, showTab: noop, pullAll: async () => {}, loadTurn: async () => {} };
  for (const name of ['homeDone', 'approvals', 'bookmarks', 'threads', 'decisions', 'questions', 'browseChannels']) {
    await s.open(() => ROUTES[name]({ active: true }, { ...c, back: () => backs.push(name) }), {});
    for (let i = 0; i < 200 && !s.button('뒤로'); i += 1) await s.run(() => new Promise((r) => { setTimeout(r, 10); })); // 눌러야 받는 화면
    assert.equal(s.all('.tabbar').length, 0, name);
    await s.press('뒤로');
    assert.equal(backs.at(-1), name);
  }
  // 대화의 알림 줄 [보기]로 여는 것은 모든 대화의 북마크
  const went = [];
  for (const name of ['room', 'thread']) ROUTES[name]({ roomId: 3 }, { ...c, go: (to, p) => went.push([to, p.roomId]) }).props.onBookmarks();
  assert.deepEqual(went, [['bookmarks', undefined], ['bookmarks', undefined]]);
});

test('채널 둘러보기: 찾는 채널이 없으면 새 대화처럼 그림과 제목으로, [참여]는 [열기]와 같은 테두리 단추', async (t) => {
  const { default: Browse } = await load('ui/BrowseChannels.jsx');
  const s = await phone(t);
  const room = quietRoom({ api: async () => ({ rooms: [{ id: 5, title: '산책', memberCount: 3 }] }) });
  await s.open(Browse, { c: { room, spaces: [{ id: 1, name: '전체', isDefault: true }], space: null, toast: noop, back: noop, openRoom: noop, refreshAll: async () => {} } });
  await s.settle();
  assert.equal(s.button('산책 참여').getAttribute('class'), 'btn sm');
  await s.type('input', '없는 이름'); await s.settle();
  assert.equal(s.all('.empty-title')[0]?.textContent, '검색 결과가 없어요');
  assert.equal(s.all('.sec-empty').length, 0);
});

test('그룹의 방 고르기: 이미 든 방이 위에, 채널은 타일·사람은 얼굴, 고르는 동안 줄은 그대로', async (t) => {
  const { GroupEdit } = await load('ui/ChatGroups.jsx');
  const s = await phone(t);
  const rooms = [1, 2, 3].map((id) => ({ id, type: 'channel', title: `방${id}`, joined: true }));
  const c = { rooms, shared: { chatGroups: [{ id: 'c-1', name: '팀', roomIds: [3] }] }, setShared: noop, back: noop, toast: noop, prefs: null };
  await s.open(GroupEdit, { fields: 'rooms', groupId: 'c-1', c });
  const names = () => s.all('.person-name').map((x) => x.textContent);
  assert.deepEqual(names(), ['방3', '방1', '방2']);
  assert.equal(s.all('.avatar.channel').length, 3);
  await s.press(/방2$/);
  assert.deepEqual(names(), ['방3', '방1', '방2']);
  const dms = [{ id: 7, title: '다은', joined: true, dm: { userId: 2, tone: 4 } }];
  await s.open(GroupEdit, { key: 'dm', fields: 'both', kind: 'dm', c: { ...c, rooms: dms } });
  assert.match(s.all('.avatar')[0].getAttribute('class'), /tone-4/);
  assert.equal(s.all('.avatar.channel').length, 0);
});

// 새 채널의 ② 화면: 이름을 적고 기능 개발을 골라 링크 칸이 있는 데까지
async function newChannel(t, onPost) {
  const { GroupPick } = await load('ui/PeoplePick.jsx');
  const s = await phone(t);
  const said = [];
  const room = quietRoom({ api: async (m, p) => { if (m === 'POST') return onPost(p); return p.includes('users') ? { users: [] } : {}; } });
  const c = { room, user: { id: 1, name: '나' }, spaces: [{ id: 1, name: '전체', isDefault: true }], space: null, shared: { favoritePeople: [] }, toast: (m) => said.push(m), back: noop, go: noop, openRoom: noop, refreshAll: async () => {}, rooms: [] };
  await s.open(GroupPick, { c, start: 'details' });
  assert.equal(s.all('.field-label')[0].textContent.trim(), '채널 이름');
  await s.type(s.all('input')[0], '산책'); await s.settle();
  await s.press(/기능 개발/); await s.settle();
  const link = () => s.all('input').find((x) => s.propsOf(x).type === 'url');
  const more = () => s.all('.more-settings')[0];
  return { s, said, link, more };
}

test('새 채널: 고른 사람이 없으면 이름은 (선택)이 아니고, 만들기 실패는 단추 위 한 줄만', async (t) => {
  const { s, said } = await newChannel(t, () => { throw Object.assign(new Error('만들지 못했어요.'), { code: 'x' }); });
  await s.press('만들기'); await s.settle();
  assert.deepEqual(s.all('.inline-error').map((x) => x.textContent), ['만들지 못했어요.']);
  assert.deepEqual(said, []);
});

test('새 채널: 링크가 잘못되면 [만들기]는 만들지 않고 설정을 펴서 그 칸으로 데려가요(① 에 다녀와 접혔어도)', async (t) => {
  const posts = [];
  const { s, link, more } = await newChannel(t, (p) => { posts.push(p); throw new Error('여기까지'); });
  await s.type(link(), '주소 아님'); await s.settle();
  await s.run(() => s.propsOf(s.all('.bar-back')[0]).onClick()); await s.settle(); // ① 사람 고르기로
  await s.press(ko('onboarding.next')); await s.settle();
  const hint = s.all('.field-hint')[0]; const list = s.all('.new-chat')[0];
  const at = (el, top, bottom) => { el.getBoundingClientRect = () => ({ top: top - list.scrollTop, bottom: bottom - list.scrollTop, height: bottom - top }); };
  list.scrollTop = 0; list.getBoundingClientRect = () => ({ top: 100, bottom: 400 });
  at(link(), 430, 474); at(link().closest('label'), 400, 500);
  assert.ok(!more().open, '돌아오면 설정은 접혀 있음');
  assert.equal(s.propsOf(s.button('만들기')).disabled, false, '링크 때문에 흐려지지 않음');
  await s.press('만들기');
  assert.equal(more().open, true);
  assert.equal(s.doc.activeElement, link());
  assert.equal(list.scrollTop, 108, '칸과 까닭 글이 함께 보이는 자리로');
  assert.match(hint.getAttribute('class'), /warn/);
  assert.equal(s.all('.inline-error').length, 0, '까닭은 칸 아래 한 곳');
  assert.deepEqual(posts, []);
  await s.type(link(), 'https://example.com/a'); await s.settle();
  await s.press('만들기'); await s.settle();
  assert.equal(posts.length, 1, '고치면 만들어요');
});

test('새 채널: 만드는 동안 링크를 잘못 고쳤다 되돌려도, ① 에 다녀와도 한 번만 만들고 도는 표시가 이어져요', async (t) => {
  const posts = []; const ends = [];
  const { s, link } = await newChannel(t, (p) => { posts.push(p); return new Promise((ok, fail) => ends.push(fail)); });
  const make = () => s.propsOf(s.button('만들기'));
  const push = () => s.run(() => { make().onClick({}); });
  await s.type(link(), 'https://example.com/a'); await s.settle();
  await push();
  for (const value of ['x', 'https://example.com/b']) {
    await s.type(link(), value); await s.settle();
    assert.deepEqual([make()['aria-busy'], make().disabled], [true, true], value);
    await push();
  }
  await s.run(() => s.propsOf(s.all('.bar-back')[0]).onClick()); await s.settle();
  await s.press(ko('onboarding.next')); await s.settle();
  assert.equal(make()['aria-busy'], true, '① 에 다녀와도');
  await push();
  assert.equal(posts.length, 1);
  await s.run(async () => { ends.forEach((fail) => fail(new Error('만들지 못했어요.'))); await new Promise((r) => setTimeout(r, 450)); });
  assert.deepEqual([make()['aria-busy'], make().disabled], [false, false], '실패하면 다시 누를 수 있음');
});

test('메시지 수정: 저장은 보내기와 같은 원 안의 체크, 한 번 더 물을 때만 글자 단추', async (t) => {
  const { default: Edit } = await load('ui/MobileMessageEdit.jsx');
  const s = await phone(t);
  const message = { id: 11, roomId: 6, authorId: 7, kind: 'chat', body: '처음 글', bodyRev: 0, meta: {} };
  const saved = [];
  await s.open(Edit, { change: { message, mode: 'edit' }, canWrite: true, answers: { answered: true }, onApply: async (x) => { saved.push(x); }, onCancel: noop });
  const save = () => s.button('저장');
  assert.match(save().getAttribute('class'), /composer-send(?! ready)/);
  assert.equal(save().textContent, '');
  await s.type('textarea', '고친 글'); await s.settle();
  assert.match(save().getAttribute('class'), /composer-send ready/);
  await s.press('저장');
  assert.deepEqual(saved, []);
  assert.match(s.button('그래도 저장').getAttribute('class'), /btn sm primary/);
  await s.press('그래도 저장');
  assert.deepEqual(saved, ['고친 글']);
});

test('메시지 수정: 열면 커서가 글 끝에. 다른 앱에 다녀와 다시 초점이 와도, 쓰던 글을 되살렸을 때도 커서를 옮기지 않음', async (t) => {
  const { default: Edit } = await load('ui/MobileMessageEdit.jsx');
  const body = '오늘 배포는 오후 4시예요.'; const message = { id: 11, roomId: 6, authorId: 7, kind: 'chat', body, bodyRev: 0, meta: {} };
  const s = await phone(t);
  const put = async (change) => {
    await s.open(Edit, { key: change.text || '', change, canWrite: true, answers: null, onApply: noop, onCancel: noop });
    const field = s.all('textarea')[0]; const seen = [];
    Object.assign(field, { value: change.text ?? body, setSelectionRange: (...at) => seen.push(at) });
    for (let i = 0; i < 2; i += 1) await s.on(field, 'onFocus');
    return seen;
  };
  assert.deepEqual(await put({ message, mode: 'edit' }), [[body.length, body.length]]);
  assert.deepEqual(await put({ message, mode: 'edit', text: '오늘 배포는' }), [], '누른 자리에 커서가 놓임');
});

test('메시지 수정: 저장이 도는 동안과 실패한 직후에는 원 안에 도는 표시만(체크는 숨김)', async (t) => {
  const { default: Edit } = await load('ui/MobileMessageEdit.jsx');
  const s = await phone(t);
  const message = { id: 11, roomId: 6, authorId: 7, kind: 'chat', body: '처음 글', bodyRev: 0, meta: {} };
  await s.open(Edit, { change: { message, mode: 'edit' }, canWrite: true, answers: null, onApply: async () => { throw new Error('실패'); }, onCancel: noop });
  await s.type('textarea', '고친 글'); await s.settle();
  await s.run(async () => { s.propsOf(s.button('저장')).onClick({}); await new Promise((r) => setTimeout(r, 40)); });
  const save = s.button('저장');
  assert.equal(s.all('.inline-error')[0].textContent, '실패');
  assert.equal(save.getAttribute('aria-busy'), 'true', '실패한 뒤에도 최소 표시 시간 동안 돌아요');
  assert.ok(save.closest('.composer-edit'));
  const css = read('ui/composer.css');
  assert.match(css, /\.composer-edit \.composer-send\[aria-busy="true"\] > svg \{ display: none; \}/);
  await s.run(() => new Promise((r) => setTimeout(r, 450)));
  assert.equal(s.button('저장').getAttribute('aria-busy'), 'false');
});

test('문장 다듬기: Mac이 꺼지면 줄이 흐려지고 "Mac 꺼짐"만, 켜지면 그 자리에서 다시 눌려요', async (t) => {
  const { PolishAction } = await load('ui/Composer.jsx');
  const s = await phone(t);
  const on = new Set(); let opened = 0;
  const remote = remoteOf({ macs: [{ sid: 'a', online: false }], on: (k, f) => on.add(f), off: (k, f) => on.delete(f) });
  await s.open(PolishAction, { remote, onClick: () => { opened++; } });
  const row = () => s.all('button')[0];
  assert.equal(row().textContent, '문장 다듬기Mac 꺼짐');
  assert.equal(s.propsOf(row()).disabled, true);
  await s.run(() => { remote.mac = { sid: 'a' }; for (const f of on) f(); });
  assert.equal(row().textContent, '문장 다듬기');
  await s.press('문장 다듬기');
  assert.equal(opened, 1);
  assert.equal(ko('mobile.composer.polishNeedMac'), 'mobile.composer.polishNeedMac', '누른 뒤 알림은 없어짐');
});

test('문장 다듬기 실패: 까닭 아래 [다시 시도]가 고른 말투로 다시 맡겨요', () => {
  const src = read('ui/Composer.jsx');
  assert.match(src, /<p className="load-fail-text">\{polish\.why\}<\/p><div className="load-fail-acts"><RetryButton className="btn" onClick=\{\(\) => runPolish\(polish\.style\)\} \/>/);
  assert.equal(src.match(/stage: 'error', why: [^\n]*?, style/g).length, 3, '실패 세 자리 모두 고른 말투를 기억');
});

test('사람 초대: 단추는 아래 한 줄 전체, 고른 이름은 그 위', () => {
  assert.match(read('ui/RoomInvite.jsx'), /<div className="invite-foot">[^\n]*\n\s+\{picked\.length \? <span className="invite-picked">[^\n]*\n\s+<Busy className="btn primary lg wide" disabled=\{!picked\.length\}/);
  assert.match(read('ui/roomDetails.css'), /\.invite-foot \{[^}]*flex-direction: column/);
});

test('그룹 만들기: 이름 칸과 다음 칸(찾기·목록) 사이는 16', () => {
  assert.match(read('ui/peoplePickFinal.css'), /\.new-chat > \.field \+ :is\(\.search, \.rows\.pick-rows\) \{ margin-top: 16px; \}/);
});

test('공지 시트: 나만 접기와 모두에게서 내리기를 이름으로 가르고, 내리기는 한 번 물어요', async (t) => {
  const src = read('ui/RoomScreen.jsx');
  const sheet = src.slice(src.indexOf('{/* 공지 시트'), src.indexOf('{/* 진행 단계 화면'));
  const at = ["t('chat.room.toMessage')", "t('chat.room.noticeFold')", "t('chat.room.noticeUnpin')"].map((k) => sheet.indexOf(k));
  assert.ok(at.every((n, i) => n > 0 && (!i || n > at[i - 1])), String(at));
  assert.match(sheet, /askUnpin\(noticeCur\.messageId\)/);
  assert.match(sheet, /<ConfirmSheet open=\{active && unpinAsk\.id != null\} onClose=\{endUnpin\} title=\{t\('chat\.room\.noticeUnpinAsk'\)\} note=\{unpinAsk\.line \? /);
  // 공지가 여럿일 때만 어느 것인지 한 줄(noticeLine), 하나면 없음
  const { noticeLine, noticeList } = await loadApp('src/lib/notice.js');
  const ask = src.split('\n').find((l) => l.includes('const askUnpin = '));
  const askWith = (pins, id) => { let got; new Function('snap', 'noticeList', 'noticeLine', 'setUnpinAsk', `${ask}\naskUnpin(${id});`)({ pins }, noticeList, noticeLine, (x) => { got = x; }); return got; };
  const pins = [{ messageId: 4, body: '점심은 **김치찌개**\n둘째 줄' }, { messageId: 9, body: '회의는 세 시' }];
  assert.deepEqual(askWith(pins, 4), { id: 4, line: '점심은 김치찌개' });
  assert.deepEqual(askWith(pins.slice(0, 1), 4), { id: 4, line: '' });
  assert.equal([ko, en].map((x) => x('chat.room.noticeFold')).join('|'), '나만 접기|Collapse for me');
  assert.equal([ko, en].map((x) => x('chat.room.noticeUnpin')).join('|'), '모두에게서 내리기|Unpin for everyone');
  assert.equal(ko('mobile.room.noticeHidden'), '공지를 접었어요.');
  // 단추 이름은 다른 확인 창과 같은 규칙에서
  const { confirmAction } = await loadApp('src/lib/confirmText.js');
  const { setLocale } = await loadApp('core/i18n/index.mjs');
  t.after(() => setLocale('ko'));
  assert.deepEqual(confirmAction(ko('chat.room.noticeUnpinAsk')), { label: '내리기', danger: false });
  setLocale('en');
  assert.deepEqual(confirmAction(en('chat.room.noticeUnpinAsk')), { label: 'Unpin', danger: false });
});
