// Mac 대화 글 모양 다듬기(2026-12-25 QA DM-10·13·63·65·68·78·79·161)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { cpuMs } from './support/cpu.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/styles.css');
const server = await createServer({ root: new URL('..', import.meta.url).pathname, configFile: false, logLevel: 'silent', server: { middlewareMode: true, hmr: false, watch: null, ws: false }, optimizeDeps: { noDiscovery: true }, appType: 'custom' });
test.after(() => server.close());
const { default: FileName, fitName, splitName } = await server.ssrLoadModule('/src/ui/FileName.jsx');

test('아래로 단추: 대화 칸 가로 가운데에 32px, 새 글 알약과 같은 자리(2026-12-28 소유자)', () => {
  const rule = css.match(/\n\.to-bottom \{[^}]*\}/)[0];
  assert.match(rule, /left: calc\(50% - var\(--h-md\) \/ 2\);/);
  assert.match(rule, /width: var\(--h-md\); height: var\(--h-md\);/);
  assert.doesNotMatch(rule, /right:|translateX/);
  assert.match(css, /\n\.new-pill \{[^}]*left: 50%; transform: translateX\(-50%\)/);
  // 가운데에 두는 움직임(-50%)은 알약에만: 둥근 단추에 걸면 나타날 때 옆으로 미끄러져요
  const motion = read('src/motion.css');
  assert.match(motion, /\.new-below, \.new-pill \{ animation-name: m-rise-center; \}/);
  assert.match(motion, /\.to-bottom[^{]*\{ animation: m-rise /);
});

test('공지를 펼치면 접힌 한 줄의 본문은 빼고 누가 올렸는지만(DM-63)', () => {
  assert.match(read('src/components/Room.jsx'), /\{open \? noticeWho\(cur, members\) : \[noticeLine\(cur\), noticeWho\(cur, members\)\]/);
});

test('스레드 답글 수는 구분선에 한 번만(DM-65)', () => {
  const src = read('src/components/ThreadPanel.jsx');
  assert.equal(src.match(/chat\.threadPanel\.replies/g).length, 1);
  assert.match(src, /className="thread-count"[^\n]*chat\.threadPanel\.replies/);
});

test('긴 파일 이름: 가운데를 줄여 확장자와 판 번호가 보임(DM-68)', () => {
  const v2 = '12월 3일 정기 배포 점검표와 되돌리기 절차 정리본 최종 v2.pdf';
  const wide = (s) => Array.from(s).length;
  const cut = fitName(v2, 20, wide);
  assert.equal(wide(cut), 20);
  assert.match(cut, /^12월 3일.*….*v2\.pdf$/);
  assert.equal(fitName('회의록.md', 20, wide), '회의록.md');
  const html = renderToStaticMarkup(React.createElement(FileName, { name: v2, className: 'file-name' }));
  assert.equal(html, `<span class="mid-name file-name" role="text" aria-label="${v2}"><span>${splitName(v2)[0]}</span><span>${splitName(v2)[1]}</span></span>`, '두 조각이어도 화면 낭독은 한 이름');
  assert.equal(renderToStaticMarkup(React.createElement(FileName, { name: '회의.md' })), '<span class="mid-name"><span>회의.md</span></span>', '나누지 않으면 그대로');
  // 두 줄 타일: 재기 전에는 온 이름 그대로. 확장자는 한 덩어리라 줄이 바뀌어도 갈라지지 않음(".m / d")
  assert.equal(renderToStaticMarkup(React.createElement(FileName, { name: v2, className: 'attach-name', lines: 2 })), `<span class="attach-name" role="text" aria-label="${v2}">${v2.slice(0, -4)}<span style="white-space:nowrap">.pdf</span></span>`);
  assert.equal(renderToStaticMarkup(React.createElement(FileName, { name: 'LICENSE', className: 'attach-name', lines: 2 })), '<span class="attach-name">LICENSE</span>');
  for (const f of ['Attach', 'AiTaskCard', 'Message']) assert.doesNotMatch(read(`src/components/${f}.jsx`), /<span className="(file|attach)-name">\{[fu]\.name\}/, f);
});

test('파일 이름 줄임은 앱과 iPhone 이 같은 규칙(DM-68)', async () => {
  assert.ok(!existsSync(new URL('../../mobile/src/ui/FileName.jsx', import.meta.url)), '폰은 사본 없이 이 부품을 써요');
  for (const f of ['FileViewer', 'ImageViewer', 'Message']) assert.match(readFileSync(new URL(`../../mobile/src/ui/${f}.jsx`, import.meta.url), 'utf8'), /from '@app\/ui\/FileName\.jsx'/, f);
  const phoneCss = readFileSync(new URL('../../mobile/src/mobile.css', import.meta.url), 'utf8');
  for (const line of css.match(/^\.mid-name[^\n]*/gm)) assert.ok(phoneCss.includes(line), line);
});

test('표·코드가 든 내 글만 말풍선을 넓게(DM-78)', () => {
  assert.match(css, /\.msg\.mine\.wide > \.msg-main \{ max-width: min\(88%, 860px\); \}/);
  const re = new RegExp(read('src/components/Message.jsx').match(/const WIDE_TEXT = \/(.*)\/m;/)[1], 'm');
  assert.ok(re.test('순서예요.\n\n| a | b |\n|---|---|\n| 1 | 2 |'));
  assert.ok(re.test('이렇게요\n```sh\nls\n```'));
  assert.ok(!re.test('보통 글이에요. a | b 가운데 하나'));
  assert.ok(re.test('순서예요.\n\n  | a | b |'));
  // 빈 줄이 아주 많은 글도 그릴 때마다 보니 금방 끝나야 해요
  const ms = cpuMs(() => assert.ok(!re.test('\n'.repeat(60_000) + '끝')));
  assert.ok(ms < 300, `${ms}ms`);
});

test('명령 목록은 입력칸과 같은 폭(DM-161), 지난 요청 찾기는 그대로', () => {
  assert.match(css, /\.slash-list:not\(\.ai-history\) \{ left: -1px; right: -1px; max-width: none; \}/);
  assert.match(css, /\n\.ai-history \{ width: min\(420px/);
});
