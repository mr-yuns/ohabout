// 붙인 사진 타일의 그림: 화면 밖에서 줄인 것을 그려요(bridge/thumbWork.js). 줄이지 못하면 원본을 그대로 그려요.
import { useEffect, useRef, useState } from 'react';
import { thumbOf } from '../bridge/thumbWork.js';

export function TileThumb({ blob }) {
  const canvas = useRef(null);
  const [url, setUrl] = useState('');
  useEffect(() => {
    let gone = false;
    let made = '';
    void thumbOf(blob, () => !gone).then((bitmap) => {
      const c = canvas.current;
      if (gone || !bitmap || !c) {
        bitmap?.close();
        if (!gone) setUrl(made = URL.createObjectURL(blob));
        return;
      }
      c.width = bitmap.width;
      c.height = bitmap.height;
      c.getContext('2d').drawImage(bitmap, 0, 0);
      bitmap.close();
      c.dataset.on = '';
    });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [blob]);
  return url ? <img className="up-preview" src={url} alt="" draggable={false} /> : <canvas ref={canvas} className="up-preview" aria-hidden="true" />;
}
