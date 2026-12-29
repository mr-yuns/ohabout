// 필터(Git LFS·git-crypt 등)를 거쳐야 하는 파일이 거치지 않은 채 봇의 커밋에 담기거나 올라가지 않게(worktree.mjs finishWorktree).
// 봇의 git(svcGit)은 시스템 설정을 읽지 않아요. 필터가 거기에만 있으면 git add 는 알리지 않고 내용을 그대로 담아요. 에이전트도 스스로 담고 커밋해요(지침이 시켜요).
//   - holdFiltered(커밋하기 전): 바뀐 LFS 파일은 앱이 직접 포인터로 담고(lfsFiles.mjs stageLfs), 거치지 못한 다른 파일은 담지 않아요. 에이전트가 담아 둔 것도 봐서 빼요.
//   - sentFiltered(올리기 전): 원격에 없는 커밋마다 담긴 개체를 봐요. 중간 커밋에만 있어도 올리면 기록에 남아요.
// 둘 다 "거쳤다고 볼 수 있을 때만 통과"예요(unproven 한 곳, 규칙은 그 표). 읽지 못했거나 견주지 못한 것은 통과가 아니에요.
// 멈추는 것은 그 파일뿐이에요. 나머지는 브랜치에 커밋돼요. 시스템 설정에 적힌 명령을 읽어 실행하지 않아요.
// 어느 설정에도 없는 필터(nbstripout 등을 설치하지 않음)는 사람의 git 도 그냥 담으므로 막지 않아요. 이름이 암호화 도구의 것(LOCKS)이면 그래도 막아요.
// 속성은 그때의 것, 실행 전 커밋의 것, 브랜치 끝의 것을 모두 봐요: 에이전트가 .gitattributes 를 고치거나 지우거나 나중에 더해도 알게. 속성을 뺀 것은 LFS·암호화 도구일 때만
// 막아요. 다른 필터는 부탁대로 빼고 커밋돼요(내용을 되돌리는 것이면 push 전에 물음).
// 시험: test/svcFilters.test.mjs · test/svcLocked.test.mjs(커밋 없이), test/svcFiltersRun.test.mjs(열기부터 커밋·올리기까지)
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { asIndexed, filterMarks, pointersOf, stageLfs, steadyIndex, touchedNames, writeIndex } from '../lfsFiles.mjs';
import { diskBlobs, filterTrials, newCommits, plainRead, readBlobs, stagedFiles, treeBlobs, unsentBlobs } from './gitBlobs.mjs';
import { parseShell } from './shellWords.mjs';

/** workingFilters 에 넘길 목록을 얻는 git 인자 */
export const FILTER_VALUES = ['config', '-z', '--get-regexp', '^filter\\.'];

/** FILTER_VALUES 의 글 → 담을 때 정말 도는 필터의 이름들. git 은 process 가 있으면(빈 값이어도) clean 을 쓰지 않고, 빈 명령은 돌리지 않아요. */
export function workingFilters(listing) {
  return new Set([...filterValues(listing)].filter(([, f]) => f.process ?? f.clean).map(([name]) => name));
}
/** 시스템 설정까지 읽은 FILTER_VALUES 의 글 → 사람의 git 이 담을 때 돌리려는 필터의 이름들. 명령이 없어도 required 면 git add 가 실패하므로 넣어요. */
export function wantedFilters(listing) {
  return new Set([...filterValues(listing)].filter(([, f]) => (f.process ?? f.clean) || /^(true|yes|on|1)$/i.test(f.required || '')).map(([name]) => name));
}
/** 시스템 설정까지 읽은 FILTER_VALUES 의 글 → 꺼낼 때 내용을 되돌리는 필터의 이름들(smudge 나 process 가 있고 cat 이 아님). git 에 든 것이 작업 폴더의 것과 달라요. */
export function undoneFilters(listing) {
  return new Set([...filterValues(listing)].filter(([, f]) => !['', 'cat'].includes((f.process ?? f.smudge ?? '').trim())).map(([name]) => name));
}
// 저장소의 다른 파일(package.json·Makefile 등)을 읽고 돌리는 프로그램
const RUNS_HERE = /^(?:npm|npx|pnpm|pnpx|yarn|bun|bunx|deno|make|gmake|just|task|rake|bundle|poetry|uv|uvx|pipenv|pipx|mise|direnv|cargo|go|gradle|mvn|composer|pdm|dotnet)$/;
const LOADS = /^(?:node|python[\d.]*|ruby|perl|php|cd)$/; // 폴더 이름이나 확장자를 뺀 이름으로도 파일을 찾아 돌리는 것(python -m·-c 는 지금 폴더를 먼저 봐요)
const LOADED = ['.js', '.mjs', '.cjs', '.ts', '.py', '.rb', '.pl', '.pm', '.sh'];
const SHELL = /^(?:(?:ba|da|z|k)?sh|eval)$/;
const WRAPS = /^(?:env|exec|command|xargs|nohup|time)$/; // 뒤에 적힌 명령을 돌리는 것
/**
 * FILTER_VALUES 의 글 → 명령이 저장소 안의 것을 돌릴 수 있는 필터의 이름들. 에이전트가 고쳤을 수 있어 셈해 보지(filterTrials) 않아요.
 * dir: 명령이 도는 폴더, roots: 저장소의 폴더들(원래 저장소의 .git 도 그 안). 셸이 돌 때에야 정해지는 자리(변수·명령 치환)처럼 알 수 없는 것도 넣어요.
 */
export function nearFilters(listing, { dir, roots, env = process.env }) {
  const real = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
  const tops = [...new Set(roots.filter(Boolean).flatMap((r) => [resolve(r), real(r)]))];
  const inside = (p) => [resolve(p), real(p)].some((x) => tops.some((t) => x === t || x.startsWith(`${t}/`)));
  const home = env.HOME || homedir();
  // 이름 하나가 저장소 안의 것을 가리키는지. loads: LOADS 에 준 것, joined: 옵션·대입에 붙었거나 옵션 바로 뒤에 준 것(-L lib). 그 밖에는 폴더와 이름만 같으면 넘겨요(tr·awk 에 준 글자 등)
  const points = (name, loads, joined) => {
    if (!name) return false;
    if (name === '.') return loads;
    if (/^\.\.?(?:\/|$)/.test(name)) return true;
    const p = resolve(dir, name.replace(/^~(?=\/|$)/, home));
    if (!inside(p)) return false;
    try {
      const st = statSync(p, { throwIfNoEntry: false });
      if (st) return !st.isDirectory() || loads || joined || name.includes('/');
    } catch (e) { return e?.code !== 'ENAMETOOLONG'; } // 이름이라기엔 긴 글
    return loads && LOADED.some((x) => existsSync(p + x));
  };
  // 낱말 전체(빈칸 든 경로)와 그 조각을 봐요. -f<경로>처럼 붙은 것은 떼어서도, 파이썬 모듈(a.b)은 앞 이름으로도
  const here = ({ text }, loads = false, after = '') => [text, ...text.split(/[\s'";|&<>()=,]+/)].some((x) => {
    const names = [x, ...(/^-[^-]/.test(x) ? [x.slice(2)] : []), ...(loads && /^\w+\.\w/.test(x) ? [x.split('.')[0]] : [])];
    return names.some((n) => points(n, loads, /^(?:-|\w+=)/.test(text) || /^-(?!-?$)/.test(after)));
  });
  const program = (name) => {
    if (RUNS_HERE.test(basename(name))) return true;
    if (name.includes('/')) return false; // here 가 봤어요
    const at = String(env.PATH || '').split(':').map((d) => join(resolve(dir, d), name)).find((p) => existsSync(p));
    return !!at && inside(at);
  };
  const near = (command, depth = 0) => {
    const { commands, problems } = parseShell(command.replace(/\$(?:HOME\b|\{HOME\})/g, () => home));
    if (depth > 3 || problems.length) return true;
    return commands.some(({ words, redirects }) => {
      if ([...words, ...redirects.map((r) => r.target)].some((w, i, all) => w.dynamic || w.glob || here(w, false, i < words.length ? all[i - 1]?.text : ''))) return true;
      const own = words.slice(words.findIndex((w) => !/^\w+=/.test(w.text)));
      const starts = WRAPS.test(basename(own[0]?.text || '')) ? own : own.slice(0, 1); // 감싼 것 뒤는 어디부터 명령인지 가리지 않고 모두 명령으로 봐요
      return starts.some(({ text }, i) => {
        const [name, rest] = [basename(text), own.slice(i + 1)];
        if (program(text) || (LOADS.test(name) && rest.some((w) => here(w, true)))) return true;
        const code = name === 'eval' ? 0 : rest.findIndex((w) => /^-\w*c/.test(w.text)) + 1;
        return SHELL.test(name) && (code > 0 || name === 'eval') && rest.slice(code).some((w) => near(w.text, depth + 1));
      });
    });
  };
  return new Set([...filterValues(listing)].filter(([, f]) => [f.clean, f.smudge, f.process].some((c) => c?.trim() && near(c))).map(([name]) => name));
}
function filterValues(listing) {
  const all = new Map();
  for (const row of String(listing || '').split('\0')) {
    const m = /^filter\.([^]*)\.(clean|smudge|process|required)(?:\n([^]*))?$/.exec(row);
    if (m) all.set(m[1], { ...all.get(m[1]), [m[2]]: m[3] ?? (m[2] === 'required' ? 'true' : '') }); // 같은 키가 여럿이면 마지막 값
  }
  return all;
}

/**
 * 암호화 도구가 .gitattributes 에 쓰는 필터 이름. 설치하지 않은 Mac 에서 담으면 암호화되지 않은 내용이 그대로 커밋돼요.
 * 도구의 문서나 소스에 있는 이름: git-crypt(AGWA, 열쇠에 이름을 붙이면 git-crypt-<이름>), crypt(transcrypt, 컨텍스트가 있으면 crypt-<이름>),
 *   age(prskr/git-age), git-age(jolheiser), git-agecrypt, git-conceal(Automattic), strongbox(uw-labs), encrypt(shadowhand/git-encrypt), nerps(git-nerps).
 * 필터를 스스로 정하지 않는 도구를 쓰는 널리 알려진 예시의 이름: sops·git-sops, gpg, openssl, vault(ansible-vault).
 */
const LOCKS = new Set(['git-crypt', 'crypt', 'age', 'git-age', 'git-agecrypt', 'git-conceal', 'strongbox', 'encrypt', 'nerps', 'sops', 'git-sops', 'gpg', 'openssl', 'vault']);
const locks = (name) => LOCKS.has(name) || /^(git-crypt|crypt)-/.test(name);

// 이름과 모양이 하나로 정해진 도구. 필터가 돌았다고 해도 이 모양이 아니면 거친 것이 아니에요. 다른 이름은 손수 만든 필터일 수 있어요
const STRICT = /^(?:git-crypt(?:-.*)?|git-age|git-agecrypt|strongbox)$/;

// 줄마다 무늬에 맞고, 마지막 줄 말고는 길이가 모두 같은지(끝이나 가운데에 다른 글이 섞이지 않았는지)
const wrapped = (text, line) => text.replace(/\r?\n$/, '').split(/\r?\n/).every((l, i, all) => line.test(l) && (i === all.length - 1 ? l.length <= all[0].length : l.length === all[0].length));
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
// 따옴표 없는 칸 이름은 앞의 - 까지 한 번에 읽어요(공백이나 - 가 긴 줄에서 자리마다 다시 읽지 않게)
const BARE = String.raw`[^\s:="#][^:="]*[:=]\s*`;
const QUOTED = String.raw`(?:"(?:[^"\\]|\\.)*"\s*[:=]\s*)?`;
const SOPS_VALUE = new RegExp(String.raw`^\s*(?:#|${BARE}|(?:-\s+)*${QUOTED})["']?ENC\[AES256_GCM,[^\]\s]*\]["']?,?$`);
const SOPS_FRAME = new RegExp(String.raw`^\s*(?:${BARE}|(?:-\s*)*${QUOTED})(?:[\[{\]}]{0,2}|""|null),?$|^\[[^\]]+\]$|^(?:---|\.\.\.)$`);
// 일부만 잠그게 한 파일: sops 가 스스로 적어 두는 칸(기본값인 _unencrypted 말고)이나, 그 기본값대로 이름 붙인 칸
const SOPS_SOME = /encrypted_(?:comment_)?(?:regex|suffix)"?\s*[:=]\s*["']?(?!_unencrypted\b)[^\s"',]|\w_unencrypted["']?\s*[:=]/;
/** sops 파일이면 { by, part }. part: 잠그지 않은 값도 있음. 일부만 잠그게 했다고 적혀 있지 않은데 그런 값이 있으면 덧붙인 것이라 null */
function sopsFile(text) {
  let own = null, values = 0, part = false; // own: 지금 있는 sops 칸이 끝나는 줄
  for (const l of text.split(/\r?\n/)) {
    if (own) { if (own.test(l)) own = null; else continue; if (/^\s*\}/.test(l)) continue; }
    const json = /^(\s+)"sops"\s*:\s*\{$/.exec(l);
    if (json) own = new RegExp(`^${json[1]}\\},?$`);
    else if (/^sops:\s*$/.test(l)) own = /^[^\s]/;
    else if (l === '[sops]') own = /^\[/;
    else if (/^sops_\w+=/.test(l)) continue;
    else if (SOPS_VALUE.test(l)) values += 1;
    else if (!SOPS_FRAME.test(l)) part = true;
  }
  return values && (!part || SOPS_SOME.test(text)) ? { by: 'sops', part } : null;
}
const READABLE = /[\t\n\r\x20-\x7e]{24}/; // 무작위 내용에는 거의 나오지 않는 길이
/**
 * 잠긴 모양이면 { by: 만든 도구 }, 아니면 null. text: latin1 글(큰 것은 앞부분만), size: 진짜 크기
 * 끝까지 잠긴 것이라고 할 수 없으면 까닭을 더해요. part: 일부만 잠금(sops) · head: 뒤가 무작위라 머리만 볼 수 있음(같은 머리로 다른 내용은 나오지 않음), plain: 그 뒤에 읽을 수 있는 글이 있음
 */
export function sealedAs(text, size = text.length) {
  const age = /^age-encryption\.org\/v1\n-> (?:(?!--- ).*\n)*(?:--- .*\n)?/.exec(text);
  if (age) return { by: 'age', head: text.slice(0, 64), plain: READABLE.test(text.slice(age[0].length)) };
  if (text.startsWith('\0GITCRYPT\0')) return { by: 'git-crypt', head: text.slice(0, 22), plain: READABLE.test(text.slice(22)) };
  if (text.length < size) return null; // 끝까지 읽지 못함
  const blocks = (n) => n >= 32 && n % 16 === 0;
  const armor = /^-----BEGIN (AGE ENCRYPTED FILE|PGP MESSAGE)-----\r?\n(?:(?:(?:Version|Comment|Hash|Charset|MessageID): .*\r?\n)*\r?\n)?([^-]+?)(?:=[A-Za-z0-9+/]{4}\r?\n)?-----END \1-----\s*$/.exec(text);
  if (text.includes('ENC[AES256_GCM,')) return sopsFile(text);
  const by = text.startsWith('Salted__') ? blocks(size) && 'openssl'
    : text.startsWith('U2FsdGVkX1') ? wrapped(text, B64) && blocks(Buffer.from(text, 'base64').length) && 'openssl'
      : armor ? wrapped(armor[2], B64) && 'armor'
        : /^# STRONGBOX ENCRYPTED RESOURCE[^\n]*\n/.test(text) ? wrapped(text.slice(text.indexOf('\n') + 1), B64) && 'strongbox'
          : /^\$ANSIBLE_VAULT;[^\n]*\n/.test(text) ? wrapped(text.slice(text.indexOf('\n') + 1), /^[0-9a-f]+$/) && 'vault' : false;
  return by ? { by } : null;
}
const EMPTY = new Set(['e69de29bb2d1d6434b8b29ae775ad8c2e48c5391', '473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813']); // 빈 파일: 필터들도 바꾸지 않아요

const NO_FILTER = new Set(['unspecified', 'unset', 'set']); // 이름이 없는 속성은 필터가 아니에요

// 속성의 값(mark, undefined: git 이 답하지 않음)으로 정하는 것들
function rules({ working, wanted, undone, near = new Set() }) {
  const ran = (m) => working.has(m) || wanted.has(m); // 봇이나 사람의 git 이 돌려요
  const known = (m) => !NO_FILTER.has(m) && (ran(m) || locks(m));
  const cannot = (m) => m === undefined || (!NO_FILTER.has(m) && !working.has(m) && (m === 'lfs' || wanted.has(m) || locks(m)));
  const hides = (m) => m !== 'lfs' && !NO_FILTER.has(m) && (locks(m) || undone.has(m)); // git 에 든 내용이 작업 폴더의 것과 다른 필터(LFS 말고)
  const lost = (now, was) => was !== now && was !== undefined && hides(was) && !(locks(now) && ran(now));
  return {
    known, hides,
    /** 봇의 git 이 그대로 담으면 안 되는데 돌리지 못하는 필터 */
    cannot,
    /** 실행 전의 속성으로 볼 때의 cannot: LFS 와 암호화 도구가 아닌 필터는 부탁대로 빼도 돼요 */
    couldNot: (m) => cannot(m) && (m === undefined || m === 'lfs' || locks(m)),
    /** 실행 전에는 거치던 암호화 도구를 이제 거치지 않음 */
    lost: (now, was) => lost(now, was) && locks(was),
    /** 봇의 git 이 돌려 볼 수 있는 필터(이름에 = 이 있으면 -c 로 부르지 못함, near: 저장소 안의 것을 돌릴 수 있어 돌려 보지 않음) */
    can: (m) => working.has(m) && !m.includes('=') && !near.has(m),
    /** 돌려 보지 않기로 한 필터 */
    near: (m) => working.has(m) && near.has(m),
    /** 포인터여야 하는 것. 돌릴 수 있는 LFS 를 부탁대로 뺀 것은 아님 */
    big: (x) => x.now === 'lfs' || x.tip === 'lfs' || (x.was === 'lfs' && cannot('lfs')),
    /** 거쳐야 하는 것 → { by(필터, '' 이면 속성을 읽지 못함), ran(담을 때 돌 수 있었는지) }, 아니면 null */
    lock({ now, was, tip }) {
      if ([now, was, tip].includes(undefined)) return { by: '' };
      if (lost(now, was)) return { by: was };
      return hides(now) ? { by: now, ran: ran(now) } : hides(tip) ? { by: tip } : null;
    },
  };
}
const isLock = (marks) => marks.some((m) => m && locks(m));
/** 막은 까닭, 사람에게 알릴 말을 고르는 데 써요. marks: 막은 파일마다 그 속성들 → 'lock'(암호화 도구가 하나라도) | 'lfs' | 'other'(그 밖이거나 섞임) | '' */
function kindOf(marks) {
  const kinds = new Set(marks.map((m) => (isLock(m) ? 'lock' : m.includes('lfs') ? 'lfs' : 'other')));
  return kinds.has('lock') ? 'lock' : kinds.size > 1 ? 'other' : [...kinds][0] || '';
}
const marksAt = (at, rev, names) => filterMarks({ ...at, env: { ...at.env, GIT_ATTR_SOURCE: rev } }, names);
// 담고 나면 쓰일 속성. 지웠지만 담지 않은 .gitattributes 는 git 이 인덱스의 것으로 답해요: 그 폴더 아래는 인덱스 없이 물어요(드문드문 꺼낸 폴더의 것은 지운 것이 아님)
async function marksNow(at, common, names, dirty) {
  const now = await filterMarks(at, names);
  const dirs = [];
  for (const n of dirty) if (/(?:^|\/)\.gitattributes$/.test(n) && !(await lstat(join(at.cwd, n)).catch(() => null))) dirs.push(n.slice(0, -'.gitattributes'.length));
  const under = names.filter((n) => dirs.some((d) => n.startsWith(d)));
  if (under.length) for (const [n, m] of await filterMarks({ ...at, env: { ...at.env, GIT_INDEX_FILE: join(common, 'ohabout-no-index') } }, under)) now.set(n, m);
  return now;
}
const once = (get) => { let got; return () => (got ||= get()); };

/**
 * 거쳐야 할 필터를 거쳤다고 볼 수 없는 것 → { bad: 막을 것, ask: 담되 push 전에 주인에게 물을 것 } (Set).
 * items: [{ name, sha, now(담을 때의 속성), was(실행 전), tip(브랜치 끝), file(커밋이 아니라 디스크의 파일이고 필터는 돌지 않음) }], 오래된 것부터.
 * 위에서부터 처음 맞는 줄이에요. "아는 도구"는 이름이 LOCKS 에 있는 것.
 *   1 빈 파일, 실행 전 커밋(base)에 이미 있던 개체(이름 바꾸기·되돌리기·실행 권한)          통과
 *   2 LFS                                                                        포인터면 통과, 아니면 막음
 *   3 끝까지 잠긴 모양(sealedAs)                                                    통과
 *   4 봇의 git 이 돌릴 수 있는 필터이고, 다시 셈해 보니 거친 것(filterTrials 'ok')             통과
 *   5 머리만 볼 수 있거나(git-crypt·age 이진) 일부만 잠근(sops) 모양                      물음. 읽을 수 있는 글이 길게 있거나, 다른 개체의 머리를 그대로 쓴 것(덧붙임)이면 막음
 *   6 필터가 돌았고, 커밋된 것이 디스크의 내용과 다름(지금 판만 견줄 수 있음)                  통과. 이름과 모양이 하나인 도구(STRICT)나, 셈해 보니 풀리는데 증거가 아닌 것('open'),
 *                                                                                  돌려 보지 않은 것('skip': 저장소 안의 것을 돌리거나 시간을 넘긴 필터)은 아님
 *   7 아는 도구인데 돌지 않았거나, STRICT 이거나, 디스크의 내용 그대로이거나, 'open'            막음
 *   8 나머지(모르는 필터, 견줄 수 없는 앞 판)                                          물음. 아직 디스크의 파일이거나 속성을 읽지 못했으면 막음
 */
async function unproven(at, { r, base, bot, old, current, items }) {
  const bad = new Set(), ask = new Set();
  let left = items.filter((x) => !EMPTY.has(x.sha) && (x.file || r.big(x) || r.lock(x)));
  if (!left.length) return { bad, ask };
  const had = await old(), shas = new Set(had.values());
  left = left.filter((x) => !shas.has(x.sha));
  const lfs = left.filter((x) => !x.file && r.big(x));
  const odd = new Set(); // 풀려면 명령이 필요한 포인터(확장·옛 규격)도 원본은 아니에요
  const pointers = lfs.length ? await pointersOf(at, lfs.map((x) => x.sha), odd) : new Map();
  for (const x of lfs) if (!pointers.has(x.sha) && !odd.has(x.sha)) bad.add(x);
  const blobs = await readBlobs(at, left.filter((x) => !x.file).map((x) => x.sha), sealedAs);
  const some = []; // 3번까지에서 정하지 못한 것
  for (const x of left) {
    if (!x.file && !r.lock(x)) continue;
    let seal = x.file ? await readFile(join(at.cwd, x.name), 'latin1').then((text) => sealedAs(text), () => null) : blobs.get(x.sha);
    if (seal?.by === 'sops' && ![x.now, x.was, x.tip].some((m) => /^(?:git-)?sops$/.test(m))) seal = null;
    if (!seal || seal.head || seal.part) some.push({ x, seal, ...(r.lock(x) || { by: '' }) });
  }
  if (!some.length) return { bad, ask };
  const heads = new Map(); // 머리 → 그 머리를 처음 쓴 개체
  if (some.some((o) => o.seal?.head)) {
    const marks = await marksAt(at, base, [...had.keys()]);
    for (const [sha, s] of await readBlobs(at, [...had].filter(([n]) => locks(marks.get(n) || '')).map(([, sha]) => sha), sealedAs)) if (s?.head) heads.set(s.head, sha);
  }
  for (const o of some) if (!o.x.file && r.near(o.by)) o.trial = 'skip';
  const tries = some.filter((o) => !o.x.file && r.can(o.by));
  if (tries.length) await filterTrials(bot, ({ ran }) => eachFew(tries, async (o) => { o.trial = await ran(o.by, o.x.name, o.x.sha, locks(o.by)); }));
  const ran = some.filter((o) => o.ran && !o.x.file && o.trial !== 'ok');
  const now = ran.length ? await current() : () => false;
  const disk = await diskBlobs(at, [...new Set(ran.filter((o) => now(o.x)).map((o) => o.x.name))]);
  for (const o of some) {
    const { x, seal, by, trial } = o;
    const reused = seal?.head && (heads.get(seal.head) ?? x.sha) !== x.sha;
    if (seal?.head && !reused) heads.set(seal.head, x.sha);
    if (trial === 'ok') continue;
    if (seal) { (seal.plain || reused ? bad : ask).add(x); continue; }
    const same = ran.includes(o) && now(x) ? disk.get(x.name)?.includes(x.sha) : undefined; // undefined: 견주지 못함
    const strict = STRICT.test(by);
    if (same === false && !['open', 'skip'].includes(trial) && !strict) continue;
    (x.file || !by || (locks(by) && (!o.ran || strict || same || trial === 'open')) ? bad : ask).add(x);
  }
  return { bad, ask };
}
const FEW = 4; // 한꺼번에 돌릴 필터
async function eachFew(list, use) {
  const rest = list.values();
  await Promise.all(Array.from({ length: FEW }, async () => { for (const x of rest) await use(x); }));
}

const NONE = { names: new Set(), filters: new Set() };
const TRIES = 3; // 포인터로 담지 못한 파일을 빼고 다시 해 보는 수
/**
 * 커밋하기 전: 바뀐 LFS 파일은 포인터로 담고, 필터를 거치지 못한 것은 담긴 데서도 빼요.
 * → { blocked(커밋에 넣지 못한 이름들, 디스크에는 그대로, 암호화 도구의 것부터), kind(그 까닭, kindOf), held(git add 에서 뺄 이름들: blocked 와 이미 제대로 담은 것) }
 * at: worktreeAt 의 답(필터를 모두 끈 git, cwd 가 뿌리). common: 공통 git 폴더. base: 실행 전 커밋. working: workingFilters, wanted: wantedFilters, undone: undoneFilters, near: nearFilters 의 답, bot: 그 필터를 돌려 볼 봇의 git(worktree.mjs botGit). broken: 돌려 보니 실패한 것(stageAll).
 */
export async function holdFiltered(at, { common, base, working, wanted, undone, near, bot, broken = NONE }) {
  at = plainRead(at);
  working = new Set([...working].filter((m) => !broken.filters.has(m)));
  if (broken.filters.size) await steadyIndex(at, Date.now()); // git 이 손대지 않은 파일까지 그 필터로 다시 견주지 않게
  const { dirty, staged } = await touchedNames(at);
  const names = [...new Set([...dirty, ...staged])];
  if (!names.length) return { blocked: [], kind: '', held: [...broken.names] };
  const r = rules({ working, wanted, undone, near });
  const now = await marksNow(at, common, names, dirty);
  const was = await marksAt(at, base, names);
  let lfs = [];
  const stuck = [];
  for (const name of names) {
    const [n, w] = [now.get(name), was.get(name)];
    const marks = [...[n].filter(r.cannot), ...[w].filter(r.couldNot)];
    const lost = r.lost(n, w);
    if (!marks.length && !lost && !broken.names.has(name)) continue;
    if (!(await lstat(join(at.cwd, name)).then((s) => s.isFile(), () => false))) continue; // 지운 것·링크·폴더는 필터를 거치지 않아요
    if (n === 'lfs' && !lost && marks.every((m) => m === 'lfs')) lfs.push(name);
    else if (dirty.has(name)) stuck.push(name);
  }
  const blocked = new Set(), held = new Set();
  // 에이전트가 담은 뒤 손대지 않은 것은 담긴 것만 봐요: 필터를 모르는 git 은 막 담은 파일을 내용으로 다시 견줘 늘 바뀌었다고 해요
  const still = await asIndexed(at, stuck);
  const old = once(() => treeBlobs(at, base));
  const see = (x) => ({ ...x, now: now.get(x.name), was: was.get(x.name), tip: now.get(x.name) });
  const loose = stuck.filter((n) => !still.has(n) && !working.has(now.get(n)) && !broken.names.has(n)); // 풀지 않은 채 옮긴 파일은 그대로 담아도 돼요
  const disk = await diskBlobs(at, loose);
  const no = await unproven(at, { r, base, bot, old, items: loose.filter((n) => disk.has(n)).map((name) => see({ name, sha: disk.get(name)[0], file: true })) });
  const free = new Set(loose.filter((n) => disk.has(n)));
  for (const x of no.bad) free.delete(x.name);
  for (const name of stuck) if (still.has(name)) held.add(name); else if (!free.has(name)) blocked.add(name);
  for (let left = TRIES; lfs.length; left -= 1) {
    try { const raw = new Set(await stageLfs(at, { common, root: at.cwd, names: lfs })); lfs = lfs.filter((n) => !raw.has(n)); break; } catch (e) {
      if (!e?.names && !/^lfs_/.test(e?.code)) throw e;
      const failed = e.names && left > 1 ? e.names : lfs;
      failed.forEach((n) => blocked.add(n));
      lfs = lfs.filter((n) => !failed.includes(n));
    }
  }
  const inPlace = staged.size ? (await stagedFiles(at)).filter((x) => x.mode.startsWith('100') && !lfs.includes(x.name) && (!dirty.has(x.name) || held.has(x.name) || blocked.has(x.name))) : [];
  const bad = [...(await unproven(at, { r, base, bot, old, current: async () => (x) => !dirty.has(x.name) || held.has(x.name), items: inPlace.map(see) })).bad];
  if (bad.length) await writeIndex(at, bad.map(({ name, from }) => (/^0+$/.test(from.mode) ? `0 ${'0'.repeat(from.sha.length)}\t${name}\0` : `${from.mode} ${from.sha}\t${name}\0`)));
  for (const x of bad) blocked.add(x.name);
  const marksOf = (name) => [now.get(name), was.get(name)];
  const out = [...blocked].sort((a, b) => isLock(marksOf(b)) - isLock(marksOf(a)));
  return { blocked: out, kind: kindOf(out.map(marksOf)), held: [...new Set([...held, ...lfs, ...blocked, ...broken.names])] };
}

/**
 * 올리기 전: heads 의 커밋 가운데 base 와 원격 가지에 없는 것을 모두 봐요. →
 *   { blocked(필터를 거치지 않은 채 커밋된 이름들), kind(그 까닭, kindOf), lfs(원본을 올려야 할 LFS 파일이 있음. 주인이 아직 올리지 않은 커밋의 것도),
 *     moved(암호화하던 파일을 지운 실행에서 필터 없이 새로 생긴 이름들), unsure(필터를 거쳤는지 알 수 없는 이름들), secret(unsure 에 암호화 도구의 것이 있음) }. moved 와 unsure 는 주인에게 물어요
 */
export async function sentFiltered(at, { base, working, wanted, undone, near, bot, heads, list = newCommits, unsent = unsentBlobs }) {
  at = plainRead(at);
  const commits = await list(at, base, heads);
  const names = new Set(commits.flatMap((c) => c.files.map((f) => f.name)));
  const pass = { blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false };
  if (!names.size) return pass;
  const r = rules({ working, wanted, undone, near });
  // 그 커밋의 속성: .gitattributes 를 고치지 않은 커밋은 부모의 것과 같아 다시 묻지 않고, 그 커밋에서 쓰는 이름만 물어요
  const source = new Map([[base, base]]), asked = new Map([[base, names]]);
  for (const c of commits) {
    const rev = (c.parents.length === 1 && !c.files.some((f) => /(?:^|\/)\.gitattributes$/.test(f.name)) && source.get(c.parents[0])) || c.id;
    source.set(c.id, rev);
    if (rev !== base) asked.set(rev, new Set([...asked.get(rev) || [], ...c.files.map((f) => f.name)]));
  }
  const tip = commits.at(-1).id;
  if (source.get(tip) !== base) asked.set(source.get(tip), names);
  const marks = new Map();
  for (const [rev, some] of asked) if (some.size) marks.set(rev, await marksAt(at, rev, [...some]));
  const markOf = (id, name) => marks.get(source.get(id)).get(name);
  const items = [], gone = [];
  for (const c of commits) for (const f of c.files) {
    const x = { ...f, now: markOf(c.id, f.name), was: markOf(base, f.name), tip: markOf(tip, f.name) };
    const file = f.mode.startsWith('100');
    if (!file && f.from.mode.startsWith('100')) gone.push(x); // 지웠거나, 링크·하위 모듈로 바꿈
    if (file && f.sha !== f.from.sha) items.push(x);
  }
  const old = once(() => treeBlobs(at, base));
  const { bad, ask } = await unproven(at, { r, base, bot, old, items, current: async () => { const last = await treeBlobs(at, tip); return (x) => last.get(x.name) === x.sha; } });
  const nameOf = (set) => [...new Set([...set].sort((a, b) => isLock([b.now, b.was, b.tip]) - isLock([a.now, a.was, a.tip])).map((x) => x.name))];
  if (bad.size) return { ...pass, blocked: nameOf(bad), kind: kindOf([...bad].map((x) => [x.now, x.was, x.tip])) };
  const out = await movedOut(at, { r, bot, old, items, gone });
  return { ...pass, lfs: await hasOriginals(at, { base, old, items, unsent }), moved: out.secret ? out.names : [], unsure: [...new Set([...nameOf(ask), ...(out.secret ? [] : out.names)])], secret: [...ask].some((x) => isLock([x.now, x.was, x.tip])) };
}

// 올리면 원본이 원격에 있어야 하는 LFS 파일이 있는지: 이번에 새로 생긴 것과, 주인의 커밋 가운데 아직 원격에 없는 것
async function hasOriginals(at, { base, old, items, unsent }) {
  const big = items.filter((x) => x.now === 'lfs' && !EMPTY.has(x.sha));
  if (big.length) { const had = new Set((await old()).values()); if (big.some((x) => !had.has(x.sha))) return true; }
  const waiting = await unsent(at, base);
  if (!waiting.length) return false;
  const marks = await marksAt(at, base, [...new Set(waiting.map((x) => x.name))]);
  const shas = waiting.filter((x) => marks.get(x.name) === 'lfs').map((x) => x.sha);
  const odd = new Set();
  return shas.length > 0 && ((await pointersOf(at, shas, odd)).size > 0 || odd.size > 0);
}

// 필터를 거치던 파일이 없어졌으면, 필터 없이 새로 생긴 파일들(그 내용을 옮긴 것일 수 있음) → { names, secret(없어진 것이 암호화한 것) }.
// 이미 있던 개체와 잠긴 모양은 빼요. 암호화 도구가 아니면, 꺼낼 때 공백만 달라지던 파일(들여쓰기 필터)은 git 에서도 읽을 수 있던 것이라 세지 않아요
async function movedOut(at, { r, bot, old, items, gone }) {
  const none = { names: [], secret: false };
  const fresh = items.filter((x) => x.kind === 'A' && !r.known(x.now) && x.now !== 'lfs' && !EMPTY.has(x.sha));
  const filtered = gone.filter((x) => x.was !== 'lfs' && r.known(x.was));
  if (!fresh.length || !filtered.length) return none;
  const had = new Set((await old()).values());
  const seals = await readBlobs(at, fresh.map((x) => x.sha), sealedAs);
  const names = [...new Set(fresh.filter((x) => !had.has(x.sha) && (seals.get(x.sha)?.plain ?? !seals.get(x.sha))).map((x) => x.name))];
  if (!names.length) return none;
  const before = await readBlobs(at, filtered.map((x) => x.from.sha), (text, size) => ({ seal: sealedAs(text, size), text: squeeze(text) }));
  if (filtered.some((x) => locks(x.was) || before.get(x.from.sha)?.seal)) return { names, secret: true };
  const others = filtered.filter((x) => r.hides(x.was));
  const hidden = others.some((x) => !r.can(x.was)) || (others.length > 0 && await filterTrials(bot, async ({ opened }) => {
    for (const x of others) if (squeeze((await opened(x.was, x.name, x.from.sha))?.toString('latin1') ?? null) !== before.get(x.from.sha)?.text) return true;
    return false;
  }));
  return hidden ? { names, secret: false } : none;
}
const squeeze = (text) => text && text.replace(/\s+/g, '');

/** 나머지를 모두 담아요. held(holdFiltered)는 빼요: git 이 다시 견주면 원본째 담아요. */
export async function stageRest(gitRun, held, opts) {
  if (!held.length) return gitRun(['add', '-A'], opts);
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-add-'));
  try {
    const file = join(dir, 'paths'); // 이름은 인자로 넘기지 않아요: 많을 수 있고, git 은 인자의 한글을 다른 꼴로 바꿔요
    writeFileSync(file, [':(top)', ...held.map((n) => `:(exclude,top,literal)${n}`)].join('\0'));
    return await gitRun(['add', '-A', `--pathspec-from-file=${file}`, '--pathspec-file-nul'], opts);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const FAILS = 10; // 필터 하나가 이만큼 실패하면 그 필터의 파일을 모두 빼요
/**
 * 커밋할 것을 모두 담아요: hold(broken)(holdFiltered 의 답)로 뺄 것을 정하고 나머지는 git 이. required 필터가 한 파일에서라도 실패하면 git 은 아무것도 담지 않아요.
 * 그때는 그 파일만 빼고 다시 해요. 명령이 없으면 그 필터를 돌릴 수 없는 것으로 봐요(git-lfs 를 지운 Mac 의 LFS 파일은 앱이 포인터로 담음).
 * → { ...hold 의 답, off: 이어서 부르는 git 에 줄 -c 인자(실패한 필터 끄기: git commit 도 크기가 같은 파일은 필터로 다시 견줘요) }
 */
export async function stageAll(gitRun, hold, opts) {
  const broken = { names: new Set(), filters: new Set() }, times = new Map();
  const off = () => [...times.keys()].flatMap((n) => ['clean=', 'process=', 'required=false'].flatMap((v) => ['-c', `filter.${n}.${v}`]));
  opts = { ...opts, env: { ...(opts.env || process.env), LANGUAGE: 'en' } }; // 아래에서 읽을 git 의 말
  for (;;) {
    const out = await hold(broken);
    try { await stageRest(gitRun, out.held, opts); return { ...out, off: off() }; } catch (e) {
      const m = /(?:^|\n)fatal: ([^]*): clean filter '([^\n]*)' failed/.exec(e?.stderr);
      // process 로 도는 필터(Git LFS)는 명령이 없으면 이름 없이 끊겼다고만 해요
      const name = m ? m[2] : /remote end hung up|initialization for subprocess/.test(e?.stderr) ? 'lfs' : '';
      if (!name || broken.filters.has(name)) throw e;
      times.set(name, (times.get(name) || 0) + 1);
      if (name === 'lfs' || times.get(name) >= FAILS || broken.names.has(m[1]) || /' failed 127\b|cannot run /.test(e.stderr)) broken.filters.add(name); else broken.names.add(m[1]);
    }
  }
}
