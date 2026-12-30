import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const source = readKoSource(new URL('../src/dialogs/SpaceDialogs.jsx', import.meta.url), 'utf8');

test('새 워크스페이스는 고른 상위의 하위로 만들고(처음 값은 호출자가 전달, 위 막대 메뉴는 창 안에서 고르기 U-026), 루트에는 parentId를 보내지 않음', () => {
  assert.match(source, /parentId: firstParent = null, pickParent = false/);
  assert.match(source, /const \[parentId, setParentId\] = useState\(pickParent && .+ : firstParent\);/);
  assert.match(source, /const parent = parentId \? spaces\.find/);
  assert.match(source, /project: !!parent && project/);
  assert.match(source, /parent \? \{ parentId: parent\.id \}/);
  assert.match(source, /초기 구성원/);
  assert.match(source, /onCreated\(space, memberIds\)/);
  // 고르기 칸은 pickParent 일 때만, 후보는 관리할 수 있는 워크스페이스(lib/spaceMenu.js newSpaceParents)
  assert.match(source, /const parentChoices = pickParent \? newSpaceParents\(spaces, user\) : \[\];/);
});

test('선택 칸 표기는 한 방식: Field optional(라벨 옆 "(선택)", .optional)만 쓰고 글로 박은 "(선택)" 라벨은 없음', () => {
  assert.match(source, /<Field label="초기 구성원" optional>/);
  assert.match(source, /<Field label="설명" htmlFor="space-desc" optional>/);
  assert.doesNotMatch(source, /<small className="hint">선택<\/small>/);
  const report = readKoSource(new URL('../src/components/ReportForm.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(report, /[가-힣] \(선택\)\n/);
  assert.match(report, /<span className="optional">\(선택\)<\/span>/);
});
