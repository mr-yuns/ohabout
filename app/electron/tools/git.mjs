// 마켓과 꾸러미의 Git 저장소를 읽는 곳. 작업 폴더로 꺼내지 않고(체크아웃 없음) 목록(ls-tree)과 파일 내용(cat-file)만 읽어요.
//   · 그래서 저장소의 훅·필터(.gitattributes)·하위 모듈·링크가 돌거나 따라가질 자리가 없어요. 링크(120000)와 하위 저장소(160000)는 목록에서 빼요.
//   · 얕게(--depth 1) 파일 없이(--filter=blob:none) 받고, 필요한 파일의 개체만 한 번에 더 받아요(git 이 스스로 하는 것과 같은 fetch --stdin).
//   · 사용자의 git 설정은 로그인·프록시·주소 바꾸기에 쓰는 것만 골라 넘겨요(훅·필터·별칭 등은 끼지 않음). 값은 인자가 아니라 환경으로.
//   · 묻는 창·터미널이 뜨지 않아요: GIT_TERMINAL_PROMPT=0, GIT_ASKPASS 없음, ssh BatchMode, 자격 증명 도우미의 창 끄기.
// 하위 저장소로 들어가지 않는 규칙은 ../gitArgs.mjs 와 같아요: 아래 명령만 부르고, fetch 에는 늘 --recurse-submodules=no 를 붙여요.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitUrl, goodRef } from './format.mjs';

const VERBS = new Set(['init', 'fetch', 'ls-tree', 'cat-file', 'rev-parse', 'ls-remote', 'config']);
const HARDEN = [['core.hooksPath', '/dev/null'], ['core.fsmonitor', 'false'], ['protocol.allow', 'never'], ['protocol.https.allow', 'always'], ['protocol.ssh.allow', 'always'], ['submodule.recurse', 'false'],
  ['fetch.recurseSubmodules', 'false'], ['gc.auto', '0'], ['maintenance.auto', 'false'], ['core.pager', 'cat'], ['fetch.writeCommitGraph', 'false'], ['credential.interactive', 'false'], ['transfer.fsckObjects', 'false']];
// 원격에 붙는 데 필요한 사용자 설정만
const KEEP = /^(?:credential\..+|https?\..+|url\..+\.insteadof|core\.sshcommand|ssh\.variant)$/i;
const TIMEOUT = 120e3;

export class GitError extends Error {
  constructor(kind, detail) { super(`git ${kind}`); this.kind = kind; this.detail = String(detail || '').slice(-600); }
}
const kindOf = (text) => (/no developer tools were found|invalid active developer path/i.test(text) ? 'nogit' : /could not resolve host|network is unreachable|failed to connect|couldn't connect|timed out|connection (?:refused|reset)|operation timed out/i.test(text) ? 'offline'
  : /authentication failed|could not read (?:username|password)|permission denied|terminal prompts disabled|access denied|403|host key verification/i.test(text) ? 'auth'
    : /not found|does not exist|repository .* not found|couldn't find remote ref|not our ref|unadvertised object/i.test(text) ? 'missing' : 'failed');

/** git 한 번. input 은 표준 입력, 답은 Buffer. 한도(max)를 넘거나 시간이 지나면 끝내요 */
function run(args, { cwd, env, input = null, timeout = TIMEOUT, max = 64 * 1024 * 1024 }) {
  const verb = args.find((a, i) => !a.startsWith('-') && !['--git-dir', '-c'].includes(args[i - 1]));
  if (!VERBS.has(verb)) throw new GitError('failed', `verb ${verb}`);
  return new Promise((resolve, reject) => {
    const p = spawn('git', args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    const out = [];
    let size = 0;
    let err = '';
    let why = '';
    const kill = (w) => { why = w; try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } };
    const timer = setTimeout(() => kill('offline'), timeout);
    p.stdout.on('data', (d) => { size += d.length; if (size > max) kill('large'); else out.push(d); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.stdin.on('error', () => {});
    p.on('error', (e) => { clearTimeout(timer); reject(new GitError(e.code === 'ENOENT' ? 'nogit' : 'failed', e.message)); });
    p.on('close', (code) => { clearTimeout(timer); if (why || code) reject(new GitError(why || kindOf(err), err)); else resolve(Buffer.concat(out)); });
    p.stdin.end(input ?? '');
  });
}

export class GitReader {
  /** @param {{ dir: string, env?: () => object }} o dir: 받아 둔 저장소들의 폴더, env: 로그인 셸의 PATH 등이 든 환경 */
  constructor({ dir, env = () => process.env, allowFile = false }) { this.dir = dir; this.env = env; this.kept = null; this.allowFile = allowFile; this.busy = new Map(); }

  async #env() {
    const base = Object.fromEntries(Object.entries(this.env() || {}).filter(([k, v]) => typeof v === 'string' && !/^GIT_(?!SSH(?:_COMMAND)?$)/.test(k)));
    this.kept ??= run(['config', '--list', '--includes', '-z'], { cwd: tmpdir(), env: { ...base, GIT_CONFIG_COUNT: '0' }, timeout: 15e3 }).then((b) => b.toString('utf8').split('\0').flatMap((row) => {
      const at = row.indexOf('\n');
      const key = at < 0 ? row : row.slice(0, at);
      return at > 0 && KEEP.test(key) ? [[key, row.slice(at + 1)]] : [];
    })).catch(() => []);
    const pairs = [...await this.kept, ...HARDEN, ...(this.allowFile ? [['protocol.file.allow', 'always']] : [])]; // file: 은 시험에서만
    const out = { ...base, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };
    if (!pairs.some(([k]) => k.toLowerCase() === 'core.sshcommand') && !base.GIT_SSH_COMMAND) out.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o ConnectTimeout=15';
    pairs.forEach(([k, v], i) => { out[`GIT_CONFIG_KEY_${i}`] = k; out[`GIT_CONFIG_VALUE_${i}`] = v; });
    out.GIT_CONFIG_COUNT = String(pairs.length);
    return out;
  }
  #ref(ref) { if (ref && !goodRef(ref)) throw new GitError('missing', 'ref'); return ref; } // - 로 시작하면 git 이 옵션으로 읽어요
  #ok(url) { if (this.allowFile && /^file:\/\//.test(url)) return url; const u = gitUrl(url); if (!u) throw new GitError('missing', 'url'); return u; }

  /** 저장소마다 한 번에 하나씩(같은 폴더를 두 fetch 가 만지지 않게) */
  #turn(id, fn) {
    const run1 = (this.busy.get(id) || Promise.resolve()).then(fn);
    const done = run1.catch(() => {});
    this.busy.set(id, done);
    done.then(() => { if (this.busy.get(id) === done) this.busy.delete(id); });
    return run1;
  }

  /** 원격의 지금 커밋(받지 않고). ref 없으면 HEAD */
  async remoteHead(url, ref = '') {
    this.#ref(ref);
    const out = (await run(['ls-remote', '--', this.#ok(url), ref || 'HEAD'], { cwd: tmpdir(), env: await this.#env(), timeout: 30e3 })).toString('utf8').trim().split('\n').map((l) => l.split('\t'));
    return (out.find(([, r]) => r === `refs/tags/${ref}^{}`) || out.find(([, r]) => r === ref || r === `refs/heads/${ref}` || r === `refs/tags/${ref}`) || out[0])?.[0] || '';
  }

  /** 저장소를 얕게 받아 → GitTree. id: 폴더 이름, sha 가 있으면 그 커밋을 */
  async open(id, url, { ref = '', sha = '' } = {}) {
    const at = this.#ok(url);
    this.#ref(ref);
    return this.#turn(id, async () => {
      const git = join(this.dir, `${id}.git`);
      const env = await this.#env();
      if (!existsSync(join(git, 'HEAD'))) {
        rmSync(git, { recursive: true, force: true });
        mkdirSync(this.dir, { recursive: true, mode: 0o700 });
        await run(['init', '-q', '--bare', '--template=', git], { cwd: this.dir, env });
      }
      const g = (args, o = {}) => run(['--git-dir', git, ...args], { cwd: this.dir, env, ...o });
      const have = sha ? await g(['cat-file', '-e', `${sha}^{tree}`], { env: { ...env, GIT_NO_LAZY_FETCH: '1' } }).then(() => true, () => false) : false;
      let head = sha;
      if (!have) {
        // 약속한 원격(partial clone)으로 적어 두어야 빠진 파일이 있어도 오류로 치지 않아요
        for (const [k, v] of [['remote.origin.url', at], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'], ['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin']]) await g(['config', k, v]);
        const fetch = (what) => g(['fetch', '-q', '--depth', '1', '--filter=blob:none', '--no-tags', '--recurse-submodules=no', '--no-write-fetch-head', '--force', 'origin', `${what}:refs/ohabout/head`]);
        try { await fetch(sha || ref || 'HEAD'); } catch (e) {
          // 커밋 번호로 받지 못하는 서버: 가지로 받아 그 커밋이면 써요
          if (!sha || e.kind === 'offline' || e.kind === 'auth') throw e;
          await fetch(ref || 'HEAD');
        }
        head = (await g(['rev-parse', '--verify', 'refs/ohabout/head^{commit}'])).toString('utf8').trim();
        if (sha && head !== sha) throw new GitError('missing', 'commit');
      }
      try { utimesSync(git, new Date(), new Date()); } catch { /* 치우는 때만 어긋남 */ }
      const files = new Map();
      const trees = new Map();
      for (const row of (await g(['ls-tree', '-r', '-t', '-z', '--full-tree', head])).toString('utf8').split('\0')) {
        const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(row);
        if (!m || /[\r\n\\]/.test(m[4])) continue;
        if (m[2] === 'tree') trees.set(m[4], m[3]);
        else if (m[1] === '100644' || m[1] === '100755') files.set(m[4], { oid: m[3], exec: m[1] === '100755' });
      }
      return new GitTree({ head, files, trees, load: (oids, max) => this.#turn(id, () => this.#blobs(g, env, oids, max)) });
    });
  }

  async #blobs(g, env, oids, max) {
    const local = { env: { ...env, GIT_NO_LAZY_FETCH: '1' } };
    const list = [...new Set(oids)];
    const check = async () => (await g(['cat-file', '--batch-check'], { ...local, input: `${list.join('\n')}\n` })).toString('utf8').trim().split('\n').map((l) => l.split(' '));
    let rows = await check();
    const gone = rows.filter((r) => r[1] === 'missing').map((r) => r[0]);
    if (gone.length) {
      await g(['-c', 'fetch.negotiationAlgorithm=noop', 'fetch', '-q', 'origin', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', '--filter=blob:none', '--stdin'], { input: `${gone.join('\n')}\n` });
      rows = await check();
    }
    if (rows.reduce((n, r) => n + (Number(r[2]) || 0), 0) > max) throw new GitError('large');
    const buf = await g(['cat-file', '--batch'], { ...local, input: `${list.join('\n')}\n`, max: max + list.length * 100 });
    const out = new Map();
    for (let i = 0; i < buf.length;) {
      const nl = buf.indexOf(10, i);
      const [oid, type, size] = buf.toString('latin1', i, nl).split(' ');
      if (type !== 'blob') { i = nl + 1; continue; }
      out.set(oid, buf.subarray(nl + 1, nl + 1 + Number(size)));
      i = nl + 2 + Number(size);
    }
    return out;
  }
}

/** 받아 둔 커밋 하나의 파일 목록과 내용. files: 보통 파일의 경로 Set */
export class GitTree {
  constructor({ head, files, trees, load }) { this.head = head; this.entries = files; this.trees = trees; this.files = new Set(files.keys()); this.load = load; this.cache = new Map(); }
  /** 폴더 내용의 지문(그 폴더가 바뀌었는지) */
  stamp(dir) { return dir ? this.trees.get(dir) || '' : this.head; }
  isExec(path) { return !!this.entries.get(path)?.exec; }
  /** 여러 파일을 한 번에 받아 둬요 → Map(경로 → Buffer) */
  async readMany(paths, { max = 32 * 1024 * 1024 } = {}) {
    const want = paths.filter((p) => this.entries.has(p));
    const miss = want.filter((p) => !this.cache.has(this.entries.get(p).oid));
    const got = miss.length ? await this.load(miss.map((p) => this.entries.get(p).oid), max) : new Map();
    if (max <= 32 * 1024 * 1024) for (const [k, v] of got) if (v.length < 256 * 1024) this.cache.set(k, v);
    return new Map(want.flatMap((p) => { const o = this.entries.get(p).oid; const b = got.get(o) || this.cache.get(o); return b ? [[p, b]] : []; }));
  }
  /** readMany 로 받아 둔 글(없으면 null) */
  text = (path) => { const e = this.entries.get(path); const b = e && this.cache.get(e.oid); return b ? b.toString('utf8') : null; };
}
