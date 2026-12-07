import { t as tNow } from '../../core/i18n/index.mjs';
// 이미지 미리보기의 "확대 ↔ 창에 맞춤" 전환 규칙(components/FilePreview.jsx, 시험: test/previewZoom.test.mjs).

/**
 * 창에 맞추느라 그림이 줄어들어 보이는지: 원래 크기가 보이는 크기보다 클 때만 원래 크기로 키울 것이 있습니다.
 * 이미 원래 크기로 보이는 작은 그림(원래 크기 = 보이는 크기)이나 아직 크기를 모르는 그림은 false 입니다.
 * 소수점 반올림으로 1px 어긋나는 것은 같은 크기로 봅니다.
 */
export function imageShrunk({ naturalWidth = 0, naturalHeight = 0, width = 0, height = 0 } = {}) {
  if (!(naturalWidth > 0 && naturalHeight > 0 && width > 0 && height > 0)) return false;
  return naturalWidth - width > 1 || naturalHeight - height > 1;
}

/** 전환 단추의 글자: 큰 이미지도 안전하게 미리 볼 수 있도록 해상도에 상한이 있으므로 [확대]와 [창에 맞춤]으로 표시한다. */
export const zoomLabel = (zoomed) => tNow(zoomed ? 'misc.zoom.fit' : 'misc.zoom.zoom');
