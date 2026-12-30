// ＋ 판의 [파일]·[사진]이 바로 여는 iOS 고르기 창(ios/App/App/OhaboutPickPlugin.swift, ui/PhotoSheet.jsx 가 씀).
//   · 고른 것은 조각으로 읽어 File 로 만들고 부품의 사본을 지워요. 한도를 넘는 것은 읽지 않아요: 줄일 수 있는 동영상과 zip 으로 묶어 볼 파일이면 빈 파일로 들고 있다가 보낼 때 줄여요(videoFit.js holdPicked). 사진은 읽어 와서 줄여요.
//   · 부품이 없는 곳(옛 앱·Android·브라우저)은 can() 이 거짓이라 웹 화면의 파일 칸을 써요.
import { Capacitor } from '@capacitor/core';
import { FIT_MOST, isPhoto } from '@core/sendFit.mjs';
import { fitSide, fittable } from '@core/videoFit.mjs';
import { pickPlugin, readMade } from './photosPlugin.js';
import { holdPicked, letGo } from './videoFit.js';

export const canPick = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('OhaboutPick');

/** 부품을 감싼 것(시험은 가짜 부품을 넣어요) */
export function filePicker(plugin = pickPlugin, can = canPick) {
  const release = (id) => { if (id) plugin.release({ id }).catch(() => {}); };
  return {
    can,
    /**
     * kind: 'files'(파일 앱) | 'photos'(사진 고르기 창) · many: 더 받을 수 있는 수 · max: 파일 하나의 한도 · fit: 한도를 넘는 것도 받음(보낼 때 줄임. 줄일 수 있는지는 받는 쪽이 canFit 으로 다시 봄) · onTaken(): 골랐고 가져오는 중
     * → { files: File[], big: 너무 큰 것의 이름, failed: 가져오지 못한 것의 이름, over: many 보다 많이 골랐는지, drop(): 받은 것을 쓰지 않음 }. 그만두면 모두 비어요
     */
    async pick(kind, { many, max, fit = false, onTaken = () => {} }) {
      const ear = plugin.addListener('taken', onTaken);
      try {
        const { files: all } = await plugin[kind]({ many, max, ...(fit ? { keepMax: FIT_MOST } : {}) });
        const out = { files: [], big: [], failed: [], over: false, drop: () => out.files.forEach(letGo) };
        for (const x of all) {
          const name = x.name.normalize('NFC'); // iPhone 은 한글 이름을 낱자로 풀어 줘요(ㅎㅏㄴ). Mac·Windows 에서 온 이름과 같게
          if (x.failed) { out.failed.push(name); continue; }
          if (out.files.length >= many) { out.over = true; release(x.id); continue; }
          if (x.big && fit && fittable(name) && fitSide(x.seconds, max)) { out.files.push(holdPicked(x.id, { ...x, name })); continue; }
          const photo = isPhoto({ name, type: x.mime });
          if (x.held && fit && !photo) { out.files.push(holdPicked(x.id, { ...x, name })); continue; } // held: 옛 앱은 동영상이 아닌 큰 것을 두지 않아요
          if (x.big && !(x.held && fit)) { out.big.push(name); release(x.id); continue; }
          try { out.files.push(new File(await readMade(plugin, x.id, x.size, () => {}), name, { type: x.mime })); } catch { out.failed.push(name); }
          release(x.id);
        }
        return out;
      } finally {
        ear.then((h) => h.remove(), () => {});
      }
    },
  };
}
export const phonePicker = filePicker();
