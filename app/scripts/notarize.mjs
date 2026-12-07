// 서명한 앱을 Apple 공증에 맡기고, 받은 결과를 앱에 붙인(staple) 뒤 macOS 검사(spctl)로 확인합니다(npm run release 가 부름).
//
// 왜: Developer ID 로 서명만 한 앱은 웹에서 받으면 macOS 가 "Apple은 악성 코드가 없음을 확인할 수 없습니다"라며 열지 않아요.
// 공증을 받아 붙여 두면 처음 열 때 인터넷 없이도 macOS 가 통과시켜요.
//
// 자격: App Store Connect API 키(개발자 이상 역할). 저장소·CI 비밀값에 두지 않고 배포하는 Mac 에만 둡니다.
//   환경 변수 OHABOUT_NOTARY_KEY_PATH(.p8)·OHABOUT_NOTARY_KEY_ID·OHABOUT_NOTARY_ISSUER, 없으면
//   자격 파일(OHABOUT_NOTARY_ENV, 기본 ~/.config/ohabout/appstore/asc.env)의 ASC_KEY_PATH·ASC_KEY_ID·ASC_ISSUER_ID.
//   손으로: node scripts/notarize.mjs <앱 번들 경로>
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** KEY=값 줄을 읽어요(# 주석·빈 줄은 건너뛰고, 값을 감싼 따옴표는 벗겨요). */
export function parseEnv(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** 공증 자격. 환경 변수가 먼저, 없으면 자격 파일. 하나라도 빠지면 null. */
export function notaryCreds(env = {}, fileText = '') {
  const f = parseEnv(fileText);
  const keyPath = env.OHABOUT_NOTARY_KEY_PATH || f.ASC_KEY_PATH;
  const keyId = env.OHABOUT_NOTARY_KEY_ID || f.ASC_KEY_ID;
  const issuer = env.OHABOUT_NOTARY_ISSUER || f.ASC_ISSUER_ID;
  return keyPath && keyId && issuer ? { keyId, issuer, keyPath } : null;
}

/** `notarytool submit --wait --output-format json` 결과(표준 출력, 기다리다 시간이 다 되면 표준 오류). Accepted 만 통과. */
export function notaryResult(stdout, stderr = '') {
  for (const text of [stdout, stderr]) {
    const line = String(text || '').trim().split('\n').filter((l) => l.startsWith('{')).at(-1);
    if (!line) continue;
    try {
      const j = JSON.parse(line);
      const status = j.status ? String(j.status) : /timeout/i.test(String(j.message || '')) ? 'timeout' : 'unknown';
      return { ok: status === 'Accepted', id: String(j.id || ''), status };
    } catch { /* 다음 통로 */ }
  }
  return { ok: false, id: '', status: 'unreadable' };
}

/** `spctl -a -t exec -vv` 출력: 공증된 Developer ID 로 허용됐는지 */
export const gatekeeperOk = (text) => /:\s*accepted\b/.test(text) && /source=Notarized Developer ID/.test(text);

const keyArgs = (c) => ['--key', c.keyPath, '--key-id', c.keyId, '--issuer', c.issuer];

/** 앱을 공증받아 붙이고 macOS 검사로 확인해요. 어느 단계든 실패하면 던져서 배포를 멈춰요. */
export function notarizeBundle(bundle, { env = process.env } = {}) {
  const file = env.OHABOUT_NOTARY_ENV || join(homedir(), '.config', 'ohabout', 'appstore', 'asc.env');
  const creds = notaryCreds(env, existsSync(file) ? readFileSync(file, 'utf8') : '');
  if (!creds) throw new Error(`공증 자격이 없어요(${file} 또는 OHABOUT_NOTARY_KEY_PATH·OHABOUT_NOTARY_KEY_ID·OHABOUT_NOTARY_ISSUER). 공증 없이 올리면 웹에서 받은 앱이 열리지 않아요.`);
  const tmp = mkdtempSync(join(tmpdir(), 'ohabout-notarize-'));
  try {
    const zip = join(tmp, `${basename(bundle, '.app')}.zip`);
    execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
    console.log('Apple 공증에 맡겼어요. 몇 분 걸릴 수 있어요…');
    const r = spawnSync('xcrun', ['notarytool', 'submit', zip, ...keyArgs(creds), '--wait', '--timeout', '30m', '--output-format', 'json'], { encoding: 'utf8' });
    const res = notaryResult(r.stdout, r.stderr);
    if (res.status === 'timeout') throw new Error(`Apple 공증이 30분 안에 끝나지 않았어요(${res.id}). Apple 쪽 검사는 계속돼요: xcrun notarytool wait ${res.id} … 로 결과를 받은 뒤 다시 배포해 주세요(첫 공증은 오래 걸릴 수 있어요).`);
    if (!res.ok) {
      const log = res.id ? spawnSync('xcrun', ['notarytool', 'log', res.id, ...keyArgs(creds)], { encoding: 'utf8' }).stdout : '';
      throw new Error(`공증을 받지 못했어요(${res.status}${res.id ? `, ${res.id}` : ''}).\n${r.stderr || ''}${log || ''}`);
    }
    console.log(`공증 통과: ${res.id}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  execFileSync('xcrun', ['stapler', 'staple', bundle], { stdio: ['ignore', 'ignore', 'inherit'] });
  const g = spawnSync('/usr/sbin/spctl', ['-a', '-t', 'exec', '-vv', bundle], { encoding: 'utf8' });
  const text = `${g.stdout}\n${g.stderr}`;
  if (!gatekeeperOk(text)) throw new Error(`공증을 붙였지만 macOS 검사를 통과하지 못했어요.\n${text}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2]) { notarizeBundle(process.argv[2]); console.log('공증을 붙이고 macOS 검사를 통과했어요.'); }
  else console.log('사용법: node scripts/notarize.mjs <앱 번들 경로>');
}
