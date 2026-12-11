// 묶은 앱을 팀원이 내려받을 수 있게 방 서버의 내려받기 폴더에 올립니다.
//   npm run release            → server/downloads/ 에 ohabout-<버전>-arm64.zip 과 version.json
//   ROOM_DOWNLOADS=<폴더> npm run release
// version.json 을 만든 뒤 배포자 개인 키(Ed25519)로 서명해 같은 폴더에 version.json.sig(base64)를 둡니다.
// 앱은 이 서명이 소스에 넣어 둔 공개 키(electron/releaseKey.mjs)와 맞을 때만 업데이트합니다.
//   개인 키: ~/.config/ohabout/release-key.pem (없으면 node scripts/release-key.mjs 로 먼저 만듭니다)
import { execFileSync } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrivateKey, publicKeyOf, releaseKeyPath, oldReleaseKeyPath, oldKeyExists } from './release-key.mjs';
import { RELEASE_PUBLIC_KEYS } from '../electron/releaseKey.mjs';
import { publishRelease } from './publish-release.mjs';
import { signBundle } from './code-sign.mjs';
import { notarizeBundle } from './notarize.mjs';
import { signatureOk, RELEASE_NAME } from '../electron/update.mjs';
import { verifyMacHelpers } from './verify-mac-helpers.mjs';
import { verifyPackedNotices } from './dependencyNotices.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const arch = 'arm64';
const bundle = join(root, 'release', `mac-${arch}`, `${RELEASE_NAME}.app`);
if (!existsSync(bundle)) throw new Error(`묶은 앱이 없어요: ${bundle} (먼저 npm run pack)`);
verifyMacHelpers(bundle);
verifyPackedNotices(join(bundle, 'Contents', 'Resources', 'app.asar'), createRequire(import.meta.url)('@electron/asar'));
// 늘 같은 Apple 팀의 Developer ID 인증서로 다시 서명합니다(팀 ID 가 없으면 macOS 가 업데이트마다 키체인 암호·문서 폴더 접근 같은 허용을 다시 묻습니다. scripts/code-sign.mjs).
signBundle(bundle);
// 기존 배포 파일을 지우거나 새 ZIP을 만들기 전에 번들 봉인을 확인합니다.
// 손상된 앱을 올리면 팀원의 업데이트가 모두 실패하므로, 이 검사가 실패하면
// 내려받기 폴더에는 아무것도 쓰지 않습니다.
try {
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
} catch {
  throw new Error(`묶은 앱의 서명·번들 무결성을 확인하지 못했어요: ${bundle} (파일 제공자 동기화 폴더가 아닌 로컬 임시 경로에서 npm run pack 을 다시 실행하고, codesign 오류 원문을 확인해 주세요)`);
}
// Apple 공증을 받아 앱에 붙이고 macOS 검사(spctl)로 확인합니다(scripts/notarize.mjs). 못 받으면 내려받기 폴더에 아무것도 쓰지 않아요.
// 공증이 없으면 공식 사이트에서 받은 앱을 macOS 가 "악성 코드가 없음을 확인할 수 없습니다"로 막아요.
notarizeBundle(bundle);
// 서명할 수 없으면 올리지 않습니다(서명 없는 version.json 이 올라가면 앱이 업데이트를 거절합니다).
const privateKey = loadPrivateKey();
if (!privateKey) throw new Error(oldKeyExists() ? `배포 서명 키가 예전 자리에 있어요. 새 자리로 옮겨 주세요: mkdir -p "${dirname(releaseKeyPath())}" && mv "${oldReleaseKeyPath()}" "${releaseKeyPath()}"` : `배포 서명 키가 없어요: ${releaseKeyPath()} (먼저 node scripts/release-key.mjs)`);
if (!RELEASE_PUBLIC_KEYS.includes(publicKeyOf(privateKey))) throw new Error('이 Mac 의 배포 서명 키가 앱에 넣어 둔 공개 키(electron/releaseKey.mjs)와 달라요. 이 키로 서명하면 앱이 업데이트를 받지 않습니다.');
const out = process.env.ROOM_DOWNLOADS || join(root, '..', 'server', 'downloads');
mkdirSync(out, { recursive: true });
const file = `${RELEASE_NAME}-${pkg.version}-${arch}.zip`;
const stage = mkdtempSync(join(out, `.ohabout-release-stage-${process.pid}-`));
const stagedZip = join(stage, file);
const stagedManifest = join(stage, 'version.json');
const stagedSignature = join(stage, 'version.json.sig');
try {
  // 새 파일은 전부 staging에서 만들고 검사합니다. 여기서 실패하면 기존 릴리스는 그대로입니다.
  execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, stagedZip]);
  const sha256 = createHash('sha256').update(readFileSync(stagedZip)).digest('hex');
  const manifest = Buffer.from(JSON.stringify({ version: pkg.version, file, arch, sha256, size: statSync(stagedZip).size, releasedAt: new Date().toISOString() }, null, 2));
  writeFileSync(stagedManifest, manifest);
  const signature = sign(null, manifest, privateKey).toString('base64');
  if (!signatureOk(manifest, signature, RELEASE_PUBLIC_KEYS)) throw new Error('만든 서명을 공개 키로 확인하지 못했어요. 기존 배포 파일은 그대로 보존합니다.');
  writeFileSync(stagedSignature, `${signature}\n`);

  publishRelease(out, stage, file);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(`올렸어요: ${join(out, file)} (${(statSync(join(out, file)).size / 1e6).toFixed(1)}MB, 버전 ${pkg.version}, 서명 version.json.sig)`);
