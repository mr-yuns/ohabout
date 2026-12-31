// 받은 꾸러미를 앱 폴더에 놓는 곳. 판마다 폴더가 따로라 업데이트해도 도는 작업이 쓰던 파일은 그대로예요.
//   <판>/pack: 에이전트에 넘기는 사본. 스킬은 skills/<이름>, 명령은 commands/, 에이전트는 agents/ 로 자리를 맞추고 표시 파일은 앱이 새로 써요.
//     훅(hooks.json·머리글의 hooks)·MCP 정의(.mcp.json)·설정 파일은 넣지 않아요: 훅은 싣지 않고, MCP 는 앱의 이음으로만 넘겨 두 번 실리지 않게.
//   <판>/cmds: 명령을 스킬 모양으로 바꾼 것(명령이라는 것이 없는 Codex·ACP 에이전트용)
// 임시 폴더에 다 쓰고 표시 파일(.claude-plugin/plugin.json)을 맨 뒤에 디스크까지 내린 다음 이름을 바꾸므로, 쓰다 꺼지면 임시 폴더만 남고 다음에 켤 때 치워요.
// 파일이 만 개를 넘을 수 있어 쓰기와 읽기는 모두 기다리는 동안 앱이 도는 방식이에요(파일마다 디스크에 내리면 3,000개에 12초가 걸렸음).
import { constants, existsSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { cleanRel, frontMatter, withoutHooks } from './format.mjs';

const DROP = /^(?:plugin\.json|\.?mcp\.json|\.app\.json|\.lsp\.json|hooks\.json|settings(?:\.local)?\.json|\.(?:claude|codex|cursor|kiro|gemini)-plugin\/.*|\.(?:claude|codex|agents|git|github|cursor)\/.*|hooks\/[^/]*\.json|(?:monitors|output-styles|themes)\/.*)$/i;
const ONE_LINE = (s) => JSON.stringify(String(s || '').replace(/\s+/g, ' ').trim().slice(0, 1000));

/** 목록을 한 번에 몇 개씩 처리해요. 하나가 실패하면 나머지는 시작하지 않고, 하던 것이 끝난 뒤에 던져요(지우는 일과 겹치지 않게) */
export async function each(list, fn, width = 16) {
  let at = 0;
  let lost = null;
  await Promise.all(Array.from({ length: Math.min(width, list.length) }, async () => {
    while (at < list.length && !lost) { try { await fn(list[at++]); } catch (e) { lost ??= { e }; } }
  }));
  if (lost) throw lost.e;
}

/** 꾸러미의 파일 자리를 맞춘 표: 원래 경로 → 새 경로 */
export function layout(pack, paths) {
  const skills = pack.skills.map((s) => [s.dir, `skills/${s.name}`]);
  const docs = new Map([...pack.commands.map((c) => [c.path, `commands/${c.name.split(':').join('/')}.md`]), ...pack.agents.map((a) => [a.path, `agents/${a.name.split(':').join('/')}.md`])]);
  const out = new Map();
  const taken = new Set();
  const put = (from, to) => { const k = to.toLowerCase(); if (!taken.has(k)) { taken.add(k); out.set(from, to); } };
  for (const p of paths) {
    if (docs.has(p)) { put(p, docs.get(p)); continue; }
    const s = skills.find(([dir]) => (dir ? p.startsWith(`${dir}/`) : true));
    if (s) put(p, `${s[1]}/${s[0] ? p.slice(s[0].length + 1) : p}`);
  }
  for (const p of paths) if (!out.has(p) && !DROP.test(p)) put(p, p);
  return out;
}

/** 한 판을 놓아요 → 그 판의 폴더 이름. files: [{ path, data, exec }] */
export async function writePack(home, pack, files) {
  const ver = randomBytes(8).toString('hex');
  const tmp = join(home, `.tmp-${ver}`);
  const last = join(home, ver);
  const root = join(last, 'pack');
  const rows = []; // [자리, 내용을 주는 함수, 모드]
  const had = new Set();
  const add = (rel, data, mode = 0o600) => { if (rel && cleanRel(rel) === rel && !had.has(rel.toLowerCase())) { had.add(rel.toLowerCase()); rows.push([rel, data, mode]); } };
  const place = layout(pack, files.map((f) => f.path));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const doc = (data, dir) => withoutHooks(Buffer.from(data).toString('utf8')).replaceAll('${CLAUDE_PLUGIN_ROOT}', root).replaceAll('${PLUGIN_ROOT}', root).replaceAll('${CLAUDE_SKILL_DIR}', dir);
  for (const [from, to] of place) {
    const f = byPath.get(from);
    const isDoc = /^skills\/[^/]+\/SKILL\.md$/.test(to) || /^(commands|agents)\/.*\.md$/.test(to);
    add(`pack/${to}`, () => (isDoc ? doc(f.data, join(root, dirname(to))) : f.data), f.exec ? 0o700 : 0o600);
  }
  const meta = `${JSON.stringify({ name: pack.name, version: pack.version || '0.0.0', description: pack.desc || pack.title }, null, 2)}\n`;
  add('pack/.codex-plugin/plugin.json', () => meta);
  const cmds = pack.commands.filter((c) => !pack.skills.some((s) => s.name === cmdSkill(c.name)));
  if (cmds.length) add('cmds/.codex-plugin/plugin.json', () => meta);
  for (const c of cmds) {
    add(`cmds/skills/${cmdSkill(c.name)}/SKILL.md`, () => {
      const { body } = frontMatter(doc(byPath.get(c.path).data, root));
      return `---\nname: ${cmdSkill(c.name)}\ndescription: ${ONE_LINE(c.desc || c.name)}\n---\n${/\$ARGUMENTS|\$[1-9]/.test(body) ? 'In the text below, $ARGUMENTS ($1, $2, …) means what the person wrote after the name of this skill.\n\n' : ''}${body}`;
    });
  }
  const write = async ([rel, data, mode], down = false) => {
    const h = await open(join(tmp, rel), 'wx', mode);
    try { await h.writeFile(data()); if (down) await h.sync(); } finally { await h.close(); }
  };
  try {
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    await each([...new Set([...rows.map(([rel]) => dirname(rel)), 'pack/.claude-plugin'])], (dir) => mkdir(join(tmp, dir), { recursive: true, mode: 0o700 }));
    await each(rows, (r) => write(r));
    await write(['pack/.claude-plugin/plugin.json', () => meta, 0o600], true);
    await rename(tmp, last);
    return ver;
  } catch (e) { await rm(tmp, { recursive: true, force: true }).catch(() => {}); throw e; }
}
/** 명령 이름 → 스킬 이름(이름 안의 : 는 스킬 이름에 쓸 수 없음) */
export const cmdSkill = (name) => name.replace(/:/g, '-');

/** 쓰지 않는 판과 쓰다 만 폴더를 치워요. keep: '<도구>/<판>' 들 */
export function sweepPacks(root, keep) {
  let tools = [];
  try { tools = readdirSync(root); } catch { return; }
  for (const id of tools) {
    let vers = [];
    try { vers = readdirSync(join(root, id)); } catch { continue; }
    let left = 0;
    for (const v of vers) { if (keep.has(`${id}/${v}`)) left += 1; else rmSync(join(root, id, v), { recursive: true, force: true }); }
    if (!left) rmSync(join(root, id), { recursive: true, force: true });
  }
}

const skipped = (name) => name === '.git' || name === '.DS_Store' || /[\r\n\\]/.test(name);
const large = () => Object.assign(new Error('folder large'), { kind: 'large' });
const textOf = (dir, files) => (p) => { try { return files.has(p) ? readFileSync(join(dir, p), 'utf8') : null; } catch { return null; } };

/** 이 Mac 의 폴더 하나에 무엇이 들었는지 이름만 봐요(찾기용, 내용은 묻는 것만 읽음) → { files:Set, text, list() }. 링크는 따라가지 않아요. 추가할 때는 loadFolder 로 */
export function readFolder(dir, { count = 12000 } = {}) {
  const files = new Set();
  const walk = (at, rel) => {
    for (const d of readdirSync(at, { withFileTypes: true })) {
      if (skipped(d.name)) continue;
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(join(at, d.name), r);
      else if (d.isFile()) { files.add(r); if (files.size > count) throw large(); }
    }
  };
  walk(dir, '');
  return { files, text: textOf(dir, files), list: () => [...files].map((p) => ({ path: p, data: readFileSync(join(dir, p)), exec: !!(lstatSync(join(dir, p)).mode & 0o100) })) };
}

/** 추가할 폴더를 읽어요. 이름을 모으고 내용을 읽는 동안에도 앱이 돌아요 → { files:Set, text, list(root): Promise<[{ path, data, exec }]> }. 링크는 따라가지 않아요 */
export async function loadFolder(dir, { max = 200 * 1024 * 1024, count = 12000 } = {}) {
  const files = new Set();
  let level = [''];
  while (level.length) {
    const next = [];
    await each(level, async (rel) => {
      for (const d of await readdir(join(dir, rel), { withFileTypes: true })) {
        if (skipped(d.name)) continue;
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) next.push(r);
        else if (d.isFile()) { files.add(r); if (files.size > count) throw large(); }
      }
    });
    level = next;
  }
  let size = 0;
  return {
    files, text: textOf(dir, files),
    async list(root = '') {
      const out = [];
      await each([...files].filter((p) => !root || p.startsWith(`${root}/`)), async (p) => {
        const h = await open(join(dir, p), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); // 그사이 링크로 바뀐 것은 읽지 않아요
        try {
          const st = await h.stat();
          if (!st.isFile()) return;
          size += st.size;
          if (size > max) throw large();
          out.push({ path: root ? p.slice(root.length + 1) : p, data: await h.readFile(), exec: !!(st.mode & 0o100) });
        } finally { await h.close(); }
      });
      return out.sort((a, b) => (a.path < b.path ? -1 : 1));
    },
  };
}
export const packReady = (dir) => existsSync(join(dir, 'pack', '.claude-plugin', 'plugin.json'));
