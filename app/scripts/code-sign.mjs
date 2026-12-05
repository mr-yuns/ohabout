// 묶은 앱을 늘 같은 코드 서명 인증서로 다시 서명합니다(npm run release 가 부름).
//
// 왜: electron-builder 는 임시 서명(ad-hoc, identity "-")으로 묶습니다. macOS 는 임시 서명 앱의 "허용"(문서 폴더 접근 등)을
// 앱 파일의 해시에 묶어 기억하므로, 업데이트할 때마다 해시가 바뀌어 같은 질문을 다시 띄웁니다.
// 같은 인증서로 서명하면 지정 요구 조건이 `identifier "com.ohabout" and certificate root = H"<인증서 지문>"` 으로 고정되어
// 한 번 허용한 것을 업데이트 뒤에도 기억합니다.
//
// 인증서: 배포하는 Mac(CI 러너 ohabout-mac)의 전용 키체인에 둔 자체 서명 인증서입니다. 개인 키는 저장소·CI 비밀값에 두지 않습니다.
//   키체인: ~/Library/Keychains/ohabout-signing.keychain-db, 잠금 해제 암호: ~/.config/ohabout-signing/keychain-pass
//   새 Mac 에서 처음 한 번: node scripts/code-sign.mjs --setup  (인증서를 새로 만들면 지문이 바뀌어 팀원 Mac 이 한 번 다시 묻습니다.
//   지문을 지키려면 예전 Mac 의 ~/.config/ohabout-signing/ 의 key.pem·cert.pem 을 옮긴 뒤 --setup 을 실행합니다.)
// 인증서 지문은 아래 SIGN_CERT_SHA1 로 고정합니다. 다른 인증서로 서명하면(지문이 바뀌면) 배포하지 않습니다.
// 인증서 이름(NAME)을 바꿔도 --setup 은 ~/.config/ohabout-signing/ 에 key.pem·cert.pem 이 있으면 그것을 그대로 키체인에 넣고 새 인증서를 만들지 않습니다.
//   새 이름의 인증서를 쓰려면 두 파일을 다른 곳으로 옮긴 뒤 --setup 을 실행하고, 출력된 지문으로 SIGN_CERT_SHA1 을 바꿉니다.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SIGN_CERT_SHA1 = '288270C7BF970C76E38380ECA6FB585F2DFCDF6F';
const dir = process.env.OHABOUT_SIGN_DIR || join(homedir(), '.config', 'ohabout-signing');
const keychain = process.env.OHABOUT_SIGN_KEYCHAIN || join(homedir(), 'Library', 'Keychains', 'ohabout-signing.keychain-db');
const passFile = join(dir, 'keychain-pass');
const NAME = 'ohabout Code Signing';

const require_ = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(`${cmd} 실패: ${r.stderr}`); return r; };
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });

/** 서명할 준비가 됐는지(키체인·암호가 있는지) */
export const signingReady = () => existsSync(keychain) && existsSync(passFile);

function unlock() {
  run('/usr/bin/security', ['unlock-keychain', '-p', readFileSync(passFile, 'utf8').trim(), keychain]);
}

/** 앱 번들을 고정 인증서로 다시 서명하고, 지정 요구 조건이 그 인증서에 묶였는지 확인합니다. */
export function signBundle(bundle) {
  if (!signingReady()) throw new Error(`코드 서명 키체인이 없어요: ${keychain} (배포하는 Mac 에서 node scripts/code-sign.mjs --setup)`);
  unlock();
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', SIGN_CERT_SHA1, '--keychain', keychain, bundle], { stdio: 'inherit' });
  // 지정 요구 조건은 출력 통로가 macOS 판마다 달라 표준 출력·오류를 함께 읽습니다.
  const r = require_('/usr/bin/codesign', ['-d', '-r-', bundle]);
  const text = `${r.stdout}\n${r.stderr}`;
  if (!text.toLowerCase().includes(`certificate root = h"${SIGN_CERT_SHA1.toLowerCase()}"`)) {
    throw new Error(`서명한 앱의 지정 요구 조건이 고정 인증서(${SIGN_CERT_SHA1})와 달라요. 이대로 배포하면 팀원 Mac 이 권한을 다시 물어요.\n${text}`);
  }
}

/** 처음 한 번: 전용 키체인을 만들고 자체 서명 인증서(코드 서명 용도)를 넣습니다. 이미 있으면 그대로 둡니다. */
export function setup() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(passFile)) { writeFileSync(passFile, randomBytes(24).toString('hex')); chmodSync(passFile, 0o600); }
  const pass = readFileSync(passFile, 'utf8').trim();
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  if (!existsSync(key) || !existsSync(cert)) {
    const cnf = join(dir, 'cert.cnf');
    writeFileSync(cnf, `[req]\ndistinguished_name = dn\nx509_extensions = ext\nprompt = no\n[dn]\nCN = ${NAME}\nO = ohabout\n[ext]\nbasicConstraints = critical,CA:false\nkeyUsage = critical,digitalSignature\nextendedKeyUsage = critical,codeSigning\nsubjectKeyIdentifier = hash\n`);
    run('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-keyout', key, '-out', cert, '-days', '3650', '-config', cnf]);
    chmodSync(key, 0o600);
  }
  if (!existsSync(keychain)) run('/usr/bin/security', ['create-keychain', '-p', pass, keychain]);
  unlock();
  run('/usr/bin/security', ['set-keychain-settings', keychain]); // 저절로 잠기지 않게
  const p12 = join(dir, 'import.p12');
  const p12pass = randomBytes(12).toString('hex');
  try {
    run('/usr/bin/openssl', ['pkcs12', '-export', '-inkey', key, '-in', cert, '-name', NAME, '-out', p12, '-passout', `pass:${p12pass}`]);
    try { run('/usr/bin/security', ['import', p12, '-k', keychain, '-P', p12pass, '-T', '/usr/bin/codesign']); } catch (e) { if (!/already exists/i.test(String(e.stderr || e.message))) throw e; }
  } finally { rmSync(p12, { force: true }); }
  run('/usr/bin/security', ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', pass, keychain]);
  const sha1 = run('/usr/bin/openssl', ['x509', '-in', cert, '-noout', '-fingerprint', '-sha1']).split('=')[1].replace(/:/g, '').trim();
  console.log(`인증서 지문: ${sha1}${sha1 === SIGN_CERT_SHA1 ? ' (고정 지문과 같음)' : ` — 고정 지문(${SIGN_CERT_SHA1})과 달라요. scripts/code-sign.mjs 의 SIGN_CERT_SHA1 을 바꾸면 팀원 Mac 이 한 번 다시 묻습니다.`}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--setup')) setup();
  else if (process.argv[2]) signBundle(process.argv[2]);
  else console.log('사용법: node scripts/code-sign.mjs --setup | <앱 번들 경로>');
}
