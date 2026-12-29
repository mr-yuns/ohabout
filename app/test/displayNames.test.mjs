// 지운 계정의 한국어 자리표시 이름을 보는 사람의 언어로 그린다(Mac·폰이 같이 쓰는 도우미).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { shownName, shownRoom, shownRooms } from '../core/displayNames.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { decisionsMarkdown } from '../src/lib/exportDecisions.js';
import { ticketFacts, ticketDraft, ticketPrompt } from '../src/lib/ticket.js';
import { authorLabelOf } from '../core/botName.mjs';

const en = createI18n('en').t;
const ko = createI18n('ko').t;

test('지운 계정은 언어대로, 옛 서버가 상대를 못 찾은 1:1 대화에 보내던 값은 삭제했다고 하지 않고, 다른 이름은 그대로', () => {
  assert.equal(shownName('삭제된 계정', en), 'Deleted account');
  assert.equal(shownName('삭제된 계정', ko), '삭제된 계정');
  assert.equal(shownName('(알 수 없음)', en), 'Unknown');
  assert.equal(shownName('(알 수 없음)', ko), '알 수 없음');
  assert.equal(shownName('Mina', en), 'Mina');
});

test('1:1 방 제목은 상대 이름에서 그리고, 채널은 건드리지 않는다', () => {
  const dm = { id: 1, kind: 'dm', title: '삭제된 계정', dm: { userId: 3, name: '삭제된 계정' } };
  assert.equal(shownRoom(dm, en).title, 'Deleted account');
  assert.equal(shownRoom(dm, en).dm.name, 'Deleted account');
  assert.equal(shownRoom(dm, ko), dm);
  const ch = { id: 2, kind: 'channel', title: '삭제된 계정' };
  assert.equal(shownRooms([ch], en)[0], ch);
});

test('글쓴이 이름도 같은 규칙', () => {
  assert.equal(authorLabelOf({ authorName: '삭제된 계정' }, null, en), 'Deleted account');
  assert.equal(authorLabelOf({ authorName: '삭제된 계정' }, null, ko), '삭제된 계정');
});

test('판정자·만든 사람·담당자 자리는 shownName 을 거친다(소스 확인)', async () => {
  const { readFileSync } = await import('node:fs');
  const at = (p, re) => assert.match(readFileSync(new URL(p, import.meta.url), 'utf8'), re, p);
  at('../src/dialogs/SpaceDialogs.jsx', /shownName\(r\.createdByName, t\)/);
  at('../src/components/Message.jsx', /shownName\(d\.decidedByName, t\)/);
  at('../src/components/InfoPanel.jsx', /shownName\(d\.decidedByName, t\)/);
  at('../src/components/FlowPanel.jsx', /shownName\(task\.ownerName, t\) \}\)\}><Avatar [^>]*\/><span className="sr-only">\{shownName\(task\.ownerName, t\)\}<\/span>/); // 얼굴은 다른 사람 것만
});

test('저장하는 판정 내보내기와 사람이 읽는 티켓 초안은 보는 사람의 언어, AI 입력은 저장된 이름 그대로', () => {
  const data = { room: { title: 'R' }, exportedAt: '2026-11-19T05:00:00Z', decisions: [{ requestId: 1, title: 'T', decisionKind: 'tech', outcome: 'approve', decidedByName: '삭제된 계정', createdAt: '2026-11-19T05:00:00Z' }] };
  const request = { id: 5, meta: { title: 'T', decisionKind: 'tech' }, decision: { outcome: 'approve', note: '', decidedByName: '삭제된 계정' } };
  const facts = () => ticketFacts({ roomTitle: 'R', request, question: { authorName: 'Q', body: 'q?' }, answer: null });
  try {
    setLocale('en');
    assert.ok(decisionsMarkdown(data).includes('Deleted account'));
    assert.ok(!decisionsMarkdown(data).includes('삭제된 계정'));
    assert.ok(ticketDraft(facts()).includes('Deleted account'));
    assert.ok(ticketPrompt(facts()).includes('삭제된 계정'));
    setLocale('ko');
    assert.ok(decisionsMarkdown(data).includes('삭제된 계정'));
    assert.ok(ticketDraft(facts()).includes('삭제된 계정'));
  } finally { setLocale('ko'); }
});
