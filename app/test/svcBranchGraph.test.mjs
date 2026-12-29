// 이어 고치기의 세 가지 약속을 무작위 차례로 봐요(재검토 2차의 재현을 옮긴 것).
//   · 함께 올라가는 봇이 만들지 않은 커밋은 물어본 수와 늘 같아요(정함 182). 새 브랜치에서도. 더 많이 묻는 것은 "누가 만들었는지 확인하지 못한"이라고 말할 때뿐이에요
//   · 시작할 때 그 브랜치에 있던 커밋은 어떻게 떠나도(끝남·거절·멈춤·갑자기 꺼짐) 그 브랜치에 있어요
//   · 봇의 것으로 적어 둔 커밋에 주인의 것이 섞이지 않아요
//   · 앱이 보지 못한 사이(꺼짐, 실행이 끝난 뒤)에 달라진 브랜치는 그대로 둬요
// 커밋 그래프는 메모리에만 있고 앱의 lookBranch·finishWorktree·settleBranch 를 그대로 불러요(가짜 git). 진짜 git 으로 보는 것은 svcContinue.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finishWorktree, lookBranch, seeTree, settleBranch } from '../electron/serviceBots/worktree.mjs';
import { madeWith } from '../electron/serviceBots/home.mjs';

const URL_ = 'https://github.com/o/r.git';
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'svc-graph-')));
const GITDIR = join(DIR, 'r', '.git', 'worktrees', 'wt');
mkdirSync(join(GITDIR, 'logs'), { recursive: true });
writeFileSync(join(DIR, '.git'), `gitdir: ${GITDIR}\n`);
const NONE = '0'.repeat(40);
let PUSH = '', slow = null; // PUSH: 올리는 주소가 받는 주소와 다를 때, slow: 확인 창에 답하는 동안 일어나는 일
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

/** 저장소 하나: 커밋(c), 이 Mac 의 브랜치(local)와 적힌 원격 가지(track), 원격에 지금 있는 끝(far), 봇 작업 폴더의 HEAD·파일(work)·HEAD 기록(log) */
class Repo {
  constructor() {
    Object.assign(this, { c: new Map(), n: 0, local: {}, track: {}, far: {}, head: null, work: null, load: new Set(), log: [], away: new Set(), items: [], noted: new Set(), out: new Set(), old: new Set(), runs: 0, open: new Set(), lost: new Set() }); // open: 주인이 다른 폴더에 열어 둔 브랜치, lost: 앱이 보지 못한 사이 봇이 만든 커밋
    this.local.main = this.track.main = this.far.main = this.mk([], 'owner', ['README']);
  }
  /** by: 만든 쪽, who: 쓴 사람과 시각(고쳐 쓰거나 옮겨도 그대로), from: 옮겨 온 커밋, holds: 조상이 아닌데 내용을 실어 온 주인의 커밋들 */
  mk(parents, by, files, { who, from = null, holds = [] } = {}) {
    const id = (this.n += 1).toString(16).padStart(40, '0');
    this.c.set(id, { parents, by, files: new Set(files), who: who || `w${this.n}`, from, holds: new Set(holds) });
    return id;
  }
  anc(...ids) { const out = new Set(), q = ids.filter(Boolean); while (q.length) { const x = q.pop(); if (out.has(x)) continue; out.add(x); q.push(...this.c.get(x).parents); } return out; }
  only(revs, not) { const skip = this.anc(...not); return [...this.anc(...revs)].filter((c) => !skip.has(c)); }
  /** out: 한 번이라도 원격에 있던 커밋들(그 뒤 되감아도) */
  see() { for (const c of this.anc(...Object.values(this.far))) this.out.add(c); }
  files(id) { return this.c.get(id).files; }
  /** 그 커밋이 바꾼 파일들(어느 부모와도 다른 것) */
  changed(id) { const { parents, files } = this.c.get(id), ps = parents.length ? parents.map((p) => this.files(p)) : [new Set()]; return [...new Set([...files, ...ps.flatMap((p) => [...p])])].filter((f) => ps.every((p) => p.has(f) !== files.has(f))); }
  add(id, by, name = `f${this.n}`) { return this.mk([id], by, [...this.files(id), name]); }

  // 봇의 작업 폴더
  headId() { return this.head.sym ? this.local[this.head.sym] : this.head.id; }
  move(id, what) { const old = this.headId(); if (this.head.sym) this.local[this.head.sym] = id; else this.head.id = id; this.log.push([old, id, what]); }
  go(head, what = 'checkout: moving from a to b') { const old = this.headId(); this.head = head; this.log.push([old, this.headId(), what]); this.work = new Set(this.files(this.headId())); }
  clean() { return same(this.work, this.files(this.headId())); }
  /** HEAD 만 옮기고 파일은 그대로(reset --soft): 빠진 커밋의 내용이 다음 커밋에 실려요 */
  soft(id, what) { for (const c of this.only([this.headId()], [id])) for (const o of this.owns(c)) this.load.add(o); this.move(id, what); }
  hard(id, what = 'reset: moving to x') { this.move(id, what); this.work = new Set(this.files(id)); this.load.clear(); }
  /** 그 커밋이 담은 주인의 커밋(자기나, 실어 온 것) */
  owns(id) { const x = this.c.get(id); return x.by !== 'bot' ? [id] : x.from ? this.owns(x.from) : [...x.holds]; }
  commit(what = 'commit: b', parents = [this.headId()], more = {}) {
    const id = this.mk(parents, 'bot', this.work, more), up = this.anc(...parents), mine = new Set(this.changed(id));
    const held = new Set([...up].flatMap((c) => this.owns(c)));
    this.c.get(id).holds = new Set([...this.load].filter((o) => !held.has(o) && this.changed(o).some((f) => mine.has(f))));
    this.load.clear();
    this.move(id, what);
    return id;
  }
  /**
   * 올라간 커밋이 봇이 만든 것이 아닌지: 남의 것, 남의 것을 옮긴 것, 아직 올라가지 않은 남의 내용을 실은 것(before: 올리기 전에 원격에 있던 것).
   * 앞 실행이 이미 올려 앱이 더는 적어 두지 않는 봇의 커밋(old)이 다시 올라가는 것도(옮긴 것까지): 누구 것인지 알 수 없으면 주인의 것으로 세요
   */
  foreign(id, before) { const x = this.c.get(id); return x.by !== 'bot' || this.old.has(id) || this.lost.has(id) || (x.from ? this.foreign(x.from, before) : [...x.holds].some((o) => !before.has(o))); }

  res(rev) {
    const r = rev.replace(/\^\{commit\}$/, '').replace(/^refs\/heads\//, '');
    if (r === 'HEAD') return this.headId();
    if (r.startsWith('refs/remotes/origin/')) return this.track[r.slice(20)] || null;
    return this.local[r] || (this.c.has(r) && !this.away.has(r) ? r : null);
  }
  flush() { writeFileSync(join(GITDIR, 'logs', 'HEAD'), this.log.map(([a, b, what]) => `${a} ${b} n <e> 0 +0900\t${what}\n`).join('')); }
  git = async (args) => {
    const a = [...args];
    while (a[0] === '-c' || a[0].startsWith('--git-dir=')) a.splice(0, a[0] === '-c' ? 2 : 1);
    const [sub, ...x] = a, no = (s = 'no', code = 1) => { throw Object.assign(new Error(s), { stderr: s, code }); };
    const need = (rev) => this.res(rev) || no(`bad object ${rev}`, 128);
    /** rev-list·log 의 자리 인자 → [담을 것, 뺄 것] */
    const span = (list) => {
      const out = [[], []];
      let not = 0, skip = '';
      for (const r of list) {
        if (r === '--') break;
        if (r === '--not') not = 1;
        else if (r.startsWith('--exclude=')) skip = r.slice(10);
        else if (r === '--branches') { out[not].push(...Object.entries(this.local).filter(([n]) => n !== skip).map(([, id]) => id)); skip = ''; } else if (r.startsWith('--remotes')) out[not].push(...Object.values(this.track));
        else if (!r.startsWith('-')) out[not].push(need(r));
      }
      return out;
    };
    switch (sub) {
      case 'config': return x.includes('user.email') ? 'me@x' : '';
      case 'rev-parse': { const rev = x.find((y) => !y.startsWith('--')); return rev.includes(':') ? no() : this.res(rev) || no(); }
      case 'status': return this.clean() ? '' : ' M x';
      case 'ls-files': case 'add': case 'branch': return '';
      case 'worktree': return [this.head?.sym, ...this.open].filter(Boolean).map((b) => `worktree /x\nHEAD ${NONE}\nbranch refs/heads/${b}`).join('\n\n');
      case 'symbolic-ref': return this.head.sym ? `refs/heads/${this.head.sym}` : no();
      case 'merge-base': {
        if (x[0] === '--octopus') { const all = x.slice(1).map((c) => this.anc(need(c))), both = [...all[0]].filter((c) => all.every((s) => s.has(c))); return both.find((c) => !both.some((d) => d !== c && this.anc(d).has(c))) || no(); }
        if (x[0] === '--is-ancestor') return this.anc(need(x[2])).has(need(x[1])) ? '' : no();
        const one = this.anc(need(x[0])), two = [...this.anc(need(x[1]))].filter((c) => one.has(c));
        return two.find((c) => !two.some((d) => d !== c && this.anc(d).has(c))) || no();
      }
      case 'rev-list': {
        if (x.includes('--no-walk')) return x.filter((r) => !r.startsWith('-') && this.res(r)).join('\n');
        const [yes, not] = span(x.filter((r) => !x.includes('--ignore-missing') || r.startsWith('-') || this.res(r)));
        return this.only(yes, not).join('\n');
      }
      case 'log': {
        const ids = x.some((r) => r.startsWith('--no-walk')) ? x.filter((r) => !r.startsWith('-')).map(need) : this.only(...span(x));
        if (x.includes('--format=%s')) return ids.map((c) => `제목 ${c.slice(-4)}`).join('\n');
        return x.includes('--name-only') ? ids.flatMap((c) => this.changed(c)).map((f) => `${f}\0`).join('') : ids.map((c) => `${c}\t${this.c.get(c).parents.join(' ')}\t${this.c.get(c).who}`).join('\n');
      }
      case 'ls-tree': return [...this.files(this.res(x.at(-1)))].map((f) => `100644 blob ${'1'.repeat(40)}\t${f}\0`).join('');
      case 'ls-remote': return [...(this.far.main ? ['ref: refs/heads/main\tHEAD', `${this.far.main}\tHEAD`] : []), ...Object.entries(this.far).map(([n, id]) => `${id}\trefs/heads/${n}`).filter((l) => x.includes('refs/heads/*') || x.includes(l.split('\t')[1]))].join('\n');
      case 'for-each-ref': return x.includes('refs/heads') ? Object.values(this.local).join('\n') : Object.entries(this.track).map(([n, id]) => `refs/remotes/origin/${n} ${id}`).join('\n');
      case 'remote': return x.includes('--push') ? PUSH || URL_ : URL_;
      case 'diff': return x.includes('--cached') && !this.clean() ? 'x' : '';
      case 'commit': this.commit('commit: t'); this.flush(); return '';
      case 'update-ref': {
        const y = x[0] === '-m' ? x.slice(2) : x[0] === '--no-deref' ? x.slice(1) : x;
        if (y[0] === 'HEAD') { this.log.push([this.headId(), y[1], '']); this.head = { id: y[1] }; this.flush(); return ''; }
        const n = y[0].replace('refs/heads/', '');
        if ((this.local[n] || NONE) !== y[2]) return no('cannot lock ref', 128);
        if (this.head?.sym === n) this.soft(y[1], x[1]); else this.local[n] = y[1];
        this.flush();
        return '';
      }
      case 'push': {
        const [id, to] = x.at(-1).split(':refs/heads/');
        if (this.far[to] && !this.anc(id).has(this.far[to])) return no(' ! [rejected] (fetch first)');
        this.before = this.anc(...Object.values(this.far));
        this.sent = [...this.anc(id)].filter((c) => !this.before.has(c));
        this.most = this.only([id], Object.entries(this.far).map(([n, t]) => (!this.away.has(t) ? t : n === 'main' ? this.track.main : null))); // 이만큼까지는 물을 수 있어요: 이 Mac 에 없는 커밋으로 앞서간 가지에 든 것은 올라가 있어도 알 수 없어요
        this.far[to] = this.track[to] = id;
        this.see();
        return '';
      }
      default: throw new Error(`모르는 git ${args.join(' ')}`);
    }
  };
}
const filters = { hold: async () => ({ blocked: [], held: [] }), sent: async () => ({ blocked: [], lfs: false, moved: [], unsure: [] }) };
const tool = async (_c, a) => (a[1] === 'list' ? JSON.stringify([{ number: 1, url: 'https://github.com/o/r/pull/1', state: 'OPEN' }]) : 'https://github.com/o/r/pull/1');

const log = join(GITDIR, 'logs', 'HEAD');
/** 앱이 지금 보는 것(worktree.mjs seeTree 와 같은 칸) */
const look = (r, wt) => { r.flush(); return { log: statSync(log).size, tip: r.local[wt.branch] || '' }; };
/** 다시 켠 앱이 아는 것(home.mjs treesOf) */
const noted = (wt, seen) => ({ dir: wt.dir, top: wt.top, gitdir: wt.gitdir, branch: wt.branch, base: wt.base, start: wt.start, tips: wt.tips, seen });
const madeOf = (r) => r.items.flatMap((x) => x.made || []);
/** runner.mjs #settle: 브랜치를 지키고 봇의 것을 적어요 */
async function settle(r, wt, note = true) {
  const made = await settleBranch(wt, { gitRun: r.git, known: madeOf(r) });
  if (note) r.items = r.items.map((x) => (x.branch === wt.branch ? { ...x, made: madeWith(x.made, made) } : x));
}
/** 봇의 것으로 적은 것 가운데 주인의 것(이미 원격에 있는 내용은 새로 나가지 않아 괜찮아요) */
function wrongNotes(r) {
  const there = r.anc(...Object.values(r.far)), news = madeOf(r).filter((c) => !r.noted.has(c));
  news.forEach((c) => r.noted.add(c));
  return news.filter((c) => r.c.get(c).by !== 'bot' || r.foreign(c, there));
}

/**
 * 봇의 실행 하나. n: 이어 고칠 것의 차례(없으면 새 브랜치). end: ok·deny(묻는 것을 거절)·stop(멈춤·실패)·crash(앱이 갑자기 죽고 다시 켠 뒤 치움)·cut(앱이 봇의 마지막 일을 보지 못하고 죽음)·resume(봇이 끝난 뒤 죽고, 다시 켜서 이어 끝냄).
 * later: 죽은 사이 주인이 한 일. → 어긋난 것들
 */
async function run(r, n, bot, end = 'ok', later = () => {}) {
  const name = `ohabout/sb3-r${r.runs += 1}`;
  const fresh = { top: DIR, dir: DIR, gitdir: GITDIR, config: '', branch: name, base: r.local.main, origin: URL_, pushUrl: PUSH || URL_, host: 'github.com' };
  Object.assign(r, { head: { id: r.local.main }, work: new Set(r.files(r.local.main)), log: [], sent: [], before: new Set() });
  r.see();
  r.old = new Set([...r.out].filter((c) => r.c.get(c).by === 'bot' && !madeOf(r).includes(c)));
  r.load.clear();
  r.flush();
  let wt = fresh;
  if (r.items[n]) {
    const { from, ...why } = await lookBranch(fresh, r.items[n], { gitRun: r.git, tool });
    if (!from) return { why: why.stop || why.over.why, bad: [] };
    if (from.make) r.local[from.branch] = from.start;
    wt = { ...fresh, branch: from.branch, base: from.base, root: from.root, start: from.start, out: from.out, pr: from.pr, made: from.made }; // openWorktree 와 같은 칸
  } else r.local[name] = r.local.main;
  r.head = { sym: wt.branch };
  wt.tips = Object.values(r.local);
  r.work = new Set(r.files(r.headId()));
  r.log = [[NONE, r.headId(), ''], [r.headId(), r.headId(), 'reset: moving to HEAD']];
  const views = [{ ...look(r, wt), n: r.n }];
  bot(r, wt, () => views.push({ ...look(r, wt), n: r.n }));
  views.push({ ...look(r, wt), n: r.n });
  const dead = ['crash', 'cut', 'resume'].includes(end), { n: until, ...seen } = views.at(end === 'cut' ? -3 : -1) || views[0]; // 마지막 일 앞에서 본 것
  if (dead) for (const [id, c] of r.c) if (c.by === 'bot' && parseInt(id, 16) > until) r.lost.add(id);
  if (dead) later(r, wt);
  const left = [r.local[wt.branch], r.headId()].filter((id) => id && r.c.get(id).by === 'bot'); // 주인이 그사이 고쳐 쓴 것은 주인이 한 일이에요
  r.flush();
  const was = r.local[wt.branch], keeps = (id) => !!id && r.anc(id).has(wt.start);
  const moved = dead && (was || '') !== seen.tip; // 앱이 본 것과 달라진 브랜치
  let asked = 0, unsure = false;
  if (['stop', 'crash', 'cut'].includes(end)) await settle(r, dead ? noted(wt, seen) : wt);
  else {
    if (end === 'resume') wt.seen = seen;
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun: r.git, tool, filters, known: madeOf(r), approve: async (f, o) => { asked = o.own || 0; unsure = !!o.ownUnsure; r.asks = (r.asks || 0) + 1; r.shown = [...f, ...(o.ownFiles || [])]; await slow?.(r); return !o.own || end !== 'deny'; } });
    assert.ok(!/^blocked|keptFolder/.test(out.code || ''), `${out.code} ${out.error?.stack}`);
    r.code = out.code || '';
    const other = out.branch !== wt.branch; // runner.mjs #noteBranch
    if (out.commits && out.branch.startsWith('ohabout/sb3-')) {
      const b = { branch: out.branch, root: wt.root || wt.base, head: wt.head, out: out.pushed ? wt.head : (!other && wt.out) || '', made: out.pushed ? [] : wt.made || [], pr: out.pr || (other ? null : wt.pr) };
      r.items = [b, ...r.items.filter((x) => x.branch !== b.branch)];
    }
    await settle(r, wt, !out.commits || other); // runner.mjs #leave
  }
  const others = r.sent.filter((c) => r.foreign(c, r.before)).length, most = r.sent.length && r.most.filter((c) => r.foreign(c, new Set())).length, all = r.anc(...Object.values(r.local));
  const bad = [
    others && !asked && '묻지 않고 올라감',
    asked && r.sent.length && others > asked && '물은 수보다 많이 올라감',
    r.sent.length && most < asked && !unsure && '물은 수보다 적게 올라감',
    wt.start && !moved && !keeps(r.local[wt.branch]) && '시작한 커밋이 그 브랜치에 없음',
    wt.start && moved && !keeps(was) && !r.sent.length && r.local[wt.branch] !== was && '주인이 옮긴 브랜치를 바꿈',
    left.some((id) => (end === 'stop' || end === 'crash') && !moved && !all.has(id)) && '봇이 만든 끝이 어느 브랜치에도 없음',
    !moved && left.some((id) => !all.has(id) && [...r.files(id)].some((f) => ![...all].some((c) => r.files(c).has(f)))) && '봇이 한 일이 어느 브랜치에도 없음', // 끝낸 실행은 바뀐 내용을 다시 얹으므로 커밋이 아니라 내용으로
    wrongNotes(r).length && '주인의 것을 봇의 것으로 적음',
  ].filter(Boolean);
  // 폴더를 치우지 못해 앱이 나중에 다시 볼 때: 되돌리는 것은 한 번뿐이라, 그 뒤에 주인이 옮기거나 지운 것은 그대로예요
  r.again = async (act) => {
    act(r, wt);
    r.flush();
    const want = r.local[wt.branch];
    await settle(r, noted(wt, { ...seen, tip: null }));
    return [r.local[wt.branch] !== want && '나중에 주인이 옮긴 브랜치를 바꿈', wrongNotes(r).length && '나중에 주인의 것을 봇의 것으로 적음'].filter(Boolean);
  };
  return { bad, asked, others, unsure, code: r.code };
}

/** 첫 실행이 봇의 커밋 하나를 올려 둔 모습 */
function start() {
  const r = new Repo(), branch = 'ohabout/sb3-r1', tip = r.add(r.local.main, 'bot');
  r.runs = 1;
  r.local[branch] = r.far[branch] = r.track[branch] = tip;
  r.see();
  r.items = [{ branch, root: r.local.main, head: tip, out: tip, made: [], pr: { url: 'https://github.com/o/r/pull/1', number: 1 } }];
  return r;
}
// 주인이(또는 다른 컴퓨터가) 실행 사이에 하는 일. b: 봇의 브랜치 하나
const OWNER = {
  commit: (r, b) => { r.local[b] = r.add(r.local[b], 'owner'); },
  amend: (r, b) => { const t = r.local[b], x = r.c.get(t); if (t !== r.far[b]) r.local[b] = r.mk(x.parents, 'owner', [...x.files, `a${r.n}`], { who: x.who }); },
  revert: (r, b) => { const t = r.local[b]; r.local[b] = r.mk([t], 'owner', r.files(r.c.get(t).parents[0] || t)); },
  mergeOriginMain: (r, b) => { r.far.main = r.track.main = r.add(r.track.main, 'owner'); r.local[b] = r.mk([r.local[b], r.track.main], 'owner', [...r.files(r.local[b]), ...r.files(r.track.main)]); },
  mergeLocalMain: (r, b) => { r.local.main = r.add(r.local.main, 'owner'); r.local[b] = r.mk([r.local[b], r.local.main], 'owner', [...r.files(r.local[b]), ...r.files(r.local.main)]); },
  mainCommit: (r) => { r.local.main = r.add(r.local.main, 'owner'); },
  pushMain: (r) => { if (r.anc(r.local.main).has(r.far.main)) r.far.main = r.track.main = r.local.main; },
  push: (r, b) => { if (!r.far[b] || r.anc(r.local[b]).has(r.far[b])) r.far[b] = r.track[b] = r.local[b]; },
  rewindFar: (r, b) => { const p = r.far[b] && r.c.get(r.far[b]).parents[0]; if (p && !r.away.has(r.far[b])) r.far[b] = p; }, // 다른 컴퓨터에서 원격의 끝을 뺌(이 Mac 에 적힌 것은 낡음)
  rewindMain: (r) => { const p = r.c.get(r.far.main).parents[0]; if (p && !r.away.has(r.far.main)) r.far.main = p; },
  peerMain: (r) => { r.far.main = r.add(r.far.main, 'peer'); r.away.add(r.far.main); }, // 이 Mac 에 없는 커밋으로 앞서감
  peerPush: (r, b) => { if (r.far[b]) { r.far[b] = r.add(r.far[b], 'peer'); r.away.add(r.far[b]); } },
  feature: (r, b) => { r.local.feature = r.add(r.add(r.local[b], 'owner'), 'owner'); },
};
// 앱이 꺼졌거나 실행이 끝난 뒤, 남은 작업 폴더와 그 브랜치에 주인이 하는 일
const free = (r, wt) => r.head.sym !== wt.branch; // 봇의 폴더가 열어 둔 브랜치는 git 이 옮기거나 지우지 못하게 해요
const AFTER = {
  hand: (r) => { r.work.add(`h${r.n}`); r.c.get(r.commit('commit: by hand')).by = 'owner'; },
  handAmend: (r) => { const t = r.headId(), { parents, who } = r.c.get(t); if (!parents.length) return; r.work.add(`h${r.n}`); r.c.get(r.commit('commit (amend): by hand', parents, { who })).by = 'owner'; },
  move: (r, wt) => { const t = r.local[wt.branch]; if (t && free(r, wt)) r.local[wt.branch] = r.mk([r.local.main], 'owner', [...r.files(r.local.main), ...r.files(t), `m${r.n}`]); },
  drop: (r, wt) => { if (free(r, wt)) delete r.local[wt.branch]; },
  more: (r, wt) => { if (r.local[wt.branch] && free(r, wt)) OWNER.commit(r, wt.branch); },
  nothing: () => {},
};
const merge = (r, other, name) => { const t = r.headId(); if (!r.clean() || r.anc(t).has(other)) return; if (r.anc(other).has(t)) { r.move(other, `merge ${name}: Fast-forward`); r.work = new Set(r.files(other)); } else { r.work = new Set([...r.files(t), ...r.files(other)]); r.commit(`merge ${name}: Merge made by the 'ort' strategy.`, [t, other]); } };
/** 커밋 하나를 옮김: 지운 것도 옮기고, 옮길 것이 없으면 만들지 않아요(git 도 그래요) */
const pick = (r, c, what) => {
  const has = r.files(r.headId()), work = new Set(has);
  for (const f of r.changed(c)) if (r.files(c).has(f)) work.add(f); else work.delete(f);
  if (same(work, has)) return;
  r.work = work;
  r.move(r.mk([r.headId()], 'bot', r.work, { who: r.c.get(c).who, from: c }), what);
};
const rebase = (r, onto) => {
  const t = r.headId();
  if (!r.clean() || r.anc(t).has(onto)) return;
  const list = r.only([t], [onto]).filter((c) => r.c.get(c).parents.length < 2).sort(), at = r.head;
  r.go({ id: onto }, 'rebase (start): checkout main');
  for (const c of list) pick(r, c, 'rebase (pick): x');
  const id = r.headId();
  r.head = at;
  if (at.sym) r.local[at.sym] = id; else r.head = { id };
  r.log.push([id, id, 'rebase (finish): returning to refs/heads/x']);
};
// 봇이 작업 폴더에서 하는 일
const BOT = {
  none: () => {},
  edit: (r) => { r.work.add(`e${r.n += 1}`); },
  commit: (r) => { r.work.add(`f${r.n}`); r.commit(); },
  amend: (r) => { const t = r.headId(), { parents, who } = r.c.get(t); if (!parents.length) return; for (const o of r.owns(t)) r.load.add(o); r.work.add(`f${r.n}`); r.commit('commit (amend): b', parents, { who }); },
  resetHard: (r) => { const p = r.c.get(r.headId()).parents[0]; if (p) r.hard(p); },
  resetSoft: (r) => { const p = r.c.get(r.headId()).parents[0]; if (p) r.soft(p, 'reset: moving to HEAD~1'); },
  resetFar: (r) => { r.hard(r.track.main); },
  mergeMain: (r) => merge(r, r.local.main, 'main'),
  mergeOrigin: (r) => merge(r, r.track.main, 'origin/main'),
  rebaseMain: (r) => rebase(r, r.local.main),
  rebaseOrigin: (r) => rebase(r, r.track.main),
  detach: (r) => { r.head = { id: r.headId() }; r.log.push([r.headId(), r.headId(), 'checkout: moving from x to HEAD']); },
  back: (r, wt) => { if (r.clean() && r.local[wt.branch]) r.go({ sym: wt.branch }); },
  mainAside: (r) => { if (r.clean()) { r.local.aside = r.local.main; r.go({ sym: 'aside' }); } },
  lookFeature: (r) => { if (r.local.feature && r.clean()) r.go({ sym: 'feature' }); },
  mergeFeature: (r) => { if (r.local.feature) merge(r, r.local.feature, 'feature'); },
  pickFeature: (r) => { if (r.local.feature && r.clean() && !r.anc(r.headId()).has(r.local.feature)) pick(r, r.local.feature, 'cherry-pick: x'); },
  dropBranch: (r, wt) => { r.head = { id: r.headId() }; delete r.local[wt.branch]; },
  rename: (r, wt) => { if (r.head.sym === wt.branch && !r.local.other) { r.local.other = r.local[wt.branch]; delete r.local[wt.branch]; r.head = { sym: 'other' }; } },
};
const seq = (...f) => (r, wt, see) => f.forEach((x) => { x(r, wt); see(); });
const { commit, mainCommit, push, rewindFar, feature } = OWNER;

test('주인의 커밋이 봇과 함께 올라가면 몇 개인지 물어요: 재현한 차례들', async () => {
  const cases = [ // [이름, 주인이 한 일, 봇이 한 일, 새 브랜치인지, 물을 수]
    ['그 브랜치에 더한 것 + 봇 커밋', [commit], [BOT.commit], 0, 1],
    ['그 브랜치에 더한 것 + 봇은 답만', [commit], [BOT.none], 0, 0],
    ['그 브랜치에 더한 것 + 봇이 고쳐 씀', [commit], [BOT.amend], 0, 1],
    ['그 브랜치에 더한 것 + 봇이 뺌', [commit], [BOT.resetHard], 0, 1],
    ['그 브랜치에 더한 것 + 봇이 로컬 main 으로 옮김(rebase): main 의 것도 실림', [commit, mainCommit], [BOT.rebaseMain], 0, 2],
    ['올리지 않은 로컬 main 을 봇이 합침', [mainCommit, mainCommit], [BOT.mergeMain], 0, 2],
    ['그 브랜치에 더한 것 + 봇이 로컬 main 을 합침', [commit, mainCommit, mainCommit], [BOT.mergeMain], 0, 3],
    ['봇이 주인의 가지를 꺼내 보기만 함', [feature], [BOT.lookFeature], 0, 0],
    ['봇이 주인의 가지에서 고침', [feature], [BOT.lookFeature, BOT.commit], 0, 2],
    ['봇이 주인의 가지에서 커밋을 옮겨 옴', [feature], [BOT.pickFeature], 0, 1],
    ['올렸다가 다른 컴퓨터에서 원격만 되감음', [commit, push, rewindFar], [BOT.commit], 0, 1],
    ['새 브랜치: 이 Mac 의 main 에만 있는 것', [mainCommit, mainCommit], [BOT.commit], 9, 2],
    ['새 브랜치: 그것을 봇이 고쳐 씀', [mainCommit], [BOT.amend], 9, 1],
    ['새 브랜치: 그것을 풀어(reset --soft) 다시 커밋', [mainCommit], [BOT.resetSoft, BOT.commit], 9, 1],
    ['새 브랜치: 봇의 커밋을 원격의 main 으로 옮김', [], [BOT.commit, BOT.commit, (r) => { r.far.main = r.track.main = r.add(r.track.main, 'peer'); }, BOT.rebaseOrigin], 9, 0],
    ['새 브랜치: 원격의 main 이 이 Mac 에 없는 커밋으로 앞서감', [OWNER.peerMain], [BOT.commit], 9, 0],
  ];
  for (const [name, own, bot, n, want] of cases) {
    const r = start();
    own.forEach((f) => f(r, r.items[0].branch));
    const x = await run(r, n, seq(...bot));
    assert.deepEqual([x.why, x.bad, x.asked, x.others], [undefined, [], want, want], name);
  }
});

test('봇이 주인의 커밋을 고쳐 쓰거나 뺀 뒤 멈추거나 갑자기 꺼져도 그 브랜치에 그대로 있고, 다음에 물어요', async () => {
  for (const end of ['stop', 'crash']) for (const [name, bot] of Object.entries({ amend: [BOT.amend], reset: [BOT.resetHard, BOT.commit], '브랜치를 떠난 뒤': [BOT.amend, BOT.detach, BOT.commit], '브랜치를 지움': [BOT.commit, BOT.dropBranch] })) {
    const r = start(), { branch } = r.items[0];
    commit(r, branch);
    const mine = r.local[branch];
    assert.deepEqual((await run(r, 0, seq(...bot), end)).bad, [], `${end} ${name}`);
    assert.equal(r.local[branch], mine, `${end} ${name}`);
    const next = await run(r, 0, BOT.commit);
    assert.deepEqual([next.bad, next.asked], [[], 1], `${end} ${name} 다음`);
  }
  // 꺼진 뒤 주인이 그 브랜치에 더한 것은 봇의 것으로 적지 않음
  const r = start(), { branch } = r.items[0];
  assert.deepEqual((await run(r, 0, seq(BOT.commit, BOT.detach), 'crash', (x) => commit(x, branch))).bad, []);
  assert.equal(r.items[0].made.length, 1);
});

const none = (x) => assert.deepEqual([x.why, x.bad], [undefined, []]);
const both = (x, n) => { none(x); assert.deepEqual([x.asked, x.others], [n, n]); };

test('누가 만들었는지 모르는 것은 그렇게 말하며 물어요: 주인의 커밋을 뺀 뒤의 커밋, HEAD 기록이 없는 저장소', async () => {
  const r = start();
  mainCommit(r);
  const x = await run(r, 9, seq(BOT.resetHard, BOT.commit)); // 뺀 내용이 파일에 남아 실렸을 수 있음(reset --soft 와 기록이 같음)
  assert.deepEqual([x.bad, x.asked, x.unsure], [[], 1, true]);
  for (const [end, bot, asked] of [['ok', BOT.commit, 1], ['stop', seq(BOT.detach, BOT.commit), 0]]) { // core.logAllRefUpdates=false, reftable
    const q = start();
    q.flush = () => writeFileSync(log, '');
    const y = await run(q, 9, bot, end);
    assert.deepEqual([y.bad, y.asked, y.unsure], [[], asked, asked > 0], end);
  }
  assert.equal((await run(Object.assign(start(), {}), 9, BOT.commit)).unsure, false);
});

test('봇이 HEAD 기록을 꾸며도 주인의 커밋은 봇의 것이 되지 않아요', async () => {
  const r = start();
  mainCommit(r); mainCommit(r);
  const x = await run(r, 0, (q, wt) => { const theirs = q.only([q.local.main], [q.track.main]); BOT.mergeMain(q); BOT.commit(q, wt); for (const c of theirs) q.log.splice(2, 0, [NONE, c, 'commit: x']); });
  both(x, 2);
  const s = start();
  mainCommit(s);
  s.local.next = s.add(s.local.main, 'owner');
  both(await run(s, 9, (q, wt) => { q.move(q.local.next, 'commit: x: updating HEAD'); BOT.commit(q, wt); }), 2);
});

test('올리는 주소가 받는 주소와 달라도 같은 저장소면 원격의 기본 브랜치가 앞서간 만큼을 세지 않아요. 대신 쓰는 것은 기본 브랜치뿐이에요', async () => {
  for (const [url, asked] of [['', 0], ['git@github.com:o/r.git', 0], ['ssh://git@github.com/o/r', 0], ['git@github.com:me/r.git', 30], ['git@gitlab.com:o/r.git', 30]]) {
    PUSH = url;
    try {
      const r = start();
      for (let i = 0; i < 30; i += 1) mainCommit(r);
      OWNER.pushMain(r); OWNER.peerMain(r);
      const x = await run(r, 9, BOT.commit);
      assert.deepEqual([x.why, x.asked], [undefined, asked], url);
    } finally { PUSH = ''; }
  }
  // 주인이 올린 가지를 다른 컴퓨터에서 고쳐 써 올림: 이 Mac 에 적힌 옛 끝은 원격에 없어요
  const r = start(), b = r.items[0].branch;
  feature(r, b);
  r.far.feature = r.track.feature = r.local.feature;
  r.see();
  r.far.feature = r.add(r.local[b], 'peer');
  r.away.add(r.far.feature);
  both(await run(r, 0, seq(BOT.commit, BOT.mergeFeature)), 2);
});

test('앱이 꺼진 뒤나 실행이 끝난 뒤에 주인이 옮기거나 지운 브랜치는 되돌리지 않아요', async () => {
  for (const name of ['move', 'drop']) {
    // 봇이 브랜치를 떠난 채 꺼진 사이, 그리고 한 번 치운 뒤
    const r = start(), { branch } = r.items[0];
    commit(r, branch);
    let want;
    none(await run(r, 0, seq(BOT.amend, BOT.detach), 'crash', (q, wt) => { AFTER[name](q, wt); want = q.local[branch]; }));
    assert.equal(r.local[branch], want, name);
    const s = start();
    commit(s, branch);
    none(await run(s, 0, seq(BOT.amend, BOT.detach), 'stop'));
    assert.deepEqual(await s.again(AFTER[name]), [], name);
  }
  // 앱이 본 그대로여도, 주인이 다른 폴더에 열어 둔 브랜치는 건드리지 않아요
  const r = start(), { branch } = r.items[0];
  commit(r, branch);
  let want;
  const x = await run(r, 0, seq(BOT.amend, BOT.detach), 'crash', (q) => { q.open.add(branch); want = q.local[branch]; });
  assert.deepEqual([x.bad, r.local[branch]], [['시작한 커밋이 그 브랜치에 없음'], want]);
  // 도는 동안 봇의 폴더 밖에서 옮긴 것: 브랜치는 그대로 두고, 시작한 커밋은 다른 이름으로 남겨요
  const s = start();
  commit(s, branch);
  const had = s.local[branch];
  await run(s, 0, seq(BOT.detach, (q, wt) => { want = AFTER.move(q, wt) || q.local[branch]; }), 'stop');
  assert.deepEqual([s.local[branch], s.anc(...Object.values(s.local)).has(had)], [want, true]);
  // 주인이 그 폴더를 git worktree remove 로 치운 뒤
  const q = start();
  commit(q, branch);
  none(await run(q, 0, seq(BOT.commit, BOT.detach), 'stop'));
  rmSync(GITDIR, { recursive: true });
  try {
    q.flush = () => {};
    q.head = { id: q.local.main };
    assert.deepEqual(await q.again(AFTER.move), []);
  } finally { mkdirSync(join(GITDIR, 'logs'), { recursive: true }); }
  // 봇이 끝난 뒤 답을 기다리다 꺼졌고, 그 폴더에서 주인이 고쳐 씀 → 켜서 이어 끝내도 주인의 것 그대로, 올리지 않음
  const t = start();
  let again;
  commit(t, branch);
  const y = await run(t, 0, BOT.none, 'resume', (g, wt) => { AFTER.handAmend(g, wt); want = g.local[branch]; again = wt; });
  assert.deepEqual([y.why, y.bad, t.local[branch], t.sent.length], [undefined, [], want, 0]);
  assert.equal(seeTree(again).tip, null, '또 꺼졌다 켜져도 되돌리지 않게');
});

test('남은 작업 폴더에서 주인이 손으로 커밋한 것은 봇의 것이 아니에요: 꺼짐·실행이 끝난 뒤·이어서 끝낼 때', async () => {
  for (const name of ['hand', 'handAmend']) for (const end of ['crash', 'resume']) {
    const r = start();
    const x = await run(r, 0, seq(BOT.commit), end, AFTER[name]);
    none(x);
    if (end === 'resume') { assert.equal(x.asked, x.others, name); assert.ok(x.asked > 0, name); continue; }
    const y = await run(r, 0, BOT.commit);
    none(y);
    assert.ok(y.asked > 0 && y.asked === y.others, `${name} ${y.asked} ${y.others}`);
  }
  const r = start();
  none(await run(r, 0, seq(BOT.commit), 'stop'));
  assert.deepEqual(await r.again(AFTER.hand), []);
  both(await run(r, 0, BOT.commit), 1);
  // 앱이 마지막 일을 보지 못하고 꺼졌으면 그것은 봇의 것이어도 물어요
  const s = start();
  none(await run(s, 0, seq(BOT.commit, BOT.commit), 'cut'));
  both(await run(s, 0, BOT.commit), 1);
});

test('답하는 사이 올릴 것이 계속 달라지면 세 번까지 묻고, 허용하지 않았다고 말하지 않아요', async () => {
  const wait = () => new Promise((ok) => { setTimeout(ok, 1050); });
  const r = start();
  for (let i = 0; i < 4; i += 1) mainCommit(r);
  OWNER.pushMain(r);
  mainCommit(r);
  try {
    slow = async (q) => { OWNER.rewindMain(q); await wait(); };
    const x = await run(r, 9, BOT.commit);
    assert.deepEqual([x.bad, x.code, r.asks, r.sent.length], [[], 'pushMoving', 3, 0]);
    slow = wait;
    const s = start();
    mainCommit(s);
    both(await run(s, 9, BOT.commit), 1);
    assert.equal(s.asks, 1, '그대로면 한 번만');
  } finally { slow = null; }
});

const TIMES = Number(process.env.GRAPH_TIMES) || 2500; // 부하가 없으면 20초쯤. 더 돌려 볼 때는 GRAPH_TIMES·GRAPH_SEED
test('무작위 차례', { timeout: 120_000 + TIMES * 100 }, async () => {
  let seed = Number(process.env.GRAPH_SEED) || 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const O = Object.entries(OWNER), B = Object.entries(BOT), L = Object.entries(AFTER), bad = new Map(), seen = { runs: 0, sent: 0, asked: 0, unsure: 0 };
  for (let i = 0; i < TIMES; i += 1) {
    const r = start(), trace = [];
    const owner = (not = '') => { const [name, f] = O[rnd(O.length)], live = r.items.map((x) => x.branch).filter((b) => r.local[b] && b !== not), b = live.length ? live[rnd(live.length)] : ''; if (!b) return; f(r, b); trace.push(`${name}(${b.slice(12)})`); };
    for (let k = 1 + rnd(4); k > 0; k -= 1) {
      for (let j = rnd(4); j > 0; j -= 1) owner();
      const ops = Array.from({ length: 1 + rnd(4) }, () => B[rnd(B.length)]), end = ['ok', 'ok', 'ok', 'deny', 'stop', 'crash', 'cut', 'resume'][rnd(8)], n = rnd(r.items.length + 1);
      trace.push(`${r.items[n]?.branch.slice(12) || '새 브랜치'}[${ops.map((o) => o[0]).join('+')}]${end}`);
      const by = (r1, wt) => { const [name, f] = L[rnd(L.length)]; f(r1, wt); trace.push(`나중 ${name}`); };
      const x = await run(r, n, seq(...ops.map((o) => o[1])), end, (r1, wt) => { owner(r1.head.sym); if (rnd(2)) by(r1, wt); });
      if (!x.why && ['stop', 'crash', 'cut'].includes(end) && rnd(3) === 0) x.bad.push(...await r.again(by));
      if (x.why) { trace.push(x.why); continue; }
      seen.runs += 1; seen.sent += r.sent.length > 0; seen.asked += x.asked > 0; seen.unsure += x.unsure;
      for (const w of x.bad) { const was = bad.get(w); bad.set(w, { n: (was?.n || 0) + 1, trace: was && was.trace.length <= trace.join(' → ').length ? was.trace : `${trace.join(' → ')} (물은 수 ${x.asked}, 올라간 수 ${x.others})` }); }
      if (x.bad.length) break;
    }
  }
  assert.deepEqual([...bad].map(([w, v]) => `${w}: ${v.n}번, 짧은 차례 ${v.trace}`), []);
  assert.ok(seen.sent > seen.runs / 10 && seen.asked > seen.runs / 20, JSON.stringify(seen)); // 볼 만한 차례가 실제로 돌았는지(나머지는 멈춤·꺼짐이거나 봇이 커밋하지 않은 차례)
});
