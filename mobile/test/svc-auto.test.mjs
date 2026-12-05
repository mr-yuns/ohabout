// 서비스 봇 v2 PR 13(둘러보기·기억 정리) 폰 쪽(설계안 7.8: 보기만 + 기억 정리 [되돌리기])
//   · 실행 제목: "둘러보기 · 제안 2개", "기억 정리 · 겹친 줄 … · +1 −3"
//   · 봇 자세히 "둘러보기 · 기억 정리" 묶음: 켬/꺼짐·주기·다음, 남은 제안(읽기만, 단추 없음), 가장 최근 정리만 [되돌리기]
//   · [되돌리기]는 켜진 Mac 에 차례로 물어 실행 Mac 이 해요(not_host 면 다음 Mac, 켜진 Mac 이 없으면 offline)
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const now = Date.now();
const runs = [
  { id: 41, kind: 'upkeep', state: 'done', endedAt: new Date(now - 3600e3).toISOString(), marks: {}, summary: { text: '정리', upkeep: { changed: true, summary: '겹친 줄 4개를 합쳤어요', added: 1, removed: 3, lines: [{ t: '-', s: '- 옛 줄' }] } } },
  { id: 40, kind: 'lookaround', state: 'done', endedAt: new Date(now - 7200e3).toISOString(), marks: { s1: 'dismissed' }, summary: { text: '둘러봤어요', look: { suggestions: [{ title: 'PR #12 리뷰', body: '사흘째 기다려요' }, { title: '넘긴 제안' }] } } },
];
const triggers = [
  { id: 1, kind: 'lookaround', state: 'on', origin: 'self', schedule: { cron: '0 8-20/4 * * 1-5', tz: 'Asia/Seoul' }, nextAt: new Date(now + 3600e3).toISOString() },
  { id: 2, kind: 'upkeep', state: 'paused', origin: 'template', schedule: { cron: '0 3 * * *', tz: 'Asia/Seoul' }, nextAt: null },
  { id: 3, kind: 'schedule', state: 'on', schedule: { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' } },
];

test('실행 제목·봇 자세히 "둘러보기 · 기억 정리"(보기만 + 되돌리기)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { runTitle } = await server.ssrLoadModule('/src/ui/serviceBots.js');
    assert.equal(runTitle(runs[0], triggers, '봇'), '기억 정리 · 겹친 줄 4개를 합쳤어요 · +1 −3');
    assert.equal(runTitle(runs[1], triggers, '봇'), '둘러보기 · 제안 2개');
    const { AutoSection } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const html = renderToStaticMarkup(React.createElement(AutoSection, { room: {}, bot: { id: 3, state: 'on' }, runs, triggers, store: {}, toast: () => {} }));
    assert.match(html, /둘러보기[\s\S]*켬 · 평일 8~20시 · 4시간마다 · 다음/);
    assert.match(html, /제안 · PR #12 리뷰[\s\S]*Mac에서 시키거나 넘겨요/);
    assert.doesNotMatch(html, /넘긴 제안/, '넘긴 제안은 빼요');
    assert.match(html, /기억 정리[\s\S]*마지막 [^<]*겹친 줄 4개를 합쳤어요 · \+1 −3[\s\S]*꺼짐 · 템플릿에서 옴 · 새 실행이 있던 날 밤 오전 3:00/, '마지막 정리를 먼저(되돌리기 옆), 켬/끔·주기는 아래');
    assert.equal((html.match(/되돌리기/g) || []).length, 1, '되돌리기 단추 하나');
    assert.doesNotMatch(html, />시키기</, '시키기·넘기기는 Mac 에서');
    const reverted = renderToStaticMarkup(React.createElement(AutoSection, { room: {}, bot: { id: 3, state: 'on' }, runs: [{ ...runs[0], marks: { reverted: true } }], triggers, store: {}, toast: () => {} }));
    assert.match(reverted, /되돌림/);
    assert.doesNotMatch(reverted, /<button[^>]*>되돌리기/);
    assert.equal(renderToStaticMarkup(React.createElement(AutoSection, { room: {}, bot: { id: 3 }, runs: [], triggers: [triggers[2]], store: {}, toast: () => {} })), '', '자동 트리거·실행이 없으면 묶음도 없음');
  } finally { await server.close(); }
  const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(src, /const triggers = plainTriggers\(allTriggers\)/, '트리거 묶음에는 둘러보기·기억 정리를 넣지 않음');
});

test('[되돌리기]: 켜진 Mac 에 차례로 물어요(not_host 면 다음), 켜진 Mac 이 없으면 offline, changed_since 는 그대로 알려 force 로 다시', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { revertUpkeepOnMac } = await server.ssrLoadModule('/src/ui/serviceBots.js');
    const asked = [];
    const remote = {
      macs: [{ sid: 'a', online: true }, { sid: 'b', online: false }, { sid: 'c', online: true }],
      svcBots: {
        revertUpkeep: async (sid, botId, runId, force) => {
          asked.push([sid, botId, runId, force]);
          if (sid === 'a') throw Object.assign(new Error('아님'), { code: 'not_host' });
          if (!force) throw Object.assign(new Error('바뀜'), { code: 'changed_since' });
          return { reverted: true };
        },
      },
    };
    await assert.rejects(revertUpkeepOnMac(remote, 3, 41), (e) => e.code === 'changed_since');
    assert.deepEqual(await revertUpkeepOnMac(remote, 3, 41, true), { reverted: true });
    assert.deepEqual(asked, [['a', 3, 41, false], ['c', 3, 41, false], ['a', 3, 41, true], ['c', 3, 41, true]]);
    assert.deepEqual(await revertUpkeepOnMac({ macs: [{ sid: 'a', online: false }], svcBots: remote.svcBots }, 3, 41), { offline: true });
  } finally { await server.close(); }
});
