// 채널·다이렉트 메시지의 서비스 봇 글(설계안 2.3 가·7.6, Mac Message.jsx 와 같은 규칙).
// 채널에 올라온 봇 글: 봇 얼굴·이름 줄, 진행 카드(상태만 보여 줌). 봇 목록과 봇 화면은 SvcBots.jsx.
import React, { useEffect, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { canStopRun, cardFailLine, cardOf, cardRun, chipOf, postedCard, stopRun } from '@app/lib/serviceBots.js';
import { clock, initial, whenText } from '@app/lib/format.js';
import { span } from '@app/lib/aiTasks.js';
import { useSecond } from '@app/lib/useSecond.js';
import { usePlacedRun } from './placedBots.js';
import { Busy, Icon, Spinner, errorText, haptic, useRoom } from './parts.jsx';
import './svcMessage.css';

// 봇 사진(GET /api/svc-bots/:id/photo): 판(photoV)마다 한 번만 받아 둬요. 로그인마다 따로
const PHOTO = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const photos = new Map();
export const forgetSvcPhotos = () => photos.clear(); // 로그아웃하면 비워요(늦게 온 답도 다시 담지 않아요)
function useSvcPhoto(id, v) {
  const room = useRoom();
  const key = `${room?.epoch ?? 0}:${id}:${v}`;
  const [src, setSrc] = useState(() => (v && typeof photos.get(key) === 'string' ? photos.get(key) : ''));
  useEffect(() => {
    if (!id || !v || !room?.api) { setSrc(''); return undefined; }
    let alive = true;
    if (!photos.has(key)) photos.set(key, room.api('GET', `/api/svc-bots/${id}/photo`).then((r) => { const s = PHOTO.test(r?.photo || '') ? r.photo : ''; if (photos.has(key)) photos.set(key, s); return s; }, () => { photos.delete(key); return ''; }));
    Promise.resolve(photos.get(key)).then((s) => { if (alive) setSrc(s); });
    return () => { alive = false; };
  }, [room, id, v, key]);
  return src;
}

/** 봇 얼굴: 둥근 네모 + 사진이나 첫 글자 + 오른쪽 아래 번개(Mac SvcAvatar 와 같은 모양). bolt: 봇만 있는 목록에서는 번개를 빼요 */
export function SvcFace({ bot, size = 40, bolt = true }) {
  const { t } = useT();
  const tone = (Number(bot?.id) || 0) % 6;
  const src = useSvcPhoto(bot?.id, bot?.photoV || 0);
  return (
    <span className={`svc-face t${tone}`} style={{ '--sz': `${size}px` }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initial(bot?.name || bot?.botName || t('mobile.svc.botFallback'))}
      {bolt ? <i className="svc-face-bolt"><Icon.Bolt size={Math.max(9, Math.round(size * 0.28))} /></i> : null}
    </span>
  );
}

/** 서비스 봇 글의 이름 줄(Mac 과 같은 순서): 봇 이름 · "서비스 봇" · ○○님 · △△님의 요청 · 시각 */
export function SvcHead({ m, people }) {
  const { t } = useT();
  const took = m.meta.svcBot.run && !m.deleted && !m.locked ? cardOf(m.body, null, m.l10n).took : '';
  const asked = Number.isSafeInteger(m.meta?.svcAskedBy) && m.meta.svcAskedBy !== m.authorId ? people?.get(m.meta.svcAskedBy)?.name || '' : null;
  return (
    <div className="msg-head svc-head">
      <span className="msg-author">{m.meta.svcBot.name || t('chat.msg.svcBot')}</span>
      <span className="msg-role svc-tag">{t('chat.msg.svcBot')}</span>
      <span className="msg-role">{t('mobile.svc.ownerSuffix', { name: m.authorName })}</span>
      {asked !== null ? <span className="msg-role msg-request">{t('mobile.svc.requestBy', { name: asked.trim() || t('mobile.svc.otherMember') })}</span> : null}
      <time className="msg-time">{clock(m.createdAt)}{took ? ` · ${took}` : ''}</time>
    </div>
  );
}

/** 그대로 올린 바깥 소식: "제목 #77 ↗"(누르면 열림) + 둘째 줄(Mac Message.jsx PostedCard 와 같은 모양) */
function PostedCard({ c, names, me, includeAll }) {
  const name = <>{c.title}{c.ref ? <span className="svc-posted-ref"> {c.ref}</span> : null}</>;
  return (
    <div className="svc-posted">
      {c.url ? <a href={c.url} target="_blank" rel="noreferrer">{name}<Icon.Out size={13} /></a> : <b>{name}</b>}
      {c.sub ? <p>{c.sub}</p> : null}
      {c.text ? <Markdown text={c.text} names={names} me={me?.name} includeAll={includeAll} /> : null}
    </div>
  );
}

// 도는 서비스 봇 멈추기(진행 카드 머리 줄 끝, Mac Message.jsx StopRun 과 같음). 서버를 거쳐 도는 Mac 이 멈춰요
function StopRun({ m, room, onError }) {
  const { t } = useT();
  const [sent, setSent] = useState(false); // 카드가 "멈췄어요"로 바뀔 때까지 그대로
  return (
    <Busy className="btn sm text svc-card-stop" pending={sent} busyLabel={t('chat.room.stopping')} onError={onError} onClick={async () => { await stopRun(room.api.bind(room), m.meta.svcBot.run); setSent(true); }}>
      {t('bots.core.chainStop')}
    </Busy>
  );
}

/** 도는 일이 걸린 시간(Mac 카드 RunFor 와 같은 말, 1초 시계 하나를 함께 써요) */
function RunFor({ at }) {
  const { t } = useT();
  const ms = useSecond(true) - Date.parse(at);
  return ms >= 1000 ? <span className="svc-card-aside">{t('bots.homeTab.took', { took: span(ms) })}</span> : null;
}

/**
 * 서비스 봇 진행 카드(설계안 7.6): 실행 Mac 이 쓰고 고쳐 가는 글을 상태로 읽어 보여 줘요.
 * 확인 기다림은 상태 한 줄과, 주인이면 답할 곳(봇 화면)으로 가는 단추(Mac 카드와 같음). 허용·거절은 봇 화면과 승인 화면에서.
 * 도는 동안은 걸린 시간, Mac 을 기다리면 언제까지 기다리는지(채널 봇 답·소식의 실행, Mac 카드와 같음)
 */
export function SvcRunCard({ m, room, names, me, includeAll, toast, onSvcBot = null }) {
  const { t } = useT();
  const live = usePlacedRun(room, m.meta?.svcBot?.run);
  const run = cardRun(m, live);
  const card = cardOf(m.body, run, m.l10n);
  const state = card.state === 'plain' ? 'done' : card.state;
  const posted = state === 'done' ? postedCard(m.l10n) : null;
  const stop = room && canStopRun(m, state, { meId: me?.id, features: me?.features }) ? <StopRun m={m} room={room} onError={(e) => toast?.(errorText(e), 'bad')} /> : null;
  return (
    <div className={`svc-card ${state}`}>
      {state === 'running' ? (
        <>
          <p className="svc-card-h acc"><Spinner small accent /><b>{card.step || t('home.board.working')}</b>{run?.startedAt ? <RunFor at={run.startedAt} /> : null}{stop}</p>
          {card.steps.length ? <ul className="svc-steps">{card.steps.map((st, i) => <li key={i}><Icon.Check size={12} />{st}</li>)}</ul> : null}
        </>
      ) : null}
      {state === 'needs_owner' ? (
        <>
          <p className="svc-card-h warn"><Icon.Shield size={15} /><b>{t('chat.msg.waitingOwnerOk')}</b>{stop}</p>
          {card.step ? <p className="svc-card-p">{card.step}</p> : null}
          {onSvcBot && m.authorId === me?.id ? <button type="button" className="btn sm svc-card-go" onClick={() => { haptic('tap'); onSvcBot(m.meta.svcBot); }}>{t('chat.msg.goCheck')}<Icon.Right size={11} /></button> : null}
        </>
      ) : null}
      {state === 'waiting' || state === 'requeued' ? <p className="svc-card-h"><Icon.Clock size={15} /><span>{run?.expiresAt ? t('chat.msg.macOffUntil', { until: whenText(run.expiresAt) }) : t('chat.msg.macOff')}</span>{stop}</p> : null}
      {state === 'cancelled' ? <p className="svc-card-h"><Icon.Pause size={15} /><span>{t('chat.msg.runStopped')}</span></p> : null}
      {state === 'failed' ? <p className="svc-card-h bad"><Icon.Close size={15} /><span>{cardFailLine(card)}</span></p> : null}
      {state === 'done' ? (
        <>
          {posted ? <PostedCard c={posted} names={names} me={me} includeAll={includeAll} /> : card.text ? <Markdown text={card.text} names={names} me={me?.name} includeAll={includeAll} /> : null}
          {card.chips.length ? (
            <div className="svc-chips">
              {card.chips.map((c, i) => { const x = chipOf(c); return x.url ? <a key={i} className="svc-chip acc" href={x.url} target="_blank" rel="noreferrer"><Icon.Branch size={11} />{x.label}</a> : <span key={i} className="svc-chip">{x.label}</span>; })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
