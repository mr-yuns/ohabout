// Codex 앱 전용 표시(예약 실행 봉투·지시 줄)를 걷어 내고 보일 글만 남기는지: 지난 기록·실시간 실행·폰으로 보내는 줄
// 견본 글은 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexReplyText, codexReplyShown, codexAutomationItem, codexAutomationRequest, codexCronRequest, codexHeartbeat, withoutDirectives } from '../electron/ai/codexMarkup.mjs';
import { claudeHistory, claudeShellText, codexHistory, codexRow } from '../electron/soloSessions.mjs';
import { liveFeed, finalParts, subFeed } from '../electron/ai/feed.mjs';
import { entryFlags } from '../src/lib/aiParts.js';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { t } from '../core/i18n/index.mjs';

const reply = (decision, message, before = '') => `${before}<heartbeat>\n  <automation_id>auto-1234</automation_id>\n  <decision>${decision}</decision>\n  <message>${message}</message>\n</heartbeat>`;
const request = (instructions) => `<heartbeat>\n  <automation_id>auto-1234</automation_id>\n  <current_time_iso>2026-01-03T09:00:00+09:00</current_time_iso>\n  <instructions>\n${instructions}\n  </instructions>\n</heartbeat>\n`;

test('예약 실행 답: 봉투만 있으면 message 만, NOTIFY·번호는 보이지 않아요', () => {
  const r = codexReplyText(reply('NOTIFY', '화분에 물을 줄 시간이에요.'), { heartbeat: true });
  assert.deepEqual(r, { text: '화분에 물을 줄 시간이에요.', quiet: false });
  // 예약 실행인지 모르는 차례(실시간 등)도 코드 블록 밖의 온전한 봉투면 같아요.
  assert.equal(codexReplyShown(reply('NOTIFY', '화분에 물을 줄 시간이에요.')), '화분에 물을 줄 시간이에요.');
  const shown = codexReplyShown(reply('NOTIFY', '<![CDATA[물 주기 알림]]>'), { heartbeat: true });
  assert.equal(shown, '물 주기 알림');
});

test('예약 실행 답: 봉투 밖 글이 있으면 그 글만', () => {
  const r = codexReplyText(reply('NOTIFY', '알림 문구', '오늘 할 일을 정리했어요.\n\n'), { heartbeat: true });
  assert.equal(r.text, '오늘 할 일을 정리했어요.');
  assert.deepEqual(codexHeartbeat(reply('NOTIFY', '알림 문구', '앞 글\n')), { decision: 'NOTIFY', visibleText: '앞 글', notificationMessage: '알림 문구' });
});

test('예약 실행 답: DONT_NOTIFY 로 보일 글이 없으면 "알릴 내용 없이 끝남" 한 줄', () => {
  assert.deepEqual(codexReplyText(reply('DONT_NOTIFY', ''), { heartbeat: true }), { text: '', quiet: true });
  assert.deepEqual(codexReplyText('DONT_NOTIFY', { heartbeat: true }), { text: '', quiet: true });
  assert.deepEqual(codexReplyText('<![CDATA[ DONT_NOTIFY ]]>', { heartbeat: true }), { text: '', quiet: true });
  assert.equal(codexReplyShown(reply('DONT_NOTIFY', ''), { heartbeat: true }), t('agents.codex.quietRun'));
  // DONT_NOTIFY 라도 message 가 있으면 그 글(Codex 앱과 같음)
  assert.equal(codexReplyShown(reply('DONT_NOTIFY', '조용히 끝남'), { heartbeat: true }), '조용히 끝남');
  // 예약 실행이 아닌 차례의 DONT_NOTIFY 한 낱말은 그대로
  assert.equal(codexReplyShown('DONT_NOTIFY'), 'DONT_NOTIFY');
});

test('봉투가 아닌 비슷한 글은 그대로: decision 없음, 코드 블록 속 예시, 문장 중간', () => {
  const noDecision = '<heartbeat>\n  <message>안녕</message>\n</heartbeat>';
  assert.equal(codexReplyShown(noDecision), noDecision);
  const sample = '예약 실행의 답은 이렇게 생겼어요.\n\n```xml\n' + reply('NOTIFY', '예시') + '\n```';
  assert.equal(codexReplyShown(sample), sample);
  const inline = '답 끝에 <heartbeat><decision>NOTIFY</decision></heartbeat> 같은 봉투를 붙여요.';
  assert.equal(codexReplyShown(inline), inline);
  assert.equal(codexReplyShown('일반 답이에요.'), '일반 답이에요.');
});

test('사용자 쪽 예약 실행 요청: 지시만 꺼내고, 봉투가 글 전체가 아니면 null', () => {
  assert.deepEqual(codexAutomationRequest(request('매일 아침 날씨를 알려 줘.')), { automationId: 'auto-1234', currentTimeIso: '2026-01-03T09:00:00+09:00', instructions: '매일 아침 날씨를 알려 줘.' });
  assert.equal(codexAutomationRequest(`앞 글 ${request('x')}`), null);
  assert.equal(codexAutomationRequest('<heartbeat><automation_id>a</automation_id></heartbeat>'), null);
});

test('지시 줄: browser-complete 와 알려진 이름은 숨기고, 모르는 이름·코드 블록·문장 중간은 그대로', () => {
  assert.equal(withoutDirectives('::browser-complete{title="주문 내역 확인"}'), '');
  assert.equal(withoutDirectives('::browser-complete{title="a } b"}\n\n결과를 정리했어요.'), '결과를 정리했어요.');
  assert.equal(withoutDirectives('바꿨어요.\n\n::git-stage{cwd="/w"} ::git-commit{cwd="/w"}\n\n끝.'), '바꿨어요.\n\n끝.');
  const unknown = '::my-widget{size="2"}\n본문';
  assert.equal(withoutDirectives(unknown), unknown);
  const code = '예시:\n\n```\n::browser-complete{title="x"}\n```';
  assert.equal(withoutDirectives(code), code);
  const middle = '설정에서 a::browser-complete{title="x"} 를 찾아요.';
  assert.equal(withoutDirectives(middle), middle);
  const tail = '::browser-complete{title="x"} 뒤에 글이 붙은 줄';
  assert.equal(withoutDirectives(tail), tail);
  const indented = '    ::browser-complete{title="x"}';
  assert.equal(withoutDirectives(indented), indented);
  assert.equal(withoutDirectives('C++ 의 std::vector{1, 2} 처럼'), 'C++ 의 std::vector{1, 2} 처럼');
  // 받는 중인 마지막 줄은 알려진 이름의 앞부분이면 잠깐 숨겨요(다 받으면 원래대로 판단).
  assert.equal(withoutDirectives('앞 글\n::brow', { streaming: true }), '앞 글');
  assert.equal(withoutDirectives('앞 글\n::browser-complete{title="반', { streaming: true }), '앞 글');
  assert.equal(withoutDirectives('앞 글\n::my-w', { streaming: true }), '앞 글\n::my-w');
  assert.equal(withoutDirectives('앞 글\n::brow'), '앞 글\n::brow');
});

test('지난 기록: 예약 실행 차례는 지시만 내 말로, 답은 보일 글만(browser-complete 중간 답은 숨김)', () => {
  const turns = [{ id: 'T1', status: 'completed', startedAt: 1767398400, completedAt: 1767398460, items: [
    { type: 'functionCallOutput', id: 'f1', name: 'automation_run', namespace: 'agent', output: request('주간 보고 초안을 확인해 줘.') },
    { type: 'agentMessage', id: 'a1', phase: 'commentary', text: '보고 초안을 열어 볼게요.' },
    { type: 'commandExecution', id: 'c1', command: 'ls', status: 'completed', exitCode: 0, aggregatedOutput: 'a.md' },
    { type: 'agentMessage', id: 'a2', phase: 'commentary', text: '::browser-complete{title="초안 확인"}' },
    { type: 'agentMessage', id: 'a3', phase: 'final_answer', text: reply('NOTIFY', '초안에 빠진 항목이 두 개 있어요.') },
  ] }];
  const out = codexHistory(turns);
  assert.deepEqual(out.map((e) => e.type), ['me', 'ai']);
  assert.equal(out[0].text, '주간 보고 초안을 확인해 줘.');
  assert.equal(out[0].scheduled, true);
  assert.equal(out[1].text, '초안에 빠진 항목이 두 개 있어요.');
  const all = JSON.stringify(out);
  assert.doesNotMatch(all, /heartbeat|NOTIFY|auto-1234|browser-complete|current_time_iso/);
  assert.match(all, /보고 초안을 열어 볼게요/);

  // 예전 모양: 요청이 내 말(userMessage)로 온 차례, 알릴 내용 없이 끝남
  const quiet = codexHistory([{ id: 'T2', status: 'completed', startedAt: 1767398400, items: [
    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: request('메일함을 확인해 줘.') }] },
    { type: 'agentMessage', id: 'a1', phase: 'final_answer', text: 'DONT_NOTIFY' },
  ] }]);
  assert.equal(quiet[0].text, '메일함을 확인해 줘.');
  assert.equal(quiet[0].scheduled, true);
  assert.equal(quiet[1].text, t('agents.codex.quietRun'));

  // 보통 차례의 내 말은 그대로(scheduled 없음)
  const plain = codexHistory([{ id: 'T3', status: 'completed', items: [{ type: 'userMessage', id: 'u2', content: [{ type: 'text', text: '<heartbeat> 태그가 뭐예요?' }] }] }]);
  assert.equal(plain[0].text, '<heartbeat> 태그가 뭐예요?');
  assert.equal(plain[0].scheduled, undefined);
});

test('실시간: 받는 중에도 지시 줄이 비치지 않고, 끝난 글이 기록과 같아요', () => {
  const feed = liveFeed(null);
  showCodexEvent(feed, 'item/started', { item: { type: 'agentMessage', id: 'm1', phase: 'commentary', text: '' } });
  for (const d of ['::brow', 'ser-complete{title=', '"정리"}']) {
    showCodexEvent(feed, 'item/agentMessage/delta', { itemId: 'm1', delta: d });
    assert.equal(feed.parts().filter((p) => p.kind === 'text' && p.text.includes('::')).length, 0);
  }
  showCodexEvent(feed, 'item/completed', { item: { type: 'agentMessage', id: 'm1', phase: 'commentary', text: '::browser-complete{title="정리"}' } });
  showCodexEvent(feed, 'item/started', { item: { type: 'agentMessage', id: 'm2', phase: 'final_answer', text: '' } });
  for (const d of ['다 고쳤어요.\n\n', '::git-co', 'mmit{cwd="/w"}']) showCodexEvent(feed, 'item/agentMessage/delta', { itemId: 'm2', delta: d });
  showCodexEvent(feed, 'item/completed', { item: { type: 'agentMessage', id: 'm2', phase: 'final_answer', text: '다 고쳤어요.\n\n::git-commit{cwd="/w"}' } });
  const texts = feed.parts().filter((p) => p.kind === 'text').map((p) => p.text);
  assert.deepEqual(texts, ['다 고쳤어요.']);
  // 답 글과 조각이 같아 두 번 보이지 않아요(finalParts 가 답 조각을 뺌).
  assert.deepEqual(finalParts(feed.parts(), codexReplyShown('다 고쳤어요.\n\n::git-commit{cwd="/w"}')).filter((p) => p.kind === 'text'), []);
});

test('폰으로 보내는 내 말 줄에 예약 실행 표시가 따라가요', () => {
  assert.equal(slimEntry({ id: 'h-1', type: 'me', text: '지시', scheduled: true }).scheduled, true);
  assert.equal(slimEntry({ id: 'h-2', type: 'me', text: '보통 말' }).scheduled, undefined);
});

// ---------- 검토 뒤 보강(2026-12): 빈 조각, 코드 블록, 봉투 판단, 자동화 종류, 건너뛴 완료, quiet 표시, 보조 에이전트, Claude Code ! 명령

test('받는 중에 표시만 있다 걷힌 메시지는 빈 조각으로 남아도 답으로 잡히지 않아 답이 두 번 보이지 않아요', () => {
  const feed = liveFeed(null);
  const ev = (m, p) => showCodexEvent(feed, m, p);
  ev('item/started', { item: { type: 'agentMessage', id: 'm1', phase: 'commentary', text: '' } });
  ev('item/agentMessage/delta', { itemId: 'm1', delta: '창을 열게요.' });
  ev('item/completed', { item: { type: 'agentMessage', id: 'm1', phase: 'commentary', text: '창을 열게요.' } });
  ev('item/started', { item: { type: 'agentMessage', id: 'm2', phase: 'final_answer', text: '' } });
  ev('item/agentMessage/delta', { itemId: 'm2', delta: ':' });
  ev('item/agentMessage/delta', { itemId: 'm2', delta: ':browser-complete{title="x"}' });
  ev('item/completed', { item: { type: 'agentMessage', id: 'm2', phase: 'final_answer', text: '::browser-complete{title="x"}' } });
  const answer = codexReplyShown('::browser-complete{title="x"}') || '창을 열게요.';
  assert.deepEqual(finalParts(feed.parts(), answer).filter((p) => p.kind === 'text'), []);
});

test('지시 줄을 빼도 코드 블록 안의 빈 줄은 그대로, 목록 안에 들여 쓴 코드 블록도 코드로 봐요', () => {
  const code = '```py\ndef a():\n    pass\n\n\ndef b():\n    pass\n```';
  assert.equal(withoutDirectives(`코드:\n\n${code}\n\n::git-commit{cwd="/w"}`), `코드:\n\n${code}`);
  const listed = '- 예시:\n    ```\n::git-push{}\n    ```';
  assert.equal(withoutDirectives(listed), listed);
  assert.equal(withoutDirectives('A\r\n::git-commit{}\r\nB'), 'A\r\nB');
});

test('예약 실행이 아닌 차례: 답 전체가 봉투 하나일 때만 읽고, 설명 글 속 예시 봉투는 그대로 둬요', () => {
  const doc = '형식은 이래요:\n\n<heartbeat>\n  <decision>NOTIFY</decision>\n  <message>예시</message>\n</heartbeat>\n\n이렇게 써요.';
  assert.equal(codexReplyShown(doc), doc);
  assert.deepEqual(codexReplyText('<heartbeat>\n  <decision>DONT_NOTIFY</decision>\n</heartbeat>', { automation: 'cron' }), { text: '', quiet: true });
  // 예약 실행 차례는 Codex 앱과 같이 봉투 밖 글을 보여요.
  assert.match(codexReplyShown(doc, { heartbeat: true }), /^형식은 이래요:\s+이렇게 써요\.$/);
});

test('사람이 붙여 넣은 요청 봉투(clientId 있음, 번호 없음)는 예약 실행으로 보지 않아요', () => {
  const pasted = (extra) => codexHistory([{ id: 'T', status: 'completed', items: [{ type: 'userMessage', id: 'u', ...extra, content: [{ type: 'text', text: request('이 형식이 맞아?') }] }] }]);
  assert.equal(pasted({ clientId: 'c-1' })[0].scheduled, undefined);
  assert.match(pasted({ clientId: 'c-1' })[0].text, /<heartbeat>/);
  const noId = '<heartbeat>\n<current_time_iso>now</current_time_iso>\n<instructions>번호 없음</instructions>\n</heartbeat>';
  assert.equal(codexHistory([{ id: 'T', items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: noId }] }] }])[0].scheduled, undefined);
  assert.equal(pasted({ clientId: null })[0].scheduled, true);
});

test('정해진 시각 자동화(cron) 요청: 지시만 내 말로, "정해진 시각에 보냄" 표시', () => {
  const head = 'Automation: 아침 정리\nAutomation ID: auto-77\nAutomation memory: /tmp/mem.md\nLast run: never\n\n어제 바뀐 파일을 정리해 줘.';
  assert.deepEqual(codexCronRequest(head), { automationId: 'auto-77', title: '아침 정리', instructions: '어제 바뀐 파일을 정리해 줘.' });
  assert.equal(codexCronRequest('Automation: 이건 그냥 글이에요'), null);
  const msg = '<codex_automation_message><automation_id>auto-77</automation_id><title>아침 정리</title><body>메모를 &lt;정리&gt;해 줘.</body></codex_automation_message>';
  assert.equal(codexAutomationItem({ type: 'userMessage', content: [{ type: 'text', text: msg }] }).instructions, '메모를 <정리>해 줘.');
  assert.equal(codexAutomationItem({ type: 'userMessage', content: [{ type: 'text', text: head }] }), null); // 사람이 쓴 "Automation:" 글은 그대로
  assert.equal(codexAutomationItem({ type: 'functionCallOutput', namespace: 'codex_app', name: 'automation_update', output: head }, { opensTurn: true }).kind, 'cron');
  // 차례 중간의 도구 결과는 요청이 아님(보통 차례에서 자동화를 만든 결과 등)
  assert.equal(codexAutomationItem({ type: 'functionCallOutput', namespace: 'codex_app', name: 'automation_update', output: head }), null);
  const out = codexHistory([{ id: 'T', status: 'completed', items: [
    { type: 'functionCallOutput', id: 'f', namespace: 'agent', name: 'automation_run', output: [{ type: 'input_text', text: head }] },
    { type: 'agentMessage', id: 'a', phase: 'final_answer', text: '정리했어요.\n\n::inbox-item{title="정리"}' },
  ] }]);
  assert.deepEqual(out.map((e) => [e.type, e.text, e.scheduled]), [['me', '어제 바뀐 파일을 정리해 줘.', true], ['ai', '정리했어요.', undefined]]);
  assert.equal(codexRow({ id: 'th-1', preview: request('화분 물 주기 알림') }).name, '화분 물 주기 알림');
});

test('Codex 앱이 그리지 않는 답: ::SKIP_COMPLETION::·skip_notification, final_answer 의 CDATA 감싸기', () => {
  assert.deepEqual(codexReplyText('::SKIP_COMPLETION::'), { text: '', quiet: false });
  assert.deepEqual(codexReplyText('skip_notification', { automation: 'cron' }), { text: '', quiet: true });
  assert.deepEqual(codexReplyText('```json\n{"type":"skip_notification"}\n```', { automation: 'heartbeat', phase: 'final_answer' }), { text: '', quiet: true });
  assert.deepEqual(codexReplyText('"skip_notification"', { automation: 'cron' }), { text: '', quiet: true });
  // 자동화가 아닌 차례에서는 감싼 것을 풀지 않고, reason 이 있으면 그대로
  assert.equal(codexReplyShown('`skip_notification`'), '`skip_notification`');
  const why = '{"type":"skip_notification","reason":"이미 알림"}';
  assert.equal(codexReplyShown(why, { automation: 'cron' }), why);
  assert.equal(codexReplyShown('<![CDATA[ 다 끝났어요. ]]>', { phase: 'final_answer' }), '다 끝났어요.');
  assert.equal(codexReplyShown('<![CDATA[ 다 끝났어요. ]]>', { phase: 'commentary' }), '<![CDATA[ 다 끝났어요. ]]>');
  assert.equal(codexReplyText('<![CDATA[ 받는 중', { phase: 'final_answer', streaming: true }).text, '받는 중');
  // 받는 중인 "::SKIP_COMP" 와 예약 실행 답의 열린 ```xml 은 잠깐 숨겨요
  assert.equal(codexReplyText('::SKIP_COMP', { streaming: true }).text, '');
  assert.equal(codexReplyText('정리했어요.\n```xm', { heartbeat: true, streaming: true }).text, '정리했어요.');
  assert.equal(codexReplyText('정리했어요.\n```xml\n<heart', { heartbeat: true, streaming: true }).text, '정리했어요.');
});

test('알릴 내용 없이 끝난 자동화: 기록 줄에 quiet 표시가 붙어 폰에도 가고, Mac 언어 글은 옛 폰을 위해 남아요', () => {
  const out = codexHistory([{ id: 'T', status: 'completed', items: [
    { type: 'userMessage', id: 'u', content: [{ type: 'text', text: request('메일함 확인') }] },
    { type: 'agentMessage', id: 'a', phase: 'final_answer', text: reply('DONT_NOTIFY', '') },
  ] }]);
  assert.equal(out[1].quiet, true);
  assert.equal(out[1].text, t('agents.codex.quietRun'));
  const slim = slimEntry(out[1]);
  assert.equal(slim.quiet, true);
  assert.equal(slim.text, t('agents.codex.quietRun'));
  assert.equal(slimEntry({ id: 'x', type: 'ai', text: '보통 답' }).quiet, undefined);
});

test('예약 실행 요청·셸 줄은 고쳐 보내기·다시 하기의 대상(lastMe)이 아니에요', () => {
  const rows = [
    { id: '1', type: 'me', text: '내가 쓴 말' }, { id: '2', type: 'ai', text: '답' },
    { id: '3', type: 'me', text: '예약 지시', scheduled: true }, { id: '4', type: 'ai', text: '답2' },
    { id: '5', type: 'shell', command: 'ls', output: 'a' },
  ];
  assert.equal(entryFlags(rows).lastMe, 0);
});

test('보조 에이전트의 글도 받는 중부터 지시 줄이 걷혀 기록과 같아요', () => {
  const feed = liveFeed(null);
  const ev = (m, p) => showCodexEvent(subFeed(feed, 'agent-1'), m, p); // codex.mjs 처럼 이벤트마다 새로 만듦
  ev('item/started', { item: { type: 'agentMessage', id: 's1', phase: 'final_answer', text: '' } });
  for (const d of ['찾았어요.\n', ':', ':git-st', 'age{cwd="/w"}']) {
    ev('item/agentMessage/delta', { itemId: 's1', delta: d });
    assert.doesNotMatch(JSON.stringify(feed.parts()), /::git/);
  }
  ev('item/completed', { item: { type: 'agentMessage', id: 's1', phase: 'final_answer', text: '찾았어요.\n::git-stage{cwd="/w"}' } });
  const sub = feed.parts().filter((p) => p.kind === 'text' && p.parent === 'agent-1');
  assert.deepEqual(sub.map((p) => p.text), ['찾았어요.']);
});

test('Claude Code ! 명령 기록: 태그가 메시지 전체일 때만 셸 줄로, 따로 온 출력은 앞 명령에 붙여요', () => {
  assert.deepEqual(claudeShellText('<bash-input>ls -la</bash-input>'), { command: 'ls -la' });
  assert.deepEqual(claudeShellText('<bash-input>x</bash-input><bash-stdout>o\n</bash-stdout><bash-stderr>e</bash-stderr>'), { command: 'x', output: 'o\ne' });
  assert.equal(claudeShellText('설명: <bash-input>ls</bash-input> 처럼 남아요'), null);
  assert.equal(claudeShellText('보통 말'), null);
  const at = '2026-01-03T00:00:00Z';
  const out = claudeHistory([
    { type: 'user', uuid: 'u1', timestamp: at, message: { role: 'user', content: '<bash-input>git status</bash-input>' } },
    { type: 'user', uuid: 'u2', timestamp: at, message: { role: 'user', content: '<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>' } },
    { type: 'user', uuid: 'u3', timestamp: at, message: { role: 'user', content: '<bash-input>pwd</bash-input><bash-stdout>/w</bash-stdout><bash-stderr></bash-stderr>' } },
    { type: 'user', uuid: 'u4', timestamp: at, message: { role: 'user', content: '<bash-input> 태그 이야기를 해 볼게요' } },
  ]);
  assert.deepEqual(out.map((e) => [e.type, e.command, e.output]), [['shell', 'git status', 'clean'], ['shell', 'pwd', '/w'], ['me', undefined, undefined]]);
  assert.equal(entryFlags(out).lastMe, 2);
});

test('차례 중간에 자동화를 만든 도구 결과("Automation: …")는 예약 실행 요청이 아니라 도구 줄 그대로예요', () => {
  const head = 'Automation: 매일 보고\nAutomation ID: auto-9\n\n매일 9시에 보고해 줘.';
  const out = codexHistory([{ id: 'T', status: 'completed', items: [
    { type: 'userMessage', id: 'u', content: [{ type: 'text', text: '매일 보고하는 자동화를 만들어 줘.' }] },
    { type: 'functionCallOutput', id: 'f', namespace: 'codex_app', name: 'automation_update', output: head },
    { type: 'agentMessage', id: 'a', phase: 'final_answer', text: '만들었어요.' },
  ] }]);
  assert.deepEqual(out.filter((e) => e.type === 'me').map((e) => [e.text, e.scheduled]), [['매일 보고하는 자동화를 만들어 줘.', undefined]]);
  assert.equal(out.at(-1).text, '만들었어요.');
});

test('코드 블록은 CommonMark 처럼 닫혀요: 안에 4칸 들여 쓴 ``` 예시나 다른 문자의 펜스로는 닫히지 않아요', () => {
  const md = '```md\n- 목록\n    ```\n::git-push{}\n    ```\n```';
  assert.equal(withoutDirectives(md), md);
  const tilde = '~~~\n```\n::git-push{}\n~~~';
  assert.equal(withoutDirectives(tilde), tilde);
  const short = '````\n```\n::git-push{}\n````\n::git-push{}';
  assert.equal(withoutDirectives(short), '````\n```\n::git-push{}\n````');
  assert.equal(withoutDirectives('```\ncode\n   ```\n::git-push{}'), '```\ncode\n   ```');
});

test('Claude Code ! 출력만 온 메시지(앞 명령 없음)는 명령 없는 셸 줄로 남아요', () => {
  const out = claudeHistory([{ type: 'user', uuid: 'u1', timestamp: '2026-01-03T00:00:00Z', message: { role: 'user', content: '<bash-stdout>hello</bash-stdout><bash-stderr></bash-stderr>' } }]);
  assert.deepEqual(out.map((e) => [e.type, e.command, e.output]), [['shell', '', 'hello']]);
  assert.equal(slimEntry(out[0]).command, '');
});
