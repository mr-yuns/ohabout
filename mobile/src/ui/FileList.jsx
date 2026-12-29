// 글의 첨부 줄. 사진·동영상이 둘 이상이면 한 묶음으로(D-13 확정 시안의 '채널·DM: 바로 보내기'), 하나이거나 파일이면 지금처럼 하나씩.
// 묶는 규칙과 배치는 Mac 과 한곳에 있어요(@app/lib/shots.js, @app/ui/shots.css). 보내는 중 줄과 진짜 글이 같은 칸이라(번호가 아니라 차례로 이어 줌) 바뀔 때 깜빡이지 않아요.
import React, { useEffect } from 'react';
import { fileSize } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { groupShots, videoTime } from '@app/lib/shots.js';
import '@app/ui/shots.css';
import { imageAttachment } from './imagePreview.js';
import { Icon, haptic } from './parts.jsx';
import { readLook, useLook, videoAttachment } from './videoLook.js';
import './fileList.css';

export const isVisual = (f) => imageAttachment(f) || videoAttachment(f);

/** card(f, tile): 첨부 하나를 그리는 것(Message.jsx FileCard). tile 이면 묶음의 한 칸 */
export default function FileList({ files, card }) {
  const { shots, rest, name } = groupShots(files, isVisual);
  return (
    <ul className="files">
      {shots ? <li key="shots"><div className={name}>{shots.map((f, i) => <div key={i}>{card(f, true)}</div>)}</div></li> : null}
      {rest.map((f, i) => <li key={i}>{card(f, false)}</li>)}
    </ul>
  );
}

/** 대화 속 동영상 칸: 첫 장면(기기에 있거나 글에 담겨 왔으면, saved) · 재생 표시 · 길이(모르면 크기). 누르면 보기 화면에서 틀어요. */
export function VideoCard({ f, saved = null, tile = false, pending = false, shot, onOpen }) {
  const { t } = useT();
  const look = useLook(f.id, saved);
  const size = f.size != null ? fileSize(f.size) : '';
  return (
    <button type="button" className={`video-card${tile ? ' tile' : ''}`} disabled={pending} onClick={() => { haptic('tap'); onOpen(); }} aria-label={t('mobile.message.videoAria', { name: f.name, size })} data-shot={shot}>
      {look ? <img src={look.url} alt="" draggable={false} /> : null}
      <span className="video-play" aria-hidden="true"><Icon.Play size={18} /></span>
      <em aria-hidden="true">{look?.seconds ? videoTime(look.seconds) : size}</em>
    </button>
  );
}

/** 입력칸에 붙여 둔 동영상 타일의 얼굴: 첫 장면과 길이. 읽지 못했으면 파일 타일 그대로(children) */
export function VideoFace({ id, blob, children }) {
  useEffect(() => { void readLook(id, blob); }, [id, blob]);
  const look = useLook(id);
  if (!look) return children;
  return <><img className="up-preview cover" src={look.url} alt="" draggable={false} />{look.seconds ? <em className="up-time" aria-hidden="true">{videoTime(look.seconds)}</em> : null}</>;
}
