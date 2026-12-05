// Android 폰 알림(FCM)에 필요한 google-services.json 을 빌드 전에 android/app/ 으로 복사합니다. 이 파일은 저장소에 넣지 않습니다.
// 환경 변수 OHABOUT_GOOGLE_SERVICES 나 ~/.config/ohabout/google-services.json 을 읽습니다.
// 없으면 아무것도 바꾸지 않고 알리기만 합니다(그대로 빌드하면 폰 알림만 꺼진 앱이 됨: vite.config.js 의 __ANDROID_PUSH__).
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ID = 'com.ohabout.mobile';
const target = fileURLToPath(new URL('../android/app/google-services.json', import.meta.url));
const source = process.env.OHABOUT_GOOGLE_SERVICES || join(homedir(), '.config', 'ohabout', 'google-services.json');

if (!existsSync(source)) {
  console.log(`google-services.json 이 없어요(${source}). 폰 알림 없이 빌드합니다.`);
  process.exit(0);
}
let json;
try {
  json = JSON.parse(readFileSync(source, 'utf8'));
} catch {
  console.error(`google-services.json 을 읽지 못했어요: ${source}`);
  process.exit(1);
}
// 다른 앱의 설정을 잘못 넣지 않게 앱 식별자를 확인합니다.
const ids = (json.client || []).map((c) => c?.client_info?.android_client_info?.package_name);
if (!ids.includes(APP_ID)) {
  console.error(`google-services.json 에 ${APP_ID} 앱이 없어요(있는 앱: ${ids.join(', ') || '없음'}).`);
  process.exit(1);
}
copyFileSync(source, target);
console.log('google-services.json 을 android/app/ 에 넣었어요(커밋하지 않음).');
