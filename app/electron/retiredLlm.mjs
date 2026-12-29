// 없앤 기능(API 키로 연결한 LLM: 내가 추가한 공급자·회사 공용 LLM·연결한 모델의 MCP·폴더 없는 대화)이 이 Mac 에 남긴 자료를 정리합니다.
// - 앱 데이터 폴더: 한 번만 지우고 표시 파일(llm-removed)을 남깁니다. 공급자 폴더에는 API 키가 거의 그대로(plainStorage) 들어 있었습니다.
//   macOS 키체인 항목은 건드리지 않습니다(Electron 이 다른 열쇠와 함께 쓰는 항목이라 지우면 예전 열쇠를 옮길 수 없음). 그 항목으로 잠근 파일만 지웁니다.
// - config.json: 기본 AI·모델·방별 폴더처럼 그 기능에만 쓰던 값을 읽을 때마다 지웁니다(바꾼 것이 있으면 true).
// Electron 을 쓰지 않습니다(시험: test/retiredLlm.test.mjs).
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MARK = 'llm-removed';
// llm-providers: 공급자 목록·API 키(keys.bin·org-keys.bin·<id>.key), llm-mcp: MCP 설정(토큰 포함), solo-llm: 폴더 없는 대화 기록
// solo-internal: 더 예전 판의 폴더 없는 대화 기록
const DIRS = ['llm-providers', 'llm-mcp', 'solo-llm', 'solo-internal'];

// 더 예전 판이 "<이름>-mcp" 로 두던 MCP 설정 폴더(서버 주소 해시/계정 번호/servers.bin 모양)
function looksLikeMcpStore(dir) {
  try {
    if (!statSync(dir).isDirectory()) return false;
    return readdirSync(dir).some((hash) => /^[0-9a-f]{64}$/.test(hash) &&
      readdirSync(join(dir, hash)).some((user) => existsSync(join(dir, hash, user, 'servers.bin'))));
  } catch { return false; }
}

/**
 * 앱 데이터 폴더의 남은 자료를 지웁니다. 이미 지웠으면(표시 파일이 있으면) null, 아니면 지운 폴더 이름 목록.
 * 하나라도 지우지 못했으면 표시를 남기지 않아 다음 실행에서 다시 합니다.
 */
export function wipeRetiredLlmData(userData) {
  if (!userData || existsSync(join(userData, MARK))) return null;
  let names = [];
  try { names = readdirSync(userData); } catch { return null; }
  const targets = [
    ...DIRS.filter((name) => names.includes(name)),
    ...names.filter((name) => /^[a-z]+-mcp$/.test(name) && !DIRS.includes(name) && looksLikeMcpStore(join(userData, name))),
  ];
  const removed = [];
  let failed = false;
  for (const name of targets) {
    try { rmSync(join(userData, name), { recursive: true, force: true }); removed.push(name); } catch { failed = true; }
  }
  if (!failed) { try { writeFileSync(join(userData, MARK), '1\n', { mode: 0o600 }); } catch {} }
  return removed;
}

const RETIRED_AI = new Set(['llm', 'internal']);
const PREF_KEYS = ['llmModel', 'internalModel', 'orgAgentConnections'];
const ROOM_KEYS = ['llmFolder', 'llmAutoConsent', 'llmAutoFolder', 'llmAutoWithoutFolder', 'internalFolder', 'internalAutoFolder', 'internalAutoWithoutFolder'];

function dropKeys(obj, keys) {
  let changed = false;
  for (const key of keys) if (obj && typeof obj === 'object' && key in obj) { delete obj[key]; changed = true; }
  return changed;
}

function cleanPrefs(prefs) {
  if (!prefs || typeof prefs !== 'object') return false;
  let changed = dropKeys(prefs, PREF_KEYS);
  // 기본 AI 가 없앤 값이면 "쓰지 않음"으로 둡니다(지우면 다음에 다시 묻습니다).
  if (RETIRED_AI.has(prefs.defaultAi)) { prefs.defaultAi = 'none'; changed = true; }
  changed = dropKeys(prefs.aiOptions, [...RETIRED_AI]) || changed;
  changed = dropKeys(prefs.models, [...RETIRED_AI]) || changed;
  return changed;
}

function cleanRoom(room) {
  if (!room || typeof room !== 'object') return false;
  const changed = dropKeys(room, ROOM_KEYS);
  return dropKeys(room.aiOptions, [...RETIRED_AI]) || changed;
}

/** config.json 의 값(전역·계정별 설정, 방별 상태)에서 없앤 기능의 값을 지웁니다. 바꾼 것이 있으면 true. */
export function cleanRetiredLlmConfig(data) {
  if (!data || typeof data !== 'object') return false;
  let changed = cleanPrefs(data.prefs);
  for (const prefs of Object.values(data.prefsByScope || {})) changed = cleanPrefs(prefs) || changed;
  for (const rooms of Object.values(data.rooms || {})) {
    for (const room of Object.values(rooms || {})) changed = cleanRoom(room) || changed;
  }
  return changed;
}
