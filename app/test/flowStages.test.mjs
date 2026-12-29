// 작업 흐름(docs/flow-design.md): 단계의 담당 역할과 단계 담당자 규칙(화면·메인 프로세스·방 서버가 같은 파일을 씀), 내 차례 알림 규칙
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canActOnStage, defaultStageList, roomStages, sameStages, snapshotStages, stageAssignees, stageMovedText, stageRoles, stagesPayload, stagesProblem, stageUnassigned } from '../src/lib/stages.js';
import { shouldNotify } from '../electron/notifyRules.mjs';

test('사본: 방 서버가 쓰는 stageRoles.mjs 가 앱의 것과 같음', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.equal(read('../../server/src/stageRoles.mjs'), read('../electron/stageRoles.mjs'), '다르면 app/electron/stageRoles.mjs 를 server/src/stageRoles.mjs 로 복사해 주세요.');
});

test('단계 목록: 내장 기본값은 담당 역할을 목록에 적고, 담당 역할이 없는 목록(예전 서버)에는 이름으로 기본값을 채움', () => {
  assert.deepEqual(defaultStageList().map((s) => s.roles), [['기획', '백엔드'], ['디자인', '퍼블리싱', '백엔드'], ['프론트'], ['프론트', '백엔드'], ['기획', '디자인', '프론트', '백엔드']]);
  // 서버가 roles 를 주지 않은 단계(예전 서버)는 stageRoles 가 이름으로 정함. 저장된 빈 목록은 담당 없음 그대로
  assert.deepEqual(roomStages({ stages: [{ id: 'a', label: 'BE 작업' }, { id: 'b', label: '검증', roles: [] }] }).map(stageRoles), [['백엔드'], []]);
  assert.deepEqual(roomStages({}).map(stageRoles), [['기획'], [], [], [], []]); // 예전 5단계는 이름이 표에 있는 것만
});

test('단계 고치기: 담당 역할을 다듬어 보내고(있을 때만), 바뀌었는지 견주고, 보내기 전에 검사', () => {
  assert.deepEqual(stagesPayload([{ id: 'a', label: ' 개발 ', roles: [' 백엔드', '프론트', '백엔드'] }, { label: '완료' }]), [{ id: 'a', label: '개발', roles: ['백엔드', '프론트'] }, { label: '완료' }]);
  const list = [{ id: 'a', label: '개발', roles: ['백엔드'] }, { id: 'b', label: '완료', roles: [] }];
  const copy = snapshotStages(list);
  assert.equal(sameStages(list, copy), true);
  copy[0].roles.push('프론트'); // 떠 둔 목록을 고쳐도 원래 목록은 그대로
  assert.deepEqual(list[0].roles, ['백엔드']);
  assert.equal(sameStages(list, copy), false);
  assert.equal(stagesProblem(list), '');
  assert.equal(stagesProblem([{ label: '가', roles: ['a', 'b', 'c', 'd', 'e', 'f'] }, { label: '나' }]), '담당 역할은 단계마다 5개까지 정할 수 있어요.');
  // 말씨 기준(docs/glossary.md): 글자 수 한도는 '쓸 수 있어요' → '입력할 수 있어요'
  assert.equal(stagesProblem([{ label: '가', roles: ['가'.repeat(21)] }, { label: '나' }]), '담당 역할 이름은 20자까지 입력할 수 있어요.');
  assert.equal(stagesProblem([{ label: '가', roles: ['​'] }, { label: '나' }]), '담당 역할 이름을 입력해 주세요.');
});

test('단계 담당자: 방을 읽은 응답의 구성원 목록으로 구함', () => {
  const members = [{ userId: 1, role: '기획' }, { userId: 2, role: '디자인' }, { userId: 3, role: '디자인', disabled: true }];
  assert.deepEqual(stageAssignees({ label: '디자인', roles: ['디자인'] }, members), [2]);
  assert.equal(stageUnassigned({ label: '완료', roles: [] }, members), true);
  assert.equal(canActOnStage({ label: '완료', roles: [] }, members, 1), true);
  assert.equal(canActOnStage({ label: '디자인', roles: ['디자인'] }, members, 1), false);
  assert.equal(stageMovedText('퍼블리싱'), '진행 단계를 ‘퍼블리싱’으로 넘겼어요.');
});

test('알림: 내 차례가 된 단계(turn)는 알림을 끈 방이어도 알림', () => {
  assert.equal(shouldNotify({ kind: 'turn', roomId: 1, muted: true }, {}), true);
  assert.equal(shouldNotify({ kind: 'turn', roomId: 1 }, {}, { focusedRoom: 1 }), false);
  assert.equal(shouldNotify({ kind: 'turn', roomId: 1 }, { dnd: true }), false);
});
