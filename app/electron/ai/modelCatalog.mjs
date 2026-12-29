// 모델 목록 보관: Claude Code·Codex 가 직접 알려 준 모델 목록(Claude: supportedModels(), Codex: app-server model/list)을
// 이 Mac 에 설치된 실행 파일별로 기억해 둡니다.
// - 실행 파일(실제 경로·크기·수정 시각)이 그대로면 기억한 목록을 바로 씁니다. 설정 화면을 열거나 실행하기 전에 AI 를 새로 띄우지 않습니다.
// - 실행 파일이 바뀌면(업데이트) 기억한 목록은 쓰지 않고 새로 읽습니다.
// - 새로 읽지 못하면 같은 실행 파일에서 읽어 둔 목록을 그대로 씁니다. 그것도 없으면 빈 목록입니다(앱에 모델 이름을 적어 두지 않음).
import { readFileSync, writeFileSync, renameSync, statSync, realpathSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const AIS = new Set(['claude', 'codex']);
const ID = /^[A-Za-z0-9._:\-[\]]{1,120}$/; // aiOptions.mjs 의 모델 이름 모양과 같음
const WORD = /^[a-z][a-z0-9_-]{0,31}$/;

/** 실행 파일 표지: 실제 경로·크기·수정 시각. 업데이트로 바뀌면 다른 값이 됩니다. 없으면 ''. */
export function binStamp(bin) {
  if (!bin) return '';
  try {
    const real = realpathSync(bin);
    const s = statSync(real);
    return `${real}:${s.size}:${Math.round(s.mtimeMs)}`;
  } catch {
    return '';
  }
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * 플랫폼이 알려 준 모델 이름을 판 번호까지 그대로 씁니다(2026-12-16 소유자: 실제 앱처럼 "Opus 5.5").
 * Claude Code 의 supportedModels() 는 이름 칸에 별칭 이름("Opus")만 주고, 판 번호가 붙은 이름은 설명 앞머리("Opus 5.5 · …")에 줘요.
 * 설명이 그 이름 + 판 번호로 시작하면 그 앞머리를 이름으로 씁니다. 이미 판 번호까지 든 이름(Codex "GPT-6.3-Astra")이나 설명이 다른 줄은 그대로예요.
 */
export function fullModelName(name, description) {
  const n = typeof name === 'string' ? name.trim() : '';
  const d = typeof description === 'string' ? description.trim() : '';
  if (!n || !d) return n;
  const m = d.match(new RegExp(`^(${escapeRe(n)}[ -]v?\\d[\\w.-]*)(?=$|\\s)`, 'i'));
  return m ? m[1] : n;
}
/** 기억할 모델 한 줄(아는 칸·모양만). 화면과 실행이 쓰는 모양(claudeInfo·codexInfo 의 models)과 같습니다. */
export function cleanModel(m) {
  if (!m || typeof m !== 'object' || !ID.test(m.id)) return null;
  const out = { id: m.id, name: text(fullModelName(m.name, m.description), 80) || m.id, isDefault: m.isDefault === true };
  if (text(m.description, 300)) out.description = text(m.description, 300);
  out.efforts = Array.isArray(m.efforts) ? m.efforts.filter((e) => typeof e === 'string' && WORD.test(e)) : [];
  if (m.fast === true) out.fast = true;
  if (m.thinkingOff === true) out.thinkingOff = true;
  if (typeof m.defaultEffort === 'string' && WORD.test(m.defaultEffort)) out.defaultEffort = m.defaultEffort;
  if (Array.isArray(m.tiers)) out.tiers = m.tiers.filter((t) => t && typeof t.id === 'string' && WORD.test(t.id)).map((t) => ({ id: t.id, name: text(t.name, 40) || t.id }));
  return out;
}
const cleanList = (list) => (Array.isArray(list) ? list.map(cleanModel).filter(Boolean) : []);

function readJson(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const out = {};
    for (const ai of AIS) {
      const e = raw?.[ai];
      if (!e || typeof e.stamp !== 'string') continue;
      const models = cleanList(e.models);
      if (models.length) out[ai] = { stamp: e.stamp, version: text(e.version, 40), at: Number(e.at) || 0, models };
    }
    return out;
  } catch {
    return {};
  }
}
function writeJson(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  } catch {}
}

/**
 * @param {object} o
 * @param {string} o.file 기억해 둘 파일(앱 데이터 폴더)
 * @param {(ai: string) => Promise<string>} o.stampOf 지금 설치된 실행 파일의 표지(binStamp). 없으면 ''.
 * @param {Record<string, () => Promise<{ models: object[], version?: string }>>} o.fetchers AI 별 실시간 조회(claudeInfo·codexInfo)
 */
export function createModelCatalog({ file, stampOf, fetchers, now = Date.now }) {
  let data = readJson(file);
  const loads = new Map(); // 도는 조회는 함께 기다립니다(여러 곳에서 동시에 불러도 AI 를 한 번만 띄움).
  const entry = (ai, stamp) => (stamp && data[ai]?.stamp === stamp ? data[ai] : null);
  const view = (e, state) => ({ models: e?.models || [], version: e?.version || '', at: e?.at || 0, state });
  function remember(ai, stamp, info) {
    const models = cleanList(info?.models);
    if (!stamp || !models.length) return false;
    const version = text(info?.version, 40);
    const old = data[ai];
    const same = old && old.stamp === stamp && old.version === version && JSON.stringify(old.models) === JSON.stringify(models);
    data = { ...data, [ai]: { stamp, version, at: now(), models } };
    if (!same) writeJson(file, data); // 같은 목록이면 확인한 시각만 바꾸고 파일은 다시 쓰지 않습니다.
    return true;
  }
  /** 새로 읽습니다. state: ready(새로 읽음) · kept(못 읽어 전에 읽은 목록) · failed(못 읽음) · missing(설치 안 됨) */
  function refresh(ai) {
    if (!AIS.has(ai)) return Promise.resolve(view(null, 'missing'));
    if (loads.has(ai)) return loads.get(ai);
    const load = (async () => {
      const stamp = await stampOf(ai);
      if (!stamp) return view(null, 'missing');
      const info = await Promise.resolve().then(() => fetchers[ai]()).catch(() => null);
      if (remember(ai, stamp, info)) return view(data[ai], 'ready');
      const kept = entry(ai, stamp);
      return view(kept, kept ? 'kept' : 'failed');
    })().finally(() => loads.delete(ai));
    loads.set(ai, load);
    return load;
  }
  /** 모델 목록: 같은 실행 파일에서 읽어 둔 것이 있으면 그것을, 없거나 force 면 새로 읽습니다. */
  async function list(ai, { force = false } = {}) {
    if (!AIS.has(ai)) return view(null, 'missing');
    if (!force) {
      const stamp = await stampOf(ai);
      if (!stamp) return view(null, 'missing');
      const e = entry(ai, stamp);
      if (e) return view(e, 'ready');
    }
    return refresh(ai);
  }
  /** 실행부가 쓰는 모델 목록(없으면 빈 목록: 실행부는 저장된 값을 그대로 씀) */
  const models = async (ai) => (await list(ai)).models;
  /**
   * 사용 한도와 함께 실시간으로 읽은 결과(claudeInfo·codexInfo)를 받습니다. 목록이 있으면 기억하고,
   * 비었으면(조회 실패·시간 초과) 같은 실행 파일에서 읽어 둔 목록으로 채웁니다.
   */
  async function take(ai, info) {
    if (!AIS.has(ai)) return info;
    const stamp = await stampOf(ai);
    if (remember(ai, stamp, info)) return info;
    const e = entry(ai, stamp);
    return e ? { ...info, models: e.models } : info;
  }
  return { list, models, take, refresh };
}
