// 배포 서명 키(Ed25519)를 만들거나, 이미 있으면 공개 키만 보여 줍니다.
//   node scripts/release-key.mjs          → 개인 키가 없으면 만들고, 공개 키(base64)를 출력
//   ROOM_RELEASE_KEY=<파일> node scripts/release-key.mjs
// 개인 키는 저장소 밖(~/.config/ohabout/release-key.pem, 권한 600, 폴더 700)에 둡니다. 내용은 출력하지 않습니다.
// 예전 자리(~/.config/ai-collab-room/release-key.pem)에만 키가 있으면 새로 만들지 않고, 옮기라고 알려 줍니다
// (새로 만들면 앱에 넣어 둔 공개 키와 달라져 업데이트가 막힙니다).
// 출력된 공개 키를 app/electron/releaseKey.mjs 의 RELEASE_PUBLIC_KEYS 에 넣으면 앱이 그 키로 서명을 확인합니다.
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const releaseKeyPath = () => process.env.ROOM_RELEASE_KEY || join(homedir(), '.config', 'ohabout', 'release-key.pem');
export const oldReleaseKeyPath = () => join(homedir(), '.config', 'ai-collab-room', 'release-key.pem');
// 환경 변수로 다른 자리를 준 경우가 아니고, 새 자리에는 없는데 예전 자리에만 키가 있는지
export const oldKeyExists = () => !process.env.ROOM_RELEASE_KEY && !existsSync(releaseKeyPath()) && existsSync(oldReleaseKeyPath());

/** 개인 키 파일을 읽어 키 객체로 돌려줍니다. 없으면 null. */
export function loadPrivateKey(path = releaseKeyPath()) {
  if (!existsSync(path)) return null;
  return createPrivateKey(readFileSync(path, 'utf8'));
}

/** 개인 키에서 공개 키(base64 SPKI)를 구합니다. */
export function publicKeyOf(privateKey) {
  return createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
}

/** 개인 키가 없으면 만듭니다. { path, created, publicKey } */
export function ensureKey(path = releaseKeyPath()) {
  let created = false;
  if (!existsSync(path)) {
    if (path === releaseKeyPath() && oldKeyExists()) {
      throw new Error(`배포 서명 키가 예전 자리에 있어요. 새로 만들지 않았어요. 새 자리로 옮겨 주세요:\n  mkdir -p "${dirname(path)}" && chmod 700 "${dirname(path)}" && mv "${oldReleaseKeyPath()}" "${path}"`);
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(path), 0o700);
    const { privateKey } = generateKeyPairSync('ed25519');
    writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    created = true;
  }
  chmodSync(path, 0o600);
  return { path, created, publicKey: publicKeyOf(loadPrivateKey(path)) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = ensureKey();
  const mode = (statSync(r.path).mode & 0o777).toString(8);
  console.log(r.created ? `개인 키를 만들었어요: ${r.path} (권한 ${mode})` : `개인 키가 이미 있어요: ${r.path} (권한 ${mode})`);
  console.log('공개 키(app/electron/releaseKey.mjs 의 RELEASE_PUBLIC_KEYS 에 넣는 값):');
  console.log(r.publicKey);
  console.log('개인 키 파일은 저장소에 넣지 말고, 잃어버리지 않게 안전한 곳에 사본을 두세요. 잃어버리면 새 키가 든 앱을 다시 설치해야 업데이트를 받을 수 있어요.');
}
