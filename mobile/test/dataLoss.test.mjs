// 자료가 지워지거나 적던 글이 사라지지 않게(QA 2026-12-22 첫 묶음, 폰 쪽)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let vite;
before(async () => { vite = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' }); });
after(() => vite.close());
const draw = (C, props) => renderToStaticMarkup(React.createElement(C, props));

test('알림 줄은 머리 아래 띠를 덮지 않음: 겹치는 띠가 있으면 그 아래 8, 이어진 띠가 여럿이면 모두 지난 자리, 멀리 있는 띠는 상관없음', async () => {
  const { belowBands } = await vite.ssrLoadModule('/src/ui/toastPlace.js');
  assert.equal(belowBands(123, 44, []), 123);
  assert.equal(belowBands(123, 44, [{ top: 121, bottom: 165 }]), 173);
  assert.equal(belowBands(123, 44, [{ top: 165, bottom: 209 }, { top: 121, bottom: 165 }]), 217, '승인 띠 아래 공지 줄까지');
  assert.equal(belowBands(123, 44, [{ top: 300, bottom: 344 }]), 123);
  assert.equal(belowBands(123, 44, [{ top: 60, bottom: 104 }]), 123, '알림 줄보다 위에서 끝난 띠');
  assert.match(read('src/ui/parts.jsx'), /useToastPlace\(ref\);[\s\S]{0,120}<div key=\{toast\.at\} ref=\{ref\}/);
});

test('알림 줄은 찾기 화면의 찾기 칸·거르기 칩·첫 줄과 위까지 올라온 시트의 제목 줄도 덮지 않음', async () => {
  const { belowBands } = await vite.ssrLoadModule('/src/ui/toastPlace.js');
  assert.equal(belowBands(99, 43, [{ top: 0, bottom: 103 }, { top: 103, bottom: 164 }, { top: 164, bottom: 212 }]), 220, '찾기 칸 → AI에게 묻기 줄 → 칩');
  assert.equal(belowBands(99, 43, [{ top: 76, bottom: 104 }]), 112, '시트: 제목 줄 아래');
  const src = read('src/ui/toastPlace.js');
  const bands = src.match(/const BANDS = '([^']*)'/)[1].split(', ');
  for (const sel of ['.ms-bar', '.ms-actions > li:first-child', '.room-find-filters', '.room-search-hits > li:first-child', '.sheet-heading']) assert.ok(bands.includes(sel), sel);
  assert.ok(!bands.includes('.task-picks'), '새 작업: 고르기 칩까지 피하면 글을 쓰는 입력칸을 가려요');
  assert.match(src, /\.sheet-back:not\(\.covered, \.closing\)/, '열린 시트가 있으면 그 시트를 기준으로');
});

test('시트의 제목 글자와 닫기 사이가 비어 있으면 알림 줄은 제목 줄 가운데에, 닿으면 아래로', async () => {
  const { headSpot } = await vite.ssrLoadModule('/src/ui/toastPlace.js');
  // 폭 390 의 새 작업 시트: 제목 글자 16~72, 닫기 346~374, 제목 줄 76~104, 내용은 116 부터
  const head = { top: 76, bottom: 104, left: 72, right: 346, below: 116 };
  const toast = (width, height = 43) => ({ top: 99, center: 195, width, height });
  assert.equal(headSpot(toast(128), head), 68.5, '짧은 알림');
  assert.equal(headSpot(toast(230), head), 68.5, '양쪽 8 까지');
  assert.equal(headSpot(toast(232), head), null, '제목 글자까지 8 이 안 남음');
  assert.equal(headSpot(toast(128), { ...head, right: 266 }), null, '닫기까지 8 이 안 남음');
  assert.equal(headSpot(toast(128), { ...head, left: 230 }), null, '제목이 길거나 가운데인 시트');
  assert.equal(headSpot(toast(128, 63), head), null, '두 줄이면 아래 고르기 칩에 닿음');
  assert.equal(headSpot(toast(128), { ...head, top: 400, bottom: 428, below: 440 }), null, '낮은 시트: 알림 줄은 원래 자리(시트 위)');
  assert.equal(headSpot(toast(128), null), null, '시트가 없음');
});

test('에이전트 대화의 실패: 까닭 줄이 화면에 보이면 알림을 띄우지 않고, 까닭 줄이 없거나 화면 밖이면 띄움', async () => {
  const { noteInView } = await vite.ssrLoadModule('/src/ui/SendState.jsx');
  const at = (top, bottom) => ({ getBoundingClientRect: () => ({ top, bottom, left: 0, right: 300 }) });
  const note = { ...at(600, 618), contains: (e) => e === note };
  const talk = (last, box = at(120, 700)) => ({ ...box, querySelectorAll: () => [{ querySelector: () => ({}) }, { querySelector: (css) => (css === '.send-state' ? at(560, 588) : last) }] });
  const before = globalThis.document;
  try {
    globalThis.document = { elementFromPoint: () => note };
    assert.equal(noteInView(talk(note)), true);
    assert.equal(noteInView(talk(note, at(120, 560))), false, '위로 올려 보는 중');
    assert.equal(noteInView(talk(note, at(590, 700))), false, '까닭 줄만 보이고 그 글은 위로 지나감');
    assert.equal(noteInView(talk(null)), false, '연결이 끊긴 실패는 까닭 줄이 없음');
    assert.equal(noteInView(null), false, '화면을 나간 뒤');
    globalThis.document = { elementFromPoint: () => ({}) };
    assert.equal(noteInView(talk(note)), false, '다른 화면·시트에 덮임');
  } finally { globalThis.document = before; }
  const parts = read('src/ui/AiParts.jsx');
  assert.match(parts, /if \(!noteInView\(scroller\.current\)\) toast\(why, 'bad'\)/);
  assert.match(parts, /send\(e\.text\)\.catch\(\(err\) => \(err\?\.code === 'cancelled' \? s\.draft\.set\('text', \(now\) => \(now\.trim\(\) \? [^\n]*\$\{now\}` : e\.text\)\) : failText\(errorText\(err\)\)\)\)/);
  assert.match(parts, /<AiComposer [^\n]*onFailText=\{failText\}/);
});

test('보내지 못한 글이 있는 채널을 다시 열어도(PA3a-01) 멈추지 않고, 방을 받기 전에도 그 글과 ↻(다시 보내기) | ✕(삭제)가 보임', async () => {
  const { default: RoomScreen } = await vite.ssrLoadModule('/src/ui/RoomScreen.jsx');
  const { roomDraft } = await vite.ssrLoadModule('/src/ui/roomDraft.js');
  const { outItem } = await vite.ssrLoadModule('/@fs' + fileURLToPath(new URL('../../app/src/lib/outbox.js', import.meta.url)));
  const me = { id: 3, name: '나주인' };
  const noop = () => {};
  for (const [threadId, state] of [[null, 'failed'], [null, 'sending'], [7, 'failed']]) {
    const room = { epoch: 1, api: () => new Promise(noop), on: noop, off: noop, userId: 3, remote: { mac: null, macs: [], on: noop, off: noop } };
    const draft = roomDraft(room, me.id, 11, threadId);
    draft.setOutbox([{ ...outItem({ roomId: 11, threadId, body: { kind: 'chat', body: '끊긴 사이에 쓴 글' }, text: '끊긴 사이에 쓴 글', me, cid: 'c1' }), state, error: state === 'failed' ? '연결을 확인해 주세요.' : '' }]);
    const html = draw(RoomScreen, { room, roomId: 11, threadId, dmHint: false, me, turn: { list: null, questions: new Set(), decisions: new Set() }, onBack: noop, toast: noop, onTurnChanged: noop, onThread: noop, app: null });
    assert.ok(html.includes('끊긴 사이에 쓴 글'), html.slice(0, 600));
    if (state === 'failed') assert.ok(html.includes('aria-label="보내지 못했어요. 다시 보내기"') && html.includes('aria-label="보내지 못한 글 삭제"'), html);
  }
});

test('빠른 이모지(PA3a-02): 메뉴 안에서 함수 react 를 가리는 이름이 없음', () => {
  const src = read('src/ui/RoomScreen.jsx');
  assert.equal([...src.matchAll(/const react = /g)].length, 1);
  assert.match(src, /onClick=\{\(\) => \{ haptic\('select'\); react\(menu, emoji\); setMenuId\(null\); \}\}/);
});

test('글이 자라면 따라 내려가기(PA3c-11): 맨 아래를 보던 중일 때만, 자란 글의 머리가 화면 위로 나가지 않을 만큼', async () => {
  const { followGrowth, growthTop } = await vite.ssrLoadModule('/src/ui/followGrowth.js');
  const { freeTop } = await vite.ssrLoadModule('/src/ui/setTop.js');
  const at = { scrollTop: 400, scrollHeight: 1300, clientHeight: 600 };
  assert.equal(growthTop(at, 350), 700, '카드가 자란 만큼 끝까지');
  assert.equal(growthTop(at, 120), 520, '화면보다 긴 글을 펼치면 첫 줄이 맨 위에 오는 데까지만');
  assert.equal(growthTop(at, -40), 700, '머리가 이미 위로 올라가 있으면 끝까지');
  const heights = new WeakMap();
  const el = { ...at, getBoundingClientRect: () => ({ top: 90 }) };
  const card = { offsetHeight: 200, classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 440 }) };
  const entry = [{ target: card }];
  followGrowth(el, entry, heights, true);
  assert.equal(el.scrollTop, 400, '처음 잰 것은 자란 것이 아님');
  card.offsetHeight = 500;
  followGrowth(el, entry, heights, false);
  assert.equal(el.scrollTop, 400, '위로 올려 읽는 중이면 그대로');
  card.offsetHeight = 520;
  followGrowth(el, entry, heights, true);
  assert.equal(el.scrollTop, 700);
  freeTop(el); el.scrollTop = 650; card.offsetHeight = 300; // 손으로 조금 올림
  followGrowth(el, entry, heights, true);
  assert.equal(el.scrollTop, 650, '줄어든 것에는 움직이지 않음');
  // 목록 칸이 줄 때(승인 띠가 나타남, 입력칸이 여러 줄로 자람): 맨 아래를 보던 중이면 맨 아래 글이 그대로 보임
  const box = { scrollTop: 700, scrollHeight: 1300, offsetHeight: 600, clientHeight: 600, getBoundingClientRect: () => ({ top: 90 }) };
  followGrowth(box, [{ target: box }], heights, true);
  box.offsetHeight = box.clientHeight = 556;
  followGrowth(box, [{ target: box }], heights, true);
  assert.equal(box.scrollTop, 744);
  freeTop(box); box.scrollTop = 700; box.offsetHeight = box.clientHeight = 300; // 조금 위를 보던 중에 키보드가 올라옴: 키보드가 이미 옮긴 자리 그대로
  followGrowth(box, [{ target: box }], heights, true);
  assert.equal(box.scrollTop, 700);
});
