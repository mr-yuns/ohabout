// 진행 단계를 고치는 대로 저장하기(lib/stageEdit.js, Mac 의 "단계 고치기"와 iPhone 의 진행 단계 설정이 함께 씀)
import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from '../core/i18n/index.mjs';
import { renameStage, stageErrors } from '../src/lib/stages.js';
import { normalizeStages, stagesStale } from '../../server/src/stages.js';
import { StageSaver, defaultsOver, differsFrom, losesTasks, mergeStages, putStageBack, stageHasTasks, tidyStages } from '../src/lib/stageEdit.js';

const S = (id, label, roles) => ({ id, label, ...(roles ? { roles } : {}), key: id });
const A = S('a', '기획'), B = S('b', '디자인'), C = S('c', '구현'), D = S('d', '검증');
const names = (list) => list.map((s) => s.label);
const ids = (list) => list.map((s) => s.id);
const fail = (code, more = {}) => Object.assign(new Error(code), { code, status: 409, ...more });
const tick = () => new Promise((r) => setTimeout(r, 0));

test('할 일이 있는 단계와, 통째로 바꿀 때 할 일이 옮겨지는지', () => {
  const tasks = [{ id: 1, stageId: 'b', status: 'done' }, { id: 2, stageId: 'c', status: 'dropped' }];
  assert.deepEqual([A, B, C, { label: '새로' }].map((s) => stageHasTasks(s, tasks)), [false, true, false, false]);
  assert.equal(losesTasks([A, B, C], [A, C], tasks), true);
  assert.equal(losesTasks([A, B, C], [A, B], tasks), false, "'안 함'은 세지 않음");
  assert.equal(losesTasks([A, B, C], [B, { label: '새로' }], undefined), false);
});

test('기본 단계로 바꾸기: 이름이 같은 단계는 번호를 이어받고, 이미 같으면 보이지 않음', () => {
  const defaults = [{ label: '기획' }, { label: '구현', roles: ['백엔드'] }, { label: '배포' }];
  assert.deepEqual(defaultsOver([A, B, C], defaults).map((s) => [s.id, s.label, s.roles]), [['a', '기획', undefined], ['c', '구현', ['백엔드']], [undefined, '배포', undefined]]);
  assert.equal(differsFrom([A, B], defaults), true);
  assert.equal(differsFrom([A, S('c', '구현 ', ['백엔드']), S('x', '배포')], defaults), false);
  assert.equal(differsFrom([A, C, S('x', '배포')], defaults), true, '역할이 다름');
});

test('합치기: 내가 바꾼 칸만 내 것, 나머지는 새 것', () => {
  const mine = [{ ...A, label: '기획과 조사' }, B, C];
  const theirs = [A, { ...B, label: 'UX' }, { ...C, roles: ['백엔드'] }];
  assert.deepEqual(mergeStages([A, B, C], mine, theirs).map((s) => [s.label, s.roles]), [['기획과 조사', undefined], ['UX', undefined], ['구현', ['백엔드']]]);
  // 같은 이름을 둘이 고쳤으면 내가 적은 글을 남김
  assert.deepEqual(names(mergeStages([A, B], [{ ...A, label: '가' }, B], [{ ...A, label: '나' }, B])), ['가', '디자인']);
});

test('합치기: 상대가 더한 단계는 그 자리에, 상대가 삭제한 단계는 내가 고치던 것만 남김', () => {
  const E = S('e', '배포');
  assert.deepEqual(ids(mergeStages([A, B, C], [A, { ...B, label: 'UX' }, C], [A, E, B, C])), ['a', 'e', 'b', 'c']);
  assert.deepEqual(ids(mergeStages([A, B, C], [A, B, C], [A, C])), ['a', 'c']);
  assert.deepEqual(names(mergeStages([A, B, C], [A, { ...B, label: 'UX' }, C], [A, C])), ['기획', 'UX', '구현']);
  // 내가 삭제한 단계는 상대의 목록에 있어도 돌아오지 않음
  assert.deepEqual(ids(mergeStages([A, B, C], [A, C], [A, B, { ...C, label: '개발' }])), ['a', 'c']);
});

test('합치기: 차례는 내가 옮겼으면 내 차례, 아니면 상대의 차례. 적던 새 단계는 앞 단계를 따라감', () => {
  assert.deepEqual(ids(mergeStages([A, B, C], [C, A, B], [A, { ...B, label: 'UX' }, C])), ['c', 'a', 'b']);
  const fresh = { key: 'n1', label: '리' };
  const out = mergeStages([A, B, C], [A, fresh, B, C], [C, A, B]);
  assert.deepEqual(out.map((s) => s.id || s.key), ['c', 'a', 'n1', 'b']);
  assert.equal(out[2].label, '리');
});

test('합치기: 응답을 받지 못한 새 단계는 이름으로 알아보고 줄의 열쇠는 그대로', () => {
  const out = mergeStages([A, B], [A, B, { key: 'n1', label: '리뷰' }], [A, B, { id: 'z', label: '리뷰', roles: ['QA'] }]);
  assert.deepEqual(out.map((s) => [s.id, s.key, s.label]), [['a', 'a', '기획'], ['b', 'b', '디자인'], ['z', 'n1', '리뷰']]);
  assert.deepEqual(out[2].roles, ['QA']);
});

test('되돌리기와 창 닫을 때 다듬기', () => {
  assert.deepEqual(ids(putStageBack([A, { ...C, label: '개발' }, D], [A, B, C, D], B)), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(putStageBack([B, C], [A, B, C], A)), ['a', 'b', 'c']);
  assert.deepEqual(ids(putStageBack([A, B], [A, B], B)), ['a', 'b'], '이미 있으면 그대로');
  assert.deepEqual(names(tidyStages([{ ...A, label: ' ' }, B, { key: 'n', label: '' }], [A, B])), ['기획', '디자인']);
});

// 서버 흉내: 받은 목록을 저장해요. old: 모르는 번호는 받지 않고 새로 붙이는 옛 서버
function server(list, { revision = 1, old = false } = {}) {
  const s = { old, list: list.map(({ key, ...x }) => x), revision, calls: [], fail: [], n: 0, hold: null };
  s.room = () => ({ stages: s.list, planRevision: s.revision });
  s.send = async (patch) => {
    s.calls.push(patch);
    if (s.hold) await s.hold;
    const e = s.fail.shift();
    if (e) { if (e.lost) s.save(patch); throw e; }
    const key = (l) => JSON.stringify(l.map((x) => [x.id, x.label, x.roles || null]));
    if (patch.expectedStages && key(patch.expectedStages) !== key(s.list) && key(patch.stages) !== key(s.list)) throw fail('stages_changed', { detail: { stages: s.list } });
    s.save(patch);
    return { room: s.room() };
  };
  s.save = (patch) => { s.list = patch.stages.map((x) => (x.id && !(s.old && !s.list.some((y) => y.id === x.id)) ? x : { ...x, id: `s${(s.n += 1)}` })); s.revision += 1; };
  return s;
}

test('저장: 하나씩 차례로, 새 단계의 번호를 받고 줄의 열쇠는 그대로', async () => {
  const srv = server([A, B]);
  const saver = new StageSaver(srv.room(), srv.send);
  saver.edit([...saver.state.list, { key: 'n1', label: '리뷰' }]);
  assert.equal(await saver.commit(), true);
  const id = srv.calls[0].stages[2].id;
  assert.match(id, /^s[0-9a-f]{10}$/, '새 단계의 번호는 앱이 정해 보냄(서버와 같은 모양)');
  assert.deepEqual(saver.state.list.map((s) => [s.id, s.key, s.fresh]), [['a', 'a', undefined], ['b', 'b', undefined], [id, 'n1', undefined]]);
  assert.deepEqual(srv.calls[0].expectedStages, [{ id: 'a', label: '기획' }, { id: 'b', label: '디자인' }]);
  assert.equal(await saver.commit(), true);
  assert.equal(srv.calls.length, 1, '바뀐 것이 없으면 보내지 않음');
});

test('저장하는 사이 적던 이름은 남기고 칸을 떠날 때 저장, 두 번 눌러도 한 번만', async () => {
  const srv = server([A, B]);
  const saver = new StageSaver(srv.room(), srv.send);
  let open; srv.hold = new Promise((r) => { open = r; });
  saver.edit([{ ...saver.state.list[0], label: '조사' }, saver.state.list[1]]);
  const first = saver.commit();
  const again = saver.commit();
  saver.edit([saver.state.list[0], { ...saver.state.list[1], label: 'U' }]);
  open(); srv.hold = null;
  await first; await again;
  assert.equal(srv.calls.length, 2, '저장 중에 또 부른 것만 이어서 한 번 더');
  saver.edit([saver.state.list[0], { ...saver.state.list[1], label: 'UX' }]);
  assert.deepEqual(names(srv.list), ['조사', 'U']);
  assert.equal(await saver.commit(), true);
  assert.deepEqual(names(srv.list), ['조사', 'UX']);
});

test('다른 사람이 먼저 바꿈: 새 목록 위에 내가 고친 것만 얹어 다시 저장', async () => {
  const srv = server([A, B, C]);
  const saver = new StageSaver(srv.room(), srv.send);
  srv.save({ stages: [{ id: 'a', label: '기획' }, { id: 'c', label: '구현' }, { label: '배포' }] });
  saver.edit([{ ...saver.state.list[0], label: '조사' }, ...saver.state.list.slice(1)]);
  assert.equal(await saver.commit(), true);
  assert.deepEqual(names(srv.list), ['조사', '구현', '배포']);
  assert.deepEqual(names(saver.state.list), ['조사', '구현', '배포']);
  assert.equal(saver.state.error, null);
});

test('그사이 할 일이 생긴 단계: 삭제만 되돌리고 나머지는 저장', async () => {
  const srv = server([A, B, C]);
  const saver = new StageSaver(srv.room(), srv.send);
  srv.fail.push(fail('stage_has_tasks', { detail: { stages: srv.list, busy: ['b'] } }));
  saver.edit([{ ...saver.state.list[0], label: '조사' }, saver.state.list[2]]);
  assert.equal(await saver.commit(), true);
  assert.deepEqual(names(srv.list), ['조사', '디자인', '구현']);
  assert.equal(saver.state.kept, 'b');
  saver.edit(saver.state.list);
  assert.equal(saver.state.kept, '', '다음에 고치면 까닭을 거둠');
});

for (const old of [false, true]) test(`연결이 끊김: 적은 것을 남기고 다시 저장. 저장됐는데 응답만 잃었어도 단계가 둘이 되지 않음${old ? '(번호를 새로 붙이는 옛 서버)' : ''}`, async () => {
  const srv = server([A, B], { old });
  const saver = new StageSaver(srv.room(), srv.send);
  srv.fail.push(fail('offline', { status: 0, lost: true }));
  saver.edit([...saver.state.list, { key: 'n1', label: '리뷰' }]);
  assert.equal(await saver.commit(), false);
  assert.deepEqual(saver.state.error, { text: 'offline', retry: true });
  assert.deepEqual(names(saver.state.list), ['기획', '디자인', '리뷰']);
  assert.equal(await saver.commit(), true);
  assert.deepEqual(names(srv.list), ['기획', '디자인', '리뷰']);
  assert.deepEqual(ids(saver.state.list), ids(srv.list));
  assert.equal(saver.state.error, null);
  if (!old) {
    assert.equal(srv.calls.length, 2, '다시 보낸 것이 겹침으로 막히지 않음');
    assert.deepEqual(srv.calls[0].stages, srv.calls[1].stages);
  }
});

test('권한이 없거나 잘못된 값: 원래 목록으로 돌아가며 까닭을 말함', async () => {
  const srv = server([A, B]);
  const saver = new StageSaver(srv.room(), srv.send);
  srv.fail.push(fail('forbidden', { status: 403 }));
  saver.edit([saver.state.list[1], saver.state.list[0]]);
  assert.equal(await saver.commit(), false);
  assert.deepEqual(names(saver.state.list), ['기획', '디자인']);
  assert.deepEqual(saver.state.error, { text: 'forbidden', retry: false });
});

test('빈 이름·겹친 이름은 고칠 때까지 보내지 않음', async () => {
  const srv = server([A, B]);
  const saver = new StageSaver(srv.room(), srv.send);
  saver.edit([...saver.state.list, { key: 'n', label: '' }]);
  assert.equal(await saver.commit(), false);
  saver.edit([...saver.state.list.slice(0, 2), { key: 'n', label: '기획' }]);
  assert.equal(await saver.commit(), false);
  assert.equal(srv.calls.length, 0);
});

test('통째로 바꾸기: 한 번 물어 답한 것만 stagesReplace. 그사이 다른 사람이 더한 단계는 남김', async () => {
  const srv = server([A, B]);
  const saver = new StageSaver(srv.room(), srv.send);
  assert.equal(await saver.replace(defaultsOver(saver.state.list, [{ label: '기획' }, { label: '배포' }])), true);
  assert.equal(srv.calls[0].stagesReplace, true);
  assert.equal(srv.calls[0].expectedStages.length, 2, '보고 있던 목록은 늘 함께 보냄');
  saver.edit([...saver.state.list].reverse());
  await saver.commit();
  assert.equal('stagesReplace' in srv.calls[1], false);
  srv.save({ stages: [...srv.list, { id: 'x', label: '회고' }] });
  assert.equal(await saver.replace(defaultsOver(saver.state.list, [{ label: '가' }, { label: '나' }])), true);
  assert.deepEqual(names(srv.list), ['가', '나', '회고']);
  assert.equal(srv.calls.at(-1).stagesReplace, true, '합친 뒤에도 답한 대로');
});

test('방의 값 따라가기: 늦게 온 옛 값은 버리고, 저장하는 동안 온 값은 저장한 뒤에 합침', async () => {
  const srv = server([A, B], { revision: 5 });
  const saver = new StageSaver(srv.room(), srv.send);
  const old = srv.room();
  saver.edit([{ ...saver.state.list[0], label: '조사' }, saver.state.list[1]]);
  await saver.commit();
  saver.follow(old);
  assert.deepEqual(names(saver.state.list), ['조사', '디자인']);
  let open; srv.hold = new Promise((r) => { open = r; });
  saver.edit([saver.state.list[0], { ...saver.state.list[1], label: 'UX' }]);
  const run = saver.commit();
  saver.follow({ stages: [...srv.list, { id: 'x', label: '배포' }], planRevision: 9 });
  assert.deepEqual(names(saver.state.list), ['조사', 'UX'], '저장이 끝난 뒤에');
  open(); await run; await tick();
  assert.deepEqual(names(saver.state.list), ['조사', '디자인', '배포'], '더 새로운 값은 저장한 이름도 다시 바꿔 놓을 수 있음');
  saver.edit([{ ...saver.state.list[0], label: '적는 중' }, ...saver.state.list.slice(1)]);
  saver.follow({ stages: [{ id: 'a', label: '조사' }, { id: 'x', label: '배포' }], planRevision: 10 });
  assert.deepEqual(names(saver.state.list), ['적는 중', '배포'], '적던 이름은 그대로');
});

// ---------- 보이는 이름이 겹칠 때(영어 화면의 [구현]과 [Build]). 진짜 서버 규칙(server/src/stages.js)으로 받아요
const [I, J, K, X] = ['s1111111111', 's2222222222', 's3333333333', 's4444444444'];
const st = (id, label) => ({ id, label, roles: [] });
const TWINS = [st(I, '구현'), st(J, '검토하기'), st(K, 'Build')];
function real(tt, list) {
  setLocale('en'); tt.after(() => setLocale('ko'));
  const s = { list, revision: 1, calls: 0, before: null };
  s.send = async (patch) => {
    s.calls += 1;
    s.before?.(); s.before = null;
    const next = normalizeStages(patch.stages, s.list, { given: () => true });
    if (stagesStale(s.list, patch.expectedStages, next)) throw fail('stages_changed', { detail: { stages: s.list } });
    s.list = next; s.revision += 1;
    return { room: { stages: s.list, planRevision: s.revision } };
  };
  s.saver = new StageSaver({ stages: list, planRevision: 1 }, s.send);
  s.type = (id, text) => s.saver.edit(s.saver.state.list.map((x) => (x.id === id ? renameStage(x, text) : x)));
  s.add = (text) => s.saver.edit([...s.saver.state.list, renameStage({ label: '' }, text)]);
  s.said = () => stageErrors(s.saver.state.list, { base: s.saver.base }).rows.map(Boolean);
  return s;
}

test('겹쳐 보이는 단계의 [되돌리기]: 그대로 저장되고, 그 뒤에 고친 것도 저장돼요', async (tt) => {
  const s = real(tt, TWINS);
  const before = s.saver.state.list;
  const back = s.saver.saved(before[2]);
  s.saver.edit(before.slice(0, 2));
  assert.equal(await s.saver.commit(), true);
  s.saver.edit(putStageBack(s.saver.state.list, before, back));
  assert.equal(await s.saver.commit(), true);
  assert.deepEqual(names(s.list), ['구현', '검토하기', 'Build']);
  s.type(J, 'Check');
  assert.equal(await s.saver.commit(), true);
  assert.deepEqual(names(s.list), ['구현', 'Check', 'Build']);
  assert.deepEqual(s.said(), [false, false, false]);
});

test('이름을 적다가 삭제한 단계의 [되돌리기]: 저장돼 있던 이름으로 제자리에', async (tt) => {
  const s = real(tt, [TWINS[0], TWINS[1], st(X, '검증')]);
  s.type(J, 'Build');
  const before = s.saver.state.list;
  const back = s.saver.saved(before[1]);
  s.saver.edit(before.filter((x) => x.id !== J));
  await s.saver.commit();
  s.saver.edit(putStageBack(s.saver.state.list, before, back));
  assert.equal(await s.saver.commit(), true);
  assert.deepEqual(names(s.list), ['구현', '검토하기', '검증']);
});

test('저장하는 사이 동료가 같아 보이는 단계를 더함: 내 것도 저장돼요(새 단계와 고친 이름 모두)', async (tt) => {
  for (const act of ['add', 'type']) {
    const s = real(tt, TWINS.slice(0, 2));
    s.before = () => { s.list = [...s.list, st(X, '완료')]; s.revision += 1; };
    if (act === 'add') s.add('Done'); else s.type(J, 'Done');
    assert.equal(await s.saver.commit(), true, act);
    assert.deepEqual(names(s.list).sort(), (act === 'add' ? ['구현', '검토하기', '완료', 'Done'] : ['구현', '완료', 'Done']).sort());
    assert.deepEqual(names(s.saver.state.list), names(s.list));
    s.type(I, 'Check');
    assert.equal(await s.saver.commit(), true, '그 뒤에 고친 것도');
  }
});

test('저장하는 사이 동료가 정말 같은 이름을 씀: 내가 고친 이름만 남아 까닭이 보이고, 나머지는 저장돼요', async (tt) => {
  const s = real(tt, TWINS.slice(0, 2));
  s.before = () => { s.list = [...s.list, st(X, 'Ship')]; s.revision += 1; };
  s.type(I, 'Code'); s.type(J, 'Ship');
  assert.equal(await s.saver.commit(), false);
  assert.deepEqual(names(s.list), ['Code', '검토하기', 'Ship']);
  assert.deepEqual(names(s.saver.state.list), ['Code', 'Ship', 'Ship'], '적은 이름은 남음');
  assert.deepEqual(s.said(), [false, true, false]);
});

test('동료의 고침으로 겹침이 풀리면 기다리던 이름을 스스로 저장하고, 적는 중인 이름은 기다려요', async (tt) => {
  const s = real(tt, TWINS.slice(0, 2));
  s.type(J, 'Build');
  assert.equal(await s.saver.commit(), false);
  const peer = async (label) => { s.list = s.list.map((x) => (x.id === I ? { ...x, label } : x)); s.revision += 1; s.saver.follow({ stages: s.list, planRevision: s.revision }); await tick(); };
  await peer('Code');
  assert.deepEqual([names(s.list), s.saver.dirty], [['Code', 'Build'], false]);
  s.type(J, 'Che');
  await peer('Ship');
  assert.deepEqual([names(s.list), names(s.saver.state.list)], [['Ship', 'Build'], ['Ship', 'Che']]);
});

test('합치기: 저장된 새 단계의 이름을 바꾸고 다른 새 단계에 그 이름을 써도 한 단계로 섞이지 않아요', () => {
  const got = mergeStages([A], [A, { key: 'n1', fresh: 'f1', label: '리뷰' }, { key: 'n2', fresh: 'f2', label: '검토' }], [A, { id: 'f2', label: '리뷰' }]);
  assert.deepEqual(got.map((s) => [s.id, s.key, s.label]), [['a', 'a', '기획'], [undefined, 'n1', '리뷰'], ['f2', 'n2', '검토']]);
});

test('[워크스페이스 기본 단계로 바꾸기]: 기본 단계에 같아 보이는 둘이 있어도 저장돼요', async (tt) => {
  const s = real(tt, [st(X, '기획'), TWINS[1]]);
  assert.equal(await s.saver.replace(defaultsOver(s.saver.state.list, TWINS.map(({ label, roles }) => ({ label, roles })))), true);
  assert.deepEqual(names(s.list), ['구현', '검토하기', 'Build']);
});

test('지금 적은 겹친 이름만 기다리고 나머지는 저장하며, 고치면 이어서 저장돼요', async (tt) => {
  const s = real(tt, TWINS.slice(0, 2));
  s.type(J, 'Build'); s.add('BUILD'); s.add('');
  assert.equal(await s.saver.commit(), false);
  assert.equal(s.calls, 0, '보낼 것이 없음');
  assert.deepEqual(s.said(), [false, true, true, false]);
  s.saver.edit(s.saver.state.list.map((x) => (x.id === I ? { ...x, roles: ['백엔드'] } : x)));
  assert.equal(await s.saver.commit(), false, '남은 것이 있음');
  assert.deepEqual(s.list.map((x) => [x.label, x.roles]), [['구현', ['백엔드']], ['검토하기', []]]);
  assert.deepEqual(names(s.saver.state.list), ['구현', 'Build', 'BUILD', ''], '적은 것은 그대로');
  assert.deepEqual(s.said(), [false, true, true, false], '저장한 뒤에도 까닭이 남음');
  s.type(J, 'Check');
  await s.saver.commit();
  assert.deepEqual(names(s.list), ['구현', 'Check']);
  s.saver.edit(s.saver.state.list.slice(0, 2));
  assert.equal(await s.saver.commit(), true);
});

test('이름을 비운 사이 동료가 삭제한 단계: 창을 닫을 때 남지 않아요', () => {
  assert.deepEqual(names(tidyStages([A, { ...B, label: '' }, C], [A, C])), ['기획', '구현']);
});

test('서버가 다듬는 이름(빈칸 둘, 줄임표, 동그라미 숫자)도 저장되면 남은 것이 없어서 창이 닫힘', async () => {
  for (const typed of ['화면  구현', '구현…', '구현①']) {
    const srv = server([A, B]);
    const saver = new StageSaver(srv.room(), srv.send);
    saver.edit([A, { ...B, label: typed }]);
    assert.equal(saver.dirty, true, typed);
    assert.equal(await saver.commit(), true, typed);
    assert.equal(saver.dirty, false, typed);
  }
});

test('저장이 오가는 사이 버리면 서버에서 삭제된 단계가 되살아나지 않음. 버린 뒤 새로 고친 것은 남음', async () => {
  const srv = server([A, B, C]);
  let go;
  const gate = new Promise((r) => { go = r; });
  const saver = new StageSaver(srv.room(), async (body) => { await gate; return srv.send(body); });
  saver.edit([A, C]);
  const saved = saver.commit();
  await tick();
  saver.drop();
  go();
  await saved;
  assert.deepEqual(ids(saver.state.list), ['a', 'c']);
  assert.equal(saver.dirty, false);

  let next;
  const wait = new Promise((r) => { next = r; });
  saver.send = async (body) => { await wait; return srv.send(body); };
  saver.edit([A]);
  const again = saver.commit();
  await tick();
  saver.drop();
  saver.edit([{ ...A, label: '조사' }, C]);
  next();
  await again;
  assert.ok(names(saver.state.list).includes('조사'), '버린 뒤 적은 이름');
});
