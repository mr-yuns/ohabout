// 내 메모(홈 대시보드, core/memos.mjs): 잠그기·풀기(내 열쇠로만), 글 규칙(빈 글·10,000자), 차례(고정 먼저·새것부터), 링크 조각,
// 서버로 가는 요청이 평문 허용 목록에 맞는지(글은 잠긴 값만), 메인·폰이 같은 함수를 쓰는지, 홈 쓰기 칸의 Enter·Shift+Enter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPair } from '../core/e2ee.mjs';
import { MEMO_MAX, memoAddBody, memoEditBody, memoKey, memoRevGuard, memoText, newMemoId, openMemo, sealMemo, sortMemos } from '../core/memos.mjs';
import { memoRows } from '../src/lib/memoRows.js';
import { linkParts } from '../src/lib/externalLink.js';
import { isSealedKey, SEALED_KINDS, sealedHead } from '../core/sealed.mjs';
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
  assert.match(phone, /memoAddBody\(me, text, \{ pinned: pinned === true \}\)/);
  // memo stays a registered sealed kind (the list grows over time, e.g. 'style', so check membership, not the list's last entry)
  assert.ok(SEALED_KINDS.includes('memo'));
  assert.ok(isSealedKey(memoKey(newMemoId())));
});

test('홈 내 메모: 안 읽은 메시지 아래 카드, Enter 저장·Shift+Enter 줄바꿈(한글 조합 중 Enter 는 저장하지 않음), 고치기 Esc 취소, 지우기는 확인 창, 고정한 것과 최근 3개(많아도 6개)만 먼저, 나머지는 모두 보기', () => {
  const memo = read('../src/components/HomeMemo.jsx');
  assert.match(memo, /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;\n\s+if \(e\.key === 'Enter' && !e\.shiftKey && !e\.altKey && !e\.metaKey && !e\.ctrlKey\) \{ e\.preventDefault\(\); if \(!busy\) onSave\(\); \}/);
  assert.match(memo, /else if \(e\.key === 'Escape' && onCancel\)/);
  assert.match(memo, /<Confirm title="이 메모를 삭제할까요\?" confirmLabel="삭제" danger/);
  assert.match(memo, /export const MEMO_RECENT = 3;/);
  assert.match(memo, /export const MEMO_SHOWN = 6;/);
  assert.match(memo, /const first = Math\.min\(MEMO_SHOWN, list\.filter\(\(m\) => m\.pinned\)\.length \+ MEMO_RECENT\);/);
  assert.match(memo, /link=\{list\.length > first && !switchingAccount \? \(all \? '접기' : '모두 보기'\) : ''\}/);
  assert.match(read('../src/lib/useMemoList.js'), /msg\?\.type === 'memo\.changed'/, '다른 기기에서 바뀌면 다시 읽음');
  assert.match(memo, /externalLinkProps\(p\.href, \(u\) => window\.room\.openExternal\(u\)\)/);
  const app = read('../src/App.jsx');
  assert.ok(app.includes('memo={user.features?.memos === true && <HomeMemo key={sessionGen.current} switchingAccount={switchingAccount} offline={!connected} quiet={roomsLoad === \'failed\' && !rooms.length} draftBase={memoDraftBase(config.serverUrl, user.id)} onToast={notify} />}'));
  // 폰은 머리 ⋯ 의 "내 메모" 한 줄(메모를 아는 서버에서만), 누르면 메모 화면
  assert.match(read('../../mobile/src/ui/ListRoot.jsx'), /c\.user\?\.features\?\.memos === true \? \{ id: 'memos', [^\n]*run: \(\) => c\.go\('memos'\) \} : null/);
  const board = read('../src/components/HomeBoard.jsx');
  assert.ok(board.indexOf('board-stats') < board.indexOf('<BoardSection id="unread"') && board.indexOf('<BoardSection id="unread"') < board.indexOf('{memo}'), '숫자 카드 → 안 읽은 메시지 → 메모(2026-12-23 소유자 확정 1번)');
});

test('편집 중인 20번째 메모는 목록 밖으로 밀려도 새 판을 쓰고, 삭제 뒤에도 초안 행을 유지한다', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: String(i), rev: 1 }));
  const original = rows.at(-1);
  const editing = new Map([[original.id, original]]);
  const latest = { ...original, rev: 2 };
  const added = [{ id: 'new' }, ...rows.slice(0, -1), latest];
  assert.deepEqual(memoRows(added, new Map(), 20), added.slice(0, 20));
  assert.equal(memoRows(added, editing, 20).at(-1), latest);
  assert.deepEqual(memoRows([], editing, 20), [{ ...original, removed: true }]);
  assert.deepEqual(memoRows([], new Map(), 20), []);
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

test('메모 입력칸은 저장하는 동안 readOnly·aria-busy(포커스 유지, disabled 아님), 폰 목록 줄(단추) 안에는 링크(<a>)가 없고 누른 자리가 링크면 줄이 열며, 시트에도 [링크 열기]가 있어요', () => {
  const mac = read('../src/components/HomeMemo.jsx');
  const input = mac.slice(mac.indexOf('function MemoInput('), mac.indexOf('function MemoRow('));
  assert.match(input, /readOnly=\{busy\} aria-busy=\{busy \|\| undefined\}/);
  assert.doesNotMatch(input, /disabled=\{busy\}/);
  assert.match(input, /if \(!busy\) onSave\(\);/);
  const phone = read('../../mobile/src/ui/HomeMemo.jsx');
  const text = phone.slice(phone.indexOf('function MemoText('), phone.indexOf('const memoLinks'));
  assert.doesNotMatch(text, /<a /);
  assert.match(text, /<span key=\{i\} className="memo-link" data-href=\{p\.href\}>/);
  assert.match(phone, /memoLinks\(sheet\.text\)\.map\(\(href\) => <SheetAction key=\{href\} icon="Out" sub=\{linkLabel\(href\)\} onClick=\{\(\) => \{ setSheet\(null\); window\.room\.openExternal\?\.\(href\); \}\}>링크 열기<\/SheetAction>\)/);
});
