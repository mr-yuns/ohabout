// 이 Mac 에 두는 열쇠(로그인 열쇠, 대화 보관소·찾기 색인·열쇠 기억·내 AI 기록의 열쇠)를 잠그는 자리.
// macOS 키체인(Electron safeStorage)은 쓰지 않습니다: 앱을 업데이트할 때마다 "키체인 암호를 입력하십시오" 창이 뜨고,
// 거부하면 로그아웃되거나 받아 둔 대화를 열 수 없었기 때문입니다. 값은 앱 데이터 폴더의 나만 읽을 수 있는 파일(0600)에 그대로 둡니다.
// (이 Mac 의 내 계정으로 도는 다른 프로그램은 읽을 수 있습니다. 방 서버와 다른 사람은 읽을 수 없습니다.)
// safeStorage 와 같은 모양이라 keyStore.mjs 의 safeBox 가 그대로 씁니다.
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

const HEAD = 'HDL1:';

export function plainStorage() {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'file',
    encryptString: (text) => Buffer.from(HEAD + String(text), 'utf8'),
    decryptString: (raw) => {
      const text = Buffer.from(raw).toString('utf8');
      if (!text.startsWith(HEAD)) throw localError(t('main.plainStorage.fileOlderFormat'));
      return text.slice(HEAD.length);
    },
  };
}

// 예전 판이 키체인으로 잠가 둔 열쇠 파일들: 로그인 열쇠와, 대화 보관소·찾기 색인·열쇠 기억·내 AI 기록의 계정 폴더마다 있는 key.bin
function keychainFiles(userData) {
  const out = [join(userData, 'session-key.bin')];
  const walk = (dir, depth) => {
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      const p = join(dir, name);
      if (name === 'key.bin') out.push(p);
      else if (depth > 0) { try { if (statSync(p).isDirectory()) walk(p, depth - 1); } catch {} }
    }
  };
  for (const name of ['chats', 'search', 'trust', 'private']) walk(join(userData, name), 2);
  return out;
}

const markOf = (userData) => join(userData, 'storage-v2');
const isPlain = (raw) => raw.subarray(0, HEAD.length).toString('utf8') === HEAD;
const readOrNull = (file) => { try { return readFileSync(file); } catch { return null; } };
/** 아직 옮기지 않은 예전 형식의 열쇠 파일들 [{ file, raw }] */
const oldFiles = (userData) => (existsSync(markOf(userData)) ? [] : keychainFiles(userData).map((file) => ({ file, raw: readOrNull(file) })).filter((f) => f.raw && !isPlain(f.raw)));

/** 옮길 예전 열쇠 파일이 남아 있는지. 옮기기 전에 로그인을 되살리면 읽지 못한 열쇠로 보고 지워요(keyStore.mjs load). */
export const hasKeychainFiles = (userData) => oldFiles(userData).length > 0;

/**
 * 예전 판(0.5.0·0.5.1)이 키체인으로 잠가 둔 열쇠 파일을 이 형식으로 옮깁니다(한 번만, 표시 파일 storage-v2 를 남김).
 * 열쇠만 다시 잠그면 그 열쇠로 잠근 대화 보관소·찾기 색인·열쇠 기억·내 AI 기록은 그대로 읽힙니다(지우지 않고 이어 씀).
 * open: 키체인으로 잠근 값을 푸는 함수(Electron safeStorage). 풀지 못한 것만 예전처럼 지웁니다(그 계정 폴더째).
 * 옛 앱이 받았다고 알려 서버가 지운 글이 이 보관소에만 남아 있을 수 있어, 지우기 전에 옮길 수 있는 것은 옮깁니다.
 * 풀었는데 쓰지 못한 것(kept)은 지우지 않고 남겨 다음 실행에서 다시 옮깁니다(그때는 표시 파일을 남기지 않음).
 * 키체인의 답은 창이 열린 뒤에 올 수도 있어요. 먼저 모두 풀고, 파일은 그 뒤 한 번에 바꿔요:
 * ready 가 false 면(그 사이 로그인해 보관소를 쓰는 중) 하나도 바꾸지 않고 다음 실행으로 미루고, 묻는 동안 바뀌거나 지워진 파일은 건드리지 않아요.
 * @returns {Promise<{ moved: number, dropped: number, kept: number } | null>} 이미 한 뒤면 null
 */
export async function adoptKeychainFiles(userData, open, { ready = () => true } = {}) {
  if (existsSync(markOf(userData))) return null;
  const plain = plainStorage();
  const result = { moved: 0, dropped: 0, kept: 0 };
  const old = oldFiles(userData);
  for (const f of old) {
    try { f.text = open ? await open(f.raw) : null; } catch { f.text = null; }
  }
  if (old.length && !(await ready())) return { ...result, kept: old.length };
  for (const { file, raw, text } of old) {
    if (!readOrNull(file)?.equals(raw)) continue; // 새 로그인이 적었거나 로그아웃해 지운 것
    if (typeof text === 'string' && text) {
      const tmp = `${file}.tmp`;
      try {
        const fd = openSync(tmp, 'w', 0o600);
        try { writeFileSync(fd, plain.encryptString(text)); fsyncSync(fd); } finally { closeSync(fd); }
        renameSync(tmp, file);
        result.moved += 1;
      } catch {
        // 풀었는데 쓰지만 못함(디스크 가득 등): 지우지 않고 그대로 두고, 표시를 남기지 않아 다음 실행에서 다시 옮깁니다.
        // 그동안 대화 보관소는 열쇠를 읽지 못하면 덮어쓰지 않고 메모리에만 둡니다(chatStore #load).
        try { rmSync(tmp, { recursive: true, force: true }); } catch {}
        result.kept += 1;
      }
      continue;
    }
    // 풀 수 없는 열쇠: 이 형식으로는 열 수 없으므로 예전처럼 지웁니다(로그인 열쇠는 그 파일만, 나머지는 그 계정 폴더째).
    try { rmSync(file.endsWith('session-key.bin') ? file : dirname(file), { recursive: true, force: true }); } catch {}
    result.dropped += 1;
  }
  if (!result.kept) { try { writeFileSync(markOf(userData), '2\n', { mode: 0o600 }); } catch {} }
  return result;
}
