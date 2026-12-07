// node --test 에서 vite 와 같게 불러오기: '@core/…' 는 app/core 로, '@app/…' 는 app/src 로, app/ 쪽 파일이 부르는 @noble·react 는 mobile 의 node_modules 에서 찾습니다
// (CI 의 폰 앱 작업은 app/ 의 패키지를 설치하지 않음).
import { register } from 'node:module';
register('./resolve.mjs', import.meta.url);
