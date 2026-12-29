// 전체 점검 "다시 확인"의 재검토에서 이어 고친 폰 화면(2026-12-27)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load, loadApp, phone, quietRoom } from './support/screen.mjs';

const parts = await load('ui/parts.jsx');
const notices = await load('ui/Notices.jsx');
const { default: Message } = await load('ui/Message.jsx');
const profiles = await loadApp('src/lib/profiles.js');
const { extOf } = await loadApp('src/lib/format.js');
const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));
const rule = (css, selector) => { const at = css.indexOf(`${selector} {`); return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1); };

const JPG = 'data:image/jpeg;base64,/9j/4AAQ';
/** 얼굴 둘: 사진 판을 아는 자리(사람 고르기 줄) · 번호만 아는 자리(투표·게임) */
function Faces({ room, photoV }) {
  return React.createElement(parts.RoomContext.Provider, { value: room },
    React.createElement(parts.Avatar, { id: 31, name: '최유나', tone: null, photoV }),
    React.createElement(parts.Avatar, { id: 31, name: '최유나' }));
}
async function faces(t) {
  parts.clearPhotos();
  t.after(() => parts.clearPhotos());
  const asked = [];
  const room = quietRoom({ api: async (method, path) => { asked.push(path); return { photo: JPG }; } });
  const page = await phone(t);
  const see = async () => { await page.settle(); await page.settle(); const [told, byId] = page.all('.avatar').map((a) => a.querySelectorAll('img').length > 0); return { told, byId }; };
  return { asked, see, draw: (photoV) => page.open(Faces, { room, photoV }), hear: (p) => page.run(() => profiles.rememberProfiles([{ userId: 31, tone: 4, ...p }])), forget: () => page.run(() => profiles.forgetProfiles([31])) };
}

test('지운 프로필 사진: 사진이 없다고(photoV 0) 받은 목록이 오면 모든 자리에서 사라져요. 낡은 값을 쥔 자리도 되살리지 않아요', async (t) => {
  const { see, draw, hear } = await faces(t);
  profiles.rememberProfiles([{ userId: 31, tone: 4, photoV: 1 }]); // 채널에서 본 사람
  await draw(1);
  assert.deepEqual(await see(), { told: true, byId: true });
  await hear({ photoV: 0 }); // 새 채널의 사람 고르기: 서버가 지금 사진이 없다고 알려 줌(받는 자리가 keepPeople 로 기억)
  await draw(0);
  assert.deepEqual(await see(), { told: false, byId: false });
  await draw(1); // 열어 둔 화면이 처음 받은 옛 값을 그대로 쥐고 있음
  assert.deepEqual(await see(), { told: false, byId: false });
});

test('사진을 바꾸거나 지웠다는 소식, 계정을 지운 소식: 번호만 아는 자리(투표·게임)의 얼굴도 바로 바뀌어요', async (t) => {
  const { asked, see, draw, hear, forget } = await faces(t);
  profiles.rememberProfiles([{ userId: 31, tone: 4, photoV: 1 }]);
  await draw(undefined);
  assert.deepEqual(await see(), { told: true, byId: true });
  await hear({ photoV: 2 }); // 바꿈: 새 사진을 다시 받아요
  assert.deepEqual(await see(), { told: true, byId: true });
  assert.equal(asked.length, 2);
  await hear({ photoV: 0 }); // 지움
  assert.deepEqual(await see(), { told: false, byId: false });
  await hear({ photoV: 3 });
  assert.deepEqual(await see(), { told: true, byId: true });
  await forget(); // 계정을 지움
  assert.deepEqual(await see(), { told: false, byId: false });
  // 열어 두지 않은 채널에서 온 소식도(Mac App.jsx 와 같음)
  const app = read('ui/MobileApp.jsx');
  assert.match(app, /if \(m\.data\.member\) rememberProfiles\(\[m\.data\.member\], true\);/);
  assert.match(app, /if \(m\?\.type === 'account\.cache\.removed'\) forgetProfiles\(m\.authors\);/);
});

test('Mac 이 끊긴 동안의 입력칸: 카드는 흰 바탕 그대로 글만 흐리게, 멈추기 원의 투명도는 낮추지 않아요', () => {
  const css = read('ui/tasks.css');
  assert.doesNotMatch(css, /\.ai-composer\.off \.composer-card \{[^}]*background/, '통째로 회색 칸이 되지 않아요');
  assert.match(css, /\.ai-composer\.off \.composer-card textarea::placeholder \{ color: var\(--muted\); \}/);
  const stop = rule(css, '.ai-composer.off .composer-tools .composer-send.stop:disabled');
  assert.match(stop, /color: var\(--muted\)/);
  assert.match(stop, /opacity: 1;/);
  assert.ok(css.indexOf('.ai-composer.off .composer-tools .composer-send.stop:disabled') > css.indexOf('.ai-composer .composer-tools .composer-send.stop:disabled {'), '뒤에 와야 이겨요');
});

test('파일의 종류: 확장자가 없는 이름(LICENSE·.gitignore)은 이름을 잘라 종류처럼 보이지 않고 크기만', () => {
  for (const [name, kind] of [['회의.txt', 'TXT'], ['첫판.v2.final.md', 'MD'], ['보고서.DOCX', 'DOCX'], ['LICENSE', ''], ['.gitignore', ''], ['.env', ''], ['a.averylongext', ''], ['', ''], [undefined, '']]) assert.equal(extOf(name), kind, String(name));
  const post = (name) => ({ id: 11, cid: 'c1', roomId: 7, kind: 'chat', authorId: 1, authorName: '나주인', createdAt: '2026-12-22T01:00:00.000Z', reactions: [], body: '', meta: { files: [{ id: 'p1', name, size: 61, mime: 'text/plain' }] } });
  const meta = (name) => /<span class="file-meta">([^<]*)<\/span>/.exec(html(Message, { m: post(name), room: quietRoom(), roomId: 7, me: { id: 1, name: '나주인' }, names: [], byId: new Map(), people: new Map(), onMenu() {}, onFile() {}, onReact() {}, onThread() {} }))[1];
  assert.equal(meta('회의.txt'), 'TXT · 61B');
  assert.equal(meta('LICENSE'), '61B');
  assert.equal(meta('.gitignore'), '61B');
});

test('받은 질문 줄: 기한이 먼저라 늘 다 보이고, 자리가 좁으면 줄 끝의 채널 이름만 줄어요. 화면 낭독은 "기한 …" 온 글', () => {
  const item = { type: 'decision', messageId: 9, roomId: 3, roomTitle: '이름이 아주 긴 배포 점검 채널', authorId: 1, fromId: 2, from: '이동료', createdAt: '2026-12-27T00:00:00Z', title: '올릴까요?', dueAt: '2026-12-27T14:59:00Z' };
  const c = { rooms: [], back() {}, room: quietRoom(), toast() {}, openRoom() {}, loadTurn: async () => true, turn: { list: { decisions: [item], questions: [] } } };
  assert.match(html(notices.TurnList, { c, kind: 'decision' }), /<span class="turn-place"><em class="[^"]*" role="text" aria-label="기한 [^"]+">(?!기한)[^<]+<\/em> · <span class="turn-room"># 이름이 아주 긴 배포 점검 채널<\/span><\/span>/);
  const at = (hours) => html(notices.TurnList, { c: { ...c, turn: { list: { decisions: [{ ...item, dueAt: new Date(Date.now() + hours * 3600e3).toISOString() }], questions: [] } } }, kind: 'decision' });
  assert.match(at(-72), /<em class="over" role="text" aria-label="기한 3일 지남 · [^"]+까지였어요">3일 지남<\/em>/);
  assert.match(at(1), /<em class="soon" /);
  assert.match(at(240), /<em role="text" aria-label="기한 [^"]+ · 10일 남음">[^<]+까지<\/em>/, '여유가 있으면 보통 글자색');
  const css = read('ui/activity.css');
  assert.match(rule(css, '.turn-room'), /text-overflow: ellipsis/);
  assert.match(rule(css, '.turn-place em'), /flex: none/);
  assert.match(rule(css, '.turn-place em.over'), /--danger-ink/);
  assert.match(rule(css, '.large-text .turn-foot'), /flex-wrap: wrap/);
  assert.match(rule(css, '.large-text .turn-place'), /display: block;[^}]*max-width: calc\(100% - 10px\); white-space: normal/, '큰 글자는 줄이지 않고 줄을 바꾸고, 오른쪽 여백을 넘지 않아요');
});

test('큰 글자: 바깥 링크 그림은 줄 오른쪽 끝에, 파일 타일의 그림 줄은 × 와 같은 높이', () => {
  const css = read('mobile.css');
  assert.match(rule(css, '.large-text .nav-value:has(> .nav-out)'), /grid-area: 1 \/ 3 \/ 3 \/ 4/);
  assert.ok(css.indexOf('.large-text .nav-value:has(> .nav-out)') > css.indexOf('.large-text .nav-row > .nav-value {'), '뒤에 와야 이겨요');
  assert.match(rule(css, '.up-tile.is-file .up-open > svg'), /height: max\(18px, calc\(1\.75rem - 10px\)\)/); // × : 위 .25rem + 높이 1.5rem, 칸 안쪽 여백 8
});

test("'Mac 꺼짐' 띠 아래도 위와 같은 8(승인 띠와 같음, D-46). 걸리는 화면이 없는 규칙은 두지 않아요", () => {
  const css = read('mobile.css');
  assert.match(rule(css, '.mac-banner'), /min-height: var\(--tap\); margin: 0 calc\(var\(--gut\) \+ var\(--right\)\) 8px calc\(var\(--gut\) \+ var\(--left\)\)/);
  assert.doesNotMatch(css, /\.bar\.solid \+ \.ap-strip ~[^{]*\.msg-area/);
  assert.match(css, /\.bar\.solid \+ \.ap-strip ~ \.scroll \{/);
});

test('사람 고르기 묶음의 수도 쉼표로', () => {
  assert.match(read('ui/PeoplePick.jsx'), /<b>\{num\(others\.length\)\}<\/b>/);
});
