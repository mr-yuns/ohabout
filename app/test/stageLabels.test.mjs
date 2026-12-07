// 기본 진행 단계·담당 역할의 이름표(docs/i18n 설계 5.3.1, Task 4.5).
// 저장은 지금처럼 한국어 이름(예전 앱·예전 방과 같은 글자), 맞추기는 이름표, 보이기는 보는 사람의 언어. 직접 쓴 이름은 쓴 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FEATURE_STAGES, ISSUE_STAGES, ROLE_IDS, STAGE_IDS, roleIdOf, roleKey, roleLabel, stageIdOf, stageLabel,
  stageAssignees, cleanStageRoles, defaultStageRoles, stageClaims, STAGE_ROLE_MAX,
} from '../electron/stageRoles.mjs';
import { createI18n } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { STAGE_LABEL_MAX } from '../src/lib/stages.js';
import { presetFill } from '../src/lib/presets.js';
import { ROLE_PRESETS } from '../src/lib/format.js';
import { STAGE_ROLE_CHOICES } from '../src/lib/flow.js';

const enT = createI18n('en').t;
const koT = createI18n('ko').t;
const hangul = /[가-힣]/;

test('이름표 목록: 진행 방식의 단계·역할과 역할 칩이 모두 기본 이름(직접 쓴 이름으로 남는 것이 없음)', () => {
  for (const s of [...FEATURE_STAGES, ...ISSUE_STAGES, ...presetFill('collaboration').stages]) {
    assert.ok(stageIdOf(s.label), `단계 '${s.label}'`);
    for (const r of s.roles) assert.ok(roleIdOf(r), `역할 '${r}'`);
  }
  for (const r of [...ROLE_PRESETS, ...STAGE_ROLE_CHOICES]) assert.ok(roleIdOf(r), `역할 칩 '${r}'`);
  for (const label of ['기획', '디자인 결정', '프론트 전달', '구현', '검증·확정']) assert.ok(stageIdOf(label), `예전 방 단계 '${label}'`); // server/src/stages.js LEGACY_STAGES
  for (const label of ['기획', '디자인', '퍼블리싱', 'BE 작업', 'FE 작업', '검증']) assert.ok(stageIdOf(label), `이름으로 담당을 정하던 단계 '${label}'`); // DEFAULT_ROLES
  assert.deepEqual(ROLE_IDS, ['planning', 'design', 'publishing', 'frontend', 'backend', 'qa', 'other']);
  assert.equal(new Set(STAGE_IDS).size, STAGE_IDS.length);
});

test('사전: ko 값은 저장하는 글자와 같고(그래서 ko 화면은 그대로), en 은 한글 없이 입력칸 한도 안', () => {
  assert.deepEqual(Object.keys(ko.stages.role), ROLE_IDS);
  assert.deepEqual(Object.keys(ko.stages.stage), STAGE_IDS);
  for (const id of ROLE_IDS) {
    assert.equal(roleIdOf(ko.stages.role[id]), id);
    assert.equal(roleLabel(ko.stages.role[id], koT), ko.stages.role[id]);
    assert.doesNotMatch(en.stages.role[id], hangul);
    assert.ok([...en.stages.role[id]].length <= STAGE_ROLE_MAX, id);
  }
  for (const id of STAGE_IDS) {
    assert.equal(stageIdOf(ko.stages.stage[id]), id);
    assert.equal(stageLabel({ label: ko.stages.stage[id] }, koT), ko.stages.stage[id]);
    assert.doesNotMatch(en.stages.stage[id], hangul);
    // 영어로 보이는 이름을 고쳐 쓰면 그 글자가 이름이 되므로, 고치기 전부터 한도를 넘지 않게 둡니다.
    assert.ok([...en.stages.stage[id]].length <= STAGE_LABEL_MAX, id);
  }
});

test('영어 구성원의 역할 "Design" 은 기본 역할 design 으로 맞춤(디자인 단계의 담당자)', () => {
  assert.equal(roleIdOf('Design'), 'design');
  assert.equal(roleIdOf(' design '), 'design');
  assert.equal(roleIdOf('디자인'), 'design');
  for (const [alias, id] of [['프론트', 'frontend'], ['frontend', 'frontend'], ['Frontend', 'frontend'], ['FE', 'frontend'], ['프론트엔드', 'frontend'], ['be', 'backend'], ['Backend', 'backend'], ['qa', 'qa'], ['Markup', 'publishing'], ['기타', 'other']]) assert.equal(roleIdOf(alias), id, alias);
  const stage = { label: '디자인 결정', roles: ['디자인'] }; // 새 방에 저장되는 모양(기본 역할은 한국어 이름)
  const members = [{ userId: 1, role: 'Design' }, { userId: 2, role: '백엔드' }];
  assert.deepEqual(stageAssignees(stage, members), [1]);
  // 단계에 이름표를 적어 둔 경우도 같음
  assert.deepEqual(stageAssignees({ label: 'x', roles: ['design'] }, members), [1]);
});

test('예전 방(라벨 디자인, 담당 역할 저장 없음)도 그대로 맞고, en 에서는 Design·ko 에서는 디자인으로 보임', () => {
  const old = { id: 'design', label: '디자인' }; // roles 가 없는 예전 단계
  assert.deepEqual(defaultStageRoles(old.label), ['디자인']);
  assert.deepEqual(stageAssignees(old, [{ userId: 1, role: '디자인' }, { userId: 2, role: 'Design' }, { userId: 3, role: '기획' }]), [1, 2]);
  assert.equal(stageLabel(old, enT), 'Design');
  assert.equal(stageLabel(old, koT), '디자인');
  assert.equal(roleLabel('디자인', enT), 'Design');
  assert.equal(roleLabel('디자인', koT), '디자인');
  assert.equal(stageLabel({ label: '구현' }, enT), 'Build');
  assert.equal(stageLabel({ label: 'BE 작업' }, enT), 'Backend work');
});

test('직접 쓴 "Growth" 는 두 언어에서 쓴 그대로이고 자기 자신하고만 맞음', () => {
  assert.equal(roleIdOf('Growth'), null);
  assert.equal(stageIdOf('Growth'), null);
  for (const t of [enT, koT]) {
    assert.equal(roleLabel('Growth', t), 'Growth');
    assert.equal(stageLabel({ label: 'Growth' }, t), 'Growth');
  }
  const members = [{ userId: 1, role: 'growth' }, { userId: 2, role: 'Design' }, { userId: 3, role: '그로스' }, { userId: 4, role: '기타' }];
  assert.deepEqual(stageAssignees({ label: '성장', roles: ['Growth'] }, members), [1]);
  // 직접 쓴 영어 이름은 기본 역할과 맞춰도 보일 때는 쓴 그대로(번역하지 않음)
  assert.equal(roleLabel('Design', koT), 'Design');
  assert.equal(roleLabel('design', enT), 'design');
  // 빈 값·없는 값
  assert.equal(roleLabel('', enT), '');
  assert.equal(roleLabel(undefined, enT), '');
  assert.equal(stageLabel(null, enT), '');
});

test('같은 역할로 보는 표기는 겹친 역할로 하나만 남고, 같은 역할 묶음(맡기)도 함께 묶임', () => {
  assert.deepEqual(cleanStageRoles(['디자인', 'Design', '프론트', 'fe']).roles, ['디자인', '프론트']);
  // 예전 앱이 맞추지 못하는 기본 역할 표기는 저장 이름(한국어)으로, 예전 앱도 맞추는 표기·직접 쓴 이름은 그대로(리뷰 r1 I-2)
  assert.deepEqual(cleanStageRoles(['Design', 'markup', 'Other', 'fe', 'Growth']).roles, ['디자인', '퍼블리싱', '기타', 'fe', 'Growth']);
  assert.equal(roleKey('Design'), roleKey('디자인'));
  assert.equal(roleKey('Growth'), 'growth');
  const groups = stageClaims({ stage: { id: 'b', label: '구현', roles: ['백엔드'] }, members: [{ userId: 5, role: '백엔드' }, { userId: 6, role: 'Backend' }], tasks: [], stageSeq: 0 });
  assert.deepEqual([...groups.values()].map((g) => g.ids), [[5, 6]]);
});

test('서버 사본: stageRoles 는 글자 하나까지 같음', () => {
  const app = fs.readFileSync(new URL('../electron/stageRoles.mjs', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../server/src/stageRoles.mjs', import.meta.url), 'utf8');
  assert.equal(server, app);
});
