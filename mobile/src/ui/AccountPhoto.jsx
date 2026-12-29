// 계정 › 프로필 사진(흐름 2.32): Mac 설정 › 계정과 같은 순서 — [사진 선택]으로 사진을 고르면 둥근 틀에서 위치·크기를 맞추고 [적용],
// 저장하면 96×96 JPEG 로 줄여 올려요(Mac 과 같은 @app/lib/profiles.js 함수: loadPhoto · clampCrop · cropArea · cropPhoto).
// 폰은 한 손가락으로 끌어 옮기고 두 손가락이나 아래 막대로 키워요(PA7-33). 고르는 창은 iOS 사진 보관함·카메라(input type=file, accept 이미지).
import React, { useRef, useState } from 'react';
import { CROP_VIEW, clampCrop, cropArea, cropPhoto, fingerCrop, loadPhoto } from '@app/lib/profiles.js';
import { useT } from '@app/lib/i18n.jsx';
import { Sheet, haptic } from './parts.jsx';

const ZOOM_MAX = 4;
const ARROWS = { ArrowLeft: [8, 0], ArrowRight: [-8, 0], ArrowUp: [0, 8], ArrowDown: [0, -8] }; // 외부 키보드(Mac 과 같음)

function CropBody({ img, onApply, onClose }) {
  const { t } = useT();
  const dims = { w: img.naturalWidth, h: img.naturalHeight };
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState(() => {
    const s = CROP_VIEW / Math.min(dims.w, dims.h);
    return clampCrop(dims, 1, (CROP_VIEW - dims.w * s) / 2, (CROP_VIEW - dims.h * s) / 2);
  });
  const touch = useRef({ now: new Map(), from: null }); // 닿아 있는 손가락과, 손가락 수가 바뀐 때의 자리
  const move = (x, y, z = zoom) => setPos(clampCrop(dims, z, x, y));
  // 틀 가운데를 기준으로 키워요(가운데 있던 부분이 그대로 가운데에 남게).
  const zoomTo = (z) => {
    const c = CROP_VIEW / 2;
    const k = z / zoom;
    move(c - (c - pos.x) * k, c - (c - pos.y) * k, z);
    setZoom(z);
  };
  const finger = (e) => { const r = e.currentTarget.getBoundingClientRect(); touch.current.now.set(e.pointerId, [e.clientX - r.left, e.clientY - r.top]); };
  const hold = () => { touch.current.from = { zoom, x: pos.x, y: pos.y, at: [...touch.current.now.values()] }; }; // 손가락이 하나 더 닿거나 떨어진 자리에서 이어 가요(사진이 튀지 않게)
  const lift = (e) => { if (touch.current.now.delete(e.pointerId)) hold(); };
  return (
    <>
      <div className="crop-frame" tabIndex={0} role="group" aria-label={t('account.photo.place')} style={{ width: CROP_VIEW, height: CROP_VIEW }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); if (touch.current.now.size < 2) { finger(e); hold(); } }}
        onPointerMove={(e) => {
          if (!touch.current.now.has(e.pointerId)) return;
          finger(e);
          const { zoom: z, ...at } = fingerCrop(dims, touch.current.from, [...touch.current.now.values()], { max: ZOOM_MAX });
          setPos(at); setZoom(z);
        }}
        onPointerUp={lift} onPointerCancel={lift}
        onKeyDown={(e) => { const a = ARROWS[e.key]; if (!a) return; e.preventDefault(); move(pos.x + a[0], pos.y + a[1]); }}>
        <img src={img.src} alt="" draggable={false} style={{ width: dims.w * pos.s, height: dims.h * pos.s, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
      </div>
      <label className="crop-zoom">
        <span>{t('account.photo.smaller')}</span>
        <input type="range" min="1" max={ZOOM_MAX} step="0.01" value={zoom} aria-label={t('account.photo.size')} onChange={(e) => zoomTo(Number(e.target.value))} />
        <span>{t('account.photo.larger')}</span>
      </label>
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
        <button type="button" className="btn primary lg" onClick={() => { haptic('ok'); onApply(cropPhoto(img, cropArea(pos))); }}>{t('account.photo.apply')}</button>
      </div>
    </>
  );
}

/** 사진 고르기 + 자르기 시트. onPick(dataUrl) 로 잘린 사진을, onError(글) 로 고르지 못한 까닭을 알려요. */
export function usePhotoPicker({ onPick, onError }) {
  const input = useRef(null);
  const [img, setImg] = useState(null);
  const open = () => input.current?.click();
  const node = (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden
        onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setImg(await loadPhoto(f)); } catch (err) { onError?.(err.message); } }} />
      <PhotoCropSheet img={img} onClose={() => setImg(null)} onApply={(src) => { setImg(null); onPick(src); }} />
    </>
  );
  return [open, node];
}

function PhotoCropSheet({ img, onApply, onClose }) {
  const { t } = useT();
  return (
    <Sheet open={!!img} onClose={onClose} title={t('account.photo.title')}>
      {img ? <CropBody key={img.src} img={img} onApply={onApply} onClose={onClose} /> : null}
    </Sheet>
  );
}
