// 배포마다 만드는 GitHub 릴리스의 변경 내역(scripts/release-notes.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseNotes, githubReleaseNotes, siteReleases } from '../scripts/release-notes.mjs';
import { releaseHistory } from '../src/lib/whatsNew.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

// 노트를 쓰지 않은 작은 배포: 커밋 제목을 그대로 늘어놓지 않고 feat 항목 + "버그 수정 및 기능 개선" 한 줄로만 알려요.
test('노트가 없는 버전: feat 커밋만 새 기능 항목, 나머지는 "버그 수정 및 기능 개선" 한 줄, 합친 커밋은 뺌', () => {
  const md = releaseNotes('1.0.1', '1.0.0', ['fix: 첨부가 10개만 가던 것 고침', 'feat(home): 홈 세션 이어 쓰기', 'Merge branch x', 'chore: 버전 규칙', 'perf: 목록 빨라짐', '그냥 적은 제목', '']);
  assert.equal(md, 'Oh! About 1.0.1 · 이전 버전 1.0.0\n\n### 새 기능\n\n- 홈 세션 이어 쓰기\n\n버그 수정 및 기능 개선\n');
  assert.doesNotMatch(md, /첨부가 10개|버전 규칙|목록 빨라짐|그냥 적은 제목|Merge|오류 수정|성능 개선|기타 변경/);
  // 고친 것만 있으면 새 기능 묶음 없이 한 줄만
  assert.equal(releaseNotes('1.0.2', '1.0.1', ['fix: 검색 오류']), 'Oh! About 1.0.2 · 이전 버전 1.0.1\n\n버그 수정 및 기능 개선\n');
  assert.match(releaseNotes('1.0.2', '', []), /재배포했습니다/);
});

const history = releaseHistory([
  '## 1.0.3 · 2026-12-30', '',
  '검색을 다듬었어요.', '  - en Search is better.', '',
  '### 주요 변경', '- **채널 검색.** (phone) 이름으로 찾아요. (#3)', '  - en **Channel search.** Find channels by name. (#3)', '',
  '### 수정', '- 알림이 늦던 문제를 고쳤어요.', '  - en Notifications arrive on time.',
].join('\n'));

test('노트가 있는 버전의 GitHub 릴리스: 앱·웹사이트와 같은 글을 영어 → 한국어로 싣고, 다른 버전의 노트를 재사용하지 않는다', () => {
  const published = releaseNotes('1.0.3', '1.0.2', ['chore: 내부 빌드 작업'], history);
  assert.equal(published, [
    'Search is better.', '### Highlights', '- **Channel search.** (iPhone) Find channels by name. (#3)', '### Fixes', '- Notifications arrive on time.',
    '검색을 다듬었어요.', '### 주요 변경', '- **채널 검색.** (iPhone) 이름으로 찾아요. (#3)', '### 수정', '- 알림이 늦던 문제를 고쳤어요.',
  ].join('\n\n') + '\n');
  assert.doesNotMatch(releaseNotes('1.0.4', '1.0.3', ['fix: 검색 오류 수정'], history), /이름으로 찾아요/);
});

test('웹사이트의 변경 내역 파일은 whats-new.md 에서 만든 것과 똑같다(다르면 node app/scripts/release-notes.mjs --site)', () => {
  const notes = releaseHistory(read('../src/whats-new.md'));
  assert.ok(notes.length > 0);
  assert.equal(read('../../server/src/ohabout-site/releases.mjs'), siteReleases(notes), 'whats-new.md 를 고쳤으면 저장소 맨 위에서 node app/scripts/release-notes.mjs --site 를 돌려 주세요');
});

test('1.0.0 의 GitHub 릴리스 글은 노트의 영어와 한국어를 모두 싣는다', () => {
  const [first] = releaseHistory(read('../src/whats-new.md')).filter((r) => r.id === '1.0.0');
  const body = githubReleaseNotes('1.0.0', '', [], [first]);
  for (const item of [first.intro, ...first.features]) for (const text of [item.text, item.words.en.text]) assert.ok(body.includes(text), text);
  assert.match(body, /### Highlights[\s\S]*### 주요 기능/);
});

test('공개 릴리스에는 양 언어의 Mac 설치와 시작 안내를 포함한다', () => {
  const note = githubReleaseNotes('1.0.9', '', ['feat: New feature']);
  for (const path of ['/install', '/ko/install', '/docs/getting-started']) {
    assert.ok(note.includes('https://www.ohabout.com' + path + ')'));
  }
  assert.match(note, /Oh! About 1\.0\.9/);
  assert.ok(note.includes('New feature'));
});
