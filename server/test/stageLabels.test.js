// 기본 단계·역할 이름표(Task 4.5): 서버는 저장 모양을 바꾸지 않습니다. 새 앱이 보내는 목록(기본 이름은 한국어 글자, 직접 쓴 이름은 그대로)과
// 예전 앱이 보내는 목록(이름만, 담당 역할 없음)을 모두 받고, 기본값은 예전 앱이 읽는 한국어 이름 그대로 저장합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultStages, normalizeStages, LEGACY_STAGES } from '../src/stages.js';
import { roleIdOf, stageIdOf, stageLabel, roleLabel, stageAssignees } from '../src/stageRoles.mjs';
import { createI18n } from '../src/i18n/index.mjs';

test('내장 기본값은 한국어 이름(예전 앱이 읽는 글자)으로 저장하고, 모두 기본 이름표가 있음', () => {
  for (const s of defaultStages()) {
    assert.ok(stageIdOf(s.label), s.label);
    for (const r of s.roles) assert.ok(roleIdOf(r), r);
  }
  for (const s of LEGACY_STAGES) assert.ok(stageIdOf(s.label), s.label);
});

test('예전 모양(이름만)과 새 앱 모양(기본 이름 + 영어로 직접 쓴 역할)을 모두 받음', () => {
  const old = normalizeStages([{ label: '디자인' }, { label: 'BE 작업' }, { label: '완료' }]);
  assert.deepEqual(old.map((s) => [s.label, s.roles]), [['디자인', ['디자인']], ['BE 작업', ['백엔드']], ['완료', []]]);
  const now = normalizeStages([{ label: '디자인 결정', roles: ['디자인', 'Design', 'Growth'] }, { label: 'Launch', roles: ['Backend'] }]);
  // 'Design' 은 디자인과 같은 역할이라 하나만 남고, 직접 쓴 이름은 쓴 그대로 저장
  assert.deepEqual(now.map((s) => [s.label, s.roles]), [['디자인 결정', ['디자인', 'Growth']], ['Launch', ['Backend']]]);
  assert.ok(now.every((s) => typeof s.id === 'string' && s.id));
});

test('서버의 번역기로도 같은 이름: 기본 이름은 요청 언어로, 직접 쓴 이름은 그대로', () => {
  const en = createI18n('en').t;
  const ko = createI18n('ko').t;
  assert.equal(stageLabel({ label: '구현' }, en), 'Build');
  assert.equal(stageLabel({ label: '구현' }, ko), '구현');
  assert.equal(roleLabel('백엔드', en), 'Backend');
  assert.equal(roleLabel('Growth', en), 'Growth');
  assert.deepEqual(stageAssignees({ label: '구현', roles: ['백엔드'] }, [{ userId: 1, role: 'backend' }, { userId: 2, role: 'Growth' }]), [1]);
});
