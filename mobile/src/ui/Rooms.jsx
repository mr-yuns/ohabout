// 대화 목록의 한 줄(대화 탭·채널 AI 고르기): 아바타·이름·마지막 글 미리보기·시각·안 읽은 수와 나를 부른 수.
import React, { memo, useContext } from 'react';
import { systemLine } from '@core/systemText.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { stageLabelOf } from '@app/lib/stages.js';
import { Avatar, CountBadge, Icon, NewDot, haptic, useLongPress } from './parts.jsx';
import { shortWhen } from '@app/lib/format.js';
import { isGone, lockedText } from '@app/lib/locked.js';
import { cardLine, plainPreview } from '@core/notificationPreview.mjs';
import { messageText, LAST_PREVIEW_MAX } from '@core/l10n.mjs';
import { svcNameOf } from '@core/botName.mjs';
import { authorOf } from './replyHead.js';
import { byRecent, roomWhen } from './navLists.js';
import { useUnsent } from '@app/lib/unsentMarks.js';
import '@app/ui/unsentMark.css';
import { SwipeRow } from './SwipeRow.jsx';
import { Fence } from './Fence.jsx';
import { OnlineIds, SlimLine, useSlim } from './slimRow.jsx';
import './conversations.css';

function preview(r, t) {
  const last = r.last;
  if (!last || isGone(last)) return r.description || (r.dm ? t('mobile.rooms.startDm') : t('room.noMessages'));
  if (last.locked) return lockedText(last);
  if (last.kind === 'system') return systemLine(last, t, { name: last.authorName, stageLabel: (label) => stageLabelOf({ label }, t), channel: r.title }); // 안내 줄은 Mac·말풍선과 같은 글(channel: 채널 봇 글의 {channel})
  const who = svcNameOf(last) || last.authorName ? `${authorOf(last, null, t)}: ` : ''; // 봇 글은 대화의 글쓴이 줄과 같은 봇 이름(서비스 봇 이름, 서버가 실은 별칭, 없으면 "○○님의 봇")
  // 미리보기는 한 줄 글자로: 알림·Mac 대화 목록과 같은 정리(plainPreview)를 씁니다. 투표·사다리 블록은 "[투표 제안]"으로 바뀌고,
  // 줄바꿈이 합쳐져 줄 중간에 온 블록도 원문(JSON)이 남지 않습니다(2026-11 점검: 따로 만든 정리가 `-activity {"kind":…}` 를 남겼음).
  // 본문은 보는 사람 언어로(번역 칸·게임 줄, core/l10n.mjs messageText).
  const body = plainPreview(cardLine(last, messageText(last, t, LAST_PREVIEW_MAX))).replace(/\s+/g, ' ').trim();
  return `${r.dm ? '' : who}${body || t('room.attachment')}`;
}
const when = roomWhen;
export { byRecent };

// onOpen(방 번호, 그 안에서 열 자리(c.openRoom 의 두 번째 값, 없으면 방만))
// swipe: 밀기 칸과 동작(RowActions.jsx useRoomActions().swipeFor(r)). 있으면 줄을 옆으로 밀 수 있고, 화면 읽기에는 [동작 더 보기] 단추가 붙어요.
// 접속이 바뀌면 점이 바뀐 줄만 다시 그려요(memo)
export function RoomRow(props) {
  const online = !!useContext(OnlineIds)?.has(props.r.dm?.userId);
  return <Fence where="room-row" id={props.r.id}><RowBody {...props} online={online} /></Fence>;
}
const RowBody = memo(function RowBody({ r, online = false, onOpen, onLong = null, enter = null, swipe = null }) {
  const { t } = useT();
  const slim = useSlim();
  const unread = r.unread || 0;
  const unsent = useUnsent(r.id); // 보내지 못한 글이 있으면 미리보기 자리에 빨간 느낌표와 그 글(새 글 표시는 오른쪽에 그대로)
  const unsentText = plainPreview(unsent.text).replace(/\s+/g, ' ').trim();
  // 보내지 못한 것이 답글뿐이면 채널에는 그 글이 없어, 그 스레드까지 열어요
  const open = () => { haptic('tap'); onOpen(r.id, unsent.thread ? { threadId: unsent.thread } : undefined); };
  const press = useLongPress(() => onLong?.(r), { onTap: open }); // onLong 이 있으면 길게 눌러 줄 메뉴(RowActions.jsx)
  const label = [
    r.dm ? t('mobile.rooms.dmLabel', { title: r.title }) : t('mobile.rooms.channelLabel', { title: r.title }),
    online ? t('room.presence.online') : '',
    r.mentions ? t('mobile.rooms.mentions', { n: r.mentions }) : '',
    unread ? t('mobile.rooms.unread', { n: unread }) : '',
    r.muted ? t('settings.mute.off') : '',
    unsent.n ? t(unsent.inThread ? 'mobile.rooms.unsentReplies' : 'mobile.rooms.unsent', { n: unsent.n }) : '',
    unsent.n ? unsentText : preview(r, t),
    shortWhen(when(r)),
    swipe ? t('mobile.rows.hint') : '',
  ].filter(Boolean).join(', ');
  const Row = swipe ? SwipeRow : 'li';
  const rowProps = swipe ? { id: `room:${r.id}`, lead: swipe.lead, trail: swipe.trail, onAct: swipe.onAct, onMenu: swipe.onMenu, menuLabel: swipe.menuLabel } : {};
  if (slim) return (
    <Row className={enter?.className} style={enter?.style} {...rowProps}>
      <SlimLine strong={!!unread} name={r.title} aria-label={label} {...(onLong ? press : { onClick: open })}
        mark={r.dm ? <><Avatar id={r.dm.userId} name={r.title} tone={r.dm.tone} photoV={r.dm.photoV} size="lg" />{online ? <span className="presence" /> : null}</> : <Icon.Hash size={20} />} plain={!r.dm}
        flags={r.muted ? <Icon.BellOff size={14} className="room-flag" /> : null}
        when={shortWhen(when(r))} note={unsent.n > 0 ? { kind: 'failed', text: t(unsent.thread ? 'mobile.rooms.replyFailed' : 'mobile.rooms.failed').replace(/:$/, '') } : null} sub={unsent.n > 0 ? unsentText : preview(r, t)}
        tail={r.mentions > 0 ? <CountBadge n={r.mentions} max={9} className="at" /> : r.dm && unread > 0 ? <CountBadge n={unread} max={99} className={r.muted ? 'quiet' : 'at'} /> : unread > 0 ? <NewDot className={r.muted ? 'quiet' : ''} /> : null} />
    </Row>
  );
  return (
    <Row className={enter?.className} style={enter?.style} {...rowProps}>
      <button type="button" className={`room-row${unread ? ' unread' : ''}`} {...(onLong ? press : { onClick: open })} aria-label={label}>
        {r.dm
          ? <Avatar id={r.dm.userId} name={r.title} tone={r.dm.tone} photoV={r.dm.photoV} size="lg" />
          : <Avatar id={r.id} name={r.title} channel size="lg" />}
        <span className="room-main" aria-hidden="true">
          <span className="room-line">
            <span className="room-name">{r.title}</span>
            {r.favorite ? <Icon.Star size={13} filled className="room-flag star" /> : null}
            {r.muted ? <Icon.BellOff size={13} className="room-flag" /> : null}
            <span className="room-when">{shortWhen(when(r))}</span>
          </span>
          <span className="room-line">
            {unsent.n > 0
              ? <span className="room-preview unsent"><i className="unsent-mark">!</i><span><b>{t(unsent.inThread ? 'mobile.rooms.replyFailed' : 'mobile.rooms.failed')}</b> {unsentText}</span></span>
              : <span className="room-preview">{preview(r, t)}</span>}
            {/* 배지 하나만(글라스 시안): 나를 부른 글이 있으면 빨간 숫자(@ 수), 아니면 새 글은 회색 점. 수는 줄 읽기 이름(aria-label)에 그대로 있어요 */}
            {r.mentions > 0 ? <CountBadge n={r.mentions} max={9} className="at" /> : unread > 0 ? <NewDot className={r.muted ? 'quiet' : ''} /> : null}
          </span>
        </span>
      </button>
    </Row>
  );
});
