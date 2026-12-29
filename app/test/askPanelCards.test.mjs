import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_GUIDE } from '../core/appGuide.mjs';
import { koT } from '../core/i18n/index.mjs';
import { askNoticeFacts } from '../src/lib/askNotice.js';

const panel = readFileSync(new URL('../src/dialogs/AskPanel.jsx', import.meta.url), 'utf8');

test('답 창: 카드 세 종류의 단추와 결과 글', () => {
  // 화면 글은 사전 키로 옮겼어요(한국어 글은 main 과 같아요)
  for (const [k, ko] of [['ai.card.kind.B', '화면 열기'], ['ai.card.kind.C', '승인이 필요해요'], ['ai.card.kind.D', '바로 바꾸기'], ['ai.card.open', '열기'], ['ai.card.apply', '적용'], ['ai.card.undo', '되돌리기'], ['ai.card.approve', '승인'], ['ai.card.fix', '수정'], ['ai.card.drop', '버리기'], ['ai.card.done', '바꿨어요'], ['ai.card.undone', '되돌렸어요'], ['ai.card.undoChanged', '그사이 설정이 바뀌어 되돌리지 않았어요'], ['ai.card.dropped', '버렸어요']]) {
    assert.ok(panel.includes(k.startsWith('ai.card.kind.') ? 'ai.card.kind.' : `'${k}'`), k);
    assert.equal(koT(k), ko);
  }
});
test('답 창: 진행 줄은 받은 label, 이어 묻기는 앞 카드 8장과 known', () => {
  assert.match(panel, /ev\.state === 'progress'/);
  assert.match(panel, /<LoadingText text=\{tn\.label \|\| t\('ai\.ask\.reading'\)\} \/>/);
  assert.equal(koT('ai.ask.reading'), '대화를 읽고 있어요');
  assert.match(panel, /prior: \{ cards: priorCards\.slice\(-8\), known: lastKnown \}/);
});
test('답 창: 컨텍스트를 그대로 넘기고 처음 안내 확인은 보여 준 안내의 값으로 알려요', () => {
  assert.match(panel, /askStart\(\{ question: q, spaceId, turns: done, context, prior/);
  assert.match(panel, /onNoticed\(now\.noticeKey\)/, '보여 준 안내의 값을 그대로');
  assert.doesNotMatch(panel, /onNoticed\(agent\.id\)/);
});
test('처음 안내: 함께 보내지는 것과 카드는 내가 눌러야 실행된다는 것을 알려요', () => {
  assert.ok(panel.includes('askNoticeFacts(t, { agent, spaceId, assist: now.assist })'));
  const [[, sent], [, know]] = askNoticeFacts(koT, { agent: { name: 'Claude', maker: 'Anthropic', via: 'native' }, spaceId: 4, assist: true });
  assert.ok(sent.includes('필요할 때 채널·사람 목록, 내 설정, 서비스 봇 정보'));
  assert.ok(know.includes('설정은 답에 나온 카드에서 내가 단추를 눌러야 바뀌어요.'));
});
test('사용 안내: 찾기와 AI에게 묻기에 카드 설명', () => {
  const body = APP_GUIDE.find((g) => g.id === 'search-ask').body;
  assert.match(body, /카드를 보여 주고, \[열기\]·\[적용\]을 눌러야 실행돼요/);
  assert.ok(body.length <= 700, String(body.length));
});

test('답 창 카드: 되돌리기가 실패해도 적용 상태와 기록을 지키고, 누르는 중 두 번째 클릭은 무시', () => {
  assert.match(panel, /async function go\(back, fn\)/);
  assert.match(panel, /if \(pending\.current\) return;/);
  assert.match(panel, /catch \(e\) \{ setSt\(back\)/);
  assert.match(panel, /const undo = \(\) => go\('done', /);
  assert.match(panel, /const apply = \(\) => go\('idle', /);
});
