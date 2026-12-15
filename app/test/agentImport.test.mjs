// 화면: 다른 곳에서 시작한 ACP 대화 가져오기(새 대화 창의 보조 동작 → 가져오기 창)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { importRows } from '../src/lib/agentImport.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('가져오기 줄: 제목이 없으면 이름 없는 대화, 이미 가져온 것은 키를 들고, 이름·폴더로 찾음', () => {
  const sessions = [
    { id: 'outside-1', cwd: '/w/pay', title: '결제 모듈 정리', at: 2, key: 'solo:cursor:outside-1' },
    { id: 'outside-2', cwd: '/w/web', title: '', at: 1 },
    { id: '', title: '번호 없음' },
    null,
  ];
  const rows = importRows(sessions);
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.key || '']), [['outside-1', '결제 모듈 정리', 'solo:cursor:outside-1'], ['outside-2', '이름 없는 작업', '']]);
  assert.deepEqual(importRows(sessions, '결제').map((r) => r.id), ['outside-1']);
  assert.deepEqual(importRows(sessions, 'web').map((r) => r.id), ['outside-2']);
  assert.deepEqual(importRows(sessions, '결제 web'), []);
});

test('화면 연결: ACP 작업의 시작 화면 플랫폼 고르기 → 가져오기 창 → 가져온 대화를 엶', () => {
  const home = src('src/components/Home.jsx');
  // 새 작업 창이 없어져(2026-12-15) 가져오기는 시작 화면 플랫폼 고르기 메뉴의 맨 아래 항목
  assert.match(home, /\{acp && onImport && <MenuItem icon=\{<Icon\.Download size=\{15\} \/>\} onClick=\{\(\) => \{ setAiMenu\(null\); onImport\(ai\); \}\}>/);
  assert.match(home, /onImport=\{setImportAi\}/);
  assert.match(home, /\{importAi && <AgentImport ai=\{importAi\}/);
  assert.match(home, /onOpen=\{\(key\) => \{ setImportAi\(''\); if \(narrow\) setListOpen\(false\); desk\.activate\?\.\(\); desk\.openChat\(key\); focusDeskInput\(\); load\(\); \}\}/);
  const dlg = src('src/components/AgentImport.jsx');
  assert.match(dlg, /window\.room\.soloImportList\(ai\)/);
  assert.match(dlg, /onOpen\(await window\.room\.soloImport\(ai, row\.id\)\);/);
  assert.match(dlg, /if \(row\.key\) \{ onOpen\(row\.key\); return; \}/, '이미 가져온 작업은 바로 엶');
  // 문구 규칙: "지난" 대신 "이전"(G12)
  assert.match(dlg, /는 이전 작업 목록을 알려 주지 않아요\./);
  assert.match(dlg, /가져올 작업이 없어요\./);
  assert.match(dlg, /다시 읽기/);
});
