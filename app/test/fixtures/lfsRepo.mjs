// Git LFS 시험의 준비: 임시 HOME, 가짜 git-lfs, 포인터와 개체를 직접 만든 저장소(진짜 git-lfs 는 필요 없음). 실제 git 설정은 읽거나 바꾸지 않아요.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-lfs-')));
process.on('exit', () => rmSync(BASE, { recursive: true, force: true }));
const HOME = join(BASE, 'home');
const BIN = join(BASE, 'bin');
export const LFS_LOG = join(BASE, 'lfs.log');
mkdirSync(HOME);
mkdirSync(BIN);
writeFileSync(LFS_LOG, '');
writeFileSync(join(BIN, 'git-lfs'), `#!/bin/sh\nexec '${process.execPath}' '${fileURLToPath(new URL('./fake-git-lfs.mjs', import.meta.url))}' "$@"\n`);
chmodSync(join(BIN, 'git-lfs'), 0o755);
/** 시스템 git 설정에 lfs 필터가 있는지(GitHub 의 러너). 앱의 git 은 시험의 GIT_* 를 물려받지 않고 이 설정을 읽어서, "lfs 설정이 없는 Mac"은 흉내 낼 수 없어요 */
export const SYSTEM_LFS = (() => { try { return !!execFileSync('git', ['config', '--system', '--get-regexp', '^filter\\.lfs\\.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return false; } })();
// 진짜 git-lfs 가 깔린 Mac(GitHub 의 러너 등)에서도 "git-lfs 가 없는 Mac"을 만들어요: 시스템 git 설정을 읽지 않고, git-lfs 가 든 PATH 폴더는 그것만 뺀 링크 폴더로 바꿔요
const PATH = (process.env.PATH || '').split(delimiter).filter(Boolean).map((dir, i) => {
  if (!existsSync(join(dir, 'git-lfs'))) return dir;
  const own = join(BASE, `path${i}`);
  mkdirSync(own);
  for (const name of readdirSync(dir)) if (name !== 'git-lfs') symlinkSync(join(dir, name), join(own, name));
  return own;
}).join(delimiter);
Object.assign(process.env, { PATH, GIT_CONFIG_SYSTEM: '/dev/null', HOME, XDG_CONFIG_HOME: join(HOME, '.config'), GIT_CONFIG_GLOBAL: join(HOME, '.gitconfig'), FAKE_LFS_LOG: LFS_LOG });

/** 이 Mac 의 모습: config 'required'·'optional'·''(git lfs install 을 하지 않음), program: git-lfs 가 PATH 에 있는지, extra: 전역 설정에 더할 글 */
export function lfsSetup({ config = '', program = false, extra = '' } = {}) {
  process.env.PATH = program ? `${BIN}:${PATH}` : PATH;
  writeFileSync(join(HOME, '.gitconfig'), `${config ? `[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n${config === 'required' ? '\trequired = true\n' : ''}` : ''}${extra}`);
}
export const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
export const bytes = (n) => { const b = randomBytes(n); b[0] = 0; return b; };
export const oidOf = (b) => createHash('sha256').update(b).digest('hex');
export const pointer = (b) => `version https://git-lfs.github.com/spec/v1\noid sha256:${oidOf(b)}\nsize ${b.length}\n`;
export const objectAt = (store, b) => { const o = oidOf(b); return join(store, 'objects', o.slice(0, 2), o.slice(2, 4), o); };
export const write = (root, name, body) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), body); };

let n = 0;
/** 포인터를 담은 저장소. big: LFS 파일(이름 → 진짜 내용), plain: 보통 파일, store: 개체를 둘 곳(기본은 .git/lfs). commit: 커밋까지 하고 git-lfs 를 설치한 Mac 의 모습으로(거짓이면 담기만) */
export function lfsRepo({ big = {}, plain = {}, store = '', commit = false } = {}) {
  lfsSetup();
  const repo = join(BASE, `repo${n += 1}`);
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  for (const [name, body] of Object.entries({ '.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs -text\n', 'README.md': 'hi\n', ...plain })) write(repo, name, body);
  for (const [name, body] of Object.entries(big)) {
    write(repo, name, pointer(body));
    const object = objectAt(store || join(repo, '.git', 'lfs'), body);
    mkdirSync(dirname(object), { recursive: true });
    writeFileSync(object, body);
  }
  g(repo, 'add', '.');
  if (commit) { g(repo, 'commit', '-qm', 'init'); lfsSetup({ config: 'required', program: true }); }
  return repo;
}
