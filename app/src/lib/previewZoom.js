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

/** 자리(width × height)에 맞췄을 때 보일 크기. 크게 보는 중에도 "맞추면 줄어드는지"를 창에 맞춘 때와 같은 잣대로 보려고 셈해요 */
export function fitSize({ naturalWidth, naturalHeight, width, height }) {
  const scale = Math.min(1, width / naturalWidth, height / naturalHeight);
  return { width: Math.round(naturalWidth * scale), height: Math.round(naturalHeight * scale) };
}

/**
 * 세로로 아주 긴 그림(긴 화면 갈무리)인지: 창에 맞추면 글자를 읽을 수 없게 작아져서, 폭에 맞춰 열고 아래로 굴려 봐요.
 * 휴대폰 한 화면(비율 2.2쯤)과 아이콘처럼 좁은 그림, 창 높이(height) 안에 다 들어가는 그림은 빼요.
 */
export const imageLong = ({ naturalWidth = 0, naturalHeight = 0, height = 0 } = {}) => naturalWidth >= 240 && naturalHeight / naturalWidth >= 2.5 && height > 0 && naturalHeight - height > 1;

/** 전환 단추의 이름: 큰 이미지도 안전하게 미리 볼 수 있도록 해상도에 상한이 있으므로 [확대]와 [창에 맞춤]으로 표시한다. */
export const zoomLabel = (zoomed) => tNow(zoomed ? 'misc.zoom.fit' : 'misc.zoom.zoom');
