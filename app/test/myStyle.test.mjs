// My way of working: model, safety filter, merge (app/core/myStyle.mjs). The doc keeps only the shape of how a person works, never channel content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addItems, BUILTIN_ROLES, cleanKind, clearAll, deleteItem, editItem, emptyStyle, isMuted, liveItems, mergeStyle, muteFps, savedFps, setLearn, STYLE_ITEMS_MAX, styleFingerprint, styleSafe, unmuteAll } from '../core/myStyle.mjs';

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

test('F1: only the built-in role names skip the source checks; a channel-defined role goes through them', () => {
  const g = { ...ctx, guide: 'PRJ-77 오로라 일정', sourceTexts: [], links: [] };
  assert.equal(styleSafe({ ...base, deciderRole: 'PRJ77 리드' }, { ...g, roles: ['오로라 리드', 'PRJ77 리드'] }), null);
  assert.equal(styleSafe({ ...base, deciderRole: '오로라 리드' }, { ...g, roles: ['오로라 리드'] }), null);
  assert.equal(styleSafe({ ...base, when: { stageRole: 'PRJ77 리드' } }, { ...g, roles: ['PRJ77 리드', '디자인'] }).when.stageRole, '');
  const qa = styleSafe({ ...base, deciderRole: 'QA' }, { ...g, guide: 'QA 담당은 QA 팀', roles: ['QA'] });
  assert.equal(qa.deciderRole, 'QA', 'built-in role name stays allowed');
});

test('F2: hidden characters, punctuation and spaces do not defeat the name and overlap checks', () => {
  for (const k of ['김 기획 확인', '김​기획 확인', '김🙂기획 확인', '김·기획 확인', '‮김기획 확인']) assert.equal(styleSafe({ ...base, produceKind: k }, ctx), null, k);
  assert.equal(cleanKind('시​안‮'), '시안');
  const g = { ...ctx, guide: 'launch plan for blue lagoon rollout', sourceTexts: [] };
  assert.equal(styleSafe({ ...base, produceKind: 'blue​lagoon roll·out' }, g), null);
  assert.equal(styleSafe({ ...base, produceKind: 'bluelagoon rollout' }, { ...g, guide: 'x' }) !== null, true, 'control: harmless without the source');
});

test('F3: Hangul code names and product names present in the sources are rejected', () => {
  const g = { ...ctx, guide: '한빛페이 오로라 프로젝트', sourceTexts: [], links: [] };
  assert.equal(styleSafe({ ...base, produceKind: '한빛페이 결제 시안' }, g), null);
  assert.equal(styleSafe({ ...base, produceKind: '오로라 화면 시안' }, g), null);
  assert.equal(styleSafe({ ...base, produceKind: '오로라의 화면 시안' }, g), null, 'with a particle');
  assert.equal(styleSafe({ ...base, when: { stageRole: '오로라 리드', position: 'any' } }, { ...g, roles: null }).when.stageRole, '');
  assert.ok(styleSafe({ ...base, produceKind: '화면 시안' }, g), 'generic short words stay');
  assert.ok(styleSafe({ ...base, produceKind: '산출물 초안' }, { ...g, guide: '산출물 초안 공유' }), 'allowlisted generic word');
});

test('F4: digits of any script and Korean number words for amounts or dates are rejected', () => {
  for (const k of ['삼천만원 예산안', '십이월 시안', '시안 ２', '시안 ①', '이십오일 계획', '시안 一', '삼오일 계획']) assert.equal(styleSafe({ ...base, produceKind: k }, ctx), null, k);
  assert.ok(styleSafe({ ...base, produceKind: '공원 시안' }, ctx));
  assert.ok(styleSafe({ ...base, produceKind: '화면 시안' }, ctx));
});

test('F5: a deleted pattern stays deleted when another device learned it under a different id', () => {
  const a = addItems(emptyStyle(), [base], { by: 'learned', now: D(1) });
  const b = addItems(emptyStyle(), [base], { by: 'learned', now: D(2) });
  const server = mergeStyle(null, b.doc, { now: D(2) });
  const del = deleteItem(server, b.added[0].id, { now: D(3) });
  assert.equal(liveItems(mergeStyle(del, a.doc, { now: D(4) })).length, 0);
  assert.equal(liveItems(mergeStyle(a.doc, del, { now: D(4) })).length, 0);
  // learned again after the delete comes back
  const c = addItems(emptyStyle(), [base], { by: 'learned', now: D(5) });
  assert.equal(liveItems(mergeStyle(del, c.doc, { now: D(6) })).length, 1);
});

test('F6: the same pattern learned on two devices in the same millisecond stays live after repeated merges', () => {
  const a = addItems(emptyStyle(), [base], { by: 'learned', now: D(1) });
  const b = addItems(emptyStyle(), [base], { by: 'learned', now: D(1) });
  const m1 = mergeStyle(a.doc, b.doc, { now: D(2) });
  assert.equal(liveItems(m1).length, 1);
  const m2 = mergeStyle(m1, a.doc, { now: D(3) });
  const m3 = mergeStyle(b.doc, m2, { now: D(4) });
  assert.equal(liveItems(m2).length, 1);
  assert.equal(liveItems(m3).length, 1);
  assert.equal(liveItems(mergeStyle(m3, m3, { now: D(5) })).length, 1);
  assert.ok(m1.items.filter((x) => x.deleted).every((x) => !x.fp), 'dedupe losers carry no fp');
  // a real delete still sticks
  const del = deleteItem(m3, liveItems(m3)[0].id, { now: D(6) });
  assert.equal(liveItems(mergeStyle(del, a.doc, { now: D(7) })).length, 0);
});

test('F7: common work words stay allowed even when the sources use them; code names are still rejected', () => {
  const g = { ...ctx, roles: null, links: [], sourceTexts: [], guide: '디자인 테스트 요구사항 회의록 설계서 검토 시안 결과 정리 보고 확인 문서 초안 계획 일정 개발 배포 기획 리뷰 분석 회의 공유 승인 피드백 마케팅 영업 운영 교육 채용 예산 계약 견적 콘텐츠 화면 데이터 한빛페이 오로라' };
  for (const k of ['디자인 시안', '테스트 결과', '요구사항 정리', '회의록 공유', '설계서 검토', '개발 배포', '마케팅 계획', '견적 승인', '콘텐츠 초안', '데이터 분석', '구분 정리', '사원 확인', '일원화 방안', '일일 보고', '일시 정지 안', '이분 확인']) {
    assert.ok(styleSafe({ ...base, produceKind: k }, g), k);
  }
  for (const k of ['한빛페이 결제 시안', '오로라 화면 시안', '삼천만원 예산안', '십이월 계획', '이십오일 보고', '오백원 견적']) assert.equal(styleSafe({ ...base, produceKind: k }, g), null, k);
});

test('BUILTIN_ROLES is read-only and is exactly the stageRoles ROLE_BY_ALIAS key set (the default role names and their aliases)', async () => {
  assert.ok(Object.isFrozen(BUILTIN_ROLES), 'frozen');
  assert.throws(() => { 'use strict'; BUILTIN_ROLES.push('my role'); }, TypeError);
  assert.ok(!BUILTIN_ROLES.includes('my role'));
  // ROLE_BY_ALIAS is private to stageRoles.mjs (shared with the room server copy): load the real file with one extra export instead of copying its tables here
  const src = readFileSync(new URL('../electron/stageRoles.mjs', import.meta.url), 'utf8');
  const mod = await import(`data:text/javascript,${encodeURIComponent(`${src}\nexport const aliasKeys = [...ROLE_BY_ALIAS.keys()];`)}`);
  assert.ok(mod.aliasKeys.length > 0);
  assert.deepEqual([...BUILTIN_ROLES].sort(), [...mod.aliasKeys].sort());
});
