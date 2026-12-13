import React, { useCallback, useEffect, useRef, useState } from 'react';
import AiLoginButton from './AiLogin.jsx';
import { HelpTip, Icon, Menu, MenuItem, Toggle } from '../ui.jsx';
import { aiLabelOf, aiCheckLabel, aiChoices } from '../lib/format.js';
import { sentenceLines } from '../lib/lines.js';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { withJosa } from '../../core/botName.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { botFollowState } from '../lib/roomAi.js';
import { botPickPatch } from '../lib/agentSettings.js';
import { AiMeter } from './AiChat.jsx';
import { botOthersOf } from '../../core/settings.mjs';

// 내 봇 선택 창: 채널 머리글의 내 봇 칩을 누르면 뜨는 창에서 이 대화 봇의 플랫폼(기본 따르기·고정·사용 안 함)과 모델·추론 강도만 바로 바꿉니다(저장 단추 없음).
// 봇은 채팅방 안의 일만 해요. 내 역할은 채널 정보의 구성원 구역(InfoPanel.jsx), 작업 폴더·추가 폴더·받은 질문 자동 조사·올리기 전 확인은
// 작업 공간 패널(머리줄 폴더 칩과 ⋯ 메뉴, WorkspacePanel.jsx)에서 바꿔요. 플랫폼 저장은 onMine(lib/roomAi.js 의 saveMine)이고, 역할은 지금 값 그대로 실어 보내요.

// 보관된 방에서 AI·역할 칸을 막은 까닭(한 줄)
export const archivedNote = () => t('ai.setup.archived');

// 작업 폴더 고르기(useFolderPick)·폴더 경로 한 줄(FolderPath)은 FolderPick.jsx 에 있어요. 예전 자리에서 가져오던 곳을 위해 여기서도 내보내요.
export { FolderPath, useFolderPick } from './FolderPick.jsx';

// 구획 제목: 글자 + 도움말(? 말풍선)
export const Head = ({ label, help, children }) => (
  <div className="mode-head"><span className="menu-label">{label}</span>{children}{help && <HelpTip label={label} text={help} />}</div>
);

/**
 * AI 고르기 줄(Claude·Codex·연결한 ACP 에이전트): 지금 쓰는 것은 "지금", 아니면 쓸 수 있는지(설치·로그인 안내)를 보입니다. 채널의 내 AI 선택 창과 홈의 세션이 함께 씁니다.
 * busyReason: 지금 바꿀 수 없는 까닭(일하는 중·승인 대기·대기 중인 요청) · blocked: 아예 바꿀 수 없는 까닭(보관된 채널 등)
 * children: 두 줄 뒤에 붙일 줄(채널의 "안 씀")
 */
// following: 이 대화의 봇이 기본 플랫폼을 따르는 중이면 true(위의 "기본 따르기" 줄에 표시하고, 지금 플랫폼 줄은 '지금'만 보이며 다시 누르면 그 플랫폼에 고정)
export function AiRows({ ai, check, checking = false, saving = false, busyReason = '', blocked = '', following = false, onPick, onRecheck, onLoginError, children = null }) {
  const { t } = useT();
  // 이 Mac 에서 연결한 대화용 에이전트 모두(Claude·Codex·ACP, 설정 › 에이전트 연결과 같은 아이콘·상태). 지금 쓰는 것은 연결을 끊었어도 보입니다.
  const ids = aiChoices(check);
  if (ai && ai !== 'none' && !ids.includes(ai)) ids.push(ai);
  const rows = ids.map((k) => ({ k, s: aiCheckLabel(check && (check[k] || { available: false }), aiLabelOf(k)) }));
  return (
    <>
      {rows.map(({ k, s }) => (
        // 앞머리는 플랫폼 아이콘(설정 › 에이전트 연결과 같은 것). 상태는 오른쪽 작은 글자(hint)로 알려요.
        <MenuItem key={k} icon={<AgentIcon icon={agentIconOf(k)} label={aiLabelOf(k)} size={15} />} checked={!following && k === ai} hint={k === ai ? (s.tone === 'ok' ? t('ai.setup.now') : t('ai.setup.nowWith', { text: s.text })) : s.text}
          disabled={saving || !!blocked || (k !== ai && (!!busyReason || !s.ok || !!s.pending))} onClick={() => onPick(k)}>{aiLabelOf(k)}</MenuItem>
      ))}
      {children}
      {blocked && <div className="menu-label ai-switch-note">{blocked}</div>}
      {!blocked && busyReason && <div className="menu-label ai-switch-note">{sentenceLines(busyReason)}</div>}
      {/* 쓸 수 없는 까닭은 줄 오른쪽(연결할 수 없어요 등)에만 짧게 두고, 자세한 확인은 설정에서 합니다. 다시 확인은 제목 줄의 새로고침으로.
          로그인만 하면 되는 에이전트는(어느 플랫폼이든) 그 자리에서 로그인할 수 있게 단추를 둡니다. */}
      {!blocked && !busyReason && rows.some(({ s }) => s.login) && (
        <div className="ai-setup-row">
          {rows.filter(({ s }) => s.login).map(({ k }) => <AiLoginButton key={k} ai={k} label={t('ai.setup.signIn', { name: aiLabelOf(k) })} onChecked={onRecheck} onError={onLoginError} />)}
        </div>
      )}
    </>
  );
}

// 모델 고르기 메뉴(AiMeter)나 확인 창이 이 창 위에 떠 있는지: 그 메뉴·창은 body 아래 따로 그려져 이 창 바깥이라, 떠 있는 동안 바깥 누르기로 이 창을 닫지 않아요.
const layered = () => typeof document !== 'undefined' && (document.querySelectorAll('.menu').length > 1 || !!document.querySelector('.overlay.confirm'));

/**
 * @param {object} p
 * @param {Element} p.anchor 연 단추 @param {object} p.snap 방 내용
 * @param {string} p.busyReason 봇 플랫폼을 바꿀 수 없는 까닭(없으면 '') @param {(mine: { role: string, ai: string, pinned?: boolean }) => Promise<void>} p.onMine
 * @param {(text: string, roomId?: number|null, tone?: string) => void} p.onToast
 */
// prefs·features·onFollow: 봇 기본 플랫폼(설정 › 봇)을 따르는 "기본 따르기" 줄. 서버가 내 구성원 줄에 고정 여부(aiPinned)를 주고 features.botPlatform 이 켜진 때만 보여요(채널 정보의 봇 플랫폼 줄과 같은 규칙).
// 부르기 구획(채널 봇을 누가·어떻게 부르는지): 예전에는 채널 정보 구성원 구역에 있던 줄이에요. 채널의 봇은 이 창 한곳에서 다 정해요(2026-12-13 소유자).
// - 다른 사람이 내 봇 부르기: 기본값 따르기·켜기·끄기(서버 PUT /api/rooms/:id/me/bot-others, 내 구성원 줄의 botOthers, 옛 서버면 줄 없음)
// - 봇끼리 서로 부르기: 대화마다(PATCH /api/rooms/:id botChain), 다이렉트 메시지에는 없음
function BotCallRows({ room, mine, prefs, features, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [sub, setSub] = useState(null);
  const showOthers = features?.personalBot === true && !!mine && 'botOthers' in mine;
  const showChain = !room.dm && features?.botChain === true && 'botChain' in room;
  if (!showOthers && !showChain) return null;
  const others = mine?.botOthers === 'members' || mine?.botOthers === 'off' ? mine.botOthers : '';
  const fallback = botOthersOf(null, prefs?.bot, prefs?.gameReferee) === 'off' ? t('room.info.off') : t('room.info.on');
  const othersNow = others === 'members' ? t('room.info.on') : others === 'off' ? t('room.info.off') : t('room.info.followDefault', { fallback });
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { onToast?.(e.message || t('room.info.failedChange'), null, 'error'); } finally { setBusy(''); }
  };
  const setOthers = (next) => { setSub(null); if (next !== others) run('others', () => window.room.api('PUT', `/api/rooms/${room.id}/me/bot-others`, { value: next || null })); };
  const chainOn = room.botChain !== false;
  const setChain = (v) => run('chain', () => window.room.api('PATCH', `/api/rooms/${room.id}`, { botChain: v }));
  const archived = !!room.archived;
  return (
    <>
      <hr />
      <Head label={t('ai.setup.calling')} />
      <div className="ai-meter-rows">
        {showOthers && (
          <button type="button" role="menuitem" className="menu-item ai-meter-row" aria-haspopup="menu" disabled={archived || busy === 'others'}
            aria-label={`${t('settings.bot.cOthers')}: ${othersNow}`} title={t('mobile.me.othersHelp')} onClick={(e) => setSub(e.currentTarget)}>
            <span className="mi-icon"><Icon.PersonAdd size={15} /></span><span className="mi-label">{t('settings.bot.cOthers')}</span><span className="mi-hint ai-meter-value">{othersNow}</span><Icon.Right size={12} className="ai-meter-more" />
          </button>
        )}
        {showChain && (
          <div className="menu-item ai-call-toggle" role="presentation" title={t('bots.core.chainHelp')}>
            <span className="mi-icon"><Icon.Swap size={15} /></span><span className="mi-label">{t('settings.bot.chain')}</span>
            <Toggle checked={chainOn} disabled={archived || busy === 'chain'} onChange={setChain} label={t('settings.bot.chain')} />
          </div>
        )}
      </div>
      {sub && (
        <Menu anchor={sub} align="right" onClose={() => setSub(null)} width={260} label={t('settings.bot.cOthers')}>
          <div className="mode-head"><span className="menu-label">{t('settings.bot.cOthers')}</span><HelpTip label={t('settings.bot.cOthers')} text={t('mobile.me.othersHelp')} /></div>
          <MenuItem checked={others === ''} onClick={() => setOthers('')}>{t('room.info.followDefault', { fallback })}</MenuItem>
          <MenuItem checked={others === 'members'} onClick={() => setOthers('members')}>{t('room.info.turnOn')}</MenuItem>
          <MenuItem checked={others === 'off'} onClick={() => setOthers('off')}>{t('room.info.turnOff')}</MenuItem>
        </Menu>
      )}
    </>
  );
}

// onAskBot: 입력칸 앞에 "@내 봇"을 넣는 [내 봇 부르기](Room.jsx botAsk). 봇이 쉬는 중이거나 글을 쓸 수 없는 대화면 없어요.
export default function AiSetupMenu({ anchor, snap, prefs = null, features = null, busyReason, onMine, onFollow, onAskBot = null, onToast, onClose }) {
  const { t } = useT();
  const { room, me } = snap;
  const kind = roomKind(room);
  const whereOf = thisRoom(room, '의', t); const whereIn = thisRoom(room, '에서는', t); // hangul-ok: josa args of the core helper
  const ai = me.ai || 'none';
  const usesAi = ai !== 'none';
  // 기본 따르기(docs/features.md "봇"): 고정하지 않은 대화(aiPinned false)는 설정의 봇 기본 플랫폼을 따라요. 기본값이 없거나 봇 쉬기면 고를 수 없어요.
  // 고정 여부는 스냅숏의 me 가 아니라 내 구성원 줄에 있어요(lib/roomAi.js botFollowState).
  const follow = botFollowState({ me, members: snap.members, prefs, features });
  const showFollow = !!onFollow && follow.known;
  const { def, following } = follow;
  const defLabel = def === 'none' ? t('room.info.botRest') : aiLabelOf(def) || def || t('room.info.notSet');
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  // 보관된 방은 읽기 전용이라 방 서버가 봇 플랫폼 변경을 받지 않습니다. 그 칸을 막고 까닭을 한 줄로 알립니다.
  const archived = !!room.archived;
  const close = useCallback(() => { if (!layered()) onClose(); }, [onClose]);
  const runCheck = (refresh) => {
    setChecking(true);
    // 확인 결과를 다른 곳(AiPanel 등)에도 알립니다.
    window.room.checkAi(refresh).then((c) => { setCheck(c); window.dispatchEvent(new CustomEvent('ohabout-ai-check', { detail: c })); }).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  useEffect(() => { runCheck(false); }, []);
  // 에이전트를 연결하거나 끊으면 다시 읽습니다. 창을 먼저 열고 연결이 나중에 바뀌어도 보이게.
  useEffect(() => window.room.onAiChanged?.(() => runCheck(false)), []);

  // 플랫폼 바꾸기와 기본 따르기는 차례대로 보냅니다(응답 순서가 뒤바뀌어 옛 값으로 되돌아가지 않게).
  const chain = useRef(Promise.resolve());
  const sendMine = (patch) => (chain.current = chain.current.catch(() => {}).then(() => onMine(patch)));
  const pickAi = async (next) => {
    // 기본 따르기 중에 지금 플랫폼을 다시 누르면 그 플랫폼을 이 대화에 고정해요(기본값을 바꿔도 따라가지 않게).
    if ((next === ai && !(following && next !== 'none')) || saving || archived) return;
    setSaving(true);
    try {
      // 서버는 join 의 role 로 내 역할을 덮어써요: 역할 칸이 이 창에 없어도 지금 역할을 그대로 실어 보내요(lib/agentSettings.js).
      await sendMine(botPickPatch(me, next, next === ai ? { pinned: true } : {}));
      onToast(next === 'none' ? t('ai.setup.rests', { where: whereIn, kind }) : t('ai.setup.switched', { where: whereOf, kind, name: aiLabelOf(next), ko: withJosa(aiLabelOf(next), '으로로') })); // hangul-ok: josa arg of the core helper
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setSaving(false);
    }
  };
  const pickFollow = async () => {
    if (following || saving || archived || !showFollow || !follow.canFollow) return;
    setSaving(true);
    try {
      // 플랫폼 저장과 같은 줄에 세워 보내요(순서가 뒤집혀 다시 고정되지 않게). 봇이 쉬던 대화는 고정 풀기만으로는 켜지지 않아
      // 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기인 대화를 그대로 둠).
      if (usesAi) await (chain.current = chain.current.catch(() => {}).then(() => onFollow()));
      else await sendMine(botPickPatch(me, def, { pinned: false }));
      onToast(t('ai.setup.followed', { where: whereOf, kind, name: defLabel }));
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Menu anchor={anchor} align="right" onClose={close} width={320} reflow={`${check ? 1 : 0}:${ai}:${following}`}>
      <div className="ai-setup">
        {usesAi && onAskBot && !archived && (
          <>
            <MenuItem icon={<Icon.At size={15} />} hint={t('ai.setup.askBotHint')} onClick={() => { onAskBot(); onClose(); }}>{t('ai.setup.askBot')}</MenuItem>
            <hr />
          </>
        )}
        <Head label={t('ai.setup.platformOf', { where: whereOf, kind })}>
          {/* AI 상태 새로고침: 확인 결과는 잠깐 다시 쓰므로(빨리 열리게), 설치·로그인·네트워크를 바꾼 뒤에는 여기서 새로 확인합니다. */}
          <button type="button" className="mode-refresh" onClick={() => runCheck(true)} disabled={checking} aria-busy={checking || undefined} aria-label={checking ? t('flow.startDialog.checkingNow') : t('flow.startDialog.refresh')} title={t('flow.startDialog.refresh')}>{checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}</button>
        </Head>
        {showFollow && (
          <MenuItem icon={<AgentIcon icon={agentIconOf(def && def !== 'none' ? def : 'none')} label={defLabel} size={15} />} checked={following}
            hint={following ? t('ai.setup.nowWith', { text: defLabel }) : defLabel}
            disabled={saving || archived || !follow.canFollow || (!following && def !== ai && !!busyReason)} onClick={pickFollow}>{t('bots.core.followDefault')}</MenuItem>
        )}
        <AiRows ai={ai} check={check} checking={checking} saving={saving} busyReason={busyReason} blocked={archived ? archivedNote() : ''} following={following} onPick={pickAi} onRecheck={() => runCheck(true)} onLoginError={(m) => onToast(m, null, 'error')}>
          <MenuItem icon={<AgentIcon icon="none" label={t('ai.setup.none')} size={15} />} checked={!usesAi} hint={usesAi ? t('ai.setup.byMe') : t('ai.setup.now')} disabled={saving || archived || (usesAi && !!busyReason)} onClick={() => pickAi('none')}>{t('ai.setup.none')}</MenuItem>
        </AiRows>

        {/* 봇의 모델·추론 강도: 이 대화 봇 전용 칸(store.room.botOptions, Task 1). 작업 공간 모델 칩과 같은 목록(ai:info)이고, 승인 방식은 없어요.
            위 플랫폼 줄과 같은 메뉴 줄 모양(AiMeter rows)이라 모델 이름·추론 강도가 줄어들지 않고 다 보여요. */}
        {usesAi && !archived && (
          <>
            <hr />
            <Head label={t('ai.setup.model')} />
            <AiMeter ai={ai} scope={{ roomId: room.id, use: 'bot' }} rows modelOnly key={`${room.id}:${ai}`} onToast={onToast} />
          </>
        )}
        <BotCallRows room={room} mine={(snap.members || []).find((m) => m.userId === me.userId)} prefs={prefs} features={features} onToast={onToast} />
      </div>
    </Menu>
  );
}
