// 진행 단계 목록: 방마다 다른 목록, 번호는 목록 순서, 접힌 한 줄, 보내기 전 확인(서버와 같은 규칙)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveStage, slotToIndex, DEFAULT_STAGE_LABELS, defaultStageList, roomStages, sameStages, snapshotStages, spaceStages, stageNumber, stageOf, stagesLine, stagesPayload, stagesProblem, stagesHold, stageErrors, renameStage } from '../src/lib/stages.js';
import { setLocale } from '../core/i18n/index.mjs';
import { canSaveSpace, spaceEdit } from '../src/lib/spaceSave.js';
import { createBlockReason } from '../src/lib/createBlock.js';
import { presetFill, presetPayload, presetSaveProblem } from '../src/lib/presets.js';
import { normalizeStages } from '../../server/src/stages.js';

const L = (...names) => names.map((label) => ({ label }));

test('방의 현재 단계: 번호는 그 방 목록의 순서로 매기고, 목록에 없으면 첫 단계', () => {
  const room = { stage: 'b', stages: [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }, { id: 'c', label: '배포' }] };
  assert.deepEqual(stageOf(room), { id: 'b', label: '개발', n: '②' });
  assert.deepEqual(stageOf({ ...room, stage: 'c' }), { id: 'c', label: '배포', n: '③' });
  assert.deepEqual(stageOf({ ...room, stage: 'gone' }), { id: 'a', label: '기획', n: '①' });
  assert.deepEqual(stageOf({ ...room, stage: null }), { id: 'a', label: '기획', n: '①' });
  assert.equal(stageNumber(11), '⑫');
  assert.equal(stageNumber(12), '13');
  // 목록을 주지 않는 서버(예전 서버)에서는 예전 5단계
  const legacy = stageOf({ stage: 'build' });
  assert.deepEqual([legacy.label, legacy.n], ['구현', '④']);
  assert.equal(roomStages({}).length, 5);
});

test('새 방의 기본값: 공간에 정한 것이 있으면 그것, 없으면 내장 기본값', () => {
  assert.deepEqual(spaceStages(null).map((s) => s.label), ['기획(기술검토 포함)', '디자인 결정', '프론트 전달', '구현', '검증·확정']);
  assert.deepEqual(spaceStages({ defaultStages: [] }).map((s) => s.label), DEFAULT_STAGE_LABELS);
  assert.deepEqual(spaceStages({ defaultStages: L('접수', '종료') }).map((s) => s.label), ['접수', '종료']);
  assert.deepEqual(defaultStageList().map((s) => s.label), DEFAULT_STAGE_LABELS);
});

test('접힌 한 줄: 앞의 몇 개만 보이고 나머지는 …', () => {
  assert.equal(stagesLine(L('기획', '디자인')), '기획 → 디자인');
  assert.equal(stagesLine(L('기획', '디자인', '개발')), '기획 → 디자인 → 개발');
  assert.equal(stagesLine(defaultStageList()), '기획(기술검토 포함) → 디자인 결정 → 프론트 전달 → …');
  assert.equal(stagesLine(L('기획', '디자인', '개발'), 2), '기획 → 디자인 → …');
});

test('보내기 전 확인: 개수·빈 이름·길이·중복', () => {
  assert.equal(stagesProblem(L('가', '나')), '');
  assert.equal(stagesProblem(L(...Array.from({ length: 12 }, (_, i) => `단계${i}`))), '');
  assert.match(stagesProblem(L('가')), /2개부터 12개/);
  assert.match(stagesProblem(L(...Array.from({ length: 13 }, (_, i) => `단계${i}`))), /2개부터 12개/);
  assert.match(stagesProblem(L('가', '  ')), /이름을 입력/);
  assert.match(stagesProblem(L('가', '나'.repeat(21))), /20자/);
  assert.equal(stagesProblem(L('가'.repeat(20), '나')), '');
  assert.match(stagesProblem(L('가', '가 ')), /같은 이름/);
  assert.match(stagesProblem(L('Dev', 'dev')), /같은 이름/);
  assert.match(stagesProblem(L('BE 작업', 'be  작업')), /같은 이름/);
});

const english = (tt) => { setLocale('en'); tt.after(() => setLocale('ko')); };
const rowsOf = (...args) => stageErrors(...args).rows.map(Boolean);

test('겹친 이름: 저장된 이름이 같을 때만 저장을 막고(서버와 같음), 영어로 같아 보이는 것은 지금 적는 줄에서만 막아요', (tt) => {
  const both = [{ id: 's1', label: '구현' }, { id: 's2', label: '검토하기' }, { id: 's3', label: 'Build' }];
  english(tt);
  assert.equal(stagesProblem(both), '', '서버가 받는 목록');
  assert.doesNotThrow(() => normalizeStages(both));
  assert.deepEqual([stagesHold(both), rowsOf(both), stageErrors(both).rest], ['', [false, false, false], ''], '적지 않은 줄은 말하지도 막지도 않음');
  const typed = [...both.slice(0, 2), renameStage({ label: '' }, 'build')];
  assert.deepEqual(rowsOf(typed), [false, false, true], '새로 적은 줄에만');
  assert.match(stagesHold(typed), /same name/i);
  assert.equal(stagesProblem(typed), '');
  const renamed = [both[0], renameStage(both[1], 'BUILD'), both[2]];
  assert.deepEqual(rowsOf(renamed), [false, true, false], '고친 줄에만');
  setLocale('ko');
  assert.equal(stagesHold(typed), '', '한국어로 보면 서로 다른 이름');
  assert.deepEqual(rowsOf([both[0], renameStage({ label: '' }, '구현')]), [false, true]);
});

test('겹친 이름: 보이던 이름을 도로 적으면 저장된 이름으로 돌아가 다른 단계와 겹치지 않아요', (tt) => {
  const both = [{ id: 's1', label: '구현' }, { id: 's3', label: 'Build' }];
  english(tt);
  const typing = (s, ...texts) => texts.reduce(renameStage, s);
  const back = typing(both[0], 'Buil', 'Build');
  assert.equal(back.label, '구현');
  assert.equal(stagesHold([back, both[1]]), '');
  assert.equal(stagesHold([both[0], typing(both[1], 'Buil', 'Build')]), '');
  assert.equal(typing(both[0], 'Build ').label, 'Build ', '적는 중인 빈칸은 사라지지 않음');
  assert.deepEqual(stagesPayload([typing(both[0], 'Check')]), [{ id: 's1', label: 'Check' }], '적기 전 이름은 보내지 않음');
});

test('줄마다의 까닭과 목록의 까닭: 저장된 목록과 달라진 줄에만, 줄에서 말하지 못하는 것은 목록 아래에', () => {
  const base = [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }];
  assert.deepEqual(rowsOf([base[0], { id: 'b', label: '기획' }], { base }), [false, true], '적은 표시가 없어도 달라진 줄');
  assert.deepEqual(rowsOf([base[0], { id: 'b', label: '' }]), [false, false], '적는 중인 빈 줄은 아직');
  assert.deepEqual(rowsOf([base[0], { id: 'b', label: '' }], { touched: new Set([1]) }), [false, true]);
  assert.match(stageErrors(L(...Array.from({ length: 13 }, (_, i) => `단계${i}`))).rest, /2개부터 12개/);
  assert.equal(stageErrors([...L(...Array.from({ length: 12 }, (_, i) => `단계${i}`)), { label: '' }]).rest, '', '빈 줄이 있으면 그 줄부터');
});

test('영어 화면에서 같아 보이는 단계가 기본 단계에 있어도 새 채널·새 그룹·워크스페이스 설정·내 방식은 그대로 저장돼요', (tt) => {
  english(tt);
  const space = { id: 3, name: 'Team', canManage: true, canStages: true, stagesCustom: true, defaultStages: [{ id: 'x1', label: '구현', roles: [] }, { id: 'x2', label: '검토하기', roles: [] }, { id: 'x3', label: 'Build', roles: [] }] };
  const fill = presetFill('feature', { space, mine: [] });
  assert.equal(createBlockReason({ title: 'Orders', stagesError: stagesHold(fill.stages) }), '', '새 채널');
  assert.equal(stagesProblem(fill.stages), '', '폰 새 그룹');
  const saves = (edits) => { const { values, patch } = spaceEdit(space, edits); return [patch, canSaveSpace({ manage: true, canStages: true, infoDirty: 'name' in patch, nameEmpty: false, stagesDirty: 'defaultStages' in patch, stagesError: stagesHold(values.defaultStages), saving: false })]; };
  assert.deepEqual(saves({ name: { base: 'Team', value: 'Team A' } })[1], true, '워크스페이스 이름만');
  const typed = [...space.defaultStages, renameStage({ label: '' }, 'Build ')];
  assert.equal(saves({ defaultStages: { base: space.defaultStages, value: typed } })[1], false, '지금 적은 겹친 이름은 막음');
  const [patch, ok] = saves({ defaultStages: { base: space.defaultStages, value: [...space.defaultStages, renameStage({ label: '' }, 'Ship')] } });
  assert.equal(ok, true);
  assert.equal(JSON.stringify(patch).includes('was'), false);
  assert.equal(presetSaveProblem({ name: 'Mine', stages: fill.stages, guide: '', mine: [] }), '', '내 방식');
  assert.deepEqual(presetPayload({ stages: fill.stages, flow: true, guide: '' }).stages.map((s) => s.label), ['구현', '검토하기', 'Build']);
});

test('서버로 보내는 모양과 바뀜 확인: id 는 있는 것만, 이름은 다듬음', () => {
  assert.deepEqual(stagesPayload([{ id: 'a', label: ' 기획  ' }, { label: '개  발' }]), [{ id: 'a', label: '기획' }, { label: '개 발' }]);
  const a = [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }];
  assert.equal(sameStages(a, [{ id: 'a', label: '기획 ' }, { id: 'b', label: '개발' }]), true);
  assert.equal(sameStages(a, [{ id: 'b', label: '개발' }, { id: 'a', label: '기획' }]), false); // 순서
  assert.equal(sameStages(a, [{ id: 'a', label: '기획' }, { id: 'b', label: '구현' }]), false); // 이름
  assert.equal(sameStages(a, [...a, { label: '배포' }]), false); // 추가
});

test('단계 순서 옮기기: 앞뒤로 옮기고 범위 밖이면 그대로, 원본은 바꾸지 않음', () => {
  const l = L('가', '나', '다', '라');
  const names = (x) => x.map((s) => s.label).join('');
  assert.equal(names(moveStage(l, 0, 2)), '나다가라');
  assert.equal(names(moveStage(l, 3, 0)), '라가나다');
  assert.equal(names(moveStage(l, 1, 2)), '가다나라');
  assert.equal(moveStage(l, 1, 1), l);
  assert.equal(moveStage(l, -1, 2), l);
  assert.equal(moveStage(l, 0, 4), l);
  assert.equal(names(l), '가나다라');
});

test('끌어서 놓을 틈 번호는 옮긴 뒤 번호로 바뀐다', () => {
  assert.equal(slotToIndex(0, 3), 2); // 가 를 다 뒤(틈 3)로
  assert.equal(slotToIndex(3, 1), 1); // 라 를 가 뒤(틈 1)로
  assert.equal(slotToIndex(2, 2), 2); // 제자리
  assert.equal(slotToIndex(2, 3), 2); // 제자리
});

test('편집 시작 시점의 목록: 복사본이라 이후 고침·순서 바꾸기·지우기에 영향받지 않고 sameStages 로 원본과 같다', () => {
  const list = [{ id: 'a', label: '기획' }, { id: 'b', label: '개발' }, { label: '새 단계' }];
  const snap = snapshotStages(list);
  assert.notEqual(snap, list);
  assert.ok(sameStages(snap, list));
  list[0].label = '바뀜';
  assert.equal(snap[0].label, '기획');
  assert.ok(!sameStages(snap, list));
  assert.deepEqual(snapshotStages(moveStage(snap, 0, 2)).map((s) => s.label), ['개발', '새 단계', '기획']);
  assert.deepEqual(snap.map((s) => s.label), ['기획', '개발', '새 단계']);
});
