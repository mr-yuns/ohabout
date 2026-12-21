// 불러오기 실패의 다시 받기는 ↻ 아이콘(2026-12-21 소유자: "다시 버튼 같은건 두지 마세요. 아이콘을 활용합니다.").
// 범위는 불러오기 실패만이에요: 목록·내용을 다시 읽는 단추는 ↻(Mac ui.jsx·폰 parts.jsx 의 RetryIcon), 하던 일을 다시 하는 단추
// (보내기·올리기·실행·넘기기·저장 등)는 무엇을 다시 하는지 글자로 남겨요. 분류는 ~/.ohabout-dev/design/retry-icons/CLASSIFY.md.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = new URL('../../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');
const walk = (dir) => fs.readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((e) => {
  const rel = `${dir}/${e.name}`;
  if (e.isDirectory()) return walk(rel);
  return /\.(jsx|js)$/.test(e.name) ? [rel] : [];
});
const screens = [...walk('app/src'), ...walk('mobile/src')];

test('Mac RetryIcon: 앱의 새로고침 아이콘 단추(IconButton + Icon.Refresh, 처리 중 아이콘이 돎) 그대로, 이름은 기존 문구', () => {
  const ui = read('app/src/ui.jsx');
  assert.match(ui, /export function RetryIcon\(\{ label, onClick, disabled = false \}\) \{\n {2}const \{ t \} = useT\(\);\n {2}return <IconButton className="retry-icon" tipClass="retry-tip" label=\{label \|\| t\('common\.retry'\)\} busyLabel=\{t\('misc\.pull\.busy'\)\} spinIcon disabled=\{disabled\} onClick=\{onClick\}><Icon\.Refresh size=\{14\} \/><\/IconButton>;/);
  assert.match(ui, /\{onRetry && <RetryIcon label=\{retryLabel\} onClick=\{onRetry\} \/>\}/, 'ErrorLine 의 다시 받기도 ↻');
  assert.doesNotMatch(ui, /btn text sm" onClick=\{onRetry\}/);
  const css = read('app/src/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.icon-btn\.retry-icon \{ width: var\(--h-xs\); height: var\(--h-xs\); \}/, '아이콘 단추 sm(사용량 새로고침과 같은 크기)');
});

test('폰 RetryIcon: 사용 한도 시트 ↻ 와 같은 36 원, 받는 동안 아이콘이 돌고 다시 누를 수 없음', () => {
  const parts = read('mobile/src/ui/parts.jsx');
  assert.match(parts, /export function RetryIcon\(\{ label, onClick, disabled = false \}\) \{/);
  assert.match(parts, /className="retry-icon" aria-label=\{busy \? t\('misc\.pull\.busy'\) : name\} title=\{name\} aria-busy=\{busy \|\| undefined\} disabled=\{disabled\}/);
  assert.match(parts, /machine\.current = busyState\(\{ onChange: setBusy \}\)/, 'Busy 와 같은 처리 중 규칙');
  assert.match(parts, /\{busy \? <i className="spin icon-spin" aria-hidden="true"><Icon\.Refresh size=\{18\} \/><\/i> : <Icon\.Refresh size=\{18\} \/>\}/);
  assert.match(parts, /\{onRetry \? <RetryIcon label=\{retryLabel\} onClick=\{onRetry\} \/> : null\}/, 'ErrorLine 의 다시 받기도 ↻');
  const css = read('mobile/src/mobile.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.retry-icon \{ flex: none; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; min-height: 0; margin-block: -8px; padding: 0; border: 0; border-radius: 50%; background: none; color: var\(--sub\); vertical-align: middle; \}/);
  assert.match(read('mobile/src/ui/tasks.css'), /\.limit-refresh \{ flex: none; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; min-height: 0; padding: 0; border: 0; border-radius: 50%; background: none; color: var\(--sub\); \}/, '본뜬 모양(사용 한도 시트 ↻)');
});

// ---------- 그리기: 아이콘·이름·처리 중
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-retry-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

test('Mac 그리기: 글자 없는 ↻ 단추 + 이름(aria-label)·말풍선, 이름을 주면 그 이름', async () => {
  const out = path.join(dir, 'ui.mjs');
  await build({ entryPoints: [new URL('app/src/ui.jsx', root).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
  const { RetryIcon, ErrorLine } = await import(pathToFileURL(out).href);
  const h = React.createElement;
  const icon = renderToStaticMarkup(h(RetryIcon, { onClick() {} }));
  assert.match(icon, /^<span class="tip-wrap icon-tip retry-tip"><button type="button" class="icon-btn retry-icon" aria-label="다시 시도"><svg [^>]*aria-hidden="true"><path d="M20 12a8 8 0 1 1-2\.4-5\.7"><\/path><path d="M20 4v5h-5"><\/path><\/svg><\/button><span id="[^"]+" hidden="">다시 시도<\/span><\/span>$/);
  assert.match(renderToStaticMarkup(h(RetryIcon, { label: '새로고침', onClick() {} })), /aria-label="새로고침"[\s\S]*hidden="">새로고침</);
  assert.match(renderToStaticMarkup(h(RetryIcon, { disabled: true, onClick() {} })), /<button type="button" class="icon-btn retry-icon" aria-label="다시 시도" disabled="">/, '받는 동안 막기(disabled)는 그대로');
  const line = renderToStaticMarkup(h(ErrorLine, { text: '목록을 불러오지 못했어요.', onRetry() {} }));
  assert.match(line, /role="alert"><span>목록을 불러오지 못했어요\.<\/span><span class="tip-wrap icon-tip retry-tip">/);
  assert.doesNotMatch(line, />다시 시도<\/button>/);
});

// ---------- 다시 생기지 않게
// 불러오기 실패의 다시 받기만 쓰는 문구 키: 글자 단추의 글로 쓰면 안 돼요(↻ 의 이름으로만).
const LOAD_ONLY_KEYS = ['agent.import.reread', 'report.history.retry', 'misc.block.reload', 'flow.panel.waitQ.retry', 'nav.search.retry', 'nav.search.recheck'];
// '다시 시도'(common.retry)·'새로고침'(chat.desk.reload)을 글자로 남긴 곳: 하던 일 다시 하기(나)와 앱 오류 복구(다), 충돌 해결[제안]만이에요.
const TEXT_KEPT = {
  'app/src/ErrorBoundary.jsx': { 'common.retry': 1 }, // (다) 앱 전체 오류 화면
  'app/src/components/Attach.jsx': { 'common.retry': 1 }, // (나) 첨부 다시 올리기
  'app/src/components/AppStrips.jsx': { 'common.retry': 1 }, // (나) 업데이트 다시 받기
  'app/src/components/ServiceBotHome.jsx': { 'common.retry': 1 }, // (나) 실패한 실행 다시 하기
  'app/src/components/WorkspacePanel.jsx': { 'common.retry': 1 }, // (나) 작업 공간 첫 작업 다시 시작
  'app/src/dialogs/FeedbackAdmin.jsx': { 'common.retry': 1 }, // (나) 이슈 다시 만들기
  'app/src/components/MemoConflict.jsx': { 'chat.desk.reload': 1 }, // [제안] 다른 기기와의 충돌(실패 아님)
  'mobile/src/ui/WorkspaceScreen.jsx': { 'common.retry': 1 }, // (나) 작업 공간 첫 작업 다시 시작
  'mobile/src/ui/OrgAdmin.jsx': { 'common.retry': 1 }, // (나) 이슈 다시 만들기
};

test('다시 생기지 않게: 글자 [다시 시도]·[새로고침] 단추는 하던 일 다시 하기·앱 오류 복구 자리에만', () => {
  const found = {};
  for (const file of screens) {
    const src = read(file);
    for (const m of src.matchAll(/>\{t\('(common\.retry|chat\.desk\.reload)'\)\}</g)) {
      found[file] ??= {};
      found[file][m[1]] = (found[file][m[1]] || 0) + 1;
    }
    for (const key of LOAD_ONLY_KEYS) {
      assert.doesNotMatch(src, new RegExp(`>\\{t\\('${key.replace(/\./g, '\\.')}'\\)\\}<`), `${file}: ${key} 는 불러오기 실패의 다시 받기라 글자 단추 대신 <RetryIcon label={t('${key}')} />`);
    }
  }
  assert.deepEqual(found, TEXT_KEPT, '불러오기 실패의 다시 받기는 RetryIcon(↻). 하던 일 다시 하기라 글자로 둔다면 CLASSIFY.md 와 이 표에 까닭과 함께 더해요');
});

test('다시 생기지 않게: 다시 읽기 숫자(attempt·retry·refresh·tick)를 올리는 글자 단추 없음', () => {
  for (const file of screens) {
    const src = read(file);
    const hit = src.match(/<(?:button|BusyButton|Busy)\b[^>]*onClick=\{\(\) => (?:\{ )?(?:[a-zA-Z]+\([^)]*\); )*set(?:Attempt|Retry|Refresh|Tick|PrepareAttempt|MemberRevision|Again)\(/);
    assert.equal(hit, null, `${file}: 목록·내용 다시 읽기는 글자 단추가 아니라 <RetryIcon onClick={…} />\n${hit?.[0]?.slice(0, 160)}`);
  }
});

test('바꾼 자리: 불러오기 실패의 다시 받기가 모두 ↻(Mac 19곳 + ErrorLine, 폰 4곳 + ErrorLine)', () => {
  const want = {
    'app/src/components/Quotes.jsx': 1, // 인용 원문 다시 확인
    'app/src/components/Composer.jsx': 1, // 답장할 글 다시 읽기
    'app/src/components/ThreadPanel.jsx': 2, // 답글 쪽 · 스레드 열기
    'app/src/components/ChannelUpdates.jsx': 1, // 채널 새 소식 메시지 목록
    'app/src/components/ChatDesk.jsx': 1, // 채팅 탭 미리보기
    'app/src/components/AgentImport.jsx': 1, // 가져올 작업 목록
    'app/src/components/ReportHistory.jsx': 1, // 신고 내역
    'app/src/components/UserBlocks.jsx': 1, // 차단한 사용자
    'app/src/components/FlowPanel.jsx': 1, // 기다리는 질문 글
    'app/src/dialogs/MyTurnDialog.jsx': 1, // 내 차례
    'app/src/dialogs/AccountDelete.jsx': 1, // 넘길 권한 목록
    'app/src/dialogs/SpaceDialogs.jsx': 1, // 워크스페이스 구성원
    'app/src/dialogs/SessionSwitcher.jsx': 1, // 작업 전환기
    'app/src/dialogs/SoloShareDialog.jsx': 1, // 주인에게 묻기 구성원
    'app/src/dialogs/Settings.jsx': 3, // 봇 사용량 · 봇 기억 · 격리 실행
    'app/src/dialogs/SearchPalette.jsx': 2, // 메시지 찾기 · 스레드 답글 확인
    'mobile/src/ui/WorkspaceDecisionAction.jsx': 1, // 받는 사람 목록
    'mobile/src/ui/Setup.jsx': 1, // 처음 설정 동의 단계 채널 목록
    'mobile/src/ui/Me.jsx': 1, // 계정 삭제 넘길 권한 목록
  };
  for (const [file, n] of Object.entries(want)) assert.equal((read(file).match(/<RetryIcon\b/g) || []).length, n, file);
  // 폰 기본 플랫폼 시트: 줄을 누르면 Mac 의 목록을 다시 받아요. 오른쪽 값은 글자 대신 ↻
  assert.match(read('mobile/src/ui/Me.jsx'), /<NavRow title=\{t\('mobile\.me\.platformNoMacRetry'\)\} value=\{<Icon\.Refresh size=\{18\} \/>\} chevron=\{false\} onClick=\{\(\) => loadAis\(true\)\} \/>/);
  // 계정 삭제: 아래 단추 줄의 [다시 시도] 대신 실패 글 옆 ↻(Mac·폰 같음)
  assert.doesNotMatch(read('app/src/dialogs/AccountDelete.jsx'), /onClick=\{load\}>\{t\('common\.retry'\)\}/);
  assert.doesNotMatch(read('mobile/src/ui/Me.jsx'), /onClick=\{load\}>\{t\('common\.retry'\)\}/);
  // 따로 있던 큰 [다시 시도] 단추의 모양은 남기지 않아요
  assert.doesNotMatch(read('app/src/components/reports.css'), /rep-retry/);
});
