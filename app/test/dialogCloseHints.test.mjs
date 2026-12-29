// UI 동작: 창 닫기 동작, 실패 상태, 업데이트 명령 복사, 끊긴 이유 문장, 채널에서 찾기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { notReadyText } from '../src/lib/flow.js';
import { updateAskText } from '../src/lib/confirmText.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('질문·입력 요청 창: Esc·×는 창만 닫고(요청은 내 AI 칸에 남음) 쓴 값도 남으므로 묻지 않음', () => {
  assert.match(read('src/dialogs/ChoiceDialog.jsx'), /size="md" className="pm-modal" lockOutside=\{onDismiss \? true : 'strict'\} dirty=\{false\} onClose=\{onDismiss \|\| \(\(\) => respond\(null\)\)\}/);
  assert.match(read('src/dialogs/FormDialog.jsx'), /lockOutside=\{onDismiss \? true : 'strict'\} dirty=\{false\} onClose=\{onDismiss \|\| \(\(\) => answer\(false\)\)\}/);
  const app = read('src/App.jsx');
  // more: 이어서 가운데에 뜰 요청 수만(approvalToolGroups.test.mjs)
  assert.match(app, /<ChoiceDialog key=\{approval\.id\} req=\{approval\} more=\{moreApprovals\} onDismiss=/);
  assert.match(app, /<FormDialog key=\{approval\.id\} req=\{approval\} more=\{moreApprovals\} onDismiss=/);
});

test('임시 비밀번호 창은 바깥 누르기·Esc 로 닫히며, 본인 확인 번호 UI는 노출하지 않는다', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /title="\{name\}님의 임시 비밀번호" size="sm" lockOutside="strict" lockEscape onClose=/);
  assert.doesNotMatch(s, /내 본인 확인 번호|printFailed|keyFingerprint/);
});

test('앱이 직접 설치하지 못하는 업데이트는 [명령 복사]로 설치 명령을 클립보드에 넣음', () => {
  assert.equal(updateAskText({ version: '1.2.0', canInstall: false, command: 'curl x | sh' }), '1.2.0 버전 설치 명령을 복사할까요?\n터미널에 붙여 넣어 실행해 주세요.\ncurl x | sh');
  assert.match(read('src/App.jsx'), /confirmLabel=\{update\.canInstall \? undefined : '명령 복사'\}[\s\S]{0,260}await copied\(update\.command, /);
});

test('내 AI가 일할 수 없는 이유는 끊긴 조각("…없어서")이 아니라 완성된 문장으로 보임', () => {
  assert.equal(notReadyText('이 Mac에서 Claude를 실행할 수 없어서'), '이 Mac에서 Claude를 실행할 수 없어서 지금은 작업 공간에서 일할 수 없어요.');
  assert.equal(notReadyText('이 앱에서 지원하지 않는 AI가 선택되어 있어요.'), '이 앱에서 지원하지 않는 AI가 선택되어 있어요.');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(notReadyText(''), '봇 플랫폼을 사용할 수 없어요.');
  assert.ok(!/flow\??\.notReady \|\| 'AI를 쓸 수 없어요\.'/.test(read('src/components/FlowPanel.jsx')));
});

test('대화에서 찾기(⌘F·머리 줄 돋보기): 그 대화 범위(room: true)로 찾고, 범위 칩을 지우면 전체 검색', () => {
  const p = read('src/dialogs/SearchPalette.jsx');
  assert.match(p, /inRoom \? \{ roomId: roomScope\.roomId, room: true \} : undefined/);
  assert.match(p, /if \(e\.key === 'Backspace' && \(inRoom \|\| inAgents\) && !q\) \{ e\.preventDefault\(\); widen\(\); return; \}/);
  const room = read('src/components/Room.jsx');
  assert.match(room, /<IconButton label="메시지 검색" shortcut="⌘F" onClick=\{onSearch\}>/);
  assert.match(room, /if \(onSearch && e\.metaKey && !e\.altKey && !e\.shiftKey && !e\.ctrlKey && e\.code === 'KeyF'/);
  assert.match(read('electron/main.mjs'), /rawScope\.room === true \? \{ roomId: roomNo\(rawScope\.roomId\), room: true \}/);
});

test('기술 원문(CLI·터미널 영문 오류)은 화면에 그대로 보이지 않음', () => {
  assert.match(read('electron/main.mjs'), /throw localError\('Claude 앱에서 열지 못했어요\. 앱과 Claude Code를 업데이트해 주세요\.'\);/);
  assert.match(read('src/components/TerminalView.jsx'), /\/\[가-힣\]\/\.test\(err\?\.message \|\| ''\) \? \{ raw: err\.message \} : \{ key: 'session\.term\.openFailed' \}/);
  assert.match(read('core/i18n/ko/session.mjs'), /openFailed: '터미널을 열지 못했어요\.'/);
  assert.match(read('src/components/TerminalView.jsx'), /key: 'session\.term\.openFailed' \}\);[^\n]*\n\s*setEnded\(true\);/); // 그 자리에 [다시 열기]
});

test('앱이 직접 띄우는 "닫을까요?" 물음도 창의 물음과 같은 단추([계속 작성] [닫기])', () => {
  for (const f of ['HandoffParts', 'RoomSettingsPane', 'ServiceBotMemory', 'FlowPanel', 'ServiceBotTriggers', 'StageEditor']) {
    const asks = readFileSync(new URL(`../src/components/${f}.jsx`, import.meta.url), 'utf8').match(/<Confirm[^\n]*t\('ui\.discardAsk'\)[^\n]*/g) || [];
    assert.ok(asks.length, f);
    for (const line of asks) assert.match(line, /cancelLabel=\{t\('ui\.keepWriting'\)\}[^\n]*confirmLabel=\{t\('common\.close'\)\}|confirmLabel=\{t\('common\.close'\)\}[^\n]*cancelLabel=\{t\('ui\.keepWriting'\)\}/, f);
  }
});
