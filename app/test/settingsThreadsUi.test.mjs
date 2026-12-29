import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const testDir = fileURLToPath(new URL('.', import.meta.url));
const workDir = mkdtempSync(join(testDir, '.tmp-settings-threads-ui-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

async function loadDialog(name, dir = 'dialogs') {
  const outfile = join(workDir, `${name}.mjs`);
  await build({
    entryPoints: [fileURLToPath(new URL(`../src/${dir}/${name}.jsx`, import.meta.url))],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['react', 'react-dom'],
    logLevel: 'silent',
    loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' },
  });
  return (await import(pathToFileURL(outfile).href)).default;
}

test('화면 탭에서 저장된 링크 미리보기와 대화 간격 상태를 보여 준다', async () => {
  const Settings = await loadDialog('Settings');
  const html = renderToStaticMarkup(createElement(Settings, {
    user: { id: 1, name: '테스트', email: 'test@example.invalid' },
    initialTab: 'appearance',
    prefs: { linkPreview: false, compactChat: true },
    onClose() {},
  }));
  assert.match(html, /aria-current="page"[^>]*>(?:(?!<\/button>)[\s\S])*?화면<\/button>/);
  assert.match(html, /<h2>화면<\/h2>/);
  assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*aria-label="링크 미리보기"/);
  assert.match(html, /role="switch"[^>]*aria-checked="true"[^>]*aria-label="메시지 간격 줄이기"/);
  assert.doesNotMatch(html, /aria-label="Dock 아이콘에 안 읽은 수 표시"/);
});

test('알림 탭에는 알림과 Dock 동작을 유지하고 화면 표시 조작을 중복하지 않는다', async () => {
  const Settings = await loadDialog('Settings');
  const html = renderToStaticMarkup(createElement(Settings, {
    user: { id: 1, name: '테스트', email: 'test@example.invalid' },
    initialTab: 'notify',
    prefs: { notifications: false, dockBadge: true },
    onClose() {},
  }));
  assert.match(html, /<h2>알림<\/h2>/);
  assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*aria-label="알림"/);
  assert.match(html, /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Dock 아이콘에 안 읽은 수 표시"/);
  assert.doesNotMatch(html, /aria-label="(?:링크 미리보기|대화 간격 줄이기)"/);
});

test('알림 목록의 스레드: 숨기면 줄이 바로 사라질 뿐 따로 알리지 않는다(예전 스레드 창의 자료)', async () => {
  const AlertsList = await loadDialog('AlertsList', 'components');
  const html = renderToStaticMarkup(createElement(AlertsList, { onTurn() {}, onAgent() {}, onThread() {} }));
  // 처음 읽는 동안은 표시 하나만(묶음마다 되풀이하지 않음). 북마크 줄은 알림 목록에 없어요(U-016: 입구는 ⌘K·채널 목록 머리)
  assert.equal((html.match(/불러오는 중/g) || []).length, 1);
  assert.doesNotMatch(html, /<span class="room-title">북마크<\/span>/);
  assert.doesNotMatch(html, /처리할 일이 없어요/);
  const { readKoSource } = await import('./koSource.mjs');
  const readFileSync = (url, enc) => readKoSource(url, enc);
  const src = readFileSync(new URL('../src/components/AlertsList.jsx', import.meta.url), 'utf8');
  assert.match(src, /label="이 목록에서 숨기기" title=\{offline \? '연결되면 할 수 있어요\.' : '이 목록에서 숨기기'\}/);
  assert.doesNotMatch(readFileSync(new URL('../src/lib/useAlertSources.js', import.meta.url), 'utf8'), /숨겼어요/);
  // 셋 다 비면 묶음 제목 없이 빈 상태 하나만(시안 nav.noti.empty)
  assert.match(src, /<b>\{unreadOnly \? '안 읽은 것이 없어요' : '처리할 일이 없어요'\}<\/b>/);
  assert.match(src, /const nothing = !loading && !turnRows\.length && !svcRows\.length && !extRows\.length && !threadRows\.length && !agents\.length;/);
  assert.match(src, /const empty = nothing && !failed;/, '못 읽었을 때는 "처리할 일이 없어요"라고 하지 않음');
  // 처리하거나 읽을 것만: 최근 알림 묶음은 없고, 스레드는 새 답글이 있는 것만, 내 차례는 남을 기다리는 것(waiting) 없이
  assert.doesNotMatch(src, /최근 알림/);
  assert.match(src, /const threadRows = threads\.items \|\| \[\];/, '방 서버가 새 답글이 있는 것만 줌(lib/useAlertSources.js)');
  assert.match(src, /const turnRows = \(turn\?\.mine \|\| \[\]\)\.map\(.*filter\(\(x\) => !unreadOnly \|\| x\.fresh\);/);
  assert.match(src, /<div className="side-label">에이전트/);
});

test('에이전트 연결: 처음 확인이 오기 전에는 저장된 기본 AI 를 잠근 칸으로 보인다("사용 안 함"으로 잠깐 바뀌지 않게, 최종 디자인 검토 G7)', async () => {
  const Settings = await loadDialog('Settings');
  const html = renderToStaticMarkup(createElement(Settings, {
    user: { id: 1, name: '테스트', email: 'test@example.invalid' },
    initialTab: 'ai',
    prefs: { defaultAi: 'claude' },
    onClose() {},
  }));
  const field = /<button[^>]*aria-label="기본 플랫폼"[^>]*>[\s\S]*?<\/button>/.exec(html)?.[0] || '';
  assert.match(field, /disabled=""/);
  assert.match(field, /Claude Code/);
  assert.doesNotMatch(field, /사용 안 함/);
});
