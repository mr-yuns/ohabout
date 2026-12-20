// 촬영용 지어낸 에이전트가 보여 주는 진행 조각(생각·도구·고친 파일·답). 실제 앱이 쓰는 liveFeed 로 만들어 화면이 진짜 조각 모양을 그려요.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { projectDirName } from '../electron/sessionFiles.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';

const lines = (sign, n, text) => Array.from({ length: n }, (_, i) => `${sign}${text(i)}`).join('\n');

/** 조각을 모으는 feed: 시계는 직접 돌려 생각 시간을 정해요. */
function collector() {
  const parts = [];
  let t = 0;
  const feed = liveFeed((p) => { const i = parts.findIndex((x) => x.id === p.id); if (i < 0) parts.push(p); else parts[i] = p; }, { now: () => t, persist: false });
  return { feed, parts, tick: (ms) => { t += ms; } };
}
const tool = (feed, id, label, target, group, name, { input = '', output = '', status = 'done', exit } = {}) => {
  feed.tool(id, { tool: name, label, target, group, input });
  feed.toolDone(id, { status, output, ...(exit !== undefined ? { exit } : {}) });
};
// 읽기·찾기·명령 한 줄씩 (Claude Code 가 쓰는 라벨과 같게)
export const read = (feed, id, file) => tool(feed, id, '파일 읽기', file, 'read', 'Read');
export const search = (feed, id, what) => tool(feed, id, '코드 찾기', what, 'search', 'Grep');
export const run = (feed, id, command, o) => tool(feed, id, '명령 실행', command, 'command', 'Bash', { input: command, ...o });

// 배포 스크립트에 롤백 단계 넣기: 생각 → 읽기 2개 → 중간 글 → 명령 → 고친 파일 → 명령 2개(하나 실패) → 새 파일, 그리고 답 글
const DEPLOY_ANSWER = '배포가 실패하면 바로 직전 버전으로 되돌리도록 했어요.\n\n- `helm upgrade` 에 `--atomic --timeout 5m` 을 붙였어요.\n- 그래도 상태 확인이 실패하면 `helm rollback` 으로 직전 버전으로 돌아가요.\n- 되돌린 뒤에는 종료 코드 1로 끝나서 파이프라인이 실패로 보여요.\n\n처음 `bash -n` 은 줄 끝 공백 때문에 실패해서 고친 뒤 다시 확인했어요.';
function deployTurn(feed, tick = () => {}) {
  feed.thinking('deploy.sh 가 helm upgrade 만 하고 있어요. --atomic 을 쓰거나 실패 시 helm rollback 을 호출하는 단계를 넣으면 돼요.');
  tick(8000);
  feed.part();
  read(feed, 'r1', 'scripts/deploy.sh');
  read(feed, 'r2', 'scripts/lib.sh');
  // 중간 글: 끝난 차례를 접으면(보기 방식 간단히) 도구·생각과 함께 "작업함 · 3분 12초" 안으로 들어가요.
  feed.text('지금은 `helm upgrade` 만 하고 실패를 확인하지 않아요. 직전 배포 번호를 먼저 보고 되돌리는 단계를 넣을게요.');
  feed.part();
  run(feed, 'c1', 'helm history api -n prod --max 3', { output: 'REVISION  STATUS\n41  deployed' });
  feed.diff('e1', 'scripts/deploy.sh', `${lines('-', 4, (i) => `  helm upgrade api ./chart --set image.tag=$TAG # ${i}`)}\n${lines('+', 18, (i) => `  step ${i + 1}: 배포 단계 ${i + 1}`)}`, { status: 'done' });
  run(feed, 'c2', 'shellcheck scripts/deploy.sh', { output: '' });
  run(feed, 'c3', 'bash -n scripts/deploy.sh', { status: 'error', exit: 2, output: 'scripts/deploy.sh: line 31: syntax error: unexpected end of file' });
  feed.diff('e2', 'scripts/rollback.sh', lines('+', 26, (i) => `rollback step ${i + 1}`), { status: 'done', created: true });
}

/** 작업 화면 촬영용(Kiro 의 "배포 스크립트에 롤백 단계 넣기") 한 차례의 기록 줄. took: 접은 줄의 "작업함 · 3분 12초" */
export function kiroRows(startMs) {
  const { feed, parts, tick } = collector();
  deployTurn(feed, tick);
  return [
    // 앞선 짧은 차례(지난 답의 동작은 가리킬 때만, 마지막 답의 동작은 늘 보이는 모습 촬영용)
    { type: 'me', text: '배포 스크립트가 어디에 있는지 알려 줘.', at: new Date(startMs - 240e3).toISOString() },
    { type: 'ai', text: '`scripts/deploy.sh` 에 있어요. 마지막 줄에서 `helm upgrade` 를 불러요.', at: new Date(startMs - 220e3).toISOString(), took: 20e3, usage: { used: 6000, window: 200000 } },
    { type: 'me', text: '배포 스크립트에 실패하면 이전 버전으로 되돌리는 단계를 넣어 줘.', at: new Date(startMs).toISOString() },
    { type: 'ai', text: DEPLOY_ANSWER, at: new Date(startMs + 192e3).toISOString(), took: 192e3, parts, usage: { used: 24000, window: 200000 } },
  ];
}

/** 채널 작업 공간 촬영용: 같은 차례를 진행으로 보이고 답 글을 돌려줘요(끝나면 기록 줄이 되어 접은 줄로 보임). */
export async function deployLive(onPart, wait = 1500) {
  let t = 0;
  deployTurn(liveFeed(onPart, { persist: false, now: () => t }), (ms) => { t += ms; });
  await new Promise((r) => setTimeout(r, wait));
  return DEPLOY_ANSWER;
}

/** 에이전트 홈 촬영용(Codex 의 cart.js 작업): 실행 중에 조각을 보이고 승인을 기다려요. cwd 를 주면 고친 파일에 실제 경로를 붙여요(변경 사항 창의 이번 차례). */
export function cartLive(onPart, cwd = '') {
  let t = 0;
  const at = (file) => (cwd ? { path: join(cwd, file) } : {});
  const feed = liveFeed(onPart, { persist: false, now: () => t });
  feed.thinking('계산이 어디서 이뤄지는지 먼저 찾고, 기존 시험이 있는지 확인해야 해요. total() 이 line.price 만 더하는지 봐요.');
  t += 6000;
  feed.part();
  read(feed, 'r1', 'src/cart.js');
  read(feed, 'r2', 'src/cart.test.js');
  search(feed, 's1', '"total("');
  read(feed, 'r3', 'package.json');
  feed.text('`total()` 이 `line.price` 만 더하고 있었어요. `price × qty` 로 바꾸고, 수량이 2개 이상인 경우를 시험에 더했어요. 이제 시험을 돌려 볼게요.');
  feed.part();
  feed.diff('e1', 'src/cart.js', '-  return lines.reduce((s, l) => s + l.price, 0);\n+  return lines.reduce((s, l) => s + l.price * l.qty, 0);', { status: 'done', ...at('src/cart.js') });
  feed.diff('e2', 'src/cart.test.js', '+test("수량이 2개 이상이면 곱해서 더해요", () => {\n+  expect(total([{ price: 500, qty: 2 }])).toBe(1000);\n+});', { status: 'done', created: true, ...at('src/cart.test.js') });
}

/** 작업 화면 "일하는 중": 읽기·찾기·할 일 뒤에 명령 하나가 도는 중이에요. */
export function workLive(onPart, onProgress = null) {
  let t = 0;
  const feed = liveFeed(onPart, { persist: false, now: () => t });
  feed.thinking('주문 확정 → 재고 차감 → 가격 캐시 무효화 순서가 맞는지 봐야 해요. 지금은 무효화가 먼저 일어나는 경로가 있어요.');
  t += 11000;
  feed.part();
  read(feed, 'r1', 'src/pay/cache.ts');
  read(feed, 'r2', 'src/pay/checkout.ts');
  search(feed, 's1', '"invalidate("');
  search(feed, 's2', '"onOrderPlaced"');
  run(feed, 'c1', 'git log -5 --oneline src/pay', { output: 'a1b2c3 결제 캐시 정리' });
  feed.plan([{ text: '무효화가 먼저 일어나는 경로 찾기', status: 'completed' }, { text: 'checkout.ts 에서 순서 바꾸기', status: 'completed' }, { text: '시험 더하기', status: 'in_progress' }, { text: '빌드와 시험 돌리기', status: 'pending' }]);
  feed.diff('e1', 'src/pay/checkout.ts', '-  invalidate();\n+  place();\n+  invalidate();', { status: 'done' });
  feed.diff('e2', 'src/pay/cache.test.ts', '+test("주문 확정 뒤에 캐시를 비워요", () => {});', { status: 'done' });
  feed.tool('c2', { tool: 'Bash', label: '명령 실행', target: 'npm run build', group: 'command', input: 'npm run build' });
  onProgress?.('명령을 실행하는 중 · npm run build');
}

// ---------- 변경 사항 창 촬영용 git 저장소(real-shop)
// 촬영 스크립트의 git 은 사용자 설정(전역·시스템)을 읽지 않아요(훅·필터가 돌지 않게).
const shotGit = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=shot@example.com', '-c', 'user.name=shot', '-c', 'commit.gpgsign=false', ...args], {
  cwd, encoding: 'utf8', timeout: 20000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), HOME: dirname(cwd), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
});
const put = (dir, file, text) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
const CART = (total, format) => `// 장바구니 계산
export function total(lines) {
${total}
}

export function count(lines) {
  return lines.reduce((n, l) => n + l.qty, 0);
}

export function isEmpty(lines) {
  return lines.length === 0;
}

export function discount(sum, rate) {
  if (!rate) return sum;
  return Math.round(sum * (1 - rate));
}

export function shipping(sum) {
  return sum >= 30000 ? 0 : 3000;
}

export function format(won) {
${format}
}
`;
const TOTAL_OLD = '  return lines.reduce((s, l) => s + l.price, 0);';
const TOTAL_NEW = '  // 수량을 곱해서 더해요\n  return lines.reduce((s, l) => s + l.price * l.qty, 0);';
const FORMAT_OLD = '  return `${won}원`;';
const FORMAT_NEW = '  return `${won.toLocaleString(\'ko-KR\')}원`;';

/** 이미 있는 저장소(작업 공간 worktree 포함)에 커밋하지 않은 변경: cart.js 의 앞 묶음은 스테이징, 뒤 묶음은 아직, 새 시험 파일 하나. */
export function shotChanges(dir) {
  put(dir, 'src/cart.js', CART(TOTAL_NEW, FORMAT_OLD));
  shotGit(dir, 'add', 'src/cart.js');
  put(dir, 'src/cart.js', CART(TOTAL_NEW, FORMAT_NEW));
  put(dir, 'src/cart.test.js', 'import { total } from "./cart.js";\n\ntest("수량이 2개 이상이면 곱해서 더해요", () => {\n  expect(total([{ price: 500, qty: 2 }])).toBe(1000);\n});\n');
}

/** real-shop 을 실제 git 저장소로: main 에 첫 커밋, fix/cart-total 가지에 커밋 하나(기준 브랜치와 비교), 그리고 커밋하지 않은 변경. */
export function shotRepo(dir) {
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  shotGit(dir, 'init', '-q', '-b', 'main');
  put(dir, 'README.md', '# real-shop\n\n작은 쇼핑몰 예제예요.\n');
  put(dir, 'src/cart.js', CART(TOTAL_OLD, FORMAT_OLD));
  put(dir, 'src/money.js', 'export const WON = "원";\n');
  shotGit(dir, 'add', '.');
  shotGit(dir, 'commit', '-qm', 'init');
  shotGit(dir, 'checkout', '-q', '-b', 'fix/cart-total');
  put(dir, 'src/money.js', 'export const WON = "원";\nexport const round = (n) => Math.round(n / 10) * 10;\n');
  shotGit(dir, 'commit', '-qam', 'money: round');
  shotChanges(dir);
}

// ---------- 에이전트 진행 표시 촬영(설계 agent-visibility): 백그라운드 작업판·한도 기다림·이어 가기. 실제 앱의 liveFeed 와 작업판 칸 모양 그대로.
//   [작업판]       차례가 돌고 보조 에이전트 3개 + 그 아래 명령 하나가 백그라운드에서 돎(하나는 승인 기다림). 멈출 때까지 기다림
//   [작업판 끝]    같은 작업을 띄운 뒤 차례가 끝남(접힌 차례 + 입력칸 위 작업판, 보조 에이전트는 계속 돎)
//   [작업판 실패]  끝난 뒤 하나는 실패·하나는 한도로 멈춤·하나는 잘 끝남(30초 안)
//   [한도]         한도로 멈춘 차례(오전 몇 시에 이어서): 보조 에이전트 3개도 한도로 멈춤 → 입력칸 위 기다림 카드
//   이어 가기 말(사용 한도가 풀렸습니다…)  한도 뒤 이어 간 차례: 작업을 다시 돌리고 답을 씀
//   [작업판 이어]  (설계 agent-activity 단계 A) 차례가 끝난 뒤 보조 에이전트가 파일을 두 묶음(3개·2개) 고치고 모두 끝나, Claude Code 가 스스로 이어 답함
//                  (그 답 카드에 차례 사이 편집이 합쳐짐 + "끝남" 줄). 실제 orchestrator 의 bgEdit(되돌리기 보관)·liveTurn 길을 그대로 탐
//   [작업판 사이]  같은 편집 두 묶음 뒤 끝남(스스로 답하지 않음): 다음 내 말 앞에 회색 한 줄로 남음
const MIN = 60e3;
function visBoard(mode, now = Date.now()) {
  const step = (id, label, target, group, status) => ({ id, label, target, group, status });
  const a = (id, tu, title, extra = {}) => ({ id, kind: 'agent', title, agent: 'general-purpose', state: 'running', toolUseId: tu, startedAt: now - 4.2 * MIN, lastAt: now - 8e3, tools: 23, steps: [], ...extra });
  const base = [
    a('a1', 'tu-a1', '기준 측정 비교', { summary: '로그 파일을 비교하는 중', lastTool: 'Bash', steps: [step('s1', '파일 읽기', 'bench/base.json', 'read', 'done'), step('s2', '코드 찾기', 'measure(', 'search', 'done'), step('s3', '명령 실행', 'node bench/compare.mjs', 'command', 'running')] }),
    a('a2', 'tu-a2', '폰 화면 점검', { state: 'waiting', startedAt: now - 2.6 * MIN, lastAt: now - 31e3, tools: 9, summary: '스크린샷을 찍어 간격을 재는 중', steps: [step('p1', '명령 실행', 'node scripts/ui-shot.mjs', 'command', 'running')] }),
    a('a3', 'tu-a3', '문서 링크 확인', { startedAt: now - 1.4 * MIN, lastAt: now - 3e3, tools: 14, summary: '깨진 링크 2개를 찾음', steps: [step('d1', '파일 읽기', 'docs/remote-ai.md', 'read', 'done'), step('d2', '웹', 'https://code.claude.com/docs', 'web', 'running')] }),
    { id: 'b1', kind: 'shell', title: '촬영 묶음 실행', parent: 'a1', state: 'running', startedAt: now - 2.05 * MIN, lastAt: now - 12e3, steps: [] },
  ];
  if (mode === 'run' || mode === 'done') return base;
  if (mode === 'fail') return [
    { ...base[0], state: 'done', endedAt: now - 12e3, result: '기준보다 3% 빨라졌어요' },
    { ...base[1], state: 'failed', endedAt: now - 40e3, error: 'ui-shot.mjs 가 종료 코드 1로 끝났어요' },
    { ...base[2], state: 'limit', endedAt: now - 55e3, error: 'rate_limit' },
    { ...base[3], state: 'stopped', endedAt: now - 70e3 },
  ];
  if (mode === 'limit') return base.slice(0, 3).map((x) => ({ ...x, state: 'limit', endedAt: now - 2 * MIN, error: 'rate_limit' }));
  if (mode === 'resume') return base.slice(0, 3).map((x, i) => ({ ...x, startedAt: now - (40 + i * 7) * 1e3, lastAt: now - 4e3, tools: 3 + i, summary: ['측정을 다시 시작하는 중', '멈춘 화면부터 다시 찍는 중', '남은 링크를 확인하는 중'][i] }));
  return [];
}
const AGENT_PARTS = [['tu-a1', 'a1', '기준 측정 비교'], ['tu-a2', 'a2', '폰 화면 점검'], ['tu-a3', 'a3', '문서 링크 확인']];
const BG_BATCHES = [['src/ui/Composer.jsx', 'src/ui/mobile.css', 'docs/remote-ai.md'], ['bench/compare.mjs', 'docs/agent-flow.md']];
// 차례가 끝난 뒤의 백그라운드 편집(받을 곳이 없을 때의 길: claudeLive.idle(scope).onEdit → orchestrator.bgEdit, 5초 잠잠하면 한 묶음)
async function visAfter(o, reply) {
  const idle = o.live?.idle?.(o.scope);
  const cwd = o.cwd || '';
  if (!idle?.onEdit || !cwd) return;
  for (const batch of BG_BATCHES) {
    for (const rel of batch) {
      const path = join(cwd, rel);
      mkdirSync(dirname(path), { recursive: true });
      try { writeFileSync(path, '// before\n', { flag: 'wx' }); } catch {}
      idle.onEdit(path);
      writeFileSync(path, `// after ${Date.now()}\n`);
    }
    await new Promise((r) => setTimeout(r, 5600));
  }
  const now = Date.now();
  try { o.live.onTasks?.(o.scope, visBoard('done', now).slice(0, 3).map((x, i) => ({ ...x, state: 'done', endedAt: now - (3 - i) * 1e3, lastAt: now - (3 - i) * 1e3 }))); } catch {}
  if (reply) try { o.live.onUnprompted?.(o.scope); } catch {}
}
// 스스로 이어 답한 차례(soloRunner.liveTurn → 빈 말 + attach): 파일 하나를 더 고치고 결과를 정리
export async function visAuto(o) {
  const feed = liveFeed(o.onPart, { persist: false });
  feed.tool('q1', { tool: 'Read', label: '파일 읽기', target: 'bench/result.json', group: 'read' });
  feed.toolDone('q1', { status: 'done' });
  const path = join(o.cwd || '', 'bench/README.md');
  if (o.cwd) { mkdirSync(dirname(path), { recursive: true }); try { writeFileSync(path, '# bench\n', { flag: 'wx' }); } catch {} o.onEdit?.(path); writeFileSync(path, '# bench\n\n기준보다 3% 빨라졌어요.\n'); o.onEditDone?.(path); }
  const text = '세 작업이 모두 끝났어요.\n- 기준 측정: 기준보다 3% 빨라졌어요.\n- 폰 화면: 간격이 어긋난 곳을 고쳤어요.\n- 문서: 깨진 링크 2개를 고쳤어요.';
  feed.text(text);
  return { text, sessionId: o.sessionId || 'shot-vis', parts: [] };
}
// 보조 에이전트 상세(설계 agent-activity P4) 촬영: 실제 Claude Code 처럼 <설정 폴더>/projects/<폴더>/<세션>/subagents/agent-<번호>.jsonl(+ .meta.json)을 써서
// 상세 패널이 실제 읽는 길(electron/ai/agentLog.mjs)로 그려지게 해요. 촬영 홈(HOME=임시 폴더)일 때만 씁니다.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function visAgentFiles(o, ended) {
  const home = homedir();
  if (!o.cwd || !UUID.test(o.sessionId || '') || !String(process.env.ROOM_TEST_PICK_FOLDER || '').startsWith(home + '/')) return;
  const dir = join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects', projectDirName(o.cwd));
  const sub = join(dir, o.sessionId, 'subagents');
  mkdirSync(sub, { recursive: true });
  const at = (s) => new Date(Date.now() - s * 1e3).toISOString();
  const prompt = '폰 앱의 대화 화면에서 입력칸 위 상태 띠와 작업 시트를 점검해 줘.\n\n1. scripts/ui-shot.mjs 로 밝은·어두운 화면을 찍어.\n2. 목록과 띠의 왼쪽 간격, 글자 크기, 줄 높이가 디자인 토큰과 맞는지 봐.\n3. 어긋난 곳은 고치고, 고친 파일과 까닭을 짧게 정리해.\n4. 촬영이 실패하면 오류 글을 그대로 남겨.\n\n다른 화면은 건드리지 마.';
  for (const [tu, id, title] of AGENT_PARTS) {
    const L = (type, content, extra = {}) => JSON.stringify({ type, uuid: `${id}-${Math.random().toString(36).slice(2, 8)}`, timestamp: at(200), isSidechain: true, agentId: id, message: { role: type, content }, ...extra });
    const file = join(o.cwd, 'src/ui/Composer.jsx');
    const lines = [
      L('user', prompt),
      L('assistant', [{ type: 'thinking', thinking: '바뀐 화면부터 찍고 기준과 비교해요.' }, { type: 'text', text: '바뀐 화면 세 곳을 먼저 찍고 기준 이미지와 비교할게요.' }, { type: 'tool_use', id: `${id}-r1`, name: 'Read', input: { file_path: file } }]),
      L('user', [{ type: 'tool_result', tool_use_id: `${id}-r1`, content: 'export function Composer() {}' }]),
      L('assistant', [{ type: 'tool_use', id: `${id}-g1`, name: 'Grep', input: { pattern: 'ai-task-strip', path: o.cwd } }]),
      L('user', [{ type: 'tool_result', tool_use_id: `${id}-g1`, content: 'src/ui/mobile.css:12' }]),
      L('assistant', [{ type: 'tool_use', id: `${id}-b1`, name: 'Bash', input: { command: 'node scripts/ui-shot.mjs --scenes shots/agent-activity-a.json', description: '화면 촬영' } }]),
      ...(ended ? [
        L('user', [{ type: 'tool_result', tool_use_id: `${id}-b1`, content: '촬영 6장 저장' }]),
        L('assistant', [{ type: 'tool_use', id: `${id}-e1`, name: 'Edit', input: { file_path: file, old_string: 'gap: 12px', new_string: 'gap: 16px' } }]),
        L('user', [{ type: 'tool_result', tool_use_id: `${id}-e1`, content: 'ok' }], { toolUseResult: { filePath: file, structuredPatch: [{ oldStart: 4, oldLines: 2, newStart: 4, newLines: 3, lines: ['-  gap: 12px;', '+  gap: 16px;', '+  padding-left: 16px;', ' }'] }] } }),
        L('assistant', [{ type: 'text', text: '입력칸 위 띠의 왼쪽 간격이 목록과 4px 어긋나 있어 맞췄어요.\n\n- 띠 왼쪽 간격을 목록과 같은 16px 로\n- 작업 시트 줄 높이를 44px 로' }]),
      ] : []),
    ];
    writeFileSync(join(sub, `agent-${id}.jsonl`), `${lines.join('\n')}\n`);
    writeFileSync(join(sub, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'general-purpose', description: title, toolUseId: tu, model: 'claude-sonnet-4-5', ...(ended ? { finished: true } : {}) }));
  }
}
export async function visRun(o, p) {
  const resume = p.startsWith('사용 한도가 풀렸습니다');
  const mode = resume ? 'resume' : p.includes('[작업판 실패]') ? 'fail' : p.includes('[작업판 끝]') || p.includes('[작업판 이어]') || p.includes('[작업판 사이]') ? 'done' : p.includes('[한도]') ? 'limit' : 'run';
  if (p.includes('[작업판 이어]') || p.includes('[작업판 사이]')) setTimeout(() => visAfter(o, p.includes('[작업판 이어]')).catch(() => {}), 400);
  const feed = liveFeed(o.onPart, { persist: false });
  const tasks = (list) => { try { o.live?.onTasks?.(o.scope, list); } catch {} };
  if (mode !== 'resume') {
    feed.thinking('기준 측정·폰 점검·문서 확인을 나눠서 동시에 돌리면 빨라요.');
    feed.part();
    feed.text('세 가지를 보조 에이전트에 나눠 백그라운드에서 돌릴게요.');
    feed.part();
  } else {
    feed.text('한도로 멈췄던 보조 에이전트 3개를 이어서 다시 돌릴게요.');
    feed.part();
  }
  for (const [tu, id, title] of AGENT_PARTS) {
    feed.tool(tu, { tool: 'Agent', label: '보조 에이전트', target: title, group: 'agent' });
    feed.task(tu, { id, state: mode === 'limit' ? 'failed' : mode === 'fail' ? { a1: 'completed', a2: 'failed', a3: 'failed' }[id] : 'running' });
    feed.toolDone(tu, { status: 'done', output: 'Async agent launched successfully.' });
  }
  tasks(visBoard(mode));
  try { visAgentFiles(o, mode === 'fail' || p.includes('[작업판 이어]') || p.includes('[작업판 사이]')); } catch {}
  if (mode === 'run') {
    feed.tool('m1', { tool: 'Bash', label: '명령 실행', target: 'npm run build', group: 'command', input: 'npm run build' });
    await new Promise((r) => o.signal?.addEventListener?.('abort', r));
    return { text: '', sessionId: o.sessionId };
  }
  if (mode === 'limit') {
    const resetAt = Date.now() + (2 * 60 + 13) * MIN;
    throw Object.assign(new Error('Claude couldn’t finish (rate_limit).'), { own: true, providerMessage: "You've hit your limit · resets 3:40am (Asia/Seoul)", limit: { resetAt, kind: 'five_hour' } });
  }
  const text = mode === 'resume' ? '한도가 풀려 멈췄던 곳부터 이어 가고 있어요. 보조 에이전트 3개가 다시 돌고 있고, 끝나면 결과를 모아 알려 드릴게요.'
    : mode === 'fail' ? '세 작업 중 기준 측정만 끝났어요. 폰 화면 점검은 촬영 스크립트가 실패했고, 문서 링크 확인은 사용 한도로 멈췄어요.'
      : '세 작업을 백그라운드에서 돌리고 있어요. 끝나는 대로 결과를 정리해 드릴게요.';
  feed.text(text);
  return { text, sessionId: o.sessionId || 'shot-vis', parts: [] };
}
