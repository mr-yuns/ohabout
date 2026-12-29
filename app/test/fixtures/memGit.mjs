// 서비스 봇 worktree 시험의 메모리 git: 커밋·브랜치·push 는 메모리에만 적고, 작업 폴더와 관리 폴더(.git/worktrees/<이름>)는 진짜로 만들어요(진짜 git 은 부르지 않음).
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const BASE = 'b'.repeat(40);
const no = (msg = 'fatal') => { throw Object.assign(new Error(msg), { code: 1 }); };

/** top: 저장소로 쓸 빈 폴더. → { top, gitRun(taskWorktree.mjs git 과 같은 모양), branches: Map(이름 → 커밋한 파일들), pushes, commits, fail(인자 글 → 참이면 git 이 답하지 않음), hideNew(주인의 status.showUntrackedFiles=no) } */
export function memGit(top) {
  const admins = join(top, '.git', 'worktrees');
  mkdirSync(admins, { recursive: true });
  const git = { top, branches: new Map(), pushes: [], commits: [], calls: [], hideNew: false, fail: () => false, detached: new Set(), far: new Map([['main', BASE]]) }; // far: 원격에 지금 있는 가지 → 끝
  const trees = new Map(); // 작업 폴더 → { branch, base: 꺼낸 때의 파일들, staged }
  const files = (dir) => readdirSync(dir).filter((n) => n !== '.git').sort().map((n) => [n, readFileSync(join(dir, n), 'utf8')]);
  const inBranch = (t) => new Map([...t.base, ...(git.branches.get(t.branch) || [])]);
  const dirtyIn = (dir) => { const t = trees.get(dir), had = inBranch(t), now = new Map(files(dir)); return [...new Set([...had.keys(), ...now.keys()])].filter((n) => had.get(n) !== now.get(n)); };
  const drop = (dir) => { rmSync(join(admins, trees.get(dir).admin), { recursive: true, force: true }); trees.delete(dir); };
  const line = new Map(); // 브랜치 → 그 위에 만든 커밋들(앞의 것부터)
  const tipOf = (branch) => line.get(branch)?.at(-1) || BASE;
  const noteHead = (admin, old, id, what) => appendFileSync(join(admins, admin, 'logs', 'HEAD'), `${old} ${id} t <t@t> 0 +0900\t${what}\n`);
  /** 그 끝(해시나 refs/heads/…)까지의 커밋들 */
  const upTo = (rev) => { const id = rev.startsWith('refs/heads/') ? tipOf(rev.slice(11)) : rev, list = [...line.values()].find((l) => l.includes(id)); return id === BASE ? [BASE] : list ? [BASE, ...list.slice(0, list.indexOf(id) + 1)] : no(`bad revision ${rev}`); };
  const revList = (args) => {
    const a = args.filter((x) => x !== '--ignore-missing' && x !== '--'); if (!a.includes('--not')) a.push('--not');
    if (a.includes('--no-walk')) return a.filter((x) => x === BASE || [...line.values()].some((l) => l.includes(x)));
    const at = a.indexOf('--not'), skip = new Set(a.filter((x) => x.startsWith('--exclude=')).map((x) => x.slice(10)));
    const out = new Set(a.slice(at + 1).flatMap((x) => (x === '--branches' ? [...git.branches.keys()].filter((b) => !skip.has(b)).flatMap((b) => upTo(`refs/heads/${b}`)) : x.startsWith('--remotes') ? [...git.far.values()].flatMap(upTo) : x.startsWith('--') ? [] : upTo(x))));
    return [...new Set(a.slice(1, at).flatMap(upTo))].filter((c) => !out.has(c)).reverse();
  };
  const run = (a, cwd) => {
    const [cmd, sub] = a;
    const ref = a.join(' ').match(/refs\/heads\/(\S+?)(?:\^\{commit\})?$/)?.[1];
    if (cmd === 'rev-parse') return a.includes('--show-toplevel') ? top : a.includes('--git-common-dir') ? '.git' : a.includes('HEAD^{commit}') ? tipOf(trees.get(cwd)?.branch) : ref && git.branches.has(ref) ? tipOf(ref) : no();
    if (cmd === 'worktree' && sub === 'prune') { for (const d of [...trees.keys()]) if (!existsSync(d)) drop(d); return ''; }
    if (cmd === 'worktree' && sub === 'list') return [...trees].map(([d, t]) => `worktree ${d}\nbranch refs/heads/${t.branch}`).join('\n\n');
    if (cmd === 'worktree' && sub === 'remove') { const d = a.at(-1); if (trees.has(d)) { rmSync(d, { recursive: true, force: true }); drop(d); } return ''; }
    if (cmd === 'worktree' && sub === 'add') {
      const [branch, dir] = [a[a.indexOf('-b') + 1], a[a.indexOf('--') + 1]];
      if (git.branches.has(branch) || existsSync(dir)) no(`${branch} · ${dir} already exists`);
      let admin = basename(dir);
      while (existsSync(join(admins, admin))) admin += '1';
      mkdirSync(dir, { recursive: true });
      mkdirSync(join(admins, admin, 'logs'), { recursive: true });
      noteHead(admin, '0'.repeat(40), BASE, '');
      writeFileSync(join(admins, admin, 'gitdir'), `${join(dir, '.git')}\n`);
      writeFileSync(join(dir, '.git'), `gitdir: ${join(admins, admin)}\n`);
      writeFileSync(join(dir, 'a.txt'), 'one\n');
      git.branches.set(branch, []);
      line.set(branch, []);
      trees.set(dir, { branch, admin, base: files(dir), staged: [] });
      return '';
    }
    if (cmd === 'branch' && sub.startsWith('--set-upstream-to=')) return '';
    if (cmd === 'branch') { const b = a.at(-1); if ([...trees.values()].some((t) => t.branch === b)) no('checked out'); git.branches.delete(b); return ''; }
    if (cmd === 'merge-base' && sub === '--is-ancestor') return upTo(a.at(-1)).includes(a.at(-2)) ? '' : no();
    if (cmd === 'merge-base' && sub === '--octopus') { const all = a.slice(2).map(upTo); return all[0].filter((c) => all.every((l) => l.includes(c))).at(-1); }
    if (cmd === 'log' && a.some((x) => x.startsWith('--format=%H%x09%P'))) return revList(a.filter((x) => !x.startsWith('--') || x === '--not')).map((c) => `${c}\t${upTo(c).at(-2) || ''}\tt\tt@t\t${c}`).join('\n');
    if (cmd === 'ls-remote') return ['ref: refs/heads/main\tHEAD', `${git.far.get('main')}\tHEAD`, ...[...git.far].map(([b, id]) => `${id}\trefs/heads/${b}`).filter((l) => a.includes('refs/heads/*') || a.includes(l.split('\t')[1]))].join('\n');
    const t = trees.get(cwd);
    if (cmd === 'rev-list' && !a.includes('--count')) return revList(a).join('\n');
    if (cmd === 'rev-list') return a.includes('--not') ? (git.detached.has(cwd) ? '1' : '0') : String((git.branches.get(ref) || (t && git.branches.get(t.branch)) || []).length);
    if (cmd === 'reset' || cmd === 'ls-files' || cmd === 'for-each-ref') return ''; // 하위 저장소와 봇이 만든 브랜치는 없어요
    if (cmd === 'symbolic-ref') return `refs/heads/${t.branch}`;
    if (cmd === 'ls-tree') {
      const at = [...git.branches.keys()].find((b) => tipOf(b) === a.at(-1) && b === t.branch);
      return [...t.base, ...(a.at(-1) === BASE ? [] : git.branches.get(at) || [])].map(([n, text]) => `100644 blob ${createHash('sha1').update(text).digest('hex')}\t${Buffer.from(n).toString('latin1')}\0`).join('');
    }
    if (cmd === 'config') return a.includes('user.email') ? 'me@x' : '';
    if (cmd === 'remote') return 'https://github.com/o/r.git';
    if (cmd === 'status') return t ? dirtyIn(cwd).filter((n) => !git.hideNew || a.includes('--untracked-files=all') || inBranch(t).has(n)).map((n) => `?? ${n}`).join(a.includes('-z') ? '\0' : '\n') : no();
    if (cmd === 'add') {
      const from = a.find((x) => x.startsWith('--pathspec-from-file='))?.split('=')[1];
      const out = from ? readFileSync(from, 'utf8').split('\0').map((x) => x.match(/^:\(exclude,top,literal\)(.*)$/)?.[1]) : [];
      t.staged = dirtyIn(cwd).filter((n) => !out.includes(n));
      return '';
    }
    if (cmd === 'diff') return (a.includes('--cached') ? t.staged : git.branches.get(t.branch).map(([n]) => n)).join(a.includes('-z') ? '\0' : '\n');
    if (cmd === 'commit') {
      const now = new Map(files(cwd)); git.branches.get(t.branch).push(...t.staged.map((n) => [n, now.get(n)])); git.commits.push([t.branch, ...t.staged]); t.staged = [];
      const old = tipOf(t.branch), id = createHash('sha1').update(`${t.branch} ${old}`).digest('hex');
      line.get(t.branch).push(id);
      noteHead(t.admin, old, id, `commit: ${a[a.indexOf('-m') + 1]}`);
      return '';
    }
    if (cmd === 'push') { const [id, to] = a.at(-1).split(':refs/heads/'); git.pushes.push(to); git.far.set(to, id); return ''; }
    return no(`메모리 git 이 모르는 명령: ${a.join(' ')}`);
  };
  git.gitRun = async (args, { cwd } = {}) => {
    const a = args.filter((x) => !x.startsWith('--git-dir='));
    while (['-c', '--git-dir', '--work-tree'].includes(a[0])) a.splice(0, 2);
    git.calls.push(a.join(' '));
    if (git.fail(a.join(' '), cwd)) no('git 이 답하지 않음');
    return run(a, cwd);
  };
  return git;
}
