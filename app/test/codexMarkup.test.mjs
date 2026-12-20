// Codex 앱 전용 표시(예약 실행 봉투·지시 줄)를 걷어 내고 보일 글만 남기는지: 지난 기록·실시간 실행·폰으로 보내는 줄
// 견본 글은 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexReplyText, codexReplyShown, codexAutomationRequest, codexHeartbeat, withoutDirectives } from '../electron/ai/codexMarkup.mjs';
import { codexHistory } from '../electron/soloSessions.mjs';
import { liveFeed, finalParts } from '../electron/ai/feed.mjs';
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
