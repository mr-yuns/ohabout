// 전수 검사 P2 소유자 결정(폰 화면, Mac 과 같게): PH-023 기기 이름 바꾸기 · MF-01 머리 ⋯ 의 '오늘 끝난 작업' · C-007 리뷰 [모두 지우기] 확인 · C-009 봇 기억 삭제 뒤 [되돌리기].
// 되살리기 규칙·다리(bridge)는 bot-memory.test.mjs, 서버 API 는 server/test/mobile.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { ko } from './support/dict.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { splitConfirmTitle } from '../../app/src/lib/confirmText.js';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

test('PH-023 로그인한 기기: 줄을 누르면 [이름 바꾸기] 시트로 서버에서 바꾸고(이 기기 포함), 옛 서버면 까닭, 다른 기기에서 바꾸면 다시 읽음', () => {
  const me = read('ui/Me.jsx');
  const dev = me.slice(me.indexOf('function DeviceRenameSheet('), me.indexOf('export function RulesPage('));
  assert.ok(dev.length > 0);
  assert.doesNotMatch(dev, /renameHint/, '알림만 띄우지 않아요');
  assert.match(dev, /room\.api\('PATCH', `\/api\/me\/devices\/\$\{d\.id\}`, \{ name: name\.trim\(\) \}\)/);
  assert.match(dev, /e\?\.code === 'not_found' \? t\('account\.devices\.renameOldServer'\)/);
  assert.match(dev, /maxLength=\{60\}/);
  assert.match(dev, /const changed = !!d && name\.trim\(\) !== \(d\.device \|\| ''\);/, '비우고 저장하면 자동 이름으로(Mac 과 같음)');
  assert.match(dev, /<p className="sheet-note">\{t\('account\.devices\.renameAutoHint'\)\}<\/p>/);
  assert.match(dev, /<Sheet open=\{!!d\} onClose=\{onClose\} title=\{t\('account\.devices\.renameTitle'\)\}>\n\s+<label className="field row-rename">/, '대화 그룹 이름 바꾸기 시트와 같은 모양');
  assert.match(dev, /m\?\.type === 'devices\.changed'/);
  assert.doesNotMatch(dev, /d\.current \? <div key=\{d\.id\} className="note-row device-row">/, '이 기기 줄도 눌러 이름을 바꿔요');
  assert.match(dev, /\{!acts\?\.current \? <SheetAction icon="Exit" danger/, '이 기기 줄의 시트에는 로그아웃이 없어요');
  assert.match(dev, /setRenaming\(d\); \}\}>\{t\('account\.devices\.rename'\)\}<\/SheetAction>/);
});

test('MF-01 오늘 끝난 작업: 머리 ⋯ 에서 열고, 오늘 끝난 작업만 최근 순으로, 누르면 그 작업', async (t) => {
  const { HomeDone } = await load('ui/Home.jsx');
  const { ApprovalContext } = await load('ui/Approvals.jsx');
  assert.match(read('ui/ListRoot.jsx'), /label: 'home\.board\.cardDone', run: \(\) => c\.go\('homeDone'\)/);
  assert.match(read('ui/routes.jsx'), /homeDone: \(p, c\) => <HomeDone c=\{c\} onOpenTask=\{\(r\) => c\.go\(\.\.\.taskPlace\(r\)\)\} \/>/);
  const now = Date.now(); const day = 864e5;
  const alertTasks = [
    { key: 'claude:old', ai: 'claude', name: '지난주 일', at: now - 7 * day }, { key: 'claude:a', ai: 'claude', name: '먼저 끝난 일', at: now - 2 },
    { key: 'claude:b', ai: 'claude', name: '방금 끝난 일', at: now - 1 }, { key: 'claude:run', ai: 'claude', name: '하는 중', at: now, busy: true },
    { key: 'claude:ask', ai: 'claude', name: '승인 기다림', at: now }, { key: 'claude:bad', ai: 'claude', name: '실패', at: now, failed: true },
  ];
  const opened = [];
  const c = { room: quietRoom({ remote: { on() {}, off() {} } }), alertTasks, pullAll: async () => {}, back() {}, toast() {} };
  const value = { list: [{ id: 1, ai: 'claude', scope: { kind: 'solo', key: 'claude:ask' } }], open() {} };
  const p = await phone(t);
  await p.open(ApprovalContext.Provider, { value, children: h(HomeDone, { c, onOpenTask: (r) => opened.push(r.key) }) });
  assert.deepEqual(p.all('.side-name').map((x) => x.textContent), ['방금 끝난 일', '먼저 끝난 일']);
  await p.on(p.all('.side-row')[0], 'onClick');
  assert.deepEqual(opened, ['claude:b']);
});

test('오늘 끝난 작업이 비었을 때: 목록을 받은 뒤에만 없다고 하고, 모르면 기다리고, Mac 이 꺼졌거나 받지 못했으면 그 까닭을', async (t) => {
  const { HomeDone } = await load('ui/Home.jsx');
  const { keepTasks } = await load('ui/HomeAi.jsx');
  const on = { sid: 'done1', device: 'MacBook', online: true };
  const none = ko('home.board.doneNoneTitle');
  let epoch = 9100;
  const show = async (name, { mac = on, known = false, over = {} }, check) => t.test(name, async (t2) => {
    const p = await phone(t2);
    const room = quietRoom({ epoch: epoch += 1, remote: { on() {}, off() {}, mac, macs: [mac || { ...on, online: false }] } });
    if (known) keepTasks(room, on.sid, []);
    await p.open(HomeDone, { c: { room, alertTasks: [], tasksFail: null, pullAll: async () => {}, back() {}, toast() {}, ...over }, onOpenTask() {} });
    await check(p);
  });
  await show('받음', { known: true }, (p) => assert.ok(p.text().includes(none)));
  await show('모름', {}, (p) => { assert.ok(!p.text().includes(none)); assert.equal(p.all('[aria-busy="true"]').length + p.all('.skeleton').length > 0, true, '불러오는 자리'); });
  await show('꺼짐', { mac: null }, (p) => { assert.ok(p.text().includes('Mac 꺼짐')); assert.ok(!p.text().includes(none)); });
  await show('서버와 끊김', { mac: null, over: { conn: { notice: '연결이 끊겼어요' } } }, (p) => { assert.ok(p.text().includes(ko('mobile.mac.unknown'))); assert.doesNotMatch(p.text(), /Mac 꺼짐/); });
  let again = 0;
  await show('실패', { over: { tasksFail: { retry: () => { again += 1; } } } }, async (p) => {
    assert.ok(p.text().includes(ko('common.loadFail')) && !p.text().includes(none));
    await p.press(ko('common.retry'));
    assert.equal(again, 1);
  });
});

test('C-007 리뷰 [모두 지우기]: 확인 시트(질문의 동사로 빨간 [삭제])를 거쳐 지움(Mac 리뷰 칸과 같은 글)', () => {
  const src = read('ui/Review.jsx');
  assert.match(src, /onClear=\{\(\) => setAskClear\(true\)\}/);
  assert.match(src, /const clearText = splitConfirmTitle\(t\('review\.tray\.askClear', \{ n: comments\.length \}\)\);/);
  assert.match(src, /<ConfirmSheet open=\{askClear && comments\.length > 0\} onClose=\{\(\) => setAskClear\(false\)\} title=\{clearText\.q\} note=\{clearText\.sub\} danger\n/);
  assert.match(src, /onConfirm=\{\(\) => \{ setReviewComments\(commentKey, \[\]\); setDraft\(null\); setAskClear\(false\); \}\}/);
  assert.equal(ko('review.tray.askClear', { n: 2 }), '쓴 의견 2개를 모두 삭제할까요?\n되돌릴 수 없어요.');
  // 제목에 줄바꿈이 그대로 보이지 않게 질문·안내로 나눠요
  const parts = splitConfirmTitle(ko('review.tray.askClear', { n: 2 }));
  assert.deepEqual(parts, { q: '쓴 의견 2개를 모두 삭제할까요?', sub: '되돌릴 수 없어요.' });
});

test('C-009 봇 기억 삭제: 묻지 않고 지운 뒤 알림 줄에 [되돌리기](Mac 과 같은 글)', () => {
  const src = read('ui/BotMemory.jsx');
  assert.match(src, /const gone = op === 'remove' \? \(state\?\.lines \|\| \[\]\)\.find\(\(l\) => l\.id === id\) : null;/);
  assert.match(src, /if \(gone\) toast\?\.\(t\('ai\.memory\.erased'\), '', 0, \{ label: t\('ai\.memory\.undo'\), onClick: \(\) => \{ void restore\(gone\); \} \}\);/);
  assert.match(src, /room\.botMemoryEdit\(\{ roomId, op: 'restore', line \}\)/);
  assert.equal(ko('ai.memory.undo'), '되돌리기');
});
