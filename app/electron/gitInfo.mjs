// 세션 정보 칸의 "환경"(브랜치)과 "변경 사항"(폴더별 +추가 −삭제, 바뀐 파일)을 그 폴더에서 읽기 전용 git 명령으로 셉니다.
// 폴더는 화면이 보내지 않고 메인 프로세스가 그 세션·채널의 폴더로만 정합니다(main.mjs 의 solo:gitInfo·ai:gitInfo).
// - 명령: rev-parse(저장소인지·브랜치), diff --numstat HEAD(커밋 전 변경, 커밋이 없으면 --cached 와 작업 트리), status --porcelain(새 파일)
// - 저장소의 설정이 프로그램을 띄우지 않게 막습니다: 보호 환경(workspaceGit.mjs guardEnv: fsmonitor·훅·하위 모듈·개체 받아 오기 끔, 잠금 없음,
//   물려받은 GIT_* 뺌), diff 는 --no-ext-diff·--no-textconv, 작업 폴더를 읽는 명령은 그 폴더의 git 이 읽는 설정의 필터를 모두 끔.
// - 시간 제한 3초, 출력 1MB, 파일 200개까지. 저장소가 아니거나 git 이 없으면 null.
// 해석은 순수 함수입니다(시험: test/sessionInfo.test.mjs).
import { FILTER_LIST, guardEnv, guardNames } from './workspaceGit.mjs';
import { execFile } from 'node:child_process';
import { sandboxedGit } from './gitSandbox.mjs';

export const GIT_FILES_MAX = 200;

/** git diff --numstat 결과 → [{ path, added, removed, binary? }] (이름 바꾸기는 새 이름으로) */
export function parseNumstat(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(line);
    if (!m) continue;
    let path = m[3];
    const ren = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path) || /^()(.*) => (.*)()$/.exec(path);
    if (ren) path = `${ren[1]}${ren[3]}${ren[4]}`.replace(/\/\//g, '/');
    const binary = m[1] === '-';
    out.push({ path, added: binary ? 0 : Number(m[1]), removed: binary ? 0 : Number(m[2]), ...(binary ? { binary: true } : {}) });
  }
  return out;
}

/** git status --porcelain=v1 결과 → 새 파일(추적하지 않는 것) 경로들 */
export function parseUntracked(text) {
  return String(text || '').split('\n').filter((l) => l.startsWith('?? ')).map((l) => l.slice(3).replace(/^"(.*)"$/, '$1')).filter(Boolean);
}

/** 바뀐 파일과 새 파일을 합쳐 폴더 하나의 변경 요약으로. → { files, added, removed, more } */
export function summarizeChanges(numstat, untracked = [], max = GIT_FILES_MAX) {
  const seen = new Set(numstat.map((f) => f.path));
  const all = [...numstat, ...untracked.filter((p) => !seen.has(p)).map((path) => ({ path, added: 0, removed: 0, untracked: true }))];
  const added = all.reduce((n, f) => n + f.added, 0);
  const removed = all.reduce((n, f) => n + f.removed, 0);
  return { files: all.slice(0, max), added, removed, more: Math.max(0, all.length - max) };
}

// env: 보호 환경(guardEnv). 하위 모듈로 들어가지 않아요(들어가면 하위 모듈의 .git 이 가리키는 config 로 git 이 하나 더 떠 그 필터가 돌 수 있음).
// git 은 Seatbelt 안에서(gitSandbox.mjs, git 과 그 하위 명령만 실행). 감쌀 수 없으면 부르지 않고 null(모름).
function git(dir, args, { timeout = 3000, env = guardEnv(process.env) } = {}) {
  let cmd;
  try { cmd = sandboxedGit(['-C', dir, ...args]); } catch { return Promise.resolve(null); }
  return new Promise((resolve) => {
    execFile(cmd.file, cmd.args, { timeout, maxBuffer: 1024 * 1024, env }, (err, stdout) => resolve(err ? null : String(stdout)));
  });
}

/** 폴더 하나의 git 정보: 저장소가 아니면 null. → { branch, files, added, removed, more } */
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
  let numstat = await run(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '-M', 'HEAD'], off);
  if (numstat === null) numstat = [await run(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--cached'], off), await run(dir, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'], off)].filter(Boolean).join('\n'); // 아직 커밋이 없음
  const status = await run(dir, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=all'], off);
  return { branch: branch === 'HEAD' ? '' : branch, ...summarizeChanges(parseNumstat(numstat), parseUntracked(status)) };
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
 * Codex /review 의 대상 고르기에 쓸 브랜치와 최근 커밋(읽기 전용 git). 저장소가 아니면 null.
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
