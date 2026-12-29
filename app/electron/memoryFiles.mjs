// /memory: 그 대화의 AI 가 읽는 지침 파일(Claude 의 CLAUDE.md, Codex 의 AGENTS.md)을 찾아 보이고, 있으면 편집기에서 엽니다.
// 경로는 화면이 보내지 않습니다: 그 대화의 폴더와 이 Mac 의 설정 폴더에서 정해진 이름만 보고, 화면은 번호(id)로만 고릅니다.
// 바로 가기(심볼릭 링크)나 파일이 아닌 것은 열지 않습니다. Electron 을 쓰지 않습니다(시험: test/memoryFiles.test.mjs).
import { lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

/** 찾아볼 곳(순수 함수). → [{ id, label, scope: 'project'|'user'|'workspace', path, rel(폴더 안이면 폴더 기준 경로) }] */
export function memoryCandidates(ai, cwd, { home = homedir(), env = process.env, workspace = null } = {}) {
  const claudeDir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  const codexDir = env.CODEX_HOME || join(home, '.codex');
  const project = ai === 'codex' ? ['AGENTS.md', 'AGENTS.override.md'] : ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'];
  const out = cwd ? project.map((rel) => ({ label: rel, scope: 'project', path: join(cwd, rel), rel })) : [];
  out.push(ai === 'codex' ? { label: '~/.codex/AGENTS.md', scope: 'user', path: join(codexDir, 'AGENTS.md'), rel: '', root: codexDir } : { label: '~/.claude/CLAUDE.md', scope: 'user', path: join(claudeDir, 'CLAUDE.md'), rel: '', root: claudeDir });
  // 작업 공간의 작업 기억(3a, workspaceMemory.mjs): 원본 WORK.md(저장소 밖)와 이 플랫폼의 진입 파일. 번호는 앞 목록 뒤에 이어 붙여 예전 번호가 바뀌지 않게 해요.
  const ws = workspace && typeof workspace.home === 'string' ? workspace : null;
  if (ws) {
    out.push({ label: t('main.memoryFiles.workMemoryWorkMd'), scope: 'workspace', path: join(ws.home, 'WORK.md'), rel: '', root: ws.home });
    const e = ws.memory?.entries?.[ai];
    if (e?.path && e.method !== 'prompt') out.push({ label: t('main.memoryFiles.workMemoryEntryFile', { names: e.path.split(sep).slice(-2).join('/') }), scope: 'workspace', path: e.path, rel: '', root: e.method === 'parent' ? ws.home : ws.dir });
  }
  return out.map((c, i) => ({ id: i, root: cwd, ...c }));
}

/** 있는 파일인지: 바로 가기·폴더가 아닌 보통 파일이고, 실제 경로가 그 폴더(대화의 폴더·설정 폴더) 안이어야 합니다(폴더 쪽 링크로 밖을 가리키지 않게). */
export function memoryExists(path, root = '', { lstat = lstatSync, realpath = realpathSync.native } = {}) {
  try {
    const st = lstat(path);
    if (!st.isFile() || st.isSymbolicLink()) return false;
    if (!root) return true;
    const real = realpath(path);
    const base = realpath(root);
    return real.startsWith(base + sep);
  } catch { return false; }
}

/** 열 수는 없지만 그 자리에 무언가 있는지(바로 가기·폴더·권한 없음): '없음'이나 "만들 수 있어요"라고 하지 않게. */
export function memoryBlocked(path, { lstat = lstatSync } = {}) {
  try { lstat(path); return true; } catch (e) { return e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR'; }
}

/** 화면에 넘길 목록: 경로는 넘기지 않고 이름·범위·있는지(있는데 열 수 없으면 blocked)·폴더 안 경로(미리보기용)만. */
export function memoryList(ai, cwd, opts = {}) {
  const exists = opts.exists || memoryExists;
  return memoryCandidates(ai, cwd, opts).map((c) => { const ok = exists(c.path, c.root); return { id: c.id, label: c.label, scope: c.scope, exists: ok, ...(!ok && memoryBlocked(c.path) ? { blocked: true } : {}), rel: c.rel }; });
}

/** 번호로 고른 파일의 경로. 없거나 보통 파일이 아니면 오류. */
export function memoryPath(ai, cwd, id, opts = {}) {
  const exists = opts.exists || memoryExists;
  const c = memoryCandidates(ai, cwd, opts).find((x) => x.id === id);
  if (!c || !exists(c.path, c.root)) throw localError(t('main.memoryFiles.fileDoesntExistAsk'));
  return c.path;
}
