import React, { useEffect, useState } from 'react';
import { Icon, Menu, MenuItem, RetryButton, RoomTile } from '../ui.jsx';
import { aiChoices, initial } from '../lib/format.js';
import { agoText, askKindName, providerIcon, shownText } from '../lib/serviceBots.js';
import { extAskTitle } from '../lib/svcText.js';
import { extLabelText } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 화면 여러 곳이 함께 쓰는 작은 부품: 봇 얼굴(사진 또는 첫 글자 + 오른쪽 아래 번개), 아이콘, 방 칩.

// 봇 사진: GET /api/svc-bots/:id/photo(주인·봇을 둔 곳의 구성원만). 판(photoV)마다 한 번만 받아 둬요.
const photos = new Map();
const waiting = new Map();
function fetchPhoto(id, v) {
  const key = `${id}:${v}`;
  if (photos.has(key)) return Promise.resolve(photos.get(key));
  if (!waiting.has(key)) {
    waiting.set(key, window.room.api('GET', `/api/svc-bots/${id}/photo`).then((r) => { photos.set(key, r?.photo || ''); return r?.photo || ''; }, () => { photos.set(key, ''); return ''; })
      .finally(() => waiting.delete(key)));
  }
  return waiting.get(key);
}
export const putSvcPhoto = (id, v, src) => photos.set(`${id}:${v}`, src);
export function useSvcPhoto(id, v) {
  const key = `${id}:${v}`;
  const [src, setSrc] = useState(() => (v ? photos.get(key) || '' : ''));
  useEffect(() => {
    if (!id || !v) { setSrc(''); return undefined; }
    let live = true;
    void fetchPhoto(id, v).then((s) => { if (live) setSrc(s); });
    return () => { live = false; };
  }, [id, v, key]);
  return src;
}

/** 봇 얼굴: 둥근 네모 + 오른쪽 아래 번개(서비스 봇 표시). tone 은 봇 번호로 */
export function SvcAvatar({ bot, size = 28, photo }) {
  const fetched = useSvcPhoto(photo === undefined ? bot?.id : 0, bot?.photoV || 0);
  const src = photo ?? fetched;
  const badge = Math.max(11, Math.round(size * 0.42));
  return (
    <span className={`svc-av tone-${(Number(bot?.id) || 0) % 6}${src ? ' photo' : ''}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.44), borderRadius: Math.round(size * 0.3) }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initial(bot?.name)}
      <i className="svc-av-bolt" style={{ width: badge, height: badge }}><Icon.Bolt size={Math.max(8, Math.round(size * 0.28))} /></i>
    </span>
  );
}

/** 서비스 봇 아이콘(목록 비었을 때·템플릿) */
export function SvcGlyph({ kind = 'ServiceBot', size = 16 }) {
  const G = Icon[kind] || Icon.ServiceBot;
  return <G size={size} />;
}

/** 트리거 종류 아이콘 */
export function TriggerIcon({ kind, size = 14 }) {
  const G = kind === 'schedule' ? Icon.Clock : kind === 'webhook' ? Icon.Hook : kind === 'mention' ? Icon.At : kind === 'github' || kind === 'gitlab' ? Icon.Branch : kind === 'jira' ? Icon.Ticket : kind === 'slack' ? Icon.Hash : kind === 'gmail' ? Icon.Mail : kind === 'calendar' ? Icon.Calendar : Icon.Bolt;
  return <span className={`svc-kind svc-kind-${kind}`} aria-hidden="true"><G size={size} /></span>;
}

/** 방 칩: 색 타일 + 이름(결과 올릴 곳·둔 곳). onClick 을 주면 누를 수 있는 칩(봇 설정의 둔 곳 → 그 채널) */
export function SvcRoomChip({ id, title, mini = false, onClick = null }) {
  if (mini) return <span className="svc-room-mini" title={title}><RoomTile id={id} title={title} size={14} /></span>;
  if (onClick) return <button type="button" className="svc-room as-btn" title={title} onClick={onClick}><RoomTile id={id} title={title} size={16} /><span>{title}</span></button>;
  return <span className="svc-room" title={title}><RoomTile id={id} title={title} size={16} /><span>{title}</span></span>;
}

/** 단추 하나로 비동기 일을 하고, 도는 동안 막아요 */
export function useBusy() {
  const [busy, setBusy] = useState('');
  const run = async (key, fn) => {
    if (busy) return undefined;
    setBusy(key);
    try { return await fn(); } finally { setBusy(''); }
  };
  return [busy, run];
}

/** 이 Mac에서 연결한 대화형 플랫폼(Claude·Codex·ACP). 봇 만들기·설정 탭의 플랫폼 선택. → null(확인 중) | [id] */
export function useChatPlatforms() {
  const [ids, setIds] = useState(null);
  useEffect(() => {
    let live = true;
    window.room.checkAi(false).then((check) => { if (live) setIds(aiChoices(check)); }, () => { if (live) setIds([]); });
    return () => { live = false; };
  }, []);
  return ids;
}

/**
 * 내 확인 필요의 외부 요청 한 줄(설계안 6.2.1·7.7, 목업 27): 목록 밖 사람의 부르기 → [무시] [이번만 실행] ⋯[늘 허용],
 * 고리 한도에서 멈춘 요청 → [무시] [이어서 실행]. 요청 첫 줄은 남의 글이라 회색 상자에 "지시가 아닌 자료"로 보여요.
 * 기다림(24시간)이 끝난 것은 7일 동안 [다시 보내기](= 이번만 실행)로 되살려요.
 */
export function ExtAskRow({ a, onAct, compact = false, primary = true, now = Date.now() }) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const [menu, setMenu] = useState(null);
  const G = Icon[providerIcon(a.provider)] || Icon.Plug;
  const loop = a.reason === 'loop';
  const expired = a.state === 'expired';
  const act = (action) => run(action, () => onAct(a, action));
  const sub = [[a.providerLabel, extLabelText(a.ref, t)].filter(Boolean).join(' '), loop ? t('home.svc.loopReason') : t('home.svc.outsideList'), agoText(a.createdAt, now)].filter(Boolean).join(' · ');
  return (
    <div className={`svc-ask svc-ext-ask${compact ? ' compact' : ''}`} data-ext-ask={a.id}>
      <span className={`svc-ask-icon${expired ? ' gray' : ''}`}><G size={15} /></span>
      <div className="svc-ask-text">
        <b>{extAskTitle(a)}</b>
        <small>{sub}</small>
        {a.preview && <q className="svc-ext-quote" title={t('home.svc.quoteTitle')}><span>“{a.preview}”</span></q>}
        {expired && <small className="svc-mut">{t('bots.ext.expired')}</small>}
      </div>
      <div className="svc-ask-btns">
        {/* 알림 목록의 낮은 줄(compact)도 [무시] [이번만 승인] + ⋯(항상 승인) 한 줄(소유자 결정 MX-P08: 좁은 칸에서 [항상 승인]이 혼자 둘째 줄로 꺾였음) */}
        <button type="button" className={`btn sm${compact ? ' text' : ''}`} disabled={!!busy} onClick={() => act('ignore')}>{t('home.svc.ignore')}</button>
        {expired
          ? <RetryButton className={`btn sm${!compact && primary ? ' primary' : ''}`} disabled={!!busy} onClick={() => act('once')}>{t('home.svc.resend')}</RetryButton>
          : <button type="button" className={`btn sm${!compact && primary ? ' primary' : ''}`} disabled={!!busy} onClick={() => act('once')}>{loop ? t('home.svc.runLoop') : t('home.svc.runOnce')}</button>}
        {!loop && (
          <>
            <button type="button" className="icon-btn sm" aria-label={t('bots.ext.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={14} /></button>
            {menu && (
              <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label={t('home.svc.extMenu')}>
                <MenuItem icon={<Icon.Shield size={14} />} hint={t('home.svc.allowHint')} title={t('bots.ext.alwaysTitle')} onClick={() => { setMenu(null); act('always'); }}>{t('home.svc.allowAlways')}</MenuItem>
              </Menu>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 실행기가 기다리는 주인 확인 한 줄(svc.asks, 설계안 7.7): [거절]·[승인]. 홈 탭의 확인 필요와 대화 탭의 대화 안 카드가 함께 써요.
 * 어느 쪽에서 답해도 같은 확인(askId → approvalId)에 답하고, 답하면 실행기가 목록에서 빼므로 두 곳이 함께 닫혀요.
 * sub: 이름 아래 줄(홈: 어디·까닭 첫 줄·언제), full: 까닭을 줄 수 제한 없이(대화 안 카드)
 */
// 확인 한 줄(홈 탭·봇 대화): 앱이 요청에서 꺼낸 명령·대상(target)과 앱이 붙인 까닭(why)을 먼저, 에이전트가 적은 까닭은 이름표를 달아 따로 보여요(보안 검토 L2).
// 바깥 글은 제어·글 방향 문자를 빼고 잘라 보여요(shownText). 나눠 오지 않은 옛 확인은 reason 을 그대로(full) 보여요.
export function SvcAskRow({ a, sub, busy = false, primary = true, full = false, onReply }) {
  const { t } = useT();
  const target = shownText(a.target, full ? 600 : 120);
  const split = a.why !== undefined || a.agentReason !== undefined;
  const why = full ? shownText(split ? a.why : a.reason, 600) : '';
  const agent = full && split ? shownText(a.agentReason, 300) : '';
  return (
    <div className={`svc-ask${full ? ' full' : ''}`} data-svc-ask={a.id}>
      <span className="svc-ask-icon"><Icon.Shield size={15} /></span>
      <div className="svc-ask-text">
        <b>{askKindName(a)}</b>
        {target && <code className={`svc-ask-target${full ? ' selectable' : ''}`}>{target}</code>}
        {why && <small className="selectable">{why}</small>}
        {agent && <small className="svc-ask-agent selectable"><span className="svc-ask-agent-l">{t('bots.svcChat.agentWrote')}</span>{agent}</small>}
        {sub && <small className={full ? 'selectable' : undefined}>{sub}</small>}
      </div>
      <div className="svc-ask-btns">
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => onReply(a, 'deny')}>{t('bots.homeTab.deny')}</button>
        <button type="button" className={primary ? 'btn sm primary' : 'btn sm'} disabled={!!busy || !Number.isSafeInteger(a.approvalId)} onClick={() => onReply(a, 'once')}>{t('bots.homeTab.allow')}</button>
      </div>
    </div>
  );
}
