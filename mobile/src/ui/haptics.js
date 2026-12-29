// 눌림 반응(진동). 폰에서만 가볍게 울리고, 브라우저 개발 화면·시험에서는 아무것도 하지 않습니다.
// 실패해도 화면 동작에는 영향이 없게 모두 삼킵니다.
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const native = (() => { try { return Capacitor.isNativePlatform(); } catch { return false; } })();

/** kind: 'tap'(가벼운 눌림) · 'press'(길게 누름) · 'select'(고름 바뀜) · 'ok' · 'bad' */
export function haptic(kind = 'tap') {
  if (!native) return;
  try {
    let p;
    if (kind === 'select') p = Haptics.selectionChanged();
    else if (kind === 'ok') p = Haptics.notification({ type: NotificationType.Success });
    else if (kind === 'bad') p = Haptics.notification({ type: NotificationType.Error });
    else p = Haptics.impact({ style: kind === 'press' ? ImpactStyle.Medium : ImpactStyle.Light });
    p?.catch?.(() => {});
  } catch { /* 진동이 없는 기기 */ }
}
