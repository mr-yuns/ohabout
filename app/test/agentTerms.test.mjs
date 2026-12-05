// 에이전트에게 보내는 글(지침·봇 호출 머리말·흐름 작업·넘기기·봇 읽기 블록 답)의 낱말: 방은 "채널", 1:1 은 "다이렉트 메시지".
// 에이전트가 이 글의 낱말을 그대로 따라 쓰므로(봇 답의 "이 채팅에서"·"방에 올릴"), 에이전트 글에 "채팅"·"채팅방"·"대화방"이 다시 들어오지 않게 봅니다.
// 코드가 글자로 비교하는 표지(채널 자료·작업 환경·사람 결정, 펜스 이름, ohabout-* 블록)와 코드 식별자는 한글 낱말 검사와 겹치지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as prompts from '../electron/prompts.mjs';
import { handoffPrompt } from '../electron/workspaceHandoff.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const OLD = /채팅|대화방/;
// 에이전트 글 파일 안의 화면 글(사람에게 보이는 것): 주간 정리 초안의 머리말. 화면 명칭은 디자인 작업이 바꿔요.
const SCREEN_LINES = [/판정과 열린 요청은 채팅 기록에서 가져왔어요/];
// 낱말 안내 자체는 쓰지 말 말을 이름으로 들어요.
const TERMS_LINE = /TERMS_RULE = /;

test('에이전트 글: 지침 파일·봇 읽기 블록·넘기기 글에 "채팅"·"채팅방"·"대화방"이 없음(화면 글과 낱말 안내 줄은 뺌)', () => {
  for (const f of ['electron/prompts.mjs', 'electron/botContext.mjs', 'electron/botTurn.mjs', 'electron/workspaceHandoff.mjs', 'electron/gameReferee.mjs']) {
    const bad = noComments(read(f)).split('\n').filter((l) => OLD.test(l) && !TERMS_LINE.test(l) && !SCREEN_LINES.some((re) => re.test(l)));
    assert.deepEqual(bad, [], f);
  }
  // 흐름 작업의 지침 글(DATA_NOTE 부터 끝까지, 그 앞은 화면 알림 글)과 봇 호출 머리말(botHeadOf)
  const flow = noComments(read('electron/flow.mjs'));
  assert.deepEqual(flow.slice(flow.indexOf('const DATA_NOTE')).split('\n').filter((l) => OLD.test(l)), [], 'flow.mjs');
  const orch = noComments(read('electron/orchestrator.mjs'));
  const head = orch.slice(orch.indexOf('function workspaceSection'), orch.indexOf('export class Orchestrator'));
  assert.ok(head.length > 500);
  assert.deepEqual(head.split('\n').filter((l) => OLD.test(l)), [], 'orchestrator.mjs botHeadOf');
});

test('에이전트 글: 낱말 안내(TERMS_RULE)는 새 명칭이고 모든 실행의 지침에 들어감(봇·질문 조사·할 일 제안·요약은 SYSTEM_RULES, 작업 공간·흐름 작업은 CHAT_SYSTEM_RULES·WORK_TURN_RULES)', () => {
  assert.match(prompts.TERMS_RULE, /‘채널’, 1:1 대화를 ‘다이렉트 메시지’/);
  assert.match(prompts.TERMS_RULE, /‘채팅’·‘채팅방’·‘대화방’·‘방’이라고 쓰지 않습니다/);
  assert.ok(prompts.SYSTEM_RULES.includes(prompts.TERMS_RULE));
  assert.ok(prompts.WORK_TURN_RULES.includes(prompts.TERMS_RULE));
  assert.ok(prompts.CHAT_SYSTEM_RULES.includes(prompts.TERMS_RULE.slice(2)));
  // 지침 묶음과 봇 규칙 상수에서 낱말 안내 줄을 빼면 옛 낱말이 없음
  const strip = (s) => s.split('\n').filter((l) => !l.includes('쓰지 않습니다(지금 대화가 다이렉트 메시지면')).join('\n');
  for (const [name, v] of Object.entries(prompts)) if (typeof v === 'string') assert.doesNotMatch(strip(v), OLD, name);
});

test('에이전트 글: 채널 정보는 "채널: 이름", 다이렉트 메시지는 "다이렉트 메시지(1:1 대화): 상대"', () => {
  const ch = prompts.roomInfo({ room: { title: '주문 개선', kind: 'chat' } }, {}, '나');
  assert.match(ch, /채널: 주문 개선/);
  const dm = prompts.roomInfo({ room: { title: 'x', kind: 'chat', dm: { name: '김동료' } } }, {}, '나');
  assert.match(dm, /다이렉트 메시지\(1:1 대화\): 김동료/);
  assert.doesNotMatch(dm, /채널: /);
});

test('에이전트 글: 넘긴 차례의 글은 채널에서 넘긴 요청이고 [채널에 공유]로 올린다고 안내', () => {
  const p = handoffPrompt({ title: '할인 함수', request: '더해 줘', requesterName: '동료' });
  assert.match(p, /채널의 봇이 업무로 판단해 정리한 요청/);
  assert.match(p, /\[채널에 공유\]/);
  assert.doesNotMatch(p, OLD);
});

test('에이전트 글: 그사이 있었던 일 머리·고른 글만 보낸 요청·참고 표시도 "채널", 내보내기는 새 글과 저장된 옛 글(방)을 모두 걷음', async () => {
  const { providerQuestion } = await import('../electron/exportChat.mjs');
  const { contextNote, withContextNote } = prompts;
  assert.equal(prompts.UPDATES_HEAD, '지난번 대화 이후 채널에서 있었던 일입니다(참고용 데이터):');
  assert.equal(prompts.QUOTES_ONLY_REQUEST, '(글 없이 채널에서 고른 글만 붙였습니다. 고른 글의 요점을 짧게 정리해 주세요.)');
  assert.equal(contextNote({ before: 3, replies: 1 }), '채널의 최근 글 3개·댓글 1개 참고');
  assert.equal(withContextNote('README.md, 방의 최근 글 2개 참고', contextNote({ before: 3 })), 'README.md, 채널의 최근 글 3개 참고', '예전 답의 옛 표시는 겹쳐 붙지 않음');
  const fenceOf = (tag, body) => `<${tag}>\n${body}\n</${tag}>`;
  for (const where of ['채널', '방']) {
    const head = `지난번 대화 이후 ${where}에서 있었던 일입니다(참고용 데이터):\n${fenceOf('room_message_0123456789ab', '- 새 글')}\n\n`;
    assert.equal(providerQuestion({ type: 'me', text: `${head}고쳐 줘` }, true).text, '고쳐 줘', where);
    const quotes = `\n\n담당자(나)가 ${where}의 대화에서 글 1개를 골라 붙였습니다(참고 자료). 요청이 가리키는 내용은 여기서 찾습니다.\n${fenceOf('room_message_0123456789ab', '[#3] 동료: 버튼이 안 눌려요')}`;
    const text = providerQuestion({ type: 'me', text: `(글 없이 ${where}에서 고른 글만 붙였습니다. 고른 글의 요점을 짧게 정리해 주세요.)${quotes}` }, true).text;
    assert.ok(!text.includes('고른 글만 붙였습니다') && !text.includes('골라 붙였습니다'), `${where}: ${text}`);
  }
  // 사용자가 직접 쓴 보통 글은 걷지 않음(같은 낱말이 들어 있어도)
  for (const text of ['지난번 대화 이후 채널에서 있었던 일입니다(참고용 데이터): 이걸 정리해 줘', '(글 없이 채널에서 고른 글만 붙였습니다. 고른 글의 요점을 짧게 정리해 주세요.)', '방에서 고른 글만 붙였어요']) {
    assert.equal(providerQuestion({ type: 'me', text }, true).text, text, text);
  }
});
