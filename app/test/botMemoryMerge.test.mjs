// 방 기억의 줄 단위 합치기(app/core/botMemoryMerge.mjs, docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 여러 대와 iPhone 이 따로 고친 뒤 서버에서 만날 때.
//   · 두 기기가 따로 더한 줄은 모두 남음 · 지운 줄은 되살아나지 않음 · 같은 줄을 둘 다 고치면 늦은 쪽 · 200줄을 넘으면 오래된 봇 줄부터 뺌 · 409 뒤 다시 보내기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { addLines, capMemory, cleanMemory, deleteLine, editLine, emptyMemory, liveLines, mergeMemory, memoryKey, MEMORY_LINES_MAX, restoreInput, restoreLine, TOMBSTONE_DAYS } from '../core/botMemoryMerge.mjs';
import { openAtRest, saveSealed, sealAtRest } from '../core/sealed.mjs';

const T0 = Date.parse('2026-11-30T00:00:00Z');
const texts = (doc) => liveLines(doc).map((l) => l.text);

test('두 기기가 따로 더한 줄은 모두 남고, 어느 쪽에서 합쳐도 같은 결과예요', () => {
  const base = addLines(emptyMemory(5), [{ text: '배포는 금요일', src: [10] }], { by: 'bot', now: T0 }).doc;
  const mac = addLines(base, [{ text: 'Mac에서 더한 줄', src: [11] }], { now: T0 + 1000 }).doc;
  const phone = addLines(base, [{ text: '폰에서 더한 줄', src: [] }], { now: T0 + 2000 }).doc;
  const a = mergeMemory(mac, phone, { now: T0 + 3000 });
  const b = mergeMemory(phone, mac, { now: T0 + 3000 });
  assert.deepEqual(texts(a), ['배포는 금요일', 'Mac에서 더한 줄', '폰에서 더한 줄']);
  assert.deepEqual(a, b);
});

test('지운 줄은 다른 기기의 옛 사본과 합쳐도 되살아나지 않고, 30일 뒤 지운 표시도 정리돼요', () => {
  const base = addLines(emptyMemory(5), [{ text: '지울 줄' }, { text: '남길 줄' }], { now: T0 }).doc;
  const id = base.lines.find((l) => l.text === '지울 줄').id;
  const mac = deleteLine(base, id, { now: T0 + 1000 });
  // 폰은 지우기 전 사본에서 같은 줄을 고쳤어도(더 늦게) 지운 쪽이 이겨요
  const phone = editLine(base, id, '고친 글', { now: T0 + 5000 });
  const merged = mergeMemory(phone, mac, { now: T0 + 6000 });
  assert.deepEqual(texts(merged), ['남길 줄']);
  assert.ok(merged.lines.some((l) => l.id === id && l.deleted));
  assert.ok(!JSON.stringify(merged).includes('지울 줄'), '지운 표시에는 글이 남지 않음');
  const later = mergeMemory(merged, base, { now: T0 + (TOMBSTONE_DAYS + 1) * 864e5 });
  assert.deepEqual(texts(later), ['남길 줄']);
  assert.ok(!later.lines.some((l) => l.id === id), '30일 지난 표시는 정리');
});

test('지운 줄 되돌리기(C-009): 같은 글·근거·쓴 쪽·시각·보이는 자리로 새 번호의 줄이 생기고, 다른 기기의 옛 사본과 합쳐도 한 줄만 남아요', () => {
  const first = addLines(emptyMemory(5), [{ text: '배포는 금요일', src: [10, 12], vis: 9, msg: 40 }], { by: 'bot', now: T0 }).doc;
  const base = addLines(first, [{ text: '회의는 월요일' }], { now: T0 + 500 }).doc;
  const gone = liveLines(base)[0];
  const phoneOld = base; // 지우기 전 사본을 가진 다른 기기
  const deleted = deleteLine(base, gone.id, { now: T0 + 1000 });
  const back = restoreLine(deleted, restoreInput(gone), { now: T0 + 2000 });
  const line = liveLines(back).find((l) => l.text === '배포는 금요일');
  assert.notEqual(line.id, gone.id, '지운 표시는 늘 이겨 같은 번호로는 되살리지 않아요');
  assert.deepEqual({ ...line, id: '' }, { ...gone, id: '' }, '글·근거·쓴 쪽·시각·vis·msg 는 그대로(차례도 그대로)');
  assert.deepEqual(texts(back), ['배포는 금요일', '회의는 월요일']);
  for (const merged of [mergeMemory(back, phoneOld, { now: T0 + 3000 }), mergeMemory(phoneOld, back, { now: T0 + 3000 })]) {
    assert.deepEqual(texts(merged), ['배포는 금요일', '회의는 월요일'], '옛 번호의 줄은 지운 표시가 이기고 되살린 줄 하나만');
  }
  // 같은 글의 살아 있는 줄이 이미 있으면(그사이 다시 적음) 그대로, 모양이 틀린 입력은 받지 않아요
  assert.deepEqual(restoreLine(back, restoreInput(gone), { now: T0 + 4000 }), cleanMemory(back));
  for (const bad of [null, 'x', {}, { text: '   ' }, { text: 3 }]) assert.equal(restoreInput(bad), null);
  assert.equal(liveLines(restoreLine(deleted, restoreInput({ text: '새로', by: 'nobody', at: 'nope', src: 'x' }), { now: T0 + 5000 })).find((l) => l.text === '새로').by, 'owner');
});

test('같은 줄을 둘 다 고치면 at 이 늦은 쪽이 이겨요', () => {
  const base = addLines(emptyMemory(5), [{ text: '장소: 미정' }], { now: T0 }).doc;
  const id = base.lines[0].id;
  const mac = editLine(base, id, '장소: 김밥천국', { now: T0 + 2000 });
  const phone = editLine(base, id, '장소: 분식집', { now: T0 + 1000 });
  assert.deepEqual(texts(mergeMemory(mac, phone, { now: T0 + 3000 })), ['장소: 김밥천국']);
  assert.deepEqual(texts(mergeMemory(phone, mac, { now: T0 + 3000 })), ['장소: 김밥천국']);
});

test('200줄을 넘으면 오래된 봇 줄부터 빼고, 주인이 적은 줄은 봇 줄을 다 뺀 뒤에야 빠져요', () => {
  let doc = emptyMemory(5);
  doc = addLines(doc, [{ text: '주인이 적은 오래된 줄' }], { by: 'owner', now: T0 }).doc;
  for (let i = 0; i < MEMORY_LINES_MAX; i++) doc = addLines(doc, [{ text: `봇 줄 ${i}`, src: [i + 1] }], { by: 'bot', now: T0 + (i + 1) * 1000 }).doc;
  assert.equal(liveLines(doc).length, MEMORY_LINES_MAX);
  assert.ok(texts(doc).includes('주인이 적은 오래된 줄'), '주인 줄은 남음');
  assert.ok(!texts(doc).includes('봇 줄 0'), '가장 오래된 봇 줄이 빠짐');
  assert.ok(texts(doc).includes(`봇 줄 ${MEMORY_LINES_MAX - 1}`));
  // 두 기기가 각각 100줄씩 더해도 합친 결과는 200줄
  const a = addLines(emptyMemory(1), Array.from({ length: 150 }, (_, i) => ({ text: `a${i}` })), { by: 'bot', now: T0 }).doc;
  const b = addLines(emptyMemory(1), Array.from({ length: 150 }, (_, i) => ({ text: `b${i}` })), { by: 'bot', now: T0 + 1 }).doc;
  assert.equal(liveLines(mergeMemory(a, b, { now: T0 + 2 })).length, MEMORY_LINES_MAX);
});

test('줄 정리: 한 줄·200자·근거 번호 8개까지, 같은 글은 근거만 합치고 깨진 줄은 버려요', () => {
  const r = addLines(emptyMemory(5), [{ text: '첫\n줄', src: [1, 1, -3, 'x', 2] }, { text: '' }, { text: 'ㄱ'.repeat(300) }], { now: T0 });
  assert.equal(r.added.length, 2);
  assert.deepEqual(r.doc.lines[0].src, [1, 2]);
  assert.equal(r.doc.lines[0].text, '첫 줄');
  assert.equal([...r.doc.lines[1].text].length, 200);
  const again = addLines(r.doc, [{ text: '첫 줄', src: [9] }], { now: T0 + 1 });
  assert.equal(again.added.length, 0);
  assert.deepEqual(again.doc.lines[0].src, [1, 2, 9]);
  assert.deepEqual(cleanMemory({ lines: [{ id: 'x', text: 'a', at: 'z' }, null, { id: 'abcdefg', text: 'ok', at: '2026-01-01T00:00:00Z', by: 'hacker' }] }).lines.map((l) => [l.text, l.by]), [['ok', 'owner']]);
  assert.equal(memoryKey(12), 'botmem:12');
});

test('409 뒤 다시 보내기: 두 기기가 같은 판에서 따로 저장해도 줄이 모두 남아요(잠긴 채로 서버를 지남)', async () => {
  const pair = e2ee.generateKeyPair();
  const me = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey };
  const key = memoryKey(5);
  const server = { rev: 0, body: null };
  const api = async (method, path, b) => {
    if (method === 'GET') return { key, rev: server.rev, body: server.body };
    if (b.baseRev !== server.rev) throw Object.assign(new Error('stale'), { code: 'stale', detail: { key, rev: server.rev, body: server.body } });
    Object.assign(server, { rev: b.baseRev + 1, body: b.body });
    return { key, rev: server.rev, updatedAt: 't' };
  };
  const merge = (s, m) => mergeMemory(s, m, { now: T0 + 10, roomId: 5 });
  const start = addLines(emptyMemory(5), [{ text: '공통 줄' }], { now: T0 }).doc;
  await saveSealed({ api, me, key, value: start, baseRev: 0, merge });
  // 두 기기 모두 판 1에서 출발
  const mac = addLines(start, [{ text: 'Mac 줄' }], { now: T0 + 1 }).doc;
  const phone = addLines(start, [{ text: '폰 줄' }], { now: T0 + 2 }).doc;
  await saveSealed({ api, me, key, value: mac, baseRev: 1, merge });
  const second = await saveSealed({ api, me, key, value: phone, baseRev: 1, merge });
  assert.equal(second.merged, true);
  assert.equal(server.rev, 3);
  const final = openAtRest(server.body, me, { key, rev: 3 });
  assert.deepEqual(texts(final).sort(), ['Mac 줄', '공통 줄', '폰 줄'].sort());
  assert.ok(!server.body.includes('Mac 줄'));
  assert.deepEqual(capMemory(final, { now: T0 + 20 }), final);
  assert.ok(sealAtRest);
});
