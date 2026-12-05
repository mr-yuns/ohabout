// 화면 글에는 '열쇠'라는 낱말을 쓰지 않습니다(docs/glossary.md). 소스에서 주석을 걷어 낸 뒤 남은 문자열·JSX 글에 그 낱말이 없는지 봅니다.
// 코드 식별자는 영문이라, 주석을 뺀 뒤에 남는 한글은 모두 문자열이나 JSX 글입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const WORD = '열쇠';
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readFileSync(at(p), 'utf8');
// 주석 빼기: /* */ 묶음(JSX 의 {/* */} 포함)과 // 뒤(주소의 :// 는 남김).
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const hits = (src, only = () => true) => noComments(src).split('\n').map((line, i) => (only(line) && line.includes(WORD) ? `${i + 1}: ${line.trim()}` : '')).filter(Boolean);
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : /\.(jsx?|mjs)$/.test(d.name) ? [join(dir, d.name)] : []));

test("화면 글: app/src 의 문자열·JSX 글과 확인 창 글(dialogText.mjs)에 '열쇠'가 없음", () => {
  const files = [...walk('src'), 'electron/dialogText.mjs'];
  assert.ok(files.length > 50);
  for (const f of files) assert.deepEqual(hits(read(f)), [], f);
});

// 릴리스 노트는 정식 1.1.0 부터 쓰고 그 전에는 비워 둡니다(whatsNew.test.mjs). 예전에는 "맨 위 구획이 있음"을 함께 봤지만,
// 빈 노트가 정상이 되어 머리 주석(작성 규칙·예시)을 포함한 파일 전체에 '열쇠'가 없는지만 봅니다.
test("릴리스 노트: 파일 전체(머리 주석·모든 구획)에 '열쇠'가 없음", () => {
  const md = read('src/whats-new.md');
  assert.ok(md.length > 0);
  assert.ok(!md.includes(WORD));
});

test("메인 프로세스·방 서버: 화면에 닿는 오류·확인 창 문구에 '열쇠'가 없음(앱 기록에만 남는 글은 빼고 봄)", () => {
  // 던지는 오류(IPC 가 그 문구를 화면에 돌려줌)와 그 문구를 담은 대문자 상수, 확인 창을 띄우는 줄만 봅니다.
  const shownLine = (line) => /\bthrow\b|\bfriendly\(|\bconfirmBox\(|\bHttpError\(|\bbadKeys\(|^\s*const [A-Z_]+ = ['`]|^const cannotOpen\b/.test(line) || /keyBytes\([^)]*, '|gcmOpen\(.*, '[^']*'\)/.test(line);
  const files = ['e2ee', 'keys', 'content', 'account', 'orchestrator', 'flowRunner', 'main', 'soloRunner', 'soloSessions', 'mentionIndex', 'mentionText', 'aiCommands', 'memoryFiles', 'rewind'].map((n) => `electron/${n}.mjs`);
  for (const f of [...files, '../server/src/server.js']) assert.deepEqual(hits(read(f), shownLine), [], f);
  // 검사가 실제로 그 줄들을 잡는지: 예전 문구를 넣어 보면 걸립니다.
  assert.equal(hits("const WAITING = '이 방의 열쇠를 아직 받지 못했어요.';\nappLog.warn('keys', '열쇠를 맞추지 못했어요'); // 열쇠\n", shownLine).length, 1);
});

// 폰 화면 글도 Mac 과 같은 말을 써요(docs/glossary.md: '열쇠' 대신 겪는 상태와 할 일만).
test("화면 글: 폰(mobile/src)의 문자열·JSX 글에도 '열쇠'가 없음", () => {
  const files = walk('../mobile/src');
  assert.ok(files.length > 20);
  for (const f of files) assert.deepEqual(hits(read(f)), [], f);
});
