import React, { useRef, useState } from 'react';
import { Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { CROP_VIEW, clampCrop, cropArea } from '../lib/profiles.js';

const ZOOM_MAX = 4;
const KEY_STEP = 8;
const ARROWS = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

// 프로필 사진 자르기: 둥근 틀 안에서 사진을 끌어(또는 화살표 키로) 위치를 맞추고, 아래 막대로 키웁니다.
// "적용"하면 틀에 보이는 정사각형 영역을 onApply 로 넘깁니다(원본 사진 기준 px).
export default function PhotoCrop({ img, onApply, onClose }) {
  const { t } = useT();
  const dims = { w: img.naturalWidth, h: img.naturalHeight };
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState(() => {
    const s = CROP_VIEW / Math.min(dims.w, dims.h);
    return clampCrop(dims, 1, (CROP_VIEW - dims.w * s) / 2, (CROP_VIEW - dims.h * s) / 2);
  });
  const drag = useRef(null);
  const first = useRef(pos); // 처음 위치(바뀌었는지 볼 때)

  const move = (x, y, z = zoom) => setPos(clampCrop(dims, z, x, y));
  // 틀 가운데를 기준으로 키웁니다(가운데에 있던 부분이 그대로 가운데에 남게).
  function zoomTo(z) {
    const c = CROP_VIEW / 2;
    const k = z / zoom;
    move(c - (c - pos.x) * k, c - (c - pos.y) * k, z);
    setZoom(z);
  }

  return (
    // 끌어 옮긴 위치는 칸 값이 아니라 지켜보기가 못 잡으므로, 처음 위치·크기에서 바뀌었는지를 직접 알립니다(바깥 누르기에 묻기).
    <Modal title={t('account.photo.title')} size="sm" onClose={onClose} dirty={zoom !== 1 || pos.x !== first.current.x || pos.y !== first.current.y}
      foot={(
        <>
          <button className="btn text" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" data-autofocus onClick={() => onApply(cropArea(pos))}>{t('account.photo.apply')}</button>
        </>
      )}>
      {/* 틀 크기와 사진 위치·크기는 계산값이라 style 로 줍니다. */}
      <div className="crop-frame" tabIndex={0} role="group" aria-label={t('account.photo.frame')} style={{ width: CROP_VIEW, height: CROP_VIEW }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) move(d.x + e.clientX - d.px, d.y + e.clientY - d.py); }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onKeyDown={(e) => { const a = ARROWS[e.key]; if (!a) return; e.preventDefault(); move(pos.x + a[0] * KEY_STEP, pos.y + a[1] * KEY_STEP); }}>
        <img src={img.src} alt="" draggable={false} style={{ width: dims.w * pos.s, height: dims.h * pos.s, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
      </div>
      <label className="crop-zoom">
        <span>{t('account.photo.smaller')}</span>
        <input type="range" min="1" max={ZOOM_MAX} step="0.01" value={zoom} aria-label={t('account.photo.size')} onChange={(e) => zoomTo(Number(e.target.value))} />
        <span>{t('account.photo.larger')}</span>
      </label>
    </Modal>
  );
}
