// My way of working: model, safety filter, merge (app/core/myStyle.mjs). The doc keeps only the shape of how a person works, never channel content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItems, cleanKind, clearAll, deleteItem, editItem, emptyStyle, isMuted, liveItems, mergeStyle, muteFps, savedFps, setLearn, STYLE_ITEMS_MAX, styleFingerprint, styleSafe, unmuteAll } from '../core/myStyle.mjs';

const members = [{ name: '김기획', aliases: ['기획님'] }, { name: '박디자인' }];
const roles = ['기획', '디자인', '개발'];
const ctx = { members, roles, guide: '이번 분기 목표는 ORCHID-7 출시이고 담당은 모두 함께 정한다', links: ['https://example.com/board/ab12'], sourceTexts: ['어제 회의에서 로그인 화면 시안을 두 개 만들기로 했어요'] };
const base = { when: { stageRole: '기획', position: 'first' }, produceKind: '화면 시안', deciderRole: '디자인', doneKind: '한 안 선택' };
const T = (n) => new Date(Date.UTC(2026, 11, 8, 0, 0, n)).toISOString();
const D = (days) => Date.UTC(2026, 11, 8) + days * 86400e3;

test('styleSafe drops a member name, an email, 4 digits, a 9-char guide overlap, a Latin codename present in the guide', () => {
  assert.equal(styleSafe({ ...base, produceKind: '김기획 시안' }, ctx), null);
  assert.equal(styleSafe({ ...base, produceKind: '기획님 확인' }, ctx), null, 'alias');
  assert.equal(styleSafe({ ...base, produceKind: 'a@b.com 시안' }, ctx), null);
  assert.equal(styleSafe({ ...base, produceKind: '시안 2026' }, ctx), null);
  assert.equal(styleSafe({ ...base, produceKind: 'see example.com' }, ctx), null);
  assert.equal(styleSafe({ ...base, produceKind: '로그인화면시안을두' }, ctx), null, '9 characters from the source');
  assert.equal(styleSafe({ ...base, produceKind: 'ORCHID 시안' }, ctx), null, 'codename from the guide');
  assert.equal(styleSafe({ ...base, doneKind: '김기획 승인' }, ctx), null);
});

test('styleSafe keeps generic nouns and empties a bad stageRole only', () => {
  const ok = styleSafe(base, ctx);
  assert.equal(ok.produceKind, '화면 시안');
  assert.equal(ok.doneKind, '한 안 선택');
  assert.equal(ok.when.stageRole, '기획');
  const bad = styleSafe({ ...base, when: { stageRole: '박디자인', position: 'last' } }, ctx);
  assert.equal(bad.when.stageRole, '');
  assert.equal(bad.when.position, 'last');
  assert.equal(bad.produceKind, '화면 시안');
  assert.equal(styleSafe({ ...base, when: { stageRole: '없는 역할' } }, ctx).when.stageRole, '', 'not in roles');
  assert.equal(styleSafe(null, ctx), null);
  assert.equal(styleSafe({ ...base, produceKind: { toString() { throw new Error('x'); } } }, ctx), null, 'fails closed on throw');
});

test('styleSafe roles: decider not in roles -> null', () => {
  assert.equal(styleSafe({ ...base, deciderRole: '마케팅' }, ctx), null);
  assert.ok(styleSafe({ ...base, deciderRole: '마케팅' }, { ...ctx, roles: null }), 'null skips the role check');
});

test('fingerprint: same after NFKC/space/case changes; differs when any field differs; uses position only when stageRole is empty', () => {
  const f = styleFingerprint(base);
  assert.match(f, /^[0-9a-f]{16}$/);
  assert.equal(styleFingerprint({ ...base, produceKind: ' 화면   시안 ', doneKind: '한 안 선택' }), f);
  const latin = { when: { stageRole: 'QA', position: 'any' }, produceKind: 'Test Plan', deciderRole: 'Lead', doneKind: 'Signed Off' };
  assert.equal(styleFingerprint({ ...latin, produceKind: 'test  plan', doneKind: 'ｓｉｇｎｅｄ off' }), styleFingerprint(latin));
  for (const k of ['produceKind', 'deciderRole', 'doneKind']) assert.notEqual(styleFingerprint({ ...base, [k]: `${base[k]}2` }), f, k);
  assert.notEqual(styleFingerprint({ ...base, when: { stageRole: '개발', position: 'first' } }), f);
  assert.equal(styleFingerprint({ ...base, when: { stageRole: '기획', position: 'last' } }), f, 'position ignored when stageRole is set');
  const a = { ...base, when: { stageRole: '', position: 'first' } };
  assert.notEqual(styleFingerprint(a), styleFingerprint({ ...a, when: { stageRole: '', position: 'last' } }), 'position used when stageRole is empty');
});

test('cleanKind: NFKC, controls removed, spaces collapsed, 4 words, 24 chars', () => {
  assert.equal(cleanKind(' ｔｅｓｔ\u0000  plan\n'), 'test plan');
  assert.equal(cleanKind('a b c d e f'), 'a b c d');
  assert.equal([...cleanKind('가'.repeat(40))].length, 24);
  assert.equal(cleanKind(null), '');
});

test('addItems: same fp bumps seen; 31st evicts oldest updatedAt and reports it', () => {
  let doc = emptyStyle();
  let r = addItems(doc, [base], { by: 'learned', now: D(0) });
  assert.equal(r.added.length, 1);
  r = addItems(r.doc, [{ ...base, produceKind: ' 화면  시안' }], { by: 'learned', now: D(1) });
  assert.equal(r.added.length, 0);
  assert.equal(liveItems(r.doc).length, 1);
  assert.equal(liveItems(r.doc)[0].seen, 2);
  doc = emptyStyle();
  const ids = [];
  for (let i = 0; i < STYLE_ITEMS_MAX; i++) {
    const x = addItems(doc, [{ ...base, produceKind: `산출물 ${String.fromCharCode(97 + (i % 26))}${i >= 26 ? 'z' : ''}` }], { by: 'learned', now: D(i) });
    doc = x.doc;
    ids.push(x.added[0].id);
  }
  assert.equal(liveItems(doc).length, 30);
  const last = addItems(doc, [{ ...base, produceKind: '새 산출물' }], { by: 'learned', now: D(100) });
  assert.equal(liveItems(last.doc).length, 30);
  assert.deepEqual(last.evicted.map((x) => x.id), [ids[0]]);
  assert.equal(last.added.length, 1);
  assert.ok(!liveItems(last.doc).some((x) => x.id === ids[0]));
});

test('mergeStyle: later edit wins; deleted stays deleted 30 days; clearAll then an offline merge of an older dirty item stays cleared; unmute after mute wins by time', () => {
  const a = addItems(emptyStyle(), [base], { by: 'learned', now: D(0) });
  const id = a.added[0].id;
  const server = editItem(a.doc, id, { produceKind: '와이어프레임' }, { now: D(1) });
  const local = editItem(a.doc, id, { produceKind: '목업' }, { now: D(2) });
  assert.equal(liveItems(mergeStyle(server, local, { now: D(3) }))[0].produceKind, '목업');
  assert.equal(liveItems(mergeStyle(local, server, { now: D(3) }))[0].produceKind, '목업');
  // deleted stays deleted against an older live copy, until pruned after 30 days
  const gone = deleteItem(a.doc, id, { now: D(5) });
  assert.equal(liveItems(mergeStyle(gone, a.doc, { now: D(10) })).length, 0);
  assert.equal(mergeStyle(gone, a.doc, { now: D(10) }).items.length, 1, 'tombstone kept');
  assert.equal(mergeStyle(gone, emptyStyle(), { now: D(40) }).items.length, 0, 'pruned after 30 days');
  // clear all, then an offline device with an older dirty item
  const b = addItems(a.doc, [{ ...base, produceKind: '보고서' }], { by: 'learned', now: D(2) });
  const cleared = clearAll(mergeStyle(null, b.doc, { now: D(3) }), { now: D(4) });
  assert.equal(cleared.clearedAt, new Date(D(4)).toISOString());
  const merged = mergeStyle(cleared, b.doc, { now: D(5) });
  assert.equal(liveItems(merged).length, 0);
  assert.equal(merged.items.length, 0);
  // a new item after the clear survives
  const after = addItems(merged, [base], { by: 'learned', now: D(6) });
  assert.equal(liveItems(mergeStyle(cleared, after.doc, { now: D(7) })).length, 1);
  // mute then unmute
  const fp = styleFingerprint(base);
  const muted = muteFps(emptyStyle(), [fp], { now: D(1) });
  assert.equal(isMuted(muted, fp), true);
  const un = unmuteAll(muted, { now: D(2) });
  assert.equal(isMuted(mergeStyle(un, muted, { now: D(3) }), fp), false);
  assert.equal(isMuted(mergeStyle(muted, un, { now: D(3) }), fp), false);
  const again = muteFps(un, [fp], { now: D(4) });
  assert.equal(isMuted(mergeStyle(un, again, { now: D(5) }), fp), true);
  // learn goes to the later at
  const off = setLearn(emptyStyle(), false, { now: D(2) });
  assert.equal(mergeStyle(off, setLearn(emptyStyle(), true, { now: D(1) }), { now: D(3) }).learn.on, false);
});

test('savedFps lists live item fingerprints', () => {
  const r = addItems(emptyStyle(), [base], { by: 'edited', now: D(0) });
  assert.ok(savedFps(r.doc).has(styleFingerprint(base)));
  assert.equal(liveItems(r.doc)[0].by, 'edited');
});

test('JSON.stringify(item) keys are exactly the item shape: no quotes, names, user ids, room ids or stage labels', () => {
  const dirty = { ...base, quote: '원문', userId: 4, roomId: 9, stageLabel: '시안 단계', id: 'zzzzzzzz' };
  const safe = styleSafe(dirty, ctx);
  assert.deepEqual(Object.keys(safe).sort(), ['deciderRole', 'doneKind', 'id', 'produceKind', 'when'].sort());
  const { doc, added } = addItems(emptyStyle(), [dirty], { by: 'learned', now: D(0) });
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(added[0]))).sort(), ['by', 'createdAt', 'deciderRole', 'doneKind', 'id', 'produceKind', 'seen', 'updatedAt', 'v', 'when']);
  assert.deepEqual(Object.keys(doc).sort(), ['clearedAt', 'items', 'learn', 'muted', 'v']);
  assert.ok(!JSON.stringify(doc).includes('원문') && !JSON.stringify(doc).includes('시안 단계'));
});
