// 앱 전체에서 같은 규칙을 쓰는지(전체 점검 2026-12-22): 복사, 이름 뒤 "님", "·" 로 시작하는 줄, 모두를 부른 글의 색, 묻기 말풍선, 모델 이름의 굵기.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';
import { i18nFor } from '../core/i18n/index.mjs';
import { showsMentionAll } from '../src/lib/mentions.js';
import { limitLine } from '../src/lib/aiTasks.js';
import { shortWhen, whenText } from '../src/lib/format.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const files = (dir, out = []) => {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (e.isDirectory()) files(`${dir}/${e.name}`, out);
    else if (/\.(m?js|jsx)$/.test(e.name)) out.push(`${dir}/${e.name}`);
  }
  return out;
};
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const server = await createServer({ root: path.join(ROOT, 'app'), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { copyText } = await server.ssrLoadModule('/src/lib/copy.js');
const { Markdown } = await server.ssrLoadModule('/src/lib/markdown.jsx');
const { renderToStaticMarkup } = await import('react-dom/server');
const room = globalThis.window?.room;
afterEach(() => { if (globalThis.window) globalThis.window.room = room; });

test('복사: 앱(Mac)의 복사는 lib/copy.js 한 길이고, 실패하면 됐다고 하지 않음', async () => {
  const own = files('app/src').filter((f) => /(window\.room|room|ev\.current)\.copyText\(|navigator\.clipboard/.test(read(f)));
  assert.deepEqual(own, ['app/src/lib/copy.js']);
  globalThis.window ||= {};
  for (const [answer, want] of [[async () => true, true], [async () => undefined, false], [async () => { throw new Error('fixture'); }, false]]) {
    globalThis.window.room = { copyText: answer };
    assert.equal(await copyText('x'), want);
  }
});

test('이름 뒤 "님": 호칭은 띄우고 "님의"만 붙임(docs/glossary.md 소유자 결정)', () => {
  const bad = [];
  for (const f of files('app/core/i18n/ko')) read(f).split('\n').forEach((line, i) => { if (/\} 님의/.test(line)) bad.push(`${f}:${i + 1}`); });
  assert.deepEqual(bad, []);
  const { t } = i18nFor('ko');
  assert.equal(t('server.audit.user_disable', { actor: '가온 님이', owner: '나래님의' }), '가온 님이 나래님의 사용을 중지했어요.');
});

test('기다리는 봇 줄: 까닭 글이 "·"로 시작하지 않음(줄이 바뀌면 "·"가 줄 첫머리에 남음, ko·en)', () => {
  for (const lang of ['ko', 'en']) for (const k of ['botWaitWhy', 'botWaitWhyNamed']) assert.doesNotMatch(i18nFor(lang).t(`chat.msg.${k}`, { name: 'Ann' }), /^\s*·/, `${lang} ${k}`);
  assert.match(read('app/src/components/Message.jsx'), /className="dots-wrap"/);
});

test('"@전체"의 색: 모두를 부른 글에서만(공지·옮긴 원문·서비스 봇 카드, Mac·폰)', () => {
  const draw = (meta, dm) => renderToStaticMarkup(React.createElement(Markdown, { text: '@전체 확인해 주세요', names: [], me: '가온', includeAll: showsMentionAll(meta, dm) }));
  assert.match(draw({ mentionAll: true }), /mention/);
  assert.doesNotMatch(draw({}), /mention/);
  assert.doesNotMatch(draw({ mentionAll: true }, true), /mention/);
  // 글을 그리는 자리는 모두 표시를 넘겨요(넘기지 않으면 늘 색이 붙음)
  for (const [f, names] of [['app/src/components/Message.jsx', ['PostedCard', 'SvcRunCard', 'RelayOriginal']], ['mobile/src/ui/Message.jsx', ['SvcRunCard', 'RelayOriginal']], ['mobile/src/ui/SvcMessage.jsx', ['PostedCard']]]) {
    for (const n of names) for (const [tag] of read(f).matchAll(new RegExp(`<${n} [^\\n]*?/>`, 'g'))) assert.match(tag, /includeAll=/, `${f} ${n}`);
  }
  assert.match(read('app/src/components/Room.jsx'), /includeAll=\{showsMentionAll\(cur, dm\)\}/);
  assert.match(read('mobile/src/ui/RoomScreen.jsx'), /includeAll=\{showsMentionAll\(noticeCur/);
});

test('AI에게 묻기: 내 질문은 에이전트 대화처럼 오른쪽 말풍선이고 얼굴이 없음', () => {
  assert.doesNotMatch(read('app/src/dialogs/AskPanel.jsx'), /Avatar/);
  assert.match(read('app/src/ask.css'), /\.ak-q \{[^}]*justify-content: flex-end/);
});

test('작업 공간 입력칸: 플랫폼 이름만 굵지 않음', () => {
  assert.match(read('app/src/styles.css'), /\.ai-chip \.ai-chip-name \{[^}]*font-weight: inherit/);
});

test('때: 지난 한도 줄은 "어제 풀려요"라고 하지 않고, 읽을 수 없는 값은 빈 글자, 영어 문장 가운데는 소문자', () => {
  const now = Date.now();
  assert.match(limitLine(now + 3600e3), /풀려요$/);
  for (const at of [now - 864e5, 0, null, undefined]) assert.equal(limitLine(at), '사용 한도에 닿았어요');
  for (const f of [shortWhen, whenText]) for (const bad of ['x', NaN]) assert.equal(f(bad), '');
  const { t } = i18nFor('en');
  assert.equal(t('composer.dueBy', { day: 'Today' }), 'By today');
  assert.equal(t('mobile.aiState.limitsAt', { when: 'Today 3:20 PM' }), 'Last updated: today 3:20 PM');
  assert.equal(t('desktop.dialog.takeover.when', { when: 'Yesterday 3:20 PM' }), 'Last used: yesterday 3:20 PM');
  assert.match(t('chat.msg.macOffUntil', { until: 'Tomorrow 11:50 PM' }), /until tomorrow 11:50 PM$/);
  assert.equal(t('server.audit.user_disable', { actor: 'Ann', target: 'a deleted account' }), 'Ann deactivated a deleted account.');
  assert.match(read('app/src/components/Message.jsx'), /macOffUntil', \{ until: whenText\(run\.expiresAt\) \}/); // 기다리는 시간이 하루라 날도 있어야 해요
});
