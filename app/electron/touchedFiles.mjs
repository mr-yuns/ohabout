// 작업(채널의 작업 공간·에이전트 대화)마다 그 작업의 도구가 실제로 다룬 파일(core/touchedPaths.mjs)을 메모리에 모아 두고,
// 작업 폴더 밖의 파일을 열 때 이 목록에 있는 것만 엽니다(예: ~/.codex/generated_images 의 만든 이미지, /tmp 의 화면 캡처).
// 목록은 메인 프로세스가 직접 만든 진행·기록 조각에서만 채웁니다(화면이 보낸 경로는 믿지 않음).
// 열 때도 폴더 안 파일과 같은 판정을 다시 합니다: 실제 경로(realpath)로 풀고, 비밀값이 들 수 있는 파일은 열지 않고,
// 로그인 정보·앱 데이터 폴더(~/.ssh·~/.codex·~/Library 와 이 앱의 폴더) 안이면 내용이 그림인 파일만, 크기는 20MB 까지.
import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { touchedPaths, entriesTouched } from '../core/touchedPaths.mjs';
import { splitLine, FOLDER_PREVIEW_MAX } from './folderFile.mjs';
import { isSensitivePath } from './ai/sensitive.mjs';
import { sniffImage } from './previewKind.mjs';
import { askingDir } from './protectedDirs.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

const SCOPES_MAX = 200; // 기억하는 작업 수(오래 안 본 것부터 잊음)
const PATHS_MAX = 5000; // 작업 하나에 기억하는 파일 수

export class TouchedFiles {
  constructor() { this.scopes = new Map(); }
  set(scope) {
    const key = String(scope);
    let s = this.scopes.get(key);
    if (s) { this.scopes.delete(key); this.scopes.set(key, s); return s; }
    s = { paths: new Set(), real: new Map() };
    this.scopes.set(key, s);
    while (this.scopes.size > SCOPES_MAX) this.scopes.delete(this.scopes.keys().next().value);
    return s;
  }
  /** 조각 목록에서 다룬 파일을 더합니다. */
  addParts(scope, parts) { this.addPaths(scope, touchedPaths(parts)); }
  /** 기록 줄 목록에서 다룬 파일을 더합니다. */
  addEntries(scope, entries) { this.addPaths(scope, entriesTouched(entries)); }
  addPaths(scope, paths) {
    if (!paths?.length) return;
    const s = this.set(scope);
    for (const p of paths) {
      const r = resolve(p);
      if (s.paths.has(r)) continue;
      s.paths.add(r);
      if (s.paths.size > PATHS_MAX) { const first = s.paths.values().next().value; s.paths.delete(first); s.real.delete(first); }
    }
  }
  /** 이 작업이 이 파일을 다뤘는지: 적힌 경로가 같거나, 실제 경로(링크를 푼 경로, /tmp → /private/tmp)가 같으면. */
  has(scope, path, real = '') {
    const s = this.scopes.get(String(scope));
    if (!s || !path) return false;
    if (s.paths.has(resolve(path))) return true;
    if (!real) return false;
    for (const p of s.paths) {
      if (!s.real.has(p)) {
        // 허용을 묻는 폴더(데스크탑·문서·다운로드)는 미리 풀지 않습니다(확인 창이 뜨지 않게). 적힌 경로로만 견줍니다.
        let r = '';
        if (!askingDir(p)) { try { r = realpathSync.native(p); } catch { r = ''; } }
        s.real.set(p, r);
      }
      if (s.real.get(p) === real) return true;
    }
    return false;
  }
  clear() { this.scopes.clear(); }
}

/**
 * 작업 폴더 밖의 파일 열기 판정. 다룬 파일이 아니면 notTouched 표시가 붙은 오류(부른 쪽이 폴더 판정의 오류를 대신 보임). touched(path, real): 이 작업이 다룬 파일인지. protect: 그림만 여는 폴더들(실제 경로).
 * @returns {{ abs, rel, size, line, end, outside: true }} rel 은 전체 경로(폴더 밖이라)
 */
const notTouched = () => Object.assign(localError(t('main.touchedFiles.filesOutsideWorkFolder')), { notTouched: true });
export function touchedFile(raw, touched, { protect = [] } = {}) {
  const { path, line, end } = splitLine(raw);
  if (!path || !path.startsWith('/') || /[\u0000-\u001f]/.test(path)) throw notTouched();
  if (isSensitivePath(path)) throw localError(t('main.folderFile.fileMayContainSecrets'));
  // 다뤘는지는 실제 경로를 풀기 전에 적힌 경로로 먼저 봅니다(목록에 없는 경로는 디스크를 건드리지 않음).
  const named = touched(path, '');
  if (!named && askingDir(path)) throw notTouched();
  let abs;
  try { abs = realpathSync.native(path); } catch { throw named ? localError(t('main.app.couldntFindFileMay')) : notTouched(); }
  if (!named && !touched(path, abs)) throw notTouched();
  if (isSensitivePath(abs)) throw localError(t('main.folderFile.fileMayContainSecrets'));
  const st = statSync(abs);
  if (!st.isFile()) throw localError(t('main.folderFile.isntFileSoCant'));
  if (st.size > FOLDER_PREVIEW_MAX) throw localError(t('main.folderFile.fileTooLargePreview'));
  if (protect.some((d) => abs === d || abs.startsWith(`${d}/`))) {
    const head = Buffer.alloc(16);
    const fd = openSync(abs, 'r');
    try { readSync(fd, head, 0, 16, 0); } finally { closeSync(fd); }
    if (!sniffImage(head)) throw localError(t('main.touchedFiles.onlyImagesOpenSign'));
  }
  return { abs, rel: abs, size: st.size, line, end, outside: true };
}

/**
 * 링크로 보일지 확인만 할 때(folder:exists·solo:folderExists) 디스크를 건드리지 않고 "없음"으로 볼 경로인지(순수 함수).
 * 허용을 묻는 폴더(데스크탑·문서·다운로드)와 네트워크 마운트(/Volumes·/Network 등)의 경로가 작업 폴더(folder) 밖이면 true:
 * 답 글을 그리기만 해도 macOS 확인 창이 뜨거나, 끊긴 공유 폴더에서 메인 프로세스가 멈추지 않게. 실제 확인은 사용자가 누를 때 해요.
 */
export function quietMiss(raw, folder = '', home = undefined) {
  const { path } = splitLine(raw);
  const base = folder ? resolve(String(folder)) : '';
  const abs = path.startsWith('/') ? resolve(path) : base ? resolve(base, path) : '';
  if (!abs || (!askingDir(abs, home) && !/^\/(volumes|network|net|automount)(\/|$)/i.test(abs))) return false;
  return !(base && (abs === base || abs.startsWith(`${base}/`)));
}
