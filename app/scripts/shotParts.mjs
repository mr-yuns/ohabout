// 촬영용 지어낸 에이전트가 보여 주는 진행 조각(생각·도구·고친 파일·답). 실제 앱이 쓰는 liveFeed 로 만들어 화면이 진짜 조각 모양을 그려요.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
