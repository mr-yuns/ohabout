// 세션 정보 칸의 "환경"(브랜치)과 "변경 사항"(폴더별 +추가 −삭제, 바뀐 파일)을 그 폴더에서 읽기 전용 git 명령으로 셉니다.
// 폴더는 화면이 보내지 않고 메인 프로세스가 그 세션·채널의 폴더로만 정합니다(main.mjs 의 solo:gitInfo·ai:gitInfo).
// - 명령: rev-parse(저장소인지·브랜치), diff --numstat HEAD(커밋 전 변경, 커밋이 없으면 --cached 와 작업 트리), status --porcelain(새 파일)
// - 저장소의 설정이 프로그램을 띄우지 않게 막습니다: 보호 환경(workspaceGit.mjs guardEnv: fsmonitor·훅·하위 모듈·개체 받아 오기 끔, 잠금 없음,
//   물려받은 GIT_* 뺌), diff 는 --no-ext-diff·--no-textconv, 작업 폴더를 읽는 명령은 그 폴더의 git 이 읽는 설정의 필터를 모두 끔.
// - 시간 제한 3초, 출력 1MB, 파일 200개까지. 저장소가 아니거나 git 이 없으면 null, 시간·출력을 넘겨 다 읽지 못하면 던져요(화면이 '없음'으로 보이지 않게).
// 해석은 순수 함수입니다(시험: test/sessionInfo.test.mjs).
import { FILTER_LIST, guardEnv, guardNames } from './workspaceGit.mjs';
import { execFile } from 'node:child_process';
import { sandboxedGit } from './gitSandbox.mjs';
import { lfsDiff, numstatWithLfs } from './lfsFiles.mjs';

export const GIT_FILES_MAX = 200;

// 이름은 늘 -z 로 읽어요: 그냥 읽으면 git 이 한글·따옴표·빈칸이 든 이름을 "\354\203…" 처럼 바꿔 줘요(core.quotePath).
/** git status --porcelain=v1 -z → Map(경로 → { x, y, orig? }) (이름 바꾸기는 "XY 새\0옛\0") */
export function parseStatusZ(text) {
  const out = new Map();
  const list = String(text || '').split('\0');
  for (let i = 0; i < list.length; i++) {
    const rec = list[i];
    if (rec.length < 4 || rec[2] !== ' ') continue;
    const x = rec[0];
    const y = rec[1];
    const path = rec.slice(3);
    const entry = { x, y };
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') entry.orig = list[++i] || '';
    out.set(path, entry);
  }
  return out;
}

/** git diff --numstat -z → Map(새 경로 → { added, removed, binary, old? }) */
export function parseNumstatZ(text) {
  const out = new Map();
  const list = String(text || '').split('\0');
  for (let i = 0; i < list.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(list[i]);
    if (!m) continue;
    let path = m[3];
    let old;
    if (!path) { old = list[++i] || ''; path = list[++i] || ''; } // 이름 바꾸기: 빈 칸 뒤에 옛·새 경로
    if (!path) continue;
    const binary = m[1] === '-';
    out.set(path, { added: binary ? 0 : Number(m[1]), removed: binary ? 0 : Number(m[2]), binary, ...(old ? { old } : {}) });
  }
  return out;
}

/** numstat -z 결과들(커밋이 없으면 스테이지·작업 트리 둘) → [{ path, added, removed, binary? }]. 같은 파일은 한 줄로 더해요. */
export function changedOf(...texts) {
  const out = new Map();
  for (const text of texts) for (const [path, n] of parseNumstatZ(text)) {
    const had = out.get(path);
    out.set(path, { path, added: n.added + (had?.added || 0), removed: n.removed + (had?.removed || 0), ...(n.binary || had?.binary ? { binary: true } : {}) });
  }
  return [...out.values()];
}

/** git status --porcelain=v1 -z 결과 → 새 파일(추적하지 않는 것) 경로들 */
export const untrackedOf = (text) => [...parseStatusZ(text)].filter(([, s]) => s.x === '?').map(([path]) => path);

/** 바뀐 파일과 새 파일을 합쳐 폴더 하나의 변경 요약으로. → { files, added, removed, more } */
export function summarizeChanges(numstat, untracked = [], max = GIT_FILES_MAX) {
  const seen = new Set(numstat.map((f) => f.path));
  const all = [...numstat, ...untracked.filter((p) => !seen.has(p)).map((path) => ({ path, added: 0, removed: 0, untracked: true }))];
  const added = all.reduce((n, f) => n + f.added, 0);
  const removed = all.reduce((n, f) => n + f.removed, 0);
  return { files: all.slice(0, max), added, removed, more: Math.max(0, all.length - max) };
}

/** git 이 끝까지 답하지 못한 실패(시간 초과·강제 종료·출력 넘침)면 오류, 저장소가 아니거나 커밋이 없는 것처럼 git 이 답한 것이면 null */
export const gitError = (e) => (e && (e.killed || e.signal || e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') ? Object.assign(new Error('git'), { code: 'git_unread' }) : null);

// env: 보호 환경(guardEnv). 하위 모듈로 들어가지 않아요(들어가면 하위 모듈의 .git 이 가리키는 config 로 git 이 하나 더 떠 그 필터가 돌 수 있음).
// git 은 Seatbelt 안에서(gitSandbox.mjs, git 과 그 하위 명령만 실행). 감쌀 수 없으면 부르지 않고 null(모름).
function git(dir, args, { timeout = 3000, env = guardEnv(process.env) } = {}) {
  let cmd;
  try { cmd = sandboxedGit(['-C', dir, ...args]); } catch { return Promise.resolve(null); }
  return new Promise((resolve, reject) => {
    execFile(cmd.file, cmd.args, { timeout, maxBuffer: 1024 * 1024, env }, (err, stdout) => { const bad = gitError(err); if (bad) reject(bad); else resolve(err ? null : String(stdout)); });
  });
}

/** 폴더 하나의 git 정보: 저장소가 아니면 null, 읽지 못하면 던짐. → { branch, files, added, removed, more } */
export async function gitInfo(dir, { run = git } = {}) {
  if (!dir) return null;
  const inside = await run(dir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.trim() !== 'true') return null;
  const branch = ((await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])) || '').trim();
  // 작업 폴더를 읽는 명령은 필터를 모두 꺼요: 에이전트가 손댄 폴더의 .gitattributes·.git 이 고른 필터를 이 앱 권한으로 돌리지 않게(docs/ACP.md).
  // 필터 목록을 얻지 못하면(확인하지 못함) 작업 폴더를 읽지 않아요.
  const names = guardNames(await run(dir, FILTER_LIST));
  if (!names) return null;
  const off = { env: guardEnv(process.env, names.filters, names.hooks) };
  const diff = (...rest) => run(dir, ['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', ...rest], off);
  const lfs = names.filters.includes('lfs') ? await lfsDiff({ cwd: dir, env: off.env }, { rev: 'HEAD' }) : new Map(); // LFS 파일은 줄을 세지 않고, 내용이 그대로면 넣지 않아요
  const head = await numstatWithLfs(lfs, (spec) => diff('-M', 'HEAD', ...spec));
  const changed = head === null ? changedOf(await diff('--cached'), await diff()) : changedOf(head); // null: 아직 커밋이 없음
  const statusOf = (mode) => run(dir, ['status', '--porcelain=v1', '-z', `--untracked-files=${mode}`, '--ignore-submodules=all'], off);
  const status = await statusOf('all').catch(() => statusOf('normal')); // 새 파일이 아주 많으면 새 폴더를 한 줄로 묶어 한 번 더(gitReview.mjs changes 와 같음)
  return { branch: branch === 'HEAD' ? '' : branch, ...summarizeChanges(changed, untrackedOf(status)) };
}

/** git for-each-ref --format=%(refname:short) 결과 → 브랜치 이름들(origin/HEAD 같은 가리킴은 빼고, 같은 이름은 한 번) */
export function parseRefs(text) {
  const seen = new Set();
  return String(text || '').split('\n').map((l) => l.trim()).filter((n) => n && !/(^|\/)HEAD$/.test(n) && !n.startsWith('-') && !seen.has(n) && seen.add(n));
}
/** git log --format=%H%x09%s 결과 → [{ sha, title }] */
export function parseLog(text) {
  return String(text || '').split('\n').map((l) => /^([0-9a-f]{7,64})\t(.*)$/i.exec(l)).filter(Boolean).map((m) => ({ sha: m[1], title: m[2].slice(0, 200) }));
}
/** 기준 브랜치 후보의 차례: main·master·develop 을 앞에, 지금 브랜치는 뺌(그 자신과 견줄 수 없음) */
export function baseCandidates(branches, current = '') {
  const pref = (n) => { const i = ['main', 'master', 'develop', 'origin/main', 'origin/master', 'origin/develop'].indexOf(n); return i < 0 ? 99 : i; };
  return branches.filter((b) => b !== current).map((b, i) => ({ b, i })).sort((x, y) => pref(x.b) - pref(y.b) || x.i - y.i).map((x) => x.b);
}

/**
 * Codex /review 의 대상 고르기에 쓸 브랜치와 최근 커밋(읽기 전용 git). 저장소가 아니면 null, 읽지 못하면 던짐.
 * → { branch(지금), branches(기준 후보, 최근 커밋 순 50개까지), commits([{ sha, title }] 30개까지) }
 */
export async function gitRefs(dir, { run = git } = {}) {
  if (!dir) return null;
  const inside = await run(dir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.trim() !== 'true') return null;
  const branch = ((await run(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])) || '').trim();
  const refs = parseRefs(await run(dir, ['for-each-ref', '--sort=-committerdate', '--count=60', '--format=%(refname:short)', 'refs/heads', 'refs/remotes']));
  const commits = parseLog(await run(dir, ['log', '-n', '30', '--no-show-signature', '--format=%H%x09%s']));
  return { branch: branch === 'HEAD' ? '' : branch, branches: baseCandidates(refs, branch).slice(0, 50), commits };
}
