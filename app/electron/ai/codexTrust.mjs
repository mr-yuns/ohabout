// 샌드박스를 정하지 않은 Codex 가 이 폴더에서 실제로 여는 승인 방식(화면 표시용, 실행에는 넘기지 않음).
// Codex 는 폴더 신뢰(config 의 projects.<경로>.trust_level)로 정해요: 신뢰한 폴더(또는 그 저장소의 맨 위)는 작업 폴더 쓰기, 아니면 읽기 전용.
// 확실할 때만 풀고, 헷갈리는 자리(신뢰하지 않음으로 적힌 폴더·저장소가 아닌 위 폴더만 신뢰함·폴더에 따로 둔 Codex 설정)는 'by-trust' 그대로 둬요.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { codexOwnMode } from '../aiOptions.mjs';

/** 작업 폴더부터 그 맨 위(.git 이나 내 설정의 project_root_markers 가 있는 폴더)까지. 맨 위가 없으면 빈 것 */
function upTo(folder, markers) {
  const top = (dir) => markers.some((m) => existsSync(join(dir, m)) && (m !== '.git' || !statSync(join(dir, m)).isDirectory() || existsSync(join(dir, m, 'HEAD'))));
  for (let dir = folder, out = []; ; dir = dirname(dir)) {
    out.push(dir);
    if (top(dir)) return out;
    if (dirname(dir) === dir) return [];
  }
}
/** 저장소 맨 위에서 신뢰를 찾을 폴더: 보통 저장소는 그 폴더, 작업 트리는 본 저장소의 맨 위(서로 가리킬 때만), 그 밖(서브모듈 등)은 '' */
function trustRoot(top) {
  const real = realpathSync.native, gitDir = (dir) => { const git = join(dir, '.git'); return statSync(git).isDirectory() ? git : resolve(dir, /^gitdir:\s*(.+?)\s*$/.exec(readFileSync(git, 'utf8'))[1]); };
  try {
    const at = gitDir(top);
    if (at === join(top, '.git')) return top;
    const link = real(at), common = dirname(dirname(link)), main = dirname(dirname(dirname(at))), to = (name) => resolve(link, readFileSync(join(link, name), 'utf8').trim());
    return basename(dirname(link)) === 'worktrees' && real(dirname(to('gitdir'))) === real(top) && real(to('commondir')) === common && real(gitDir(main)) === common ? main : '';
  } catch { return ''; }
}
/**
 * Codex 가 그 폴더의 신뢰를 찾는 경로들: 폴더 · 실제 경로 · 저장소 맨 위(0.180.0 git-utils/src/trust.rs).
 * 작업 트리에서는 본 저장소의 맨 위만 봐서, 작업 트리 맨 위에만 적힌 신뢰는 그 하위 폴더에 닿지 않아요
 */
export function trustPaths(folder) {
  const out = new Set([resolve(folder)]);
  try {
    const at = realpathSync.native(resolve(folder)), top = upTo(at, ['.git']).at(-1);
    out.add(at).add((top && trustRoot(top)) || at);
  } catch { /* 없는 폴더 */ }
  return [...out];
}
/** 그 폴더에 따로 둔 Codex 설정이 있는지(config/read 에 cwd 를 주어야 겹쳐 읽힘). Codex 는 그 사이 모든 폴더의 것을 겹쳐요(0.180.0 config/src/loader/mod.rs discover_project_layers) */
export function folderLayer(folder, config = null) {
  const paths = trustPaths(folder), markers = Array.isArray(config?.project_root_markers) ? config.project_root_markers.map(String) : ['.git'];
  return [...new Set([...paths, ...paths.flatMap((p) => upTo(p, markers))])].some((p) => existsSync(join(p, '.codex', 'config.toml')));
}

/** 그 폴더에 적힌 신뢰('trusted'·'untrusted', 적지 않았으면 undefined) */
const trustLevel = (projects, paths) => paths.map((p) => Object.hasOwn(projects, p) && projects[p]?.trust_level).find(Boolean);

/** config: config/read 의 config, folder: 작업 폴더 */
export function codexFolderMode(config, folder) {
  const own = codexOwnMode(config);
  const projects = config?.projects;
  if (own !== 'by-trust' || !folder || !projects || typeof projects !== 'object') return own;
  const paths = trustPaths(folder);
  if (folderLayer(folder, config)) return own;
  const level = trustLevel(projects, paths);
  if (level === 'trusted') return codexOwnMode({ ...config, sandbox_mode: 'workspace-write' });
  if (level || Object.keys(projects).some((k) => paths.some((p) => p.startsWith(k.endsWith('/') ? k : `${k}/`)))) return own;
  return 'read-only';
}

/**
 * 내 Codex 설정에 적지 않은 샌드박스·승인 방식을 Codex 가 이 폴더에서 여는 값(남은 것·도는 것과 견줄 때만 씀). 풀지 못하면 그 칸은 비워요.
 * Codex 0.180.0 과 같아요(config_toml.rs derive_permission_profile): 신뢰함·신뢰하지 않음 어느 쪽이든 정한 폴더는 작업 폴더 쓰기, 정하지 않았으면(목록이 없거나 위 폴더에만 정함) 읽기 전용.
 * merged: 폴더에 따로 둔 설정까지 겹쳐 읽은 config(config/read 에 cwd 를 줌). 아니면 그 설정이 있는 폴더의 샌드박스는 풀지 않아요
 */
export function codexStand(config, folder, { merged = false } = {}) {
  if (!config || typeof config !== 'object' || config.default_permissions) return {};
  const paths = folder ? trustPaths(folder) : [], level = trustLevel(config.projects || {}, paths);
  const sandbox = config.sandbox_mode || !folder || (!merged && folderLayer(folder, config)) ? '' : level ? 'workspace-write' : 'read-only';
  return { ...(sandbox ? { sandbox } : {}), ...(config.approval_policy ? {} : { approvalPolicy: level === 'untrusted' ? 'untrusted' : 'on-request' }) };
}
