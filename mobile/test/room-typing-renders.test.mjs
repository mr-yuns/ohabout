// 입력칸에 글자를 칠 때 방 전체가 다시 그려지지 않게(2026-12 최적화 2차, 폰 #1·#12)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomDraft } from '../src/ui/roomDraft.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('글자를 쳐도 보낼 글 상자(outbox)는 같은 값이라 outbox 만 고른 구독은 다시 그리지 않아요', () => {
  const draft = roomDraft({ epoch: 1 }, 1, 9);
  const before = draft.snapshot().outbox;
  let calls = 0;
  const off = draft.subscribe(() => { calls++; });
  draft.edit({ text: 'h' });
  draft.edit({ text: 'he' });
  draft.update({ error: '' });
  assert.equal(calls, 3, '초안 구독은 그대로 알림');
  assert.equal(draft.snapshot().outbox, before, 'outbox 는 같은 정체(Object.is)');
  off();
});

test('RoomScreen: outbox 만 구독하고, 글 줄에 넘기는 값·처리 함수는 늘 같은 정체', () => {
  const src = read('../src/ui/RoomScreen.jsx');
  assert.match(src, /const outboxOf = useCallback\(\(\) => draft\.snapshot\(\)\.outbox, \[draft\]\);/);
  assert.match(src, /useSyncExternalStore\(draft\.subscribe, outboxOf, outboxOf\)/);
  assert.doesNotMatch(src, /useSyncExternalStore\(draft\.subscribe, draft\.snapshot/);
  const row = src.slice(src.indexOf('<Message\n'), src.indexOf('/>', src.indexOf('<Message\n')));
  assert.doesNotMatch(row, /mine=\{\{/, 'mine 을 그릴 때마다 새 객체로 만들지 않아요');
  assert.doesNotMatch(row, /on[A-Z]\w*=\{\(/, '처리 함수를 그 자리에서 만들지 않아요');
  assert.match(src, /const MINE = \[/);
});

test('RoomScreen: 돌아올 자리는 스크롤이 멈춘 뒤에만 재요(스크롤마다 elementFromPoint 하지 않음)', () => {
  const src = read('../src/ui/RoomScreen.jsx');
  const onScroll = src.slice(src.indexOf('const onScroll = (e) => {'), src.indexOf('const toBottom'));
  assert.doesNotMatch(onScroll, /document\.elementFromPoint/);
  assert.match(onScroll, /pendingSave\.current = el; savePosTimer\.current = setTimeout\(\(\) => flushRef\.current\(\), SAVE_POS_MS\);/);
});

test('RoomScreen: 스크롤하고 곧바로 나가거나 다른 화면이 덮어도 기다리던 자리를 바로 적어요', () => {
  const src = read('../src/ui/RoomScreen.jsx');
  assert.match(src, /useLayoutEffect\(\(\) => \{ if \(!active\) flushRef\.current\(true\); \}, \[active\]\);/);
  assert.match(src, /useLayoutEffect\(\(\) => \(\) => flushRef\.current\(true\), \[\]\);/);
  assert.match(src, /if \(\(!visible\.current && !leaving\) \|\| !el\.isConnected \|\| !el\.dataset\.placed\) return;/);
});

test('Markdown 은 memo 라 같은 글은 다시 나누지 않아요(Mac·폰 공용)', () => {
  const src = read('../../app/src/lib/markdown.jsx');
  assert.match(src, /export const Markdown = memo\(MarkdownBody\);/);
});

test('topRow: 스크롤 칸 맨 위에 걸친 글을 반씩 나눠 찾아요(덮은 화면과 상관없이)', async () => {
  const { topRow } = await import('../src/ui/topRow.js');
  const row = (top, h, id) => ({ id, getBoundingClientRect: () => ({ top, bottom: top + h }) });
  const rows = [row(-300, 100, 'm-1'), row(-200, 150, 'm-2'), row(-50, 80, 'm-3'), row(30, 60, 'm-4'), row(90, 40, 'm-5')];
  const el = { querySelectorAll: () => rows };
  assert.equal(topRow(el, 12).id, 'm-3', '맨 위(12px)에 걸친 글');
  assert.equal(topRow(el, 29).id, 'm-3');
  assert.equal(topRow(el, 30).id, 'm-4', '글 끝(30)부터는 다음 글');
  assert.equal(topRow(el, 500), null, '모두 위로 지나감');
  assert.equal(topRow({ querySelectorAll: () => [] }, 0), null);
  const src = read('../src/ui/RoomScreen.jsx');
  const save = src.slice(src.indexOf('const savePosition = '), src.indexOf('const flushPosition = '));
  assert.match(save, /rowAt\(el, rect\.top \+ 12, threadId\)/); // roomWindow.js: topRow 로 찾고, 스레드의 원글은 건너뜀
  assert.doesNotMatch(save, /elementFromPoint/, '덮은 화면을 집지 않게');
});

// React 는 value 를 받은 textarea 의 defaultValue 도 글자마다 고쳐 칸 안 글 마디를 갈아 끼워요. Chrome 은 그 바뀜 때문에 위쪽 :has() 를
// 모두 다시 봐서 긴 방에서는 글자마다 600여 요소를 다시 계산했어요(PERF-w6). 폰·Mac 입력칸 모두 value 를 넘기지 않고 코드가 바꾼 글만 넣어요.
test('입력칸 글 칸은 value 를 React 에 넘기지 않고, 코드가 바꾼 글만 높이 맞추기 전에 칸에 넣어요(폰·Mac)', () => {
  const phone = read('../src/ui/Composer.jsx');
  const box = phone.slice(phone.indexOf('<textarea'), phone.indexOf('/>', phone.indexOf('<textarea')));
  assert.match(box, /className=\{`composer-input/);
  assert.doesNotMatch(box, /\b(value|defaultValue)=\{/, '폰 글 칸에 value·defaultValue 를 넘기지 않아요');
  const sync = 'useLayoutEffect(() => {\n    const el = input.current;\n    if (el && el.value !== text) el.value = text;\n  }, [text]);';
  assert.ok(phone.includes(sync), '코드가 바꾼 글(고르기·이모지·보낸 뒤 비우기)은 칸에 넣어요');
  assert.ok(phone.indexOf(sync) < phone.indexOf('useAutoGrow(input, text, composerMax);'), '높이 맞추기보다 먼저');
  const mac = read('../../app/src/components/Composer.jsx');
  const macBox = mac.slice(mac.indexOf('<AutoTextarea ref={input} className="composer-input"'), mac.indexOf('/>', mac.indexOf('<AutoTextarea ref={input} className="composer-input"')));
  assert.ok(macBox.length > 0);
  assert.doesNotMatch(macBox, /\b(value|defaultValue)=\{/, 'Mac 글 칸도 value 를 넘기지 않아요');
  assert.match(mac, /if \(el && el\.value !== text\) el\.value = text;/);
});
