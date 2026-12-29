// 다시 쓰는 데스크톱 부품(app/src/lib/markdown.jsx·copy.js)이 부르는 window.room 의 폰판. 링크 열기와 복사만 둡니다.
// Mac 다리의 AI·터미널·폴더·파일 열기 기능은 없습니다(capabilities 가 모두 false). 부품은 없는 기능의 단추를 보이지 않습니다.
import { MAILTO_RE } from '../../../app/core/brand.mjs';

export function roomShim({ openUrl, openMail, copy }) {
  return Object.freeze({
    capabilities: Object.freeze({ ai: false, terminal: false, folders: false, localFiles: false }),
    // http·https 주소는 앱 밖(시스템 브라우저 화면)에서 엽니다. 웹 화면 자체는 다른 주소로 옮겨 가지 않습니다.
    // mailto: 는 주소 하나만 받아 기기의 메일 앱으로 넘깁니다(openMail).
    openExternal(url) {
      const s = String(url || '');
      if (MAILTO_RE.test(s)) return openMail ? Promise.resolve(openMail(s)).then(() => true, () => false) : Promise.resolve(false);
      if (!/^https?:\/\//i.test(s)) return Promise.resolve(false);
      try { new URL(s); } catch { return Promise.resolve(false); }
      return Promise.resolve(openUrl(s)).then(() => true, () => false);
    },
    copyText(text) {
      return Promise.resolve(copy(String(text ?? ''))).then(() => true, () => false);
    },
  });
}
