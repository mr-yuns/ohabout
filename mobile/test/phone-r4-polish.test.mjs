// 2026-12 r4 다듬기(소유자가 Mac 에서 본 결함과 같은 종류를 폰에서도): 플랫폼 이름엔 늘 아이콘(D12), 입력칸 글에 키보드 안내 없음,
// 줄·칩·칸의 왼쪽 끝이 화면 가장자리나 두 겹 여백으로 어긋나지 않음, 문단 기본 여백이 시트 머리 아래 빈 줄을 만들지 않음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const UI = new URL('../src/ui/', import.meta.url);
const jsx = readdirSync(UI).filter((f) => f.endsWith('.jsx')).map((f) => [f, read(`../src/ui/${f}`)]);
const rule = (css, sel) => new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[2] || '';

test('D12: 플랫폼 이름을 제목에 쓰는 시트는 그 앞에 플랫폼 아이콘(titleLead)', () => {
  for (const [file, src] of jsx) {
    for (const [tag] of src.matchAll(/<Sheet\b[^>]*>/g)) {
      const title = /title=\{([^}]*)\}/.exec(tag)?.[1] || '';
      // title 이 플랫폼 이름(aiLabelOf·aiName·botChip)을 담은 변수면 titleLead 의 PlatformIcon 이 같이 있어야 해요
      const named = /aiLabelOf|aiName|botChip/.test(title) || (title === 'title' && /const title = [^;]*(aiLabelOf|aiName|botChip)/.test(src));
      if (named) assert.match(tag, /titleLead=\{<PlatformIcon /, `${file}: ${tag.slice(0, 120)}`);
    }
  }
  const parts = read('../src/ui/parts.jsx');
  assert.match(parts, /className=\{`sheet-title\$\{titleLead \? ' has-lead' : ''\}`\}>\{titleLead\}\{title/);
  assert.match(read('../src/mobile.css'), /\.sheet-title\.has-lead \{ display: flex; align-items: center; gap: var\(--sp-2\); \}/, '아이콘과 제목 사이 간격');
});

test('D12: 설정 › 에이전트 연결 줄은 플랫폼 아이콘 · 이름 · 만든 곳 · 상태', () => {
  const src = read('../src/ui/AgentConnections.jsx');
  assert.match(src, /<div key=\{r\.id\} className="agent-conn-row" data-agent=\{r\.id\}>\s*\{\/\*[^*]*\*\/\}\s*<PlatformIcon id=\{r\.id\} label=\{r\.name\} size=\{22\} \/>/);
  const css = read('../src/mobile.css');
  assert.match(css, /\.agent-conn-row > \.agent-icon \{ flex: none; \}/);
  assert.match(css, /\.section-body > \.agent-conn-row \+ \.agent-conn-row::before \{[^}]*left: 50px;/, '나눔선은 아이콘 뒤 글 자리부터');
});

test('입력칸 자리 글(placeholder)에 키보드 안내(Enter·Esc·Shift·⌘·Ctrl)를 넣지 않음: 안내는 툴팁', () => {
  const keys = new Set();
  for (const [, src] of jsx) for (const m of src.matchAll(/placeholder=\{t\('([a-zA-Z0-9_.]+)'/g)) keys.add(m[1]);
  assert.ok(keys.size > 10, `자리 글 키 ${keys.size}개`);
  // 한국어 글의 영어 키 이름은 곧 키보드 안내예요. 영어 글의 Enter 는 동사(Enter a name)일 수 있어 조합키·기호·누르기만 봐요.
  const hint = { ko: /\b(Enter|Esc|Shift|Ctrl|Cmd|Return|Tab)\b|⌘|⌃|⇧/, en: /\b(Shift|Ctrl|Cmd|Alt|Esc)\b|⌘|⌃|⇧|\bpress\b/ };
  // chat.roomLink.placeholder('주소를 넣고 띄어쓰기'): 링크 여러 개를 나누는 형식 안내라 단축키가 아니에요(Mac 링크 칸과 같은 글).
  keys.delete('chat.roomLink.placeholder');
  for (const k of keys) {
    for (const [lang, t] of [['ko', ko], ['en', en]]) {
      const text = String(t(k, { name: 'X', label: 'X' }));
      assert.doesNotMatch(text, hint[lang], `${lang} ${k}: ${text}`);
    }
  }
});

test('왼쪽 끝 맞춤: 채널 탭 거르기 칩·새 채널 워크스페이스 칸·새 워크스페이스 줄·플랫폼 시트 모델 줄', () => {
  // 칩 줄은 안쪽 여백(--gut)만: 바깥 여백까지 더하면 첫 칩이 찾기 칸보다 한 칸 더 들어가요
  const chips = rule(read('../src/ui/chatsFidelity.css'), '.chats-screen .chat-chips');
  assert.match(chips, /margin: 8px var\(--right\) 8px var\(--left\);/);
  assert.doesNotMatch(chips, /--gut/);
  assert.match(rule(read('../src/mobile.css'), '.chat-chips'), /padding: var\(--sp-1\) var\(--gut\) var\(--sp-2\);/);
  // 새 채널 ① 단계의 워크스페이스 칸은 '몇 명 선택'·검색칸과 같은 --gut
  assert.match(read('../src/mobile.css'), /\n\.new-chat > \.field \{ padding: 12px var\(--gut\) 0; \}/);
  // 워크스페이스 시트의 [새 워크스페이스] 줄: 위 카드 줄(안쪽 16, 타일 32)과 같은 타일·글 자리
  const ws = read('../src/ui/workspaceSheet.css');
  assert.match(rule(ws, '.ws-group .ws-item'), /padding: 8px 16px;/);
  assert.match(rule(ws, '.ws-new'), /padding: 8px 16px;/);
  assert.match(rule(ws, '.ws-item .ws-tile'), /width: 32px; height: 32px;/);
  assert.match(rule(ws, '.ws-new-tile'), /width: 32px; height: 32px;/);
  // 플랫폼 시트: 모델 줄도 플랫폼 줄·머리글(--sp-2)과 같은 왼쪽 끝·체크 자리
  assert.match(read('../src/ui/aiChip.css'), /\.model-pane \.pick-sheet-list \.switch-row \{ padding-inline: var\(--sp-2\); \}/);
  // 채널 정보 › 모아보기: 칩 줄은 화면 끝까지, 첫 칩은 아래 줄 글(안쪽 4)과 같은 자리
  assert.match(rule(read('../src/ui/roomDetails.css'), '.room-details-collection .chat-chips'), /margin: 4px calc\(-1 \* var\(--gut\)\) 8px; padding-inline: calc\(var\(--gut\) \+ 4px\);/);
  // 채널 설정 › 진행 단계: 담당 역할 줄 글은 위 이름 칸의 글(안쪽 12 + 테두리 1)과 같은 자리
  assert.match(rule(read('../src/ui/roomSettings.css'), '.rs-stage-roles'), /padding: 0 4px 0 calc\(var\(--sp-3\) \+ 1px\);/);
  // 지금 단계의 [지금] 배지 줄은 배지 안쪽만큼 덜 들여 375 폭에서 "에이전트가 판단"이 두 줄로 접히지 않게
  assert.match(rule(read('../src/ui/roomSettings.css'), '.rs-stage-roles:has(> .rs-stage-now)'), /padding-left: calc\(var\(--sp-3\) \+ 1px - 6px\);/);
});

test('두 겹 선·두 개 꺾쇠 없음: 사람 줄 나눔선은 하나, 칩 안 select 는 자기 꺾쇠 하나', () => {
  const css = read('../src/mobile.css');
  assert.doesNotMatch(css, /\.sheet-people > li \+ li \{[^}]*border-top/, '줄마다 위 선을 또 그리면 공통 선(.rows > li + li::before)과 두 겹');
  assert.match(css, /\.rows\.sheet-people > li \+ li::before \{ left: calc\(4px \+ 2\.25rem \+ 12px\); \}/);
  assert.match(css, /\nselect:not\(\.chip-select select, \.task-pick select\) \{/, '새 작업 폴더 칩은 Icon.Down 하나만(기본 꺾쇠 그림을 빼요)');
  assert.match(read('../src/ui/HomeAi.jsx'), /<label className="chat-chip task-pick">[\s\S]*?<select [^>]*>[\s\S]*?<\/select>\s*<Icon\.Down size=\{14\} \/>/);
});

test('일찍 접히는 글·붙은 칸 없음: 승인 카드 제목, 빈 화면 글, 작업 흐름 카드', () => {
  // 승인 카드 제목은 ‹ 1/2 › 와 한 줄에 안 들어갈 때만 넘기기를 다음 줄로 보내고 제목은 아이콘 옆 한 줄을 다 써요(375 에서 두 줄로 접히던 것)
  const tasks = read('../src/ui/tasks.css');
  assert.match(rule(tasks, '.ai-dock .ap-card-head'), /flex-wrap: wrap;/);
  assert.match(rule(tasks, '.ai-dock .ap-card-head > b'), /flex: 1 1 max-content; max-width: calc\(100% - 36px\);/);
  assert.doesNotMatch(tasks, /@media \(max-width: 360px\) \{\s*\.ai-dock \.ap-card-head/);
  assert.match(rule(read('../src/mobile.css'), '.empty-text'), /text-wrap: balance;/);
  assert.match(read('../src/ui/roomSettings.css'), /\n\.field > \.rs-switches \{ margin-top: var\(--sp-3\); \}/);
});

test('시트 안 작은 머리글(sheet-label)은 문단 기본 여백 없이: 시트 제목 아래 빈 줄이 생기지 않게', () => {
  assert.match(rule(read('../src/ui/rowActions.css'), '.sheet-label'), /^ margin: 0; padding: 8px 8px 4px;/);
});

test('알림 화면: 판정·질문 줄도 앞 아이콘 자리와 나눔선 하나(스레드·에이전트 줄과 같은 왼쪽 끝)', () => {
  assert.match(read('../src/ui/Activity.jsx'), /<article className="activity-work">\s*<KindIcon icon=\{question \? 'Question' : 'CheckAll'\} tone=\{question \? 'accent' : 'warn'\} \/>/);
  const css = read('../src/ui/activity.css');
  assert.match(css, /\.activity-feed \.section-body > \* \+ \.activity-work \{ border-top: 0; \}/, 'mobile.css 의 줄 위 테두리와 두 겹이 되지 않게');
  assert.match(css, /\.activity-feed \.section-body > \* \+ \.activity-work::before \{ left: 68px; right: 20px; \}/);
  assert.doesNotMatch(css, /\.activity-work \+ \.activity-work::before/);
});
