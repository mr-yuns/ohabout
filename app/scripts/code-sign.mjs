// 묶은 앱을 늘 같은 Apple 팀의 Developer ID 인증서로 다시 서명합니다(npm run release 가 부름).
//
// 왜: electron-builder 는 임시 서명(ad-hoc, identity "-")으로 묶습니다. 임시 서명이나 자체 서명 인증서로 서명한 앱은
// Apple 팀 ID 가 없어서, macOS 가 키체인 허용("ohabout Safe Storage")과 문서 폴더 접근 같은 허용을 그 빌드의 해시(cdhash)에만 묶어 기억합니다.
// 그래서 업데이트할 때마다 해시가 바뀌어 키체인 암호 창이 다시 떴습니다.
// Apple 이 발급한 Developer ID Application 인증서로 서명하면 키체인은 팀 ID(teamid:<TEAM_ID>)로, 다른 허용은
// `anchor apple generic … certificate leaf[subject.OU] = "<TEAM_ID>"` 지정 요구 조건으로 기억하므로 업데이트 뒤에도 다시 묻지 않습니다.
//
// 인증서: 배포하는 Mac(CI 러너 ohabout-mac)의 전용 키체인에 둔 Developer ID Application 인증서(팀 TEAM_ID)입니다. 개인 키는 저장소·CI 비밀값에 두지 않습니다.
//   키체인: ~/Library/Keychains/ohabout-signing.keychain-db, 잠금 해제 암호: ~/.config/ohabout-signing/keychain-pass
//   처음 한 번(또는 인증서를 갱신한 뒤): Xcode › 설정 › 계정 › 인증서 관리에서 Developer ID Application 인증서를 만들고
//     키체인 접근에서 그 인증서를 .p12 로 내보낸 뒤: node scripts/code-sign.mjs --import <파일.p12>   (p12 암호는 OHABOUT_P12_PASS 환경 변수로)
// 팀 ID 는 아래 TEAM_ID 로 고정합니다. 다른 팀의 인증서나 자체 서명 인증서로 서명되면 배포하지 않습니다.
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const TEAM_ID = '3AGZUL82ST';
// hardened runtime 권한 파일. 공증(scripts/notarize.mjs)은 hardened runtime·시간 도장이 붙은 서명만 받아요.
export const ENTITLEMENTS = fileURLToPath(new URL('../build/entitlements.mac.plist', import.meta.url));
const dir = process.env.OHABOUT_SIGN_DIR || join(homedir(), '.config', 'ohabout-signing');
const keychain = process.env.OHABOUT_SIGN_KEYCHAIN || join(homedir(), 'Library', 'Keychains', 'ohabout-signing.keychain-db');
const passFile = join(dir, 'keychain-pass');

const require_ = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd} 실패: ${r.stderr}`); return r; };
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });

/** 서명할 준비가 됐는지(키체인·암호가 있는지) */
export const signingReady = () => existsSync(keychain) && existsSync(passFile);

function unlock() {
  run('/usr/bin/security', ['unlock-keychain', '-p', readFileSync(passFile, 'utf8').trim(), keychain]);
}

/** `security find-identity` 출력에서 팀 TEAM_ID 의 Developer ID Application 인증서 지문(SHA-1)을 고릅니다. 여럿이면 첫 줄. */
export function pickIdentity(text, team = TEAM_ID) {
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"Developer ID Application: .*\((\w+)\)"\s*$/);
    if (m && m[2] === team) return m[1];
  }
  return '';
}

/** 지정 요구 조건이 Apple 이 발급한 팀 TEAM_ID 인증서에 묶였는지 */
export function requirementOk(text, team = TEAM_ID) {
  const t = String(text);
  return /designated => .*\banchor apple generic\b/.test(t) && new RegExp(`certificate leaf\\[subject\\.OU\\] = "?${team}"?(?![\\w])`).test(t);
}

/** 파일 머리가 Mach-O(64·32비트, 유니버설)인지 */
export function isMachO(head) {
  if (!head || head.length < 4) return false;
  const m = head.readUInt32BE(0);
  return [0xcffaedfe, 0xcefaedfe, 0xfeedfacf, 0xfeedface, 0xcafebabe, 0xbebafeca].includes(m);
}

const depth = (p) => p.split('/').length;
/** 서명 순서: 안쪽 실행 파일(깊은 것부터) → 안쪽 번들(.app·.framework, 깊은 것부터) → 앱 자신. 바깥 서명이 안쪽 서명을 봉인하므로 안에서 밖으로 서명해요. */
export function signOrder(bundle, files, bundles) {
  const byDepth = (list) => [...new Set(list)].filter((p) => p !== bundle).sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));
  return [...byDepth(files), ...byDepth(bundles), bundle];
}

/** codesign 인자: hardened runtime·시간 도장·권한 파일을 늘 붙여요(--deep 은 쓰지 않고 하나씩). */
export const signArgs = (id, kc) => ['--force', '--sign', id, '--keychain', kc, '--timestamp', '--options', 'runtime', '--entitlements', ENTITLEMENTS];

/** 번들 안의 Mach-O 파일과 안쪽 번들(.app·.framework) 경로. 심볼릭 링크는 따라가지 않아요(.framework 의 Versions/Current 등). */
function bundleParts(bundle) {
  const files = [];
  const bundles = [];
  const head = Buffer.alloc(4);
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (/\.(app|framework)$/.test(name)) bundles.push(p);
        walk(p);
      } else if (st.isFile() && st.size >= 4) {
        const fd = openSync(p, 'r');
        try { readSync(fd, head, 0, 4, 0); } finally { closeSync(fd); }
        if (isMachO(head)) files.push(p);
      }
    }
  };
  walk(bundle);
  return { files, bundles };
}

/** 앱 번들을 팀 TEAM_ID 의 Developer ID 인증서로 안에서 밖으로 하나씩 다시 서명하고(hardened runtime), 지정 요구 조건이 그 팀에 묶였는지 확인합니다. */
export function signBundle(bundle) {
  if (!signingReady()) throw new Error(`코드 서명 키체인이 없어요: ${keychain} (배포하는 Mac 에서 node scripts/code-sign.mjs --import <Developer ID 인증서.p12>)`);
  unlock();
  const id = pickIdentity(run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning', keychain]));
  if (!id) throw new Error(`서명 키체인에 팀 ${TEAM_ID} 의 Developer ID Application 인증서가 없어요. 이대로 배포하면 팀원 Mac 이 업데이트마다 키체인 암호를 다시 물어요. (node scripts/code-sign.mjs --import <파일.p12>)`);
  const { files, bundles } = bundleParts(bundle);
  for (const target of signOrder(bundle, files, bundles)) execFileSync('/usr/bin/codesign', [...signArgs(id, keychain), target], { stdio: ['ignore', 'ignore', 'inherit'] });
  // 지정 요구 조건은 출력 통로가 macOS 판마다 달라 표준 출력·오류를 함께 읽습니다.
  const r = require_('/usr/bin/codesign', ['-d', '-r-', bundle]);
  const text = `${r.stdout}\n${r.stderr}`;
  if (!requirementOk(text)) {
    throw new Error(`서명한 앱의 지정 요구 조건이 팀 ${TEAM_ID} 의 Developer ID 인증서와 달라요. 이대로 배포하면 팀원 Mac 이 권한을 다시 물어요.\n${text}`);
  }
}

/** Developer ID 인증서(.p12)를 전용 키체인에 넣습니다. 키체인이 없으면 만듭니다. codesign 만 그 개인 키를 쓸 수 있게 합니다. */
export function importP12(p12, p12pass) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(passFile)) { writeFileSync(passFile, randomBytes(24).toString('hex')); chmodSync(passFile, 0o600); }
  const pass = readFileSync(passFile, 'utf8').trim();
  if (!existsSync(keychain)) run('/usr/bin/security', ['create-keychain', '-p', pass, keychain]);
  unlock();
  run('/usr/bin/security', ['set-keychain-settings', keychain]); // 저절로 잠기지 않게
  try { run('/usr/bin/security', ['import', resolve(p12), '-k', keychain, '-P', p12pass, '-T', '/usr/bin/codesign']); } catch (e) { if (!/already exists/i.test(String(e.stderr || e.message))) throw e; }
  run('/usr/bin/security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', pass, keychain]);
  const id = pickIdentity(run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning', keychain]));
  console.log(id ? `서명 인증서 준비됨: 팀 ${TEAM_ID} Developer ID Application (${id})` : `넣었지만 팀 ${TEAM_ID} 의 Developer ID Application 인증서를 찾지 못했어요. .p12 에 개인 키와 인증서가 함께 들어 있는지 확인해 주세요.`);
  if (!id) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--import');
  if (at > 0 && process.argv[at + 1]) importP12(process.argv[at + 1], process.env.OHABOUT_P12_PASS ?? '');
  else if (process.argv[2] && !process.argv[2].startsWith('--')) signBundle(process.argv[2]);
  else console.log('사용법: node scripts/code-sign.mjs --import <Developer ID 인증서.p12> | <앱 번들 경로>');
}
