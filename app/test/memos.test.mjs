// 내 메모(홈 대시보드, core/memos.mjs): 잠그기·풀기(내 열쇠로만), 글 규칙(빈 글·10,000자), 차례(고정 먼저·새것부터), 링크 조각, 날짜를 글과 함께 잠그기,
// 서버로 가는 요청이 평문 허용 목록에 맞는지(글은 잠긴 값만), 메인·폰이 같은 함수를 쓰는지. 화면은 homeBook.test.mjs, 저장은 memoSaver.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPair } from '../core/e2ee.mjs';
import { MEMO_MAX, memoAddBody, memoEditBody, memoKey, memoRevGuard, memoText, newMemoId, openMemo, sealMemo, sortMemos } from '../core/memos.mjs';
import { linkParts } from '../src/lib/externalLink.js';
import { isSealedKey, openAtRest, sealAtRest, SEALED_KINDS, sealedHead } from '../core/sealed.mjs';
import { readKoSource } from './koSource.mjs';

const pair = () => { const k = generateKeyPair(); return k; };
const ME = (() => { const k = pair(); return { userId: 7, publicKey: k.publicKey, privateKey: k.privateKey }; })();
const OTHER = (() => { const k = pair(); return { userId: 8, publicKey: k.publicKey, privateKey: k.privateKey }; })();
const read = (p) => readKoSource(new URL(p, import.meta.url), 'utf8');

test('잠그기·풀기: 서버에는 s1.memo.<판> 잠긴 값만, 내 열쇠로만 풀리고 다른 번호·판·사람이면 locked', () => {
  const body = memoAddBody(ME, '  배포 체크리스트\n1) 태그 만들기\n\n');
  assert.match(body.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(body.pinned, false);
  assert.deepEqual(sealedHead(body.sealed), { kind: 'memo', rev: 1 });
  assert.ok(!body.sealed.includes('배포'), '글은 평문으로 가지 않음');
  const row = { id: body.id, sealed: body.sealed, rev: 1, pinned: false, createdAt: 'a', updatedAt: 'a' };
  assert.deepEqual(openMemo(ME, row), { id: body.id, text: '  배포 체크리스트\n1) 태그 만들기', locked: false, pinned: false, rev: 1, createdAt: 'a', updatedAt: 'a' });
  assert.equal(openMemo(OTHER, row).locked, true, '남의 열쇠로는 풀리지 않음');
  assert.equal(openMemo(ME, { ...row, id: newMemoId() }).locked, true, '다른 메모 번호 자리에 옮겨 끼우면 풀리지 않음');
  assert.equal(openMemo(ME, { ...row, rev: 2 }).locked, true, '판이 다르면 풀리지 않음');
  const edit = memoEditBody(ME, { id: body.id, rev: 1 }, '고친 글');
  assert.equal(edit.baseRev, 1);
  assert.deepEqual(sealedHead(edit.sealed), { kind: 'memo', rev: 2 });
  assert.equal(openMemo(ME, { ...row, sealed: edit.sealed, rev: 2 }).text, '고친 글');
  assert.equal(memoKey('x'), 'memo:x');
});

test('날짜: 글과 함께 잠겨 서버에는 보이지 않고, 고쳐도 그대로 남아요. 날짜가 없거나 모양이 다르면 날짜 없는 메모', () => {
  const body = memoAddBody(ME, '회의', { day: '2028-02-29' });
  assert.deepEqual(Object.keys(body).sort(), ['id', 'pinned', 'sealed'], '날짜는 따로 보내지 않아요');
  assert.ok(!JSON.stringify(body).includes('2028-02-29'));
  const row = { id: body.id, sealed: body.sealed, rev: 1, pinned: false };
  const memo = openMemo(ME, row);
  assert.equal(memo.day, '2028-02-29');
  const edit = memoEditBody(ME, memo, '회의 두 시');
  assert.deepEqual([openMemo(ME, { ...row, sealed: edit.sealed, rev: 2 })].map((m) => [m.text, m.day]), [['회의 두 시', '2028-02-29']]);
  for (const day of ['', undefined, '2028-2-9', '2028-13-01', '2028-02-29T00:00', '<b>']) {
    const loose = memoAddBody(ME, '언젠가', { day });
    assert.equal('day' in openMemo(ME, { id: loose.id, sealed: loose.sealed, rev: 1 }), false, String(day));
  }
});

test('옛 앱과 섞일 때: 옛 앱의 메모(글만)는 날짜 없는 메모로, 새 앱의 메모는 옛 앱이 읽는 자리(text)에 글이 그대로 있어요', () => {
  const id = newMemoId();
  const old = sealAtRest({ text: '옛 앱의 글' }, ME, { key: memoKey(id), rev: 1 });
  assert.deepEqual([openMemo(ME, { id, sealed: old, rev: 1 })].map((m) => [m.text, m.locked, 'day' in m]), [['옛 앱의 글', false, false]]);
  const now = memoAddBody(ME, '새 앱의 글', { day: '2026-12-30' });
  assert.equal(openAtRest(now.sealed, ME, { key: memoKey(now.id), rev: 1 }).text, '새 앱의 글');
  const odd = sealAtRest({ text: '글', day: 20261230 }, ME, { key: memoKey(id), rev: 1 });
  assert.equal('day' in openMemo(ME, { id, sealed: odd, rev: 1 }), false, '모르는 모양의 날짜는 무시해요');
});

test('글 규칙: 빈 글은 저장하지 않고, 10,000자까지(넘으면 too_long), 줄바꿈은 맞추고 앞뒤 빈 줄만 뺌', () => {
  assert.equal(memoText('  \n \n'), '');
  assert.throws(() => memoAddBody(ME, '   '), { code: 'empty' });
  assert.throws(() => memoEditBody(ME, { id: newMemoId(), rev: 1 }, ''), { code: 'empty' });
  assert.equal(MEMO_MAX, 10000);
  assert.equal(memoText('가'.repeat(10000)).length, 10000);
  assert.throws(() => memoText('가'.repeat(10001)), { code: 'too_long' });
  assert.equal(memoText('a\r\nb\rc'), 'a\nb\nc');
  // 10,000자 한글을 잠가도 서버 상한(64KB) 안
  assert.ok(sealMemo(ME, newMemoId(), 1, '가'.repeat(10000)).length < 64 * 1024);
});

test('차례: 고정한 것 먼저, 그 안에서 새로 쓴 것부터', () => {
  const list = [
    { id: 'a', pinned: false, createdAt: '2026-12-03T01:00:00Z' }, { id: 'b', pinned: true, createdAt: '2026-12-01T00:00:00Z' },
    { id: 'c', pinned: false, createdAt: '2026-12-03T02:00:00Z' }, { id: 'd', pinned: true, createdAt: '2026-12-02T00:00:00Z' },
  ];
  assert.deepEqual(sortMemos(list).map((m) => m.id), ['d', 'b', 'c', 'a']);
});

test('링크 조각: http·https 만 링크로, 끝의 조사·문장부호는 뗌, 나머지 글은 그대로', () => {
  assert.deepEqual(linkParts('보기 https://a.com/x를 참고.\n둘째 http://b.kr/y?q=1.'), [
    { text: '보기 ' }, { text: 'https://a.com/x', href: 'https://a.com/x' }, { text: '를 참고.\n둘째 ' }, { text: 'http://b.kr/y?q=1', href: 'http://b.kr/y?q=1' }, { text: '.' },
  ]);
  assert.deepEqual(linkParts('javascript:alert(1) ftp://x'), [{ text: 'javascript:alert(1) ftp://x' }]);
  assert.deepEqual(linkParts(''), []);
});

test('서버로 가는 요청: 만들기·고치기는 평문 허용 목록(번호·고정·판), 글은 잠긴 값. Mac 메인·폰이 같은 함수로 만들어요', () => {
  const content = read('../core/content.mjs');
  assert.match(content, /\['POST', '\/api\/me\/memos'\], \['PATCH', '\/api\/me\/memos\/\[A-Za-z0-9_-\]\{22\}'\]/);
  const main = read('../electron/main.mjs');
  assert.match(main, /import \{ memoAddBody, memoEditBody, memoRevGuard, sortMemos \} from '\.\.\/core\/memos\.mjs';/);
  for (const ch of ['memo:list', 'memo:add', 'memo:edit', 'memo:pin', 'memo:remove']) assert.match(main, new RegExp(`handle\\('${ch}'`));
  const phone = read('../../mobile/src/bridge/session.js');
  assert.match(phone, /import \{ memoAddBody, memoEditBody, memoRevGuard, sortMemos \} from '@core\/memos\.mjs';/);
  assert.match(phone, /memoAddBody\(me, text, \{ pinned: pinned === true, day, \.\.\.\(id \? \{ id \} : \{\}\) \}\)/, '번호는 화면이 정해요: 답을 받지 못해 다시 보내도 메모가 둘이 되지 않게');
  // memo stays a registered sealed kind (the list grows over time, e.g. 'style', so check membership, not the list's last entry)
  assert.ok(SEALED_KINDS.includes('memo'));
  assert.ok(isSealedKey(memoKey(newMemoId())));
});

test('메모를 아는 서버에서만: Mac 홈의 메모장, 폰 왼쪽 목록의 달력·메모. 다른 기기에서 바뀌면 다시 읽어요', () => {
  assert.match(read('../src/lib/useMemoList.js'), /msg\?\.type === 'memo\.changed'/);
  assert.match(read('../src/App.jsx'), /memos=\{user\.features\?\.memos === true\}/);
  const side = read('../../mobile/src/ui/SideMenu.jsx');
  assert.match(side, /const memos = c\.user\?\.features\?\.memos === true;/);
  for (const id of ['calendar', 'memos']) assert.match(side, new RegExp(`memos \\? \\{ id: '${id}'`));
});

test('되돌리기 막기(memoRevGuard): 이 기기가 본 가장 큰 판보다 낮은 판은 풀지 않고 rollback, 본 판은 기기에 남아요. Mac 메인·폰이 같은 함수', () => {
  const body = memoAddBody(ME, '첫 글');
  const v1 = { id: body.id, sealed: body.sealed, rev: 1, pinned: false, createdAt: 'a', updatedAt: 'a' };
  const e2 = memoEditBody(ME, { id: body.id, rev: 1 }, '둘째 글');
  const v2 = { ...v1, sealed: e2.sealed, rev: 2, updatedAt: 'b' };
  let saved = null;
  const writes = [];
  const g = memoRevGuard({ read: () => saved, write: (v) => { saved = { ...v }; writes.push(v); } });
  assert.equal(g.open(ME, v1).text, '첫 글');
  assert.equal(g.open(ME, v2).text, '둘째 글');
  assert.deepEqual(saved, { [body.id]: 2 });
  const back = g.open(ME, v1);
  assert.equal(back.locked, true, '서버가 예전 판으로 바꿔치기하면 받지 않음');
  assert.equal(back.rollback, true);
  assert.equal(back.text, '');
  // 새로 만든 가드(앱을 다시 켬)도 기기에 남은 판으로 막아요
  const again = memoRevGuard({ read: () => saved, write: (v) => { saved = { ...v }; } });
  assert.equal(again.openAll(ME, [v1])[0].rollback, true);
  assert.equal(again.openAll(ME, [v2])[0].text, '둘째 글');
  // 풀지 못한 줄(남의 열쇠·바꿔 끼움)은 판을 올리지 않아요
  const n = writes.length;
  g.open(ME, { ...v2, rev: 9 });
  assert.equal(writes.length, n);
  assert.equal(saved[body.id], 2);
  const main = read('../electron/main.mjs');
  assert.match(main, /sortMemos\(memoGuard\(\)\.openAll\(me, r\?\.memos \|\| \[\]\)\)/);
  for (const ch of ['memo:add', 'memo:edit', 'memo:pin']) assert.match(main.slice(main.indexOf(`handle('${ch}'`), main.indexOf('\n', main.indexOf(`handle('${ch}'`))), /memoGuard\(\)\.open\(me,/, ch);
  const phone = read('../../mobile/src/bridge/session.js');
  assert.match(phone, /sortMemos\(this\.#memoGuard\(\)\.openAll\(me, r\?\.memos \|\| \[\]\)\)/);
  assert.doesNotMatch(phone, /openMemo\(/);
});

test('목록을 다시 받아도 바뀌지 않은 메모는 다시 풀지 않아요. 판이 낮아지면 그대로 막고, 로그인이 다르면 나누지 않아요', () => {
  const row = (text, rev = 1, id = newMemoId()) => ({ id, sealed: sealMemo(ME, id, rev, text, '2026-12-30'), rev, pinned: false, createdAt: 'a', updatedAt: 'a' });
  const who = {};
  const guard = (w = who) => { let kept = null; return memoRevGuard({ who: w, read: () => kept, write: (v) => { kept = v; } }); };
  const rows = [row('하나'), row('둘')];
  const first = guard().openAll(ME, rows);
  assert.deepEqual(first.map((m) => [m.text, m.day]), [['하나', '2026-12-30'], ['둘', '2026-12-30']]);
  // 이 기기에 열쇠가 없어도 나오면 다시 풀지 않은 것이에요
  const none = { ...ME, privateKey: null };
  assert.deepEqual(guard().openAll(none, rows.map((r) => ({ ...r, pinned: true }))).map((m) => [m.text, m.pinned, m.locked]), [['하나', true, false], ['둘', true, false]]);
  const next = row('하나 고침', 2, rows[0].id);
  const g = guard();
  assert.equal(g.openAll(ME, [next, rows[1]])[0].text, '하나 고침');
  assert.equal(g.openAll(ME, rows)[0].rollback, true, '앞 판으로 바꿔치기해도 받지 않아요');
  assert.equal(guard().openAll(none, [{ ...rows[1], sealed: next.sealed }])[0].locked, true, '잠긴 글이 다르면 다시 풀어요');
  assert.equal(guard({}).openAll(none, rows)[0].locked, true, '다른 로그인');
  guard().openAll(ME, [rows[0]]);
  assert.equal(guard().openAll(none, rows)[1].locked, true, '지워진 메모는 기억에서 빼요');
});
