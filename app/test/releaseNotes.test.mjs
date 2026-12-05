// 배포마다 만드는 GitHub 릴리스의 변경 내역(scripts/release-notes.mjs)과 배포 스크립트의 태그·릴리스 만들기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseNotes } from '../scripts/release-notes.mjs';

// 새 규칙(2026-11): 릴리스 노트는 새 기능만 항목으로 쓰고 나머지는 "버그 수정 및 기능 개선" 한 줄. 노트가 없는 버전의 GitHub 릴리스도
// 같은 규칙을 따르도록 바꿔서, 예전의 feat·fix·perf·기타 네 묶음 대신 feat 항목 + 한 줄을 기대합니다.
test('노트가 없는 버전: feat 커밋만 새 기능 항목, 나머지는 "버그 수정 및 기능 개선" 한 줄, 합친 커밋은 뺌', () => {
  const md = releaseNotes('1.0.1', '1.0.0', ['fix: 첨부가 10개만 가던 것 고침', 'feat(home): 홈 세션 이어 쓰기', 'Merge branch x', 'chore: 버전 규칙', 'perf: 목록 빨라짐', '그냥 적은 제목', '']);
  assert.equal(md, 'ohabout 1.0.1 · 이전 버전 1.0.0\n\n### 새 기능\n\n- 홈 세션 이어 쓰기\n\n버그 수정 및 기능 개선\n');
  assert.doesNotMatch(md, /첨부가 10개|버전 규칙|목록 빨라짐|그냥 적은 제목|Merge|오류 수정|성능 개선|기타 변경/);
  // 고친 것만 있으면 새 기능 묶음 없이 한 줄만
  assert.equal(releaseNotes('1.0.2', '1.0.1', ['fix: 검색 오류']), 'ohabout 1.0.2 · 이전 버전 1.0.1\n\n버그 수정 및 기능 개선\n');
  assert.match(releaseNotes('1.0.2', '', []), /재배포했습니다/);
});

test('배포 스크립트: 앱을 올린 뒤 토큰으로 v<버전> 태그·릴리스를 만들고, 실패하면 작업을 실패로 남김. 워크플로는 전체 기록을 받음', () => {
  const sh = readFileSync(new URL('../../ci/app-release.sh', import.meta.url), 'utf8');
  assert.ok(sh.indexOf('server/deploy.sh app') < sh.indexOf('/releases"'), '올린 뒤에 만듦');
  assert.match(sh, /-H "Authorization: Bearer \$GITHUB_TOKEN"/);
  assert.match(sh, /tag_name: `v\$\{process\.argv\[1\]\}`, target_commitish: process\.argv\[2\]/);
  assert.match(sh, /태그·릴리스\(v\$VERSION\)를 만들지 못했어요[\s\S]{0,200}exit 1/);
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci.slice(ci.indexOf('  app-release:')), /fetch-depth: 0/);
  assert.match(ci.slice(ci.indexOf('  app-release:')), /contents: write/);
});

// 노트 모양이 바뀌어(제목·본문 → 새 기능 목록 + 고친 것 한 줄) 기록 예시도 새 모양으로 바꿨습니다.
test('같은 버전의 GitHub 릴리스에는 앱과 동일한 릴리스 노트를 싣고 다른 버전의 노트를 재사용하지 않는다', () => {
  const history = [{ id: '1.0.3', date: '2026-11-20', features: [{ name: '대화 검색', text: '대화 이름으로 검색할 수 있어요.' }], fixes: true }];
  const published = releaseNotes('1.0.3', '1.0.2', ['chore: 내부 빌드 작업'], history);
  assert.equal(published, '### 새 기능\n\n- **대화 검색**: 대화 이름으로 검색할 수 있어요.\n\n버그 수정 및 기능 개선\n');
  assert.doesNotMatch(published, /내부 빌드 작업/);
  assert.doesNotMatch(releaseNotes('1.0.4', '1.0.3', ['fix: 검색 오류 수정'], history), /대화 이름으로/);
});
