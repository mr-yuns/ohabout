// 그 에이전트가 스스로 싣는 내 MCP·스킬·확장(이 Mac 의 설정 파일). 앱의 도구를 실을 때(runs.mjs)와 다른 앱에 등록할 때(share.mjs) 같은 것을 한 번 더 싣지 않게 견줘요.
// 자리와 읽는 법은 찾아서 가져오는 쪽(found.mjs)과 같은 것(places.mjs)을 써요: 가져온 것은 원래 앱에서 원래 것 하나만 보여야 해요.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ACP_MCP_PATHS } from '../simHooks.mjs';
import { defOf, lockDef, sameAs } from './found.mjs';
import { PLACES, ownSkills, placeOf, readConf, serversIn } from './places.mjs';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** 이 폴더에서 꺼 둔 확장인지(extension-enablement.json: 뒤에 적힌 규칙이 이기고, ! 는 끔, 끝의 * 는 그 아래 폴더까지) */
function extensionOff(rules, cwd) {
  const at = `${cwd.replace(/\/+$/, '')}/`;
  let off = false;
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (typeof rule !== 'string') continue;
    const no = rule.startsWith('!');
    const path = rule.slice(no ? 1 : 0);
    const base = `/${path.replace(/\*$/, '').replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
    if (path.endsWith('*') ? at.startsWith(base) : at === base) off = no;
  }
  return off;
}
const low = (s) => String(s || '').toLowerCase();
const EXTENSION = ['gemini-extension.json', 'qwen-extension.json'];
// 저장소 안에서만 쓰는 이름의 설정
const IN_REPO = { opencode: ['opencode.json', 'opencode.jsonc'] };

/** 같은 서버인지 견주는 글자. 주소, 또는 판만 뺀 명령 전체(자료나 계정을 인자로 고르는 도구가 있어요) */
function signOf(def) {
  if (!def?.type) return '';
  const at = sameAs(def);
  const s = at.startsWith('url ') ? at : JSON.stringify([def.command.split('/').pop(), ...def.args.filter((a) => a !== '-y' && a !== '--yes').map((a) => a.replace(/(?!^)@(latest|next|[\d^~][\w.^~-]*)$/, ''))]);
  return createHash('sha256').update(s).digest('hex').slice(0, 16); // 인자에 비밀값이 있을 수 있어 그대로 들고 있지 않아요
}
/** 넣은 값이 없는 정의: 주소나 명령이 같으면 같은 서버예요. 값이 있으면 계정이 다를 수 있어요 */
const isOpen = (def) => !Object.keys(def.headers || {}).length && !Object.keys(def.env || {}).length && !JSON.stringify([def.url, def.command, def.args]).includes('${');

/** 설정에 적힌 서버들 { 이름: 정의 } → 견줄 것. 꺼 둔 것과 모르는 모양은 빠져요 */
export function ownServers(table, o = {}) {
  return Object.entries(isObj(table) ? table : {}).flatMap(([name, raw]) => {
    const def = defOf(raw, o);
    if (!def) return [];
    const locked = lockDef(def).def; // 앱에 가져온 것은 비밀값이 빠진 모양이에요
    return [{ name, signs: [...new Set([signOf(def), signOf(locked)])], open: isOpen(locked) }];
  });
}
// 이 Mac 에 적어 둔 것을 가져온 도구와 내가 직접 더한 도구. 그 밖(마켓·저장소·폴더의 꾸러미)은 서비스를 가리키는 정의라 주소가 같으면 같은 것이에요
const MINE = new Set(['found', 'command', 'url']);
/** 도구의 MCP 하나가 그 에이전트에 이미 있는지. servers: ownServers 의 것 */
export function isOwnServer(tool, mcp, servers) {
  if (!servers.length) return false;
  const sign = signOf(mcp.def);
  if (!sign) return false;
  const { type, names = [] } = tool.source || {};
  const same = (s) => (s.open && isOpen(mcp.def)) || (type && !MINE.has(type)) || names.some((n) => low(n) === low(s.name)); // names: 가져올 때 같은 것으로 합친 다른 앱에서의 이름
  return servers.some((s) => s.signs.includes(sign) && same(s));
}

/**
 * 그 에이전트가 스스로 싣는 것의 이름과 견줄 것. 못 읽은 파일은 없는 것으로 봐요
 * → { plugins: 확장 이름, mcps: 이름, skills: 이름, servers: ownServers }
 */
export function ownOf(agent, { cwd = '', home = homedir(), env = process.env, read = (p) => readFileSync(p, 'utf8') } = {}) {
  const at = { home, env };
  const x = PLACES[agent] || { mcp: [], skills: [] };
  const rels = [...new Set([...x.mcp, ...(ACP_MCP_PATHS[agent] || [])])];
  const out = { plugins: [], mcps: [], skills: ownSkills(agent, at), servers: [] };
  const text = (file) => { try { return read(file); } catch { return ''; } };
  const take = (table, { named = false } = {}) => {
    for (const [name, v] of Object.entries(table)) if (isObj(v) && v.disabled !== true && v.enabled !== false) out.mcps.push(name);
    if (!named) out.servers.push(...ownServers(table, x));
  };
  for (const [rel, file] of [...rels.map((r) => [r, placeOf(r, at)]), ...(cwd ? [...rels, ...(IN_REPO[agent] || []), '.mcp.json'].map((r) => [r, join(cwd, r)]) : [])]) {
    const s = text(file);
    if (!s) continue;
    const o = readConf(s, rel);
    take(serversIn(o), { named: rel === '.mcp.json' && agent !== 'claude' }); // 저장소의 .mcp.json 은 읽지 않는 에이전트도 있어 이름이 같을 때만 비켜요
    if (agent === 'claude' && cwd && isObj(o.projects?.[cwd])) take(serversIn(o.projects[cwd])); // 이 폴더에만 등록해 둔 것
  }
  for (const rel of x.extensions || []) {
    const dir = placeOf(rel, at);
    let list = [];
    try { list = readdirSync(dir).filter((n) => !n.startsWith('.')); } catch { /* 확장이 없음 */ }
    const rules = readConf(text(join(dir, 'extension-enablement.json')) || '{}', 'x.json');
    for (const n of list) {
      const s = EXTENSION.map((f) => text(join(dir, n, f))).find(Boolean);
      if (!s) continue;
      const v = readConf(s, 'x.json');
      if (extensionOff(rules[v.name]?.overrides || rules[n]?.overrides, cwd || home)) continue;
      out.plugins.push(n, ...(typeof v.name === 'string' && v.name ? [v.name] : []));
      take(serversIn(v));
    }
  }
  out.mcps = [...new Set(out.mcps)];
  return out;
}
