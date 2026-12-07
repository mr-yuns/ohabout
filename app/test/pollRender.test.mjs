import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('투표 카드에 마감 시각을 표시하고, 이미 지난 투표는 읽기 전용으로 그립니다', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { PollCard } = await server.ssrLoadModule('/src/components/Poll.jsx');
    const m = { id: 10, roomId: 7, authorId: 1, poll: { votes: [] } };
    const ctx = { user: { id: 1 }, canPost: true };
    const render = (closesAt) => renderToStaticMarkup(React.createElement(PollCard, { m, ctx, poll: { question: '점심 메뉴', options: ['국밥', '피자'], closesAt } }));
    const future = new Date(Date.now() + 3600000).toISOString();
    const open = render(future);
    assert.ok(open.includes(`dateTime="${future}"`));
    assert.match(open, /마감하기/);
    assert.doesNotMatch(open, /class="poll-option[^>]*disabled/);
    const closed = render(new Date(Date.now() - 1).toISOString());
    assert.match(closed, /poll-card closed/);
    assert.match(closed, /class="poll-option[^>]*disabled/);
    assert.doesNotMatch(closed, /마감하기/);
    assert.match(closed, /아직 참여한 사람이 없어요/);
  } finally { await server.close(); }
});

test('AI 제안 미리보기는 실제 투표·사다리 카드 모양을 누를 수 없게 그리고 [올리기]·[고치기]를 둡니다', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: ActivityPreview, previewLadder } = await server.ssrLoadModule('/src/components/ActivityPreview.jsx');
    const render = (props) => renderToStaticMarkup(React.createElement(ActivityPreview, { sourceId: 5, revision: 1, roomId: 7, ...props }));
    const poll = render({ proposal: { kind: 'poll', draft: { question: '점심 메뉴', options: ['국밥', '피자'] } }, post: async () => {} });
    assert.match(poll, /class="activity-proposal"/);
    assert.match(poll, /미리보기/);
    assert.match(poll, /class="poll-card preview"/);
    assert.equal((poll.match(/class="poll-option[^"]*"[^>]*disabled/g) || []).length, 2);
    assert.match(poll, /올리면 구성원이 투표할 수 있어요/);
    assert.doesNotMatch(poll, /마감하기|명 참여/);
    assert.match(poll, /btn primary sm[^>]*>올리기</);
    assert.match(poll, />수정</);

    const ladder = render({ proposal: { kind: 'ladder', draft: { title: '커피쓰기', players: ['가', '나', '다'], results: ['커피쓰기', '통과', '통과'] } }, post: async () => {}, inThread: true });
    assert.match(ladder, /class="ladder-card preview"/);
    assert.match(ladder, /ladder-svg covered/);
    assert.equal((ladder.match(/class="ladder-player"[^>]*disabled/g) || []).length, 3);
    assert.match(ladder, /올리면 이름을 눌러 사다리를 탈 수 있어요/);
    assert.doesNotMatch(ladder, /모두 보기/);
    assert.match(ladder, /채널 본문에 올라가요/);

    // 올릴 수 없는 사람에게는 카드만 보이고 단추는 없습니다.
    const readOnly = render({ proposal: { kind: 'poll', draft: { question: '점심 메뉴', options: ['국밥', '피자'] } }, post: null });
    assert.doesNotMatch(readOnly, /올리기|고치기/);

    // 미리보기 사다리는 결과만 섞고(같은 결과 묶음), 가로줄은 올릴 때 새로 만듭니다.
    const sample = previewLadder({ title: '', players: ['가', '나', '다'], results: ['커피쓰기', '통과', '통과'] }, () => 0);
    assert.deepEqual(sample.results.slice().sort(), ['커피쓰기', '통과', '통과'].sort());
    assert.deepEqual(sample.rungs, []);
  } finally { await server.close(); }
});
