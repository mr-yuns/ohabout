// 판정 뒤 답글 수정 표시(서버 answerEdited)와 공유한 작업 공간 답의 플랫폼 표시(meta.botPlatform): Mac·폰 화면이 같은 값·같은 사전 키로 그리는지(소스 확인)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ko from '../core/i18n/ko/chat.mjs';
import en from '../core/i18n/en/chat.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('판정 뒤 답글 수정: 사전 ko·en 같은 키', () => {
  for (const key of ['answerEditedAfter', 'viewCurrentReply', 'replyGone']) {
    assert.equal(typeof ko.msg[key], 'string', key);
    assert.equal(typeof en.msg[key], 'string', key);
  }
});

test('판정 뒤 답글 수정: 카드(Mac·폰)는 서버 answerEdited 가 있을 때만, 닫힌 판정에는 없이, 지금 답글로 가는 길과 함께', () => {
  const mac = read('app/src/components/Message.jsx');
  assert.match(mac, /\{d\?\.answerEdited && !closed && \(/);
  assert.match(mac, /window\.room\.api\('GET', `\/api\/rooms\/\$\{m\.roomId\}\/messages\/\$\{m\.meta\.draftId\}`\)[\s\S]{0,200}ctx\.onOpenSource\(message\.id, message\.threadId\)/);
  const phone = read('mobile/src/ui/Message.jsx');
  assert.match(phone, /m\.kind === 'decision_request' && m\.decision\?\.answerEdited && !\['superseded', 'closed'\]\.includes\(m\.decision\.outcome\)/);
  assert.match(phone, /onJump\(message\.id, message\)/);
  for (const s of [mac, phone]) assert.match(s, /t\('chat\.msg\.answerEditedAfter'\)/);
});

test('판정 뒤 답글 수정: 판정 기록 줄(Mac 채널 정보, Mac·폰 단계 넘김 요약)에도 같은 표시', () => {
  assert.match(read('app/src/components/InfoPanel.jsx'), /\{d\.answerEdited && ` · \$\{t\('chat\.msg\.answerEditedAfter'\)\}`\}/);
  assert.match(read('app/src/components/StageAssignment.jsx'), /\{d\.answerEdited && ` · \$\{t\('chat\.msg\.answerEditedAfter'\)\}`\}/);
  assert.match(read('mobile/src/ui/StageAssignment.jsx'), /d\.answerEdited && t\('chat\.msg\.answerEditedAfter'\)/);
});

test('공유한 답의 플랫폼: Mac·폰 모두 서버가 남긴 meta.botPlatform 을 먼저 그리고, 없으면 칩 없음(옛 글)', () => {
  const chip = /m\.meta\?\.botPlatform && m\.meta\.botPlatform !== 'none' && <span className="msg-role msg-platform"><PlatformIcon id=\{m\.meta\.botPlatform\} label=\{aiLabelOf\(m\.meta\.botPlatform\) \|\| m\.meta\.botPlatform\}/;
  assert.match(read('app/src/components/Message.jsx'), chip);
  assert.match(read('mobile/src/ui/Message.jsx'), /m\.authorIsAi && m\.meta\?\.botPlatform && m\.meta\.botPlatform !== 'none' \? <span className="msg-role msg-platform"><PlatformIcon id=\{m\.meta\.botPlatform\}/);
  // 앱이 잠가 올릴 때 meta.botPlatform 을 버리지 않음(허용 목록)
  assert.match(read('app/core/content.mjs'), /const MESSAGE_META_FIELDS = \[[^\]]*'botPlatform'\]/);
});

test('공유한 답의 플랫폼: 공유 상자가 그 답 줄의 플랫폼(rewind.ai)을 넘기고, 메인은 짧은 문자열만 실행부로 넘긴다(실행부가 아는 플랫폼인지 봄)', () => {
  assert.match(read('app/src/components/AiChat.jsx'), /onSubmit=\{e\.rewind\?\.ai \? \(text, opts\) => channel\.onShare\(text, \{ \.\.\.opts, platform: e\.rewind\.ai \}\) : channel\.onShare\}/);
  assert.match(read('app/electron/main.mjs'), /typeof opts\?\.platform === 'string' && opts\.platform\.length <= 40 \? \{ platform: opts\.platform \} : \{\}/);
  const orch = read('app/electron/orchestrator.mjs');
  // 답 줄의 rewind.ai 는 그 답을 실제로 만든 실행의 플랫폼(me.ai)이에요
  assert.match(orch, /rewind: \{ ai: me\.ai, sid: normSessionId/);
  assert.match(orch, /const agent = byBot && !relay\.relay \? \(isChatPlatform\(platform\) \? platform : this\.agentAi\(roomId\)\) : null;/);
});
