import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeEditId, claimEdit, releaseEdit } from '../src/lib/editSession.js';

// 메시지 고치기는 대화 전체에서 한 번에 하나만(대화 여러 곳을 동시에 고쳐 맥락이 흐려지지 않게).
test('고치기 하나만: 바꾼 것이 없으면 앞 고치기를 닫고, 바꾼 것이 있으면 새로 열지 않고 앞 고치기로 데려감', () => {
  const log = [];
  const entry = (id, dirty = false) => ({ id, dirty: () => dirty, cancel: () => log.push(`닫음 ${id}`), focus: () => log.push(`포커스 ${id}`) });
  assert.equal(claimEdit(entry(1)), true);
  assert.equal(claimEdit(entry(2)), true); // 1 은 바꾼 것이 없어 닫힘
  assert.deepEqual(log, ['닫음 1']);
  assert.equal(activeEditId(), 2);
  const dirty = entry(3, true);
  releaseEdit(2);
  assert.equal(claimEdit(dirty), true);
  assert.equal(claimEdit(entry(4)), false); // 3 을 고치는 중이라 4 는 열리지 않음
  assert.deepEqual(log, ['닫음 1', '포커스 3']);
  assert.equal(claimEdit(entry(3, true)), true); // 같은 글은 다시 열어도 됨
  releaseEdit(99); // 다른 글은 건드리지 않음
  assert.equal(activeEditId(), 3);
  releaseEdit(3);
  assert.equal(activeEditId(), null);
});

test('Message: 메뉴·↑ 로 여는 고치기 모두 startEdit(claimEdit)을 거치고, 닫을 때 releaseEdit', () => {
  const src = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(src, /if \(id === 'edit'\) return void startEdit\(m\);/);
  assert.match(src, /if \(!startEdit\(m\)\) return;/);
  assert.match(src, /releaseEdit\(m\.id\);\n\s*editDirty\.current = false;\n\s*setEditing\(null\);/);
  assert.doesNotMatch(src, /setEditing\(m\)/);
});
