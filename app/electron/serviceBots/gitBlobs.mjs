// 커밋에 들어가는 개체를 읽는 git(botFilters.mjs 가 써요). 모두 읽기만 하고, 필터를 끈 보호 환경과 Seatbelt 안에서 불러요(at: workspaceGit.mjs worktreeAt 의 답, cwd 가 뿌리).
// filterTrials 만 봇의 git 으로 필터를 돌려 봐요(git add 가 돌리는 것과 같은 것).
// 시험: test/svcFilters.test.mjs
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sandboxedGit } from '../gitSandbox.mjs';
import { fields, run } from '../lfsFiles.mjs';

const unread = () => Object.assign(new Error('git'), { code: 'git_unread' });
const list = async (at, args) => { const out = await run(at, args); if (!out) throw unread(); return fields(out); };
/** 이 파일의 git 이 볼 자리: 개체를 바꿔 보이게 하거나(git replace) 커밋을 숨기는(info/grafts) 것을 따르지 않아요. 올라가는 것은 원래 것이에요 */
export const plainRead = (at) => ({ ...at, env: { ...at.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null' } });
const RAW = ['--raw', '-z', '--no-abbrev', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'];

// git 의 raw 한 줄(합친 커밋이면 ':' 이 부모 수만큼) → { name, kind, mode, sha(새 개체), from: { mode, sha }(첫 부모의 것) }
function rawRow(meta, name) {
  const parents = /^:+/.exec(meta)[0].length;
  const w = meta.slice(parents).split(' ');
  return { name, kind: w.at(-1), mode: w[parents], sha: w[2 * parents + 1], from: { mode: w[0], sha: w[parents + 1] } };
}

/** newCommits 의 git log 글(NUL 로 끊은 것) → [{ id, parents, files: [rawRow] }] */
export function readCommits(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i += 1) {
    const x = parts[i].replace(/^\n/, '');
    const m = /^commit:([0-9a-f]+) ?([0-9a-f ]*)$/.exec(x);
    if (m) out.push({ id: m[1], parents: m[2].split(' ').filter(Boolean), files: [] });
    else if (x.startsWith(':')) out.at(-1).files.push(rawRow(x, parts[i += 1]));
  }
  return out;
}

/** 올리면 새로 나갈 커밋들(heads 에 있고 base 와 원격 가지에는 없는 것, 오래된 것부터). 합친 커밋은 어느 부모와도 다른 파일만. */
export const newCommits = async (at, base, heads) => readCommits(await list(at, ['log', ...RAW, '-c', '--root', '--no-show-signature', '--format=commit:%H %P', '--reverse', '--topo-order', ...heads, '--not', base, '--remotes', '--']));

/** 담긴 것(HEAD 와 인덱스의 차이) → [rawRow] */
export async function stagedFiles(at) {
  const parts = await list(at, ['diff', '--cached', ...RAW]);
  return parts.flatMap((x, i) => (i % 2 ? [] : [rawRow(x, parts[i + 1])]));
}

/** 커밋에 든 파일들 → Map(이름 → 개체 이름) */
export const treeBlobs = async (at, rev) => new Map((await list(at, ['ls-tree', '-r', '-z', '--full-tree', rev])).map((l) => [l.slice(l.indexOf('\t') + 1), l.slice(0, l.indexOf('\t')).split(' ')[2]]));

/** rev 에 있고 원격 가지에는 없는 파일들(주인이 아직 올리지 않은 커밋의 것도) → [{ sha, name }] */
export async function unsentBlobs(at, rev) {
  const out = await run(at, ['rev-list', '--objects', rev, '--not', '--remotes', '--']);
  if (!out) throw unread();
  return [...out.toString('utf8').matchAll(/^([0-9a-f]{40,64}) (.+)$/gm)].map((m) => ({ sha: m[1], name: m[2] }));
}

/**
 * 디스크의 파일들을 필터 없이 담으면 될 개체 이름들 → Map(이름 → [그대로, 줄 끝·ident·인코딩만 바꾼 것]). 보통 파일만, 읽지 못하면 없음.
 * 줄로 넘길 수 없는 이름(줄바꿈이 있거나 따옴표로 시작)은 하나씩 인자로 물어요.
 */
export async function diskBlobs(at, names) {
  const files = [];
  for (const n of names) if (await lstat(join(at.cwd, n)).then((s) => s.isFile(), () => false)) files.push(n);
  const odd = files.filter((n) => /[\r\n]|^"/.test(n)), plain = files.filter((n) => !odd.includes(n));
  const out = new Map();
  const hash = async (some, args, input) => {
    const got = await Promise.all([['--no-filters'], []].map(async (how) => String(await run(at, ['hash-object', ...how, ...args], input) || '').trim().split('\n')));
    if (got.every((shas) => shas.length === some.length && shas[0])) some.forEach((n, i) => out.set(n, got.map((shas) => shas[i])));
  };
  if (plain.length) await hash(plain, ['--stdin-paths'], `${plain.join('\n')}\n`);
  for (const n of odd) await hash([n], ['--', n]);
  return out;
}

const TEXT_BYTES = 8 * 1024 * 1024; // 이보다 큰 개체는 여기까지만 봐요(look 의 size 로 알 수 있음)
/** 개체마다 look(내용의 latin1 글, 크기) → Map(sha → 그 답). 하나씩 흘려 읽어 메모리에 쌓지 않아요. */
export function readBlobs({ cwd, pre = [], env, timeout = 5000 }, shas, look) {
  const want = [...new Set(shas)];
  if (!want.length) return Promise.resolve(new Map());
  const cmd = sandboxedGit(['-C', cwd, ...pre, 'cat-file', '--batch']);
  return new Promise((done, fail) => {
    const out = new Map();
    const child = spawn(cmd.file, cmd.args, { env, stdio: ['pipe', 'pipe', 'ignore'], timeout });
    let line = Buffer.alloc(0), now = null;
    child.on('error', () => fail(unread()));
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      while (d.length) {
        if (!now) {
          const end = d.indexOf(10);
          line = Buffer.concat([line, end < 0 ? d : d.subarray(0, end)]);
          if (end < 0) return;
          const m = /^([0-9a-f]+) \w+ (\d+)$/.exec(line.toString('latin1'));
          line = Buffer.alloc(0);
          d = d.subarray(end + 1);
          if (m) now = { sha: m[1], size: Number(m[2]), left: Number(m[2]) + 1, text: '' }; // 내용 뒤에 줄바꿈 하나
          continue;
        }
        const part = d.subarray(0, now.left);
        const room = Math.min(now.size, TEXT_BYTES) - now.text.length;
        if (room > 0) now.text += part.toString('latin1', 0, room);
        now.left -= part.length;
        d = d.subarray(part.length);
        if (!now.left) { out.set(now.sha, look(now.text, now.size)); now = null; }
      }
    });
    child.on('close', (code) => (code === 0 ? done(out) : fail(unread())));
    child.stdin.end(`${want.join('\n')}\n`);
  });
}

const TRY = 'ohabout-try-';
/**
 * 앱이 꺼져 남은 filterTrials 의 임시 폴더를 치워요(풀린 내용이 들어 있을 수 있음). 앱을 켤 때 불러요.
 * 이름이 그대로 우리 것이고, 이 사용자가 만든 진짜 폴더이고, 만든 앱(이름 속의 번호)이 이제 없을 때만이에요.
 */
export function sweepTrials(base = tmpdir()) {
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code !== 'ESRCH'; } };
  let names = [];
  try { names = readdirSync(base); } catch { /* 볼 수 없음 */ }
  for (const name of names) {
    const pid = Number(/^ohabout-try-(\d{1,10})-[A-Za-z0-9]{6}$/.exec(name)?.[1]);
    if (!pid || alive(pid)) continue;
    try {
      const st = lstatSync(join(base, name));
      if (st.isDirectory() && st.uid === process.getuid()) rmSync(join(base, name), { recursive: true, force: true });
    } catch { /* 다음에 */ }
  }
}

/**
 * 봇의 git 이 돌릴 수 있는 필터로 다시 해 보기. bot: worktree.mjs botGit. 필터 하나만 거는 속성(줄 끝·ident·인코딩 없이)과, 끝나면 지우는 임시 개체 폴더로 해서 저장소에는 아무것도 적지 않아요.
 * use({ ran, opened }) 를 부르고 그 답을 돌려줘요.
 *   ran(by, name, sha, locks): 그 개체가 필터 by 를 거친 것인지. 'ok' 거침 · 'open' 풀리기는 하는데 거친 증거는 아님 · 'no' 풀리지 않음 · 'skip' 그 필터가 시간을 넘겨 알 수 없음
 *     (한 번 넘긴 필터는 다시 돌리지 않아요: 암호를 기다리는 것이면 파일마다 한도까지 기다려요)
 *   opened(by, name, sha): 꺼냈을 때의 내용(Buffer), 풀지 못하면 null
 * 거쳤다고 보는 때는 둘뿐이에요:
 *   - 한 번 더 담아도 그대로(바꿀 것이 없는 파일). 암호화 도구(locks)는 늘 바꾸므로 아님
 *   - 꺼내면 달라지고, 꺼낸 것은 더 꺼낼 것이 없고, 다시 담으면 그 개체(담을 때마다 달라지는 도구면 보지 않음).
 *     가운데 조건이 없으면 무엇이든 "풀리는" 필터(rot13, 머리 없는 스트림 암호)에서는 거치지 않은 것도 맞아떨어져요
 */
export async function filterTrials(bot, use) {
  const dir = mkdtempSync(join(tmpdir(), `${TRY}${process.pid}-`));
  const base = { GIT_OBJECT_DIRECTORY: dir, GIT_ALTERNATE_OBJECT_DIRECTORIES: /[:"]/.test(bot.objects) ? JSON.stringify(bot.objects) : bot.objects, GIT_NO_REPLACE_OBJECTS: '1' };
  const save = async (type, input) => String(await bot.run(['hash-object', '-t', type, '-w', '--stdin'], { input, env: base })).trim();
  const attrs = new Map();
  const only = (by) => {
    if (!attrs.has(by)) attrs.set(by, save('blob', `* filter=${by}\n`).then((sha) => save('tree', Buffer.concat([Buffer.from('100644 .gitattributes\0'), Buffer.from(sha, 'hex')]))));
    return attrs.get(by);
  };
  // required: 명령이 없거나 실패하면 git 이 내용을 그대로 쓰지 않고 실패하게
  const slow = new Set(); // 시간을 넘긴 필터
  const git = async (by, args, input) => {
    const env = { ...base, GIT_ATTR_SOURCE: await only(by) };
    if (slow.has(by)) throw unread();
    return bot.run(['-c', `filter.${by}.required=true`, '-c', 'core.autocrlf=false', ...args], { input, env }).catch((e) => { if (e?.killed) slow.add(by); throw e; });
  };
  const clean = async (by, name, input) => String(await git(by, ['hash-object', '--stdin', `--path=${name}`], input)).trim();
  const opened = (by, name, sha) => git(by, ['cat-file', '--filters', `--path=${name}`, sha]).catch(() => null);
  const ran = async (by, name, sha, locks) => {
    try {
      const raw = await bot.run(['cat-file', 'blob', sha], { env: base });
      if (!locks && await clean(by, name, raw).catch(() => '') === sha) return 'ok';
      const plain = await opened(by, name, sha);
      if (!plain && slow.has(by)) return 'skip';
      if (!plain || plain.equals(raw)) return 'no';
      const more = await opened(by, name, await save('blob', plain));
      if (slow.has(by)) return 'skip';
      if (more && !more.equals(plain)) return 'open';
      const back = await clean(by, name, plain);
      return back === sha || back !== await clean(by, name, plain) ? 'ok' : 'open';
    } catch { return slow.has(by) ? 'skip' : 'no'; }
  };
  try { return await use({ ran, opened }); } finally { rmSync(dir, { recursive: true, force: true }); }
}
