// 최근 사진(＋ 단추의 사진 판, ui/PhotoSheet.jsx). iPhone 앱에 든 부품(ios/App/App/OhaboutPhotosPlugin.swift)이 사진 보관함을 읽기만 해서 넘겨줘요.
//   · 작은 그림은 화면에 보이는 것만 부탁해 받고, 온전한 사진은 고른 것만 가져와요. 어느 쪽도 파일이나 기록으로 남기지 않아요.
//   · 부품이 없는 곳(옛 앱·Android·브라우저)은 canListPhotos() 가 거짓이라 사진 줄 없이 지금처럼 골라요.
//     Android 는 앱 안에 최근 사진을 보이려면 사진 전체 권한(READ_MEDIA_IMAGES·READ_MEDIA_VIDEO)이나 새 꾸러미(androidx.photopicker)가 있어야 해요.
//     Google Play 는 시스템 고르개로 되는 앱이 그 권한을 갖는 것을 막아서 넣지 않았어요(2026-12-23 공식 문서 확인).
import { FIT_MOST } from '@core/sendFit.mjs';
import { fitSide } from '@core/videoFit.mjs';
import { hasPhotosPlugin, photosPlugin, readMade } from './photosPlugin.js';
import { canFit, holdVideo } from './videoFit.js';

/** 설정 앱의 이 앱 알림 화면 열기(옛 앱은 이 값을 몰라 앱 설정 첫 화면). 같은 부품이 해요: 없는 곳(Android·더 옛 앱)은 can() 이 거짓. 사진 권한은 photoLibrary 의 openSettings */
export const notifySettings = (plugin = photosPlugin) => ({ can: () => canListPhotos(), open: () => plugin.openSettings({ page: 'notifications' }) });
export const phoneSettings = notifySettings();

export const canListPhotos = hasPhotosPlugin;

/** 부품을 감싼 것(시험은 가짜 부품을 넣어요). status: 'ask'(아직 안 물음) | 'all' | 'limited'(고른 사진만) | 'off'(거절) | 'blocked'(기기가 막음) */
export function photoLibrary(plugin = photosPlugin) {
  return {
    status: async () => (await plugin.status()).status,
    /** 카메라 허용(같은 낱말). 옛 앱은 알려 주지 않아 '' */
    camera: async () => (await plugin.status()).camera || '',
    ask: async () => (await plugin.request()).status,
    pickMore: () => plugin.pickMore(),
    openSettings: () => plugin.openSettings(),
    albums: async () => (await plugin.albums()).albums,
    /** 가장 최근 것부터 from 번째에서 count 장 → { total, items: [{ id, at, seconds? }] } */
    list: (album, from, count) => plugin.list({ album, from, count }),
    /** 정사각형 작은 그림의 주소(data:) */
    thumb: async (id, px) => `data:image/jpeg;base64,${(await plugin.thumb({ id, px })).data}`,
    /**
     * 고른 사진 하나를 파일로 가져와요. iCloud 에만 있으면 받는 동안 onPart(0~1). 실패하면 code: too_large · offline · cancelled · gone · failed
     * stopped(): 그사이 고르기를 그만뒀으면 참 · fit: 한도를 넘는 것도 받아요(보낼 때 줄임, videoFit.js). 동영상이면 내용이 없는 파일을 돌려줘요. keepMax: 사진은 이 크기까지 꺼내 줘요(옛 앱은 이 값을 몰라 too_large)
     */
    async bring(id, { max, fit = false, onPart = () => {}, stopped = () => false }) {
      const off = await plugin.addListener('photoProgress', (e) => { if (e.id === id) onPart(e.part); });
      try {
        const going = () => { if (stopped()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' }); };
        going();
        const made = await plugin.prepare({ id, max, ...(fit ? { keepMax: FIT_MOST } : {}) });
        if (made.big) {
          going();
          if (!fit || !fitSide(made.seconds, max)) throw Object.assign(new Error('too_large'), { code: 'too_large' });
          return holdVideo(id, made);
        }
        const file = new File(await readMade(plugin, id, made.size, going), made.name, { type: made.mime });
        if (file.size > max && !(await canFit(file))) throw Object.assign(new Error('too_large'), { code: 'too_large' });
        return file;
      } finally {
        off.remove();
        if (!stopped()) plugin.release({ id }).catch(() => {}); // 그만둔 것은 drop 이 이미 지웠어요. 그사이 다시 고른 것을 지우지 않게
      }
    },
    drop: (id) => { plugin.release({ id }).catch(() => {}); },
    close: () => { plugin.close().catch(() => {}); },
    /** 사진이 늘거나 빠지거나 보여 줄 사진이 바뀌면 fn(). 돌려준 함수로 그쳐요. */
    onChange(fn) {
      let handle = null;
      let gone = false;
      plugin.addListener('photosChanged', fn).then((h) => { if (gone) h.remove(); else handle = h; }).catch(() => {});
      return () => { gone = true; handle?.remove(); };
    },
  };
}
export const phonePhotos = photoLibrary();
