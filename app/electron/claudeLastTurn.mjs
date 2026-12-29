// Claude 세션 목록에 "마지막으로 말한 때"를 붙여요(S2A-36). 기록 파일의 바뀐 시각은 말과 상관없이 바뀌어요: 쉬던 Claude Code 가 끝나며 파일 끝에
// 자기 줄(cost-state 등)을 쓰고, 이름을 바꿔도 달라져요. 그래서 파일 끝에서부터 마지막 사람 말·답의 줄을 찾아 그 시각을 써요.
// 파일은 읽기만 하고, 끝의 조금만 봐요. 크기와 바뀐 시각이 그대로인 파일은 다시 열지 않아요(세션이 수천 개여도 목록이 늦어지지 않게).
import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { projectDirName } from './sessionFiles.mjs';
import { claudeSaid } from './soloSessions.mjs';

const TAILS = [16 * 1024, 256 * 1024, 2 * 1024 * 1024]; // 끝에서부터 읽을 크기(그 안에 말이 없으면 더 크게, 다 봐도 없으면 모름)
const AT_ONCE = 16;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** 기록 한 줄이 사람 말이나 답이면 그 시각(ms), 아니면 0. 앱이 끼워 넣은 줄·도구 결과·보조 에이전트의 줄은 세지 않아요. */
export function turnTime(line) {
  if (!/"type"\s*:\s*"(?:user|assistant)"/.test(line)) return 0;
  let e;
  try { e = JSON.parse(line); } catch { return 0; }
  if (e.isSidechain || e.isMeta || e.isCompactSummary) return 0;
  const at = Date.parse(e.timestamp || '') || 0;
  if (e.type === 'assistant') return e.message?.model === '<synthetic>' && !e.isApiErrorMessage ? 0 : at; // <synthetic>: 이어 열 때 Claude Code 가 채워 넣은 줄
  if (e.type !== 'user') return 0;
  const content = e.message?.content;
  const words = (raw) => { const { text, ...rest } = claudeSaid(raw); return !!text || Object.keys(rest).length > 0; }; // 파일만 보냈거나 앱이 이어 시킨 말도 일한 것
  const said = typeof content === 'string' ? words(content) : Array.isArray(content) && content.some((b) => (b?.type === 'text' ? words(b.text) : ['image', 'document'].includes(b?.type)));
  return said ? at : 0;
}

/** 기록 파일의 마지막 말의 시각(ms). 찾지 못하면 0, 파일이 없으면 null, 이번에 읽지 못했으면(권한·디스크 오류·열어 둔 파일이 너무 많음) undefined. */
export async function lastTurnAt(file) {
  let h;
  try { h = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (e) { return e?.code === 'ENOENT' ? null : e?.code === 'ELOOP' ? 0 : undefined; } // ELOOP: 바로 가기는 따라가지 않음
  try {
    const st = await h.stat();
    if (!st.isFile()) return 0;
    for (const max of TAILS) {
      const size = Math.min(max, st.size);
      const buf = Buffer.alloc(size);
      const { bytesRead } = await h.read(buf, 0, size, st.size - size);
      const lines = buf.toString('utf8', 0, bytesRead).split('\n');
      if (size < st.size) lines.shift(); // 앞이 잘린 줄
      for (let i = lines.length - 1; i >= 0; i -= 1) { const at = turnTime(lines[i]); if (at) return at; }
      if (size === st.size) return 0;
    }
    return 0;
  } catch { return undefined; } finally { await h.close().catch(() => {}); }
}

const seen = new Map(); // 세션 번호 → { mark: 크기·바뀐 시각, at }

/** SDK 세션 정보들에 turnAt(마지막 말의 시각)을 붙여요. 모르면 붙이지 않아요(목록은 파일 시각을 씀). */
export async function withLastTurns(sessions, { configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), cache = seen, read = lastTurnAt } = {}) {
  const list = Array.isArray(sessions) ? sessions : [];
  const root = join(configDir, 'projects');
  const markOf = (s) => `${s.fileSize ?? ''}:${s.lastModified}`;
  const todo = list.filter((s) => UUID.test(s?.sessionId || '') && cache.get(s.sessionId)?.mark !== markOf(s));
  let whole = true; // 폴더를 다 훑었는지(못 읽은 폴더가 있으면 없다고 기억하지 않음)
  const names = (dir) => readdir(dir).catch((e) => { if (!['ENOENT', 'ENOTDIR'].includes(e?.code)) whole = false; return []; });
  let where = null; // 세션 폴더와 다른 자리에 있는 파일(작업 사본에서 돈 것 등)을 찾을 때만 한 번 훑음
  const scan = () => (where ||= (async () => {
    const at = new Map();
    for (const dir of await names(root)) for (const f of await names(join(root, dir))) if (f.endsWith('.jsonl')) at.set(f.slice(0, -6), join(root, dir, f));
    return at;
  })());
  const one = async (s) => {
    let at = typeof s.cwd === 'string' && s.cwd.startsWith('/') ? await read(join(root, projectDirName(s.cwd), `${s.sessionId}.jsonl`)) : null;
    if (at === null) { const file = (await scan()).get(s.sessionId); at = file ? await read(file) : whole ? 0 : undefined; }
    if (Number.isFinite(at)) cache.set(s.sessionId, { mark: markOf(s), at }); // 이번에만 못 읽은 것은 기억하지 않고 다음에 다시 읽어요
  };
  const queue = [...todo];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => { for (let s = queue.shift(); s; s = queue.shift()) await one(s); }));
  return list.map((s) => { const at = cache.get(s?.sessionId)?.at; return at ? { ...s, turnAt: at } : s; });
}
