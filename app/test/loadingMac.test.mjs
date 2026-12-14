// Mac 불러오기·처리 중 표시 통일(docs/design/principles.md 8절): 한 칸에 표시 하나, 하나뿐인 스피너, 줄 위 빛 물결 없음,
// 연결 띠의 유예·단계, 기다림 글(LoadingText), 새 답변 점, 다른 앱에서 열림 칩, 에이전트 대화를 열 때 빈 화면 대신 뼈대.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { connNotice, GRACE_MS, LONG_MS, MIN_SHOW_MS } from '../src/lib/connNotice.js';
import { rowTags } from '../src/lib/soloList.js';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');
const walk = (dir) => fs.readdirSync(new URL(`../src/${dir}`, import.meta.url), { withFileTypes: true })
  .flatMap((d) => (d.isDirectory() ? walk(`${dir}${d.name}/`) : [`${dir}${d.name}`]));
const files = walk('').filter((f) => /\.(jsx?|css)$/.test(f));

test('계속 움직이는 표시는 loading.css 의 넷뿐: 다른 CSS 에 infinite 가 없음(유리 바탕·장식은 ui/glass.css 의 정해 둔 넷만)', () => {
  const css = files.filter((f) => f.endsWith('.css') && f !== 'loading.css' && f !== 'ui/glass.css');
  const bad = css.filter((f) => /infinite/.test(src(f)));
  assert.deepEqual(bad, []);
  // 2026-12 글라스 개편: 오로라 덩어리(g-drift)·업데이트 단추 테두리 빛(g-spin)·인증번호 칸 깜박이(g-caret)·접속 점 숨(g-breath)만 계속 움직이고,
  // 움직임 줄이기면 모두 멈춤(glass.test.mjs 가 멈춤 목록을 봄). 불러오기 표시는 아님.
  const glass = src('ui/glass.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const loops = [...glass.matchAll(/animation: (g-[a-z]+)[^;]*infinite/g)].map((m) => m[1]).sort();
  assert.deepEqual(loops, ['g-breath', 'g-caret', 'g-drift', 'g-spin']);
  assert.equal((glass.match(/infinite/g) || []).length, 4);
});

test('옛 도는·숨 쉬는 모양을 다시 쓰지 않음: .btn-spin·.part-spin·Dot pulse·.load-sheen·solo-sheen·skel-pulse·.shimmer', () => {
  const bad = [];
  for (const f of files) {
    const text = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/btn-spin|part-spin|load-sheen|solo-sheen|skel-pulse|rail-update-spin|update-busy|\bpulse\b|['" ]shimmer['" `]/.test(text)) bad.push(f);
  }
  assert.deepEqual(bad, []);
  // 아이콘(새로고침 등)을 돌리지 않고 그 자리에 스피너를 둠
  assert.doesNotMatch(src('styles.css'), /svg \{ animation: spin/);
});

test('움직임 줄이기: 전역 멈춤 규칙에서 스피너만 빼서 계속 돎', () => {
  assert.match(src('styles.css'), /\*:not\(\.spin\), \*::before, \*::after \{ animation-duration: \.01ms !important; animation-iteration-count: 1 !important;/);
});

test('연결 띠 시간 규칙(lib/connNotice.js): 폰과 같은 값, 4.5초 유예 뒤 회색, 15초 더 지나면 long', () => {
  assert.equal(GRACE_MS, 4500);
  assert.equal(MIN_SHOW_MS, 1200);
  assert.equal(LONG_MS, 15000);
  let t = 0;
  const timers = [];
  const seen = [];
  const n = connNotice({ onChange: (s) => seen.push({ at: t, ...s }), now: () => t, setTimer: (fn, ms) => { timers.push({ at: t + ms, fn }); return timers.length; }, clearTimer: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; } });
  const advance = (ms) => {
    const end = t + ms;
    for (;;) {
      const next = timers.filter((x) => x.fn && x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      const fn = next.fn; next.fn = null; t = next.at; fn();
    }
    t = end;
  };
  n.status('connected');
  n.status('waiting');
  advance(4000);
  assert.deepEqual(seen, [], '잠깐 끊김은 띠 없음');
  advance(600);
  assert.deepEqual(seen.at(-1), { at: 4500, shown: true, long: false }, '회색 띠');
  advance(15000);
  assert.deepEqual(seen.at(-1), { at: 19500, shown: true, long: true }, '주황 띠');
  n.status('connected');
  assert.deepEqual(seen.at(-1), { at: 19600, shown: false, long: false }, '붙으면 바로 내림(이미 최소 시간이 지남)');
  // 폰이 함께 쓸 수 있게 브라우저·Electron 전용 API 를 쓰지 않음
  assert.doesNotMatch(src('lib/connNotice.js').replace(/\/\/.*$/gm, ''), /\b(window|document|room)\b/);
});

test('연결 띠: App 이 connStrip(soft·long)을 정하고, 홈·방은 그때만 띠를 그림(끊기자마자 주황으로 뜨지 않음)', () => {
  const app = src('App.jsx');
  assert.match(app, /const connBand = useConnNotice\(conn\.status, true\);/);
  assert.match(app, /const connStrip = connected \|\| !connBand\.shown \? '' : connBand\.long \|\| conn\.reason === 'limited' \? 'long' : 'soft';/);
  assert.match(src('components/Room.jsx'), /\{connStrip && <ConnStrip note=\{connNote\} long=\{connStrip === 'long'\} onReconnect=\{onReconnect\} \/>\}/);
  // 에이전트 쪽은 카드(SessionDesk) 안 같은 자리에, 창 전체 띠는 한 곳에만(stripsInRoom)
  assert.match(src('components/Home.jsx'), /<SessionDesk paneMin=\{[^\n]*?\} strip=\{connStrip \? <ConnStrip note=\{connNote\} long=\{connStrip === 'long'\} onReconnect=\{onReconnect\} \/> : null\}/);
  assert.match(app, /topStrip=\{stripAt === 'desk' \? topStrip : null\} connNote=\{connNote\} connStrip=\{stripAt === 'desk' \? connStrip : ''\}/);
  assert.match(src('shell.css'), /\.session-desk > \.conn-strip \{ position: static; flex: none; \}/);
  assert.match(src('components/Room.jsx'), /className=\{`thread\$\{connStrip \? ' offline' : ''\}/, '띠가 없을 때는 첫 줄 자리를 비우지 않음');
  const strip = src('components/ConnStrip.jsx');
  assert.match(strip, /\{long \? note \|\| '[^']*' : '다시 연결하는 중'\}/);
  assert.match(strip, /\{long && <BusyButton className="strip-btn"/, '[지금 다시 연결]은 오래 못 붙을 때만');
  const css = src('styles.css');
  assert.match(css, /\.conn-strip \{[^}]*background: var\(--chip\); color: var\(--sub\);/, '처음은 회색');
  assert.match(css, /\.conn-strip\.long \{ background: var\(--warn-bg\); color: var\(--warn-ink\); \}/);
});

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-loading-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
  return import(pathToFileURL(out).href);
}
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('기다림 글(LoadingText): 작은 스피너 + "~하는 중", 처음 그릴 때는 자리만 지키고 300ms 뒤에 보임', async () => {
  const { default: LoadingText } = await bundle('../src/components/LoadingText.jsx', 'loading-text.mjs');
  const html = renderToStaticMarkup(React.createElement(LoadingText, { text: '검색하는 중' }));
  assert.equal(html, '<span class="loading-text waiting"><i class="spin sm" aria-hidden="true"></i>검색하는 중</span>');
  assert.match(renderToStaticMarkup(React.createElement(LoadingText)), /불러오는 중<\/span>$/);
  assert.match(fs.readFileSync(new URL('../src/loading.css', import.meta.url), 'utf8'), /\.loading-text\.waiting \{ visibility: hidden; \}/);
  // 폰도 함께 쓰는 부품(ReportHistory·UserBlocks)이 가져다 써서 React 와 loadPhase 만 씀
  const own = src('components/LoadingText.jsx').match(/^import .+$/gm);
  assert.deepEqual(own, ["import React from 'react';", "import { useShownWhile } from '../lib/loadPhase.js';", "import { useT } from '../lib/i18n.jsx';"]);
});

test('문구 통일: 표시 옆 짧은 글은 "~하는 중"(마침표·말줄임표 없음), 예전 글은 "이전"', () => {
  const bad = [];
  for (const f of files.filter((x) => x.endsWith('.jsx'))) {
    const text = src(f);
    for (const m of text.matchAll(/불러오는 중(?:이에요\.|…)|검색하고 있어요\.|지난 (?:메시지|항목|답글)를/g)) bad.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(bad, []);
  assert.match(readKoSource(new URL('../src/components/Room.jsx', import.meta.url), 'utf8'), /<LoadingText text="이전 메시지를 불러오는 중" \/>/); // 번역 키를 한국어 원문으로 풀어 읽음
  assert.match(src('components/AiChat.jsx'), /busyText="불러오는 중" onClick=\{loadOlder\}>이전 기록 더 보기/);
});

test('새 답변: 글 대신 줄 끝 강조색 점 하나 + 제목 굵게, 화면 읽기에는 "새 답변"', () => {
  const desk = src('components/SessionDesk.jsx');
  assert.match(desk, /if \(status\.state === 'done'\) return <span className="solo-unread" title="새 답변"><span className="sr-only">새 답변<\/span><\/span>;/);
  const css = src('home.css');
  assert.match(css, /\.solo-unread \{[^}]*width: 8px; height: 8px;[^}]*border-radius: 50%; background: var\(--accent\); \}/);
  assert.match(css, /\.solo-row:has\(> \.solo-row-end \.solo-unread\) \.solo-row-name, \[role="tab"\]:has\(> \.solo-unread\) \.desk-tab-name \{ font-weight: 600;/);
});

test('다른 앱에서 열림: 경고 주황이 아니라 중립 회색 칩(상태 알림)', () => {
  const [tag] = rowTags({ elsewhere: true });
  assert.equal(tag.kind, 'elsewhere');
  assert.equal(tag.warn, undefined);
  assert.equal(rowTags({ locked: 'x' })[0].warn, true, '쓸 수 없는 폴더는 그대로 주황');
});

test('에이전트 대화를 열 때: 기록을 다 받기 전에는 빈 화면 안내 대신 300ms 뒤 글 모양 뼈대', () => {
  const chat = src('components/AiChat.jsx');
  assert.match(chat, /const blank = entries\.length === 0 && !streaming && !queued\.length;/);
  assert.match(chat, /const skelShown = useShownWhile\(blank && !loaded, \{ min: 0 \}\);/);
  assert.match(chat, /\{blank && \(loaded \? empty : skelShown && <MessageSkeleton className="ai-skel" widths=\{\[64, 40, 82\]\} \/>\)\}/);
  assert.match(src('components/Home.jsx'), /loaded=\{log\.logLoaded && !!hist\}/);
  assert.match(src('components/WorkspacePanel.jsx'), /loaded=\{!api \|\| log\.logLoaded\}/);
  // 대화방 뼈대와 같은 부품(.sk 빛 물결), 열지 못한 채널 안내가 뜨면 멈춤(.sk-still)
  const ui = src('ui.jsx');
  assert.match(ui, /const sk = `sk\$\{still \? ' sk-still' : ''\}`;/);
  assert.match(src('components/Room.jsx'), /<MessageSkeleton className="thread-inner" still=\{still\} \/>/);
  assert.match(src('App.jsx'), /<RoomSkeleton key=\{currentId\} roomId=\{currentId\} still=\{waitHere\}/);
});

test('AI 진행 칸에서 움직이는 것은 하나: 첫 칸 전에는 반짝 글씨만, 조종 줄은 정지 글(중지는 입력칸의 보내기 자리)', () => {
  const chat = src('components/AiChat.jsx');
  // 지금 하는 일은 한 단계만 '~하는 중'으로(G4: "내 요청을 처리하고 있어요 · 내 확인을 기다리고 있어요"처럼 두 문장을 붙이지 않음)
  // 첫 칸 전: 조종 줄이 없을 때만 빈 진행 칸에 "준비하는 중". 조종 줄이 있으면 그 줄 하나가 반짝 글씨로(예전엔 "준비하는 중"·"처리하는 중"이 겹쳐 보임)
  assert.match(chat, /\{!live\.parts\.length && !activity && <div className="part part-line"><div className="part-head static"><span className="part-label ai-shimmer">준비하는 중<\/span>/);
  assert.match(chat, /const text = \(\(\) => \{\n\s*const l = liveLine\(activity, streaming && !live\.parts\.length && !orphanApprovals\.length\);/);
  assert.match(chat, /if \(!text && !composer\) return null;\n\s*return \(\n\s*<div className="live-line"><span className="grow">\{text\}<\/span>\n\s*\{composer && <Tip /, '중지는 입력칸이 없는 대화에서만 이 줄에');
  // 진행 칸이 생긴 뒤의 조종 줄은 "작업 중 · 1분 03초"(1초마다 이 부품만 다시 그림), 승인을 기다리는 동안은 시계 없는 정지 글
  assert.match(chat, /return since > 0 && live\.parts\.length \? <LiveClock key=\{live\.streamId\} since=\{since\}/);
  assert.match(chat, /if \(waiting\) return dock\.length \? null : <><Icon\.Clock size=\{13\} className="live-wait" \/>/, '승인 칸에 카드가 있으면 기다림 글을 되풀이하지 않음');
  assert.equal((chat.match(/'준비하는 중'|>준비하는 중</g) || []).length, 1, '"준비하는 중"은 한 자리에만');
  assert.match(chat, /<span className="part-label ai-shimmer">답을 쓰고 있어요<\/span>/);
});

test('설정 › 에이전트 연결: 처음 확인은 줄 알약만(점 자리 스피너), 다시 확인은 머리 ↻ 대신 당겨서 새로 고침(U-082)', () => {
  const s = src('dialogs/Settings.jsx');
  assert.match(s, /setChecking\(refresh \? 'manual' : 'auto'\);/);
  assert.doesNotMatch(s, /set-head-action/);
  assert.match(s, /const pull = usePullRefresh\(async \(\) => \{\n\s*const seq = \+\+loadSeq\.current;/);
});
