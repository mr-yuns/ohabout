// 승인된 이슈 묶음 2(2026-11-12)의 앱 쪽 확인. 서버 쪽은 server/test/batch2.test.js 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiOffHint } from '../src/lib/askHint.js';
import { draftAfterSend, mergeAiLog, restoreUnsent } from '../src/lib/unsent.js';
import { moveStage, newStageKeys, stageLabel, stagesPayload, stagesProblem } from '../src/lib/stages.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('#20 질문 안내: AI 가 조사하지 못하는 실제 까닭(폴더 미선택 / AI 준비 안 됨 / 앱 꺼짐)에 맞춘 문구', () => {
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.equal(aiOffHint('가온', 'folder'), '가온 님이 아직 참고 폴더를 선택하지 않았어요.');
  assert.equal(aiOffHint('가온', 'ai'), '가온님의 에이전트가 준비되면 답해요.');
  assert.equal(aiOffHint('가온', ''), '가온 님이 앱을 켜면 에이전트가 답해요.');
  assert.equal(aiOffHint('가온'), aiOffHint('가온', '모르는 값')); // 까닭을 모르면(옛 앱·옛 서버) 앱이 꺼진 것으로 안내
  assert.ok(!aiOffHint('가온', 'folder').includes('앱을 켜면')); // 폴더를 고르지 않은 사람에게 "앱을 켜면"이라고 하지 않음
  // 입력칸이 이 함수를 쓰고, 앱은 꺼짐의 까닭을 방 서버에 알림
  assert.match(read('../src/components/Composer.jsx'), /targetMember\.aiStatus === 'offline' \? aiOffHint\(who, targetMember\.aiWhy\)/);
  assert.match(read('../electron/orchestrator.mjs'), /this\.folderState\(roomId\) === 'ok' \? 'ai' : 'folder'/);
});

test('#43 내 AI 기록: 읽기 응답이 늦게 와도 그 사이 이벤트로 붙은 줄이 남고, 같은 번호는 이벤트 쪽을 씀', () => {
  const saved = [{ id: 'a', text: '첫 줄' }, { id: 'b', type: 'task', status: 'running' }];
  assert.deepEqual(mergeAiLog(saved, []), saved);
  assert.deepEqual(mergeAiLog(saved, [{ id: 'c', text: '읽는 사이 온 줄' }]).map((e) => e.id), ['a', 'b', 'c']);
  // 읽은 뒤에 바뀐 줄(조사 끝남)이 먼저 도착했으면 그 내용을 지킴
  assert.deepEqual(mergeAiLog(saved, [{ id: 'b', type: 'task', status: 'done' }, { id: 'c' }]), [{ id: 'a', text: '첫 줄' }, { id: 'b', type: 'task', status: 'done' }, { id: 'c' }]);
  assert.deepEqual(mergeAiLog([{ id: 'a', type: 'ai', usage: { used: 27, input: 16, output: 11 } }], []), [{ id: 'a', type: 'ai', usage: { used: 27, input: 16, output: 11 } }]);
  assert.deepEqual(mergeAiLog(null, [{ id: 'c' }]), [{ id: 'c' }]);
  assert.deepEqual(mergeAiLog(undefined, undefined), []);
  assert.match(read('../src/components/AiChat.jsx'), /setEntries\(\(live\) => mergeAiLog\(list, live\)\)/);
});

test('#43·#54 보내기 실패: 보내려던 글을 되돌리되 그 사이 새로 친 글을 덮지 않음', () => {
  assert.equal(restoreUnsent('보내려던 글', ''), '보내려던 글');
  assert.equal(restoreUnsent('보내려던 글', '  \n'), '보내려던 글');
  assert.equal(restoreUnsent('보내려던 글', '새로 친 글'), '보내려던 글\n새로 친 글');
  assert.equal(restoreUnsent('', '새로 친 글'), '새로 친 글');
  assert.match(read('../src/components/AiChat.jsx'), /setText\(\(cur\) => \{[^\n]*\n\s+const back = restoreUnsent\(body, cur\);[\s\S]{0,140}?\n\s+return back;\n/);
});

test('#44 진행 단계: 새 단계에도 자리와 무관한 화면용 열쇠를 두고 함께 옮기며, 보이지 않는 글자는 서버와 같이 걸러 냄', () => {
  // 열쇠는 서로 다르고, 목록과 같은 자리로 옮겨짐(새 단계끼리 순서를 바꿔도 입력칸이 단계를 따라감)
  const keys = newStageKeys(3);
  assert.equal(new Set([...keys, ...newStageKeys(2)]).size, 5);
  const list = [{ label: '가' }, { label: '나' }, { label: '다' }];
  const pairs = (l, k) => l.map((s, i) => `${s.label}:${k[i]}`);
  assert.deepEqual(pairs(moveStage(list, 0, 2), moveStage(keys, 0, 2)), [`나:${keys[1]}`, `다:${keys[2]}`, `가:${keys[0]}`]);
  const editor = read('../src/components/StageEditor.jsx');
  assert.match(editor, /const key = keys\[i\];[\s\S]*<li key=\{key\} /);
  assert.ok(!/key=\{s\.id \|\| `new-\$\{i\}`\}/.test(editor)); // 자리 번호를 열쇠로 쓰지 않음
  assert.match(editor, /put\(moveStage\(value, from, to\), moveStage\(keys, from, to\)\)/);
  // 보이지 않는 글자(폭 없는 공백·방향 표시 등): 서버(server/src/stages.js)와 같은 규칙
  assert.equal(stageLabel('\u200b\u200e'), '');
  assert.equal(stageLabel(' 기\u200b획 \u0007 검토 '), '기획 검토');
  assert.equal(stagesProblem([{ label: '기획' }, { label: '\u200b\u2060' }]), '진행 단계 이름을 입력해 주세요.');
  assert.equal(stagesProblem([{ label: '기획' }, { label: '기\u200b획' }]), '같은 이름의 진행 단계가 있어요.');
  assert.deepEqual(stagesPayload([{ id: 'a', label: '검\u200b증' }, { label: ' 완료 ' }]), [{ id: 'a', label: '검증' }, { label: '완료' }]);
  const server = read('../../server/src/stages.js');
  assert.ok(server.includes(".normalize('NFKC').replace(/[\\p{Cc}\\p{Cf}]/gu, '').replace(/\\s+/g, ' ').trim()")); // 서버 규칙이 바뀌면 여기도 맞춰야 함
});

test('#54 방 입력칸: 보낸 직후 새로 쓰기 시작한 글을 초안으로 저장하고, 실패해도 그 글을 덮지 않음', () => {
  assert.equal(draftAfterSend('보내는 사이 쓴 글', true), '보내는 사이 쓴 글');
  assert.equal(draftAfterSend('', true), ''); // 새로 쓴 글이 없으면 초안을 지움
  assert.equal(draftAfterSend('옮겨 간 방의 글', false), ''); // 다른 방으로 옮겼으면 그 글을 원래 방의 초안으로 저장하지 않음
  const composer = read('../src/components/Composer.jsx');
  assert.equal(draftAfterSend('다른 방', false, '다녀와서 쓴 초안', '이전 질문'), '다녀와서 쓴 초안');
  assert.equal(draftAfterSend('다른 방', false, '이전 질문', '이전 질문'), '');
  assert.match(composer, /if \(draftKeyRef\.current === draftKey\) \{[^}]*setText\(\(cur\) => restoreUnsent\(text, cur\)\)/);
  assert.ok(!/catch \{\n\s*setText\(body\);/.test(composer));
});
