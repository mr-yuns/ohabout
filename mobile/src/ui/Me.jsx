// 설정 화면(나): 계정(이름·직함), 비밀번호 바꾸기, 폰 알림, 내 기기 목록과 끝내기, 회사 정보와 가입 승인(회사 관리자),
// 앱 정보, 로그아웃. 설정 첫 화면은 묶음 목록이고 줄을 누르면 한 화면씩 들어갑니다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BRAND_NAME, PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { LeaveAsk } from './leaveAsk.jsx';
import { leaveSaved } from './leaveThen.js';
import { Avatar, AvatarColors, Busy, Choice, ConfirmSheet, ErrorLine, ErrorState, FailRow, Field, Header, HelpFold, Icon, KvRow, NavRow, NewDot, NotLoadedRow, Section, Sheet, SheetAction, Skeleton, SlideGroup, Spinner, Switch, errorText, haptic, putPhoto, usePull, toView } from './parts.jsx';
import { usePhotoPicker } from './AccountPhoto.jsx';
import ProfileOpen, { Redraw } from './ProfileOpen.jsx';
import { Ico, Match, Meter } from '@app/components/authParts.jsx';
import { shortWhen, whenText } from '@app/lib/format.js';
import { botOwnerName, cardMail, cardName, nameMissing, ownName, profileBody, profileChanges, profileFields, useFollowProfile, useProfilePrivacy } from '@app/lib/profileEdit.js';
import { useReread } from '@app/lib/useReread.js';
import { keepDevices, lastDevices } from '@app/lib/lastDevices.js';
import { SearchField } from './tabParts.jsx';
import { findSettings } from './settingsFind.js';
import { resolveMode, useSystemDark } from './theme.js';
import pkg from '../../package.json';
import AiConsentSettings from './AiConsentSettings.jsx';
import { BlockedList, ReportsList } from './ReportsBlocks.jsx';
import { MBrand } from './brand.jsx';
import { markAdding } from './addAccount.js';
import { OrgHomeForm } from './OrgHome.jsx';
import { MacRowValue } from './SetupMac.jsx';
import { handoffPlace } from '@app/lib/accountDeletion.js';
import { cantReturn, goneNotice } from '@app/lib/notices.js';
import { useDeletionCheck } from '@app/lib/useDeletionCheck.js';
import { companiesOf, passwordFieldOf, signupRequests } from '@app/lib/org.js';
import { useMacs } from './AiParts.jsx';
import { RELEASES } from './SettingsApp.jsx';
import { notesDot } from '@app/lib/whatsNew.js';
import { reasonText } from '@core/isolationReason.mjs';
import { BOT_ALIAS_MAX, isolationRows, aliasProblem, cleanAlias, defaultBotName } from '@core/botName.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { connectedInInfo, platformDisconnected, sheetPlatformIds } from '@core/platformPick.mjs';
import { aiLabelOf } from '@app/lib/format.js';
import { asksChanged } from '@app/lib/useDeviceAsks.js';
import { pushBlocked } from '../bridge/push.js';
import { phoneSettings } from '../bridge/recentPhotos.js';
import './settingsAccount.css';
import './settingsFinal.css';
import { cleanTheme } from '@core/settings.mjs';
import { MEDIA_QUALITIES, readMediaQuality, saveMediaQuality } from '../bridge/mediaQuality.js';
import { TEXT_SIZES, longestWord, readTextSize, saveTextSize } from './textSize.js';
import { macWhy } from './macWhy.js';
import { cleanLanguage } from '@core/i18n/locale.mjs';
import { useT, languageChoices, languageName } from '@app/lib/i18n.jsx';
import { ColorWell } from '@app/components/ColorWell.jsx';
import { AppMark } from '@app/ui/AppMark.jsx';
import { useAppIcon } from '@app/lib/appIcon.js';
import { APP_ICON_IDS } from '@core/appIcon.mjs';
import { pickAppIcon } from '../bridge/appIcon.js';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent, hexOf, isHexColor } from '@core/accent.mjs';

// 상태 → 사전 이름(언어를 바꾸면 그리는 때 다시 읽어요)
// 설정 첫 화면의 폰 알림 값: 이 폰이 받을 수 있는지보다 무엇을 받기로 했는지를 말해요(PA7-10). 값을 읽기 전에는 비워 둬요.
const pushSummary = (t, state, prefs) => {
  if (state === 'failed') return t('mobile.me.pushShort.failed');
  if (['off', 'ask', 'denied'].includes(state) || prefs?.enabled === false) return t('mobile.me.pushShort.off');
  return prefs ? t(prefs.scope === 'all' ? 'mobile.me.pushAll' : 'mobile.me.pushImportant') : '';
};
const ISO_TONE = { ok: 'ok', stale: 'warn', failed: 'bad' };
// 폰 알림의 알림 받는 시간(Mac 설정 › 알림과 같은 값·이름, 서버 pushHours.mjs): '항상'은 시간 제한 없음(값 off)
const PUSH_HOURS_MODES = [['off', 'settings.notify.always'], ['weekdays', 'settings.notify.weekdays'], ['daily', 'settings.notify.daily']];
const ISOLATION_STATE_KEY = { ok: 'stateOk', stale: 'stateStale', failed: 'stateFailed', unknown: 'stateUnknown', missing: 'stateUnknown', checking: 'stateChecking' };

// onPull: 서버에서 읽어 보여 주는 화면은 당겨서 새로 고침(실패하면 짧은 알림 줄, 보이던 값은 그대로). 입력 화면은 주지 않아요.
// guard: 줄이 사라지는 목록의 이어 누름 막기(@app/lib/rowGuard.js useRowGuard 가 준 값)
// dirty: 저장하지 않은 것이 있으면 떠나기 전에 한 번 물어요(leaveAsk.jsx)
export function Page({ title, onBack, children, right, onPull, guard, dirty = false }) {
  const pull = usePull(onPull);
  const bind = onPull ? pull.bind : undefined;
  const top = onPull ? pull.indicator : null;
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} right={right} />
      <div className="scroll grouped" {...bind} {...guard}>{top}{children}</div>
      <LeaveAsk dirty={dirty} />
    </div>
  );
}

// 봇 설정(Mac 설정 › 봇과 같은 내용·같은 값): 별칭(서버 personal_bots), 다른 사람이 내 봇 부르기의 기본값(계정 설정 bot, Mac 과 공유),
// 사용 기록(다른 사람이 부른 횟수, 서버 bot_calls). 대화마다 따로 정하는 것은 대화 정보에서 해요.
// 기본 플랫폼은 Mac 처럼 설정 › 에이전트 › 기본값으로 옮겼어요(DefaultPlatformSection, PH-028).
export function BotPage({ room, user, toast, onBack, onMemory, onMyStyle, onAlias, active = true }) {
  const { t } = useT();
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요(별칭 자리에 안내만 보임)
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [usage, setUsage] = useState(null); // null 불러오는 중 · { error } · 서버 묶음
  // 안전 실행 상태 표(Mac 설정 › 봇 › 안전 실행 상태와 같은 표, 2b): Mac 이 계정 상태 botIsolation 에 올린 것을 읽기만 해요. 확인은 Mac 에서 해요.
  // null 받는 중 · { error } 읽지 못함(없는 것이 아니에요: 한 줄로 알리고 스스로 다시 읽음) · { platforms } 받음(비었으면 Mac 이 아직 올리지 않음)
  const [isolation, setIsolation] = useState(null);
  // 읽지 못한 것을 '아직 확인한 에이전트가 없어요'로 보이지 않아요(PA7-16)
  const isoTurn = useRef(0); // 늦게 온 답이 그사이 Mac 이 올린 것을 덮지 않게
  const loadIso = useCallback(async (pulled = false) => {
    const turn = ++isoTurn.current;
    const put = (v) => { if (turn === isoTurn.current) setIsolation(v); };
    try { put((await room.api('GET', '/api/me/settings'))?.settings?.botIsolation?.value || { platforms: [] }); }
    catch (error) {
      if (error?.code === 'not_found') return put({ platforms: [] }); // 이 경로가 없는 옛 서버: 올린 것도 없어요
      if (pulled === true) { put((was) => (was?.platforms ? was : { error })); throw error; } // 당겨서 새로 고침: 아래 load 와 같음
      put((was) => (was?.platforms ? { ...was, late: error } : { error })); // late: 보이던 것은 두고 스스로 다시 읽음
    }
  }, [room]);
  useEffect(() => {
    void loadIso();
    const onEvent = (msg) => {
      if (msg?.type === 'hello') { void loadIso(); return; } // 다시 이어짐: 끊긴 동안 Mac 이 올린 것은 알림이 오지 않았어요
      if (msg?.type === 'settings.changed' && msg.key === 'botIsolation') { isoTurn.current += 1; setIsolation(msg.value || { platforms: [] }); }
    };
    room.on('event', onEvent);
    return () => { isoTurn.current += 1; room.off('event', onEvent); };
  }, [room, loadIso]);
  // pulled: 당겨서 새로 고침이면 실패를 던져 짧은 알림 줄로 알리고, 보이던 값은 그대로 둬요.
  const load = useCallback(async (pulled = false) => {
    if (!supported) return;
    try {
      const [b, u] = await Promise.all([room.api('GET', '/api/me/bot'), room.api('GET', '/api/me/bot/usage')]);
      setBot(b.bot);
      setUsage(u);
    } catch (e) {
      if (pulled) throw e;
      setUsage({ error: errorText(e) });
    }
  }, [room, supported]);
  // 별칭 화면에서 돌아올 때(이 화면이 다시 앞에 올 때)도 새로 읽어요
  useEffect(() => { if (active) void load(); }, [load, active]);
  const defaultName = defaultBotName(botOwnerName(user), t);
  const memory = user?.features?.sealed === true && !!onMemory;
  const myStyle = user?.features?.sealed === true && !!onMyStyle; // 내 방식도 나만 읽는 잠긴 값(style:mine)이라 같은 서버 기능이 있어야 해요
  const isoOrder = useRef([]); // 줄 차례는 처음 보인 그대로(Mac 이 확인하는 동안 상태가 바뀌어도 줄이 오르내리지 않게, Mac 의 표와 같음)
  if (!isoOrder.current.length && isolation?.platforms?.length) isoOrder.current = isolationRows(isolation.platforms).map((r) => r.id);
  const platforms = isolation && !isolation.error ? isolationRows(isolation.platforms, isoOrder.current) : [];
  const missing = platforms.filter((r) => r.state === 'missing'); // 설치하지 않은 것은 확인할 것이 없어 한 줄로 접어요(DM-81, Mac 과 같음)
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  return (
    <Page title={t('settings.nav.bot')} onBack={onBack} onPull={() => Promise.all([load(true), loadIso(true)])}>
      {/* 바꿀 수 있는 것 먼저(DP-103): 별칭은 줄 하나 → 고치는 화면(머리 [저장]), 봇 기억. 옛 서버는 별칭이 없어 줄을 두지 않아요 */}
      {supported || memory || myStyle ? (
        <Section>
          {supported ? <NavRow icon="Edit" tone="mono" title={t('settings.bot.cAlias')} value={bot ? (bot.alias || defaultName) : ''} disabled={!bot} onClick={() => onAlias?.()} /> : null}
          {memory ? <NavRow icon="Bookmark" tone="mono" title={t('settings.bot.cMemory')} onClick={onMemory} /> : null}
          {myStyle ? <NavRow icon="Sparkle" tone="mono" title={t('settings.myStyle.title')} onClick={onMyStyle} /> : null}
        </Section>
      ) : null}
      {supported ? (
        <Section title={t('settings.bot.cUsage')}>
          {!usage ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.me.usageLoading')}</span></span></div>
            : usage.error ? <NotLoadedRow onRetry={load} />
              : (
                <>
                  <NavRow static chevron={false} title={t('settings.bot.statCalls')} value={t('mobile.me.usageRange', { n7: usage.days7 || 0, n30: usage.days30 || 0 })} />
                  {usage.referee?.n30 > 0 ? <NavRow static chevron={false} title={t('settings.bot.statReferee')} value={t('mobile.me.usageRange', { n7: usage.referee.n7 || 0, n30: usage.referee.n30 || 0 })} /> : null}
                  {usage.chain?.n30 > 0 ? <NavRow static chevron={false} title={t('settings.bot.cChainUsage')} value={t('mobile.me.usageRange', { n7: usage.chain.n7 || 0, n30: usage.chain.n30 || 0 })} /> : null}
                  {people.map((p) => <NavRow key={`p${p.userId}`} static chevron={false} icon="Person" tone="mono" title={p.name || t('settings.bot.unknown')} value={t('settings.bot.times', { n: p.n30 || 0 })} />)}
                  {rooms.map((r) => <NavRow key={`r${r.roomId}`} static chevron={false} icon="Chat" tone="mono" title={r.dm ? t('settings.bot.dm') : r.title == null ? t('settings.bot.leftRoom', { room: t('settings.bot.channels'), dm: false }) : r.title} value={t('settings.bot.times', { n: r.n30 || 0 })} />)}
                </>
              )}
        </Section>
      ) : null}
      <Section title={t('settings.isolation.title')} footer={t('settings.isolation.help')}>
        {!isolation ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.me.isoLoading')}</span></span></div>
          : isolation.error ? <NotLoadedRow error={isolation.error} onRetry={loadIso} />
          : platforms.filter((r) => r.state !== 'missing').map((r) => {
            // 상태 글은 색으로도 구분(확인함 초록·다시 확인 주황·실패 빨강), 설치 안 된 것은 '설치 안 됨'. 알 수 없는 오류 원문은 줄 아래 '자세히' 안에(점검 PX-035)
            const raw = r.state === 'failed' && !r.reason ? reasonText({ detail: r.why }) : '';
            const sub = r.state === 'failed' ? (r.reason ? reasonText(r.reason) : t('mobile.me.isoFailedSub')) : r.why || r.version || undefined;
            const value = t(`settings.isolation.${ISOLATION_STATE_KEY[r.state] || ISOLATION_STATE_KEY.unknown}`);
            return (
              <React.Fragment key={r.id}>
                <NavRow chevron={false} static lead={<AgentIcon icon={agentIconOf(r.id)} label={aiLabelOf(r.id) || r.id} size={22} />} title={aiLabelOf(r.id) || r.id} sub={sub}
                  value={<span className={`iso-state ${ISO_TONE[r.state] || ''}`.trim()}>{value}</span>} />
                {raw ? <HelpFold className="bot-setting-help iso-raw" title={t('chat.markdown.details')}><p>{raw}</p></HelpFold> : null}
              </React.Fragment>
            );
          })}
        {missing.length ? <HelpFold className="iso-missing" title={t('settings.isolation.missingN', { n: missing.length })}><ul>{missing.map((r) => <li key={r.id}><AgentIcon icon={agentIconOf(r.id)} label="" size={16} />{aiLabelOf(r.id) || r.id}</li>)}</ul></HelpFold> : null}
        {isolation && !isolation.error && !isolation.platforms?.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('mobile.me.isoEmpty')}</span></span></div> : null}
        {isolation?.late ? <NotLoadedRow later error={isolation.late} onRetry={loadIso} /> : null}
      </Section>
    </Page>
  );
}

// 설정 › 에이전트 › 기본값의 기본 플랫폼(Mac 설정 › 에이전트 맨 위 '기본값'과 같은 자리·이름, 용어집, PH-028. 예전에는 설정 › 봇에 있었어요).
// 봇 기본 플랫폼과 같은 값(서버 bot.platform, 3.5)이라 고정하지 않은 채널·다이렉트 메시지의 봇 플랫폼도 함께 바뀌어요. 봇은 Mac 에서 답하므로 Mac 에서 연결한 플랫폼이어야 해요.
// shared: 공유 설정 값(sharedSettings.js, 서버 값을 받기 전에 처음 보일 때 씀). 옛 서버(features.botPlatform 없음)면 그리지 않아요.
// pullRef: 화면을 당길 때 부를 다시 읽기. 저장이 실패하면 고르던 시트를 그대로 둬요(PA7-21).
export function DefaultPlatformSection({ room, user, shared, toast, pullRef = null }) {
  const { t } = useT();
  const [bot, setBot] = useState(null); // { platform, … } (/api/me/bot)
  const [failed, setFailed] = useState(''); // 읽지 못한 까닭(줄 대신 [다시 시도])
  const loadBot = useCallback(() => room.api('GET', '/api/me/bot').then((b) => { setBot(b.bot); setFailed(''); }, (e) => setFailed(errorText(e))), [room]);
  const [platformOpen, setPlatformOpen] = useState(false);
  // Mac 설정과 같은 규칙: 이 Mac 에 연결한 플랫폼만 고르게 해요. macAis: null = 받는 중, 'off' = Mac 이 꺼졌거나 닿지 않음, 배열 = 받음.
  // Mac 정보는 처음·시트를 열 때·Mac 이 (다시) 켜질 때·앱이 앞으로 돌아올 때 다시 받아요(늦게 켜진 Mac 의 목록이 채워지게).
  const [macAis, setMacAis] = useState(null);
  const platformsOn = user?.features?.botPlatform === true;
  const aisTurn = useRef(0); // 늦게 온 답이 새 답을 덮지 않게
  const loadAis = useCallback(async () => {
    const remote = room.remote;
    if (!platformsOn || !remote?.info) return;
    const mine = ++aisTurn.current;
    const next = await remote.info().then((v) => v?.ais || [], () => 'off');
    if (mine === aisTurn.current) setMacAis(next);
  }, [room, platformsOn]);
  useEffect(() => {
    if (!platformsOn || !room.remote?.info) return undefined;
    void loadAis();
    const again = () => { void loadAis(); };
    room.remote.on?.('macs', again);
    room.on?.('foreground', again);
    return () => { aisTurn.current += 1; room.remote.off?.('macs', again); room.off?.('foreground', again); };
  }, [room, platformsOn, loadAis]);
  useEffect(() => { if (platformOpen) void loadAis(); }, [platformOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // 다른 기기에서 바꾸면 공유 설정(settings.changed)으로 와요
  const synced = shared?.bot?.platform;
  useEffect(() => { if (synced !== undefined) setBot((b) => (b ? { ...b, platform: synced } : b)); }, [synced]);
  const [saving, setSaving] = useState(''); // 저장하는 중인 플랫폼
  const platform = saving || (bot?.platform ?? synced ?? '');
  const platformName = (id) => (id === 'none' ? t('settings.agents.none') : aiLabelOf(id) || id || t('settings.bot.notChosen'));
  const isOn = connectedInInfo(Array.isArray(macAis) ? macAis : null);
  const gone = Array.isArray(macAis) && platformDisconnected(platform, isOn);
  const setPlatform = async (next) => {
    setSaving(next);
    try {
      const r = await room.api('PUT', '/api/me/bot', { platform: next });
      setBot(r.bot);
      haptic('ok');
      setPlatformOpen(false);
    } catch (e) {
      haptic('bad');
      toast(errorText(e), 'bad');
    } finally { setSaving(''); }
  };
  useEffect(() => { if (platformsOn) void loadBot(); }, [platformsOn, loadBot]);
  if (pullRef) pullRef.current = async () => { if (!platformsOn) return; loadAis(); const b = await room.api('GET', '/api/me/bot'); setBot(b.bot); setFailed(''); };
  if (!platformsOn) return null;
  return (
    <>
      {failed ? (
        <Section title={t('settings.agents.defaults')}><NotLoadedRow onRetry={loadBot} /></Section>
      ) : (
        <Section title={t('settings.agents.defaults')} footer={gone ? t('settings.bot.platformDisconnectedDesc', { name: platformName(platform) }) : t('settings.agents.platformDesc')}>
          <NavRow icon="Bot" tone="mono" title={t('settings.agents.platform')} value={<>{platform && platform !== 'none' ? <AgentIcon icon={agentIconOf(platform)} label={platformName(platform)} size={14} /> : null}{gone ? t('settings.bot.platformDisconnected', { name: platformName(platform) }) : platformName(platform)}</>} disabled={!bot} onClick={() => setPlatformOpen((v) => !v)} />
        </Section>
      )}
      <Sheet open={platformOpen} onClose={() => setPlatformOpen(false)} title={t('settings.agents.platform')}>
        <Section>
          {macAis === null ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub"><Spinner small /> {t('mobile.me.platformLoading')}</span></span></div> : null}
          {[...sheetPlatformIds(CHAT_PLATFORM_IDS, macAis, platform), 'none'].map((id) => (
            <Choice key={id} name="bot-platform" onSame={() => setPlatformOpen(false)} lead={<AgentIcon icon={id === 'none' ? 'none' : agentIconOf(id)} label={platformName(id)} size={22} />} checked={platform === id} label={platformName(id)} hint={id === platform && gone ? t('settings.bot.platformDisconnected', { name: platformName(id) }) : undefined} disabled={!!saving} onChange={() => { if (platform !== id) void setPlatform(id); }} />
          ))}
          {/* Mac 의 플랫폼 목록을 받지 못함(꺼졌거나 닿지 않음): 할 일을 말하는 한 줄. 스스로도 다시 받아 봐요 */}
          {macAis === 'off' ? <NotLoadedRow text={t(macWhy(room.remote))} onRetry={loadAis} /> : null}
        </Section>
      </Sheet>
    </>
  );
}

// 설정 › 봇 › 별칭: 칸 하나와 머리 오른쪽 [저장](바뀐 것이 없으면 흐리게). 저장하면 알림을 띄우고 봇 화면으로 돌아가요.
export function BotAliasPage({ room, user, toast, onBack }) {
  const { t } = useT();
  const [bot, setBot] = useState(null);
  const [alias, setAlias] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState(''); // 별칭을 읽지 못함: 막힌 칸 대신 다시 읽기(PA7-09)
  const load = useCallback(() => room.api('GET', '/api/me/bot').then((b) => { setLoadError(''); setBot(b.bot); setAlias(b.bot.alias || ''); }, (e) => setLoadError(errorText(e))), [room]);
  useEffect(() => { void load(); }, [load]);
  const defaultName = defaultBotName(botOwnerName(user), t);
  const save = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next, t);
    if (problem) { setError(problem); return; }
    try {
      await room.api('PUT', '/api/me/bot', { alias: next });
      haptic('ok');
      leaveSaved();
      onBack();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const same = !bot || cleanAlias(alias) === (bot.alias || '');
  return (
    <Page title={t('settings.bot.cAlias')} onBack={onBack} dirty={!same} right={<Busy className="bar-save" disabled={same} onClick={save}>{t('common.save')}</Busy>}>
      {loadError ? <Section><NotLoadedRow text={loadError} onRetry={load} /></Section> : <Section>
        <div className="form-card">
          <Field label={t('settings.bot.cAlias')}>
            <input value={alias} placeholder={defaultName} maxLength={BOT_ALIAS_MAX + 10} disabled={!bot} aria-invalid={!!error || undefined}
              onChange={(e) => { setAlias(e.target.value); setError(''); }} />
          </Field>
        </div>
      </Section>}
      {error ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
    </Page>
  );
}

// 화면 테마(맥 설정 › 화면과 같은 값, 계정에 저장해 함께 씀). 미리보기는 글씨 크기 아래 하나, 칸마다 설명은 두지 않아요. 밝기 세 가지, 강조색 열다섯 가지와 직접 선택(docs/design/principles.md 2장). 색 계산은 @core/accent.mjs(맥과 같은 함수).
const THEME_MODES = ['system', 'light', 'dark'];
const ACCENTS = [...ACCENT_PRESETS.map((a) => a.value), 'custom'];
// 시스템을 따를 때도 지금 보이는 것을 먼저 말해요: '어둡게(시스템) · 파랑'(DP-98)
const themeSummary = (t, theme, systemDark) => {
  const now = cleanTheme(theme);
  const mode = t(`settings.mode.${resolveMode(theme, systemDark)}`);
  // 좁은 폰(359 까지)은 밝기만: 색 이름이 넘쳐 '밝게(시스템) ·' 처럼 잘렸어요
  return <>{now.mode === 'system' ? t('settings.mode.now', { now: mode }) : mode}<span className="nav-more"><span className="nav-sep"> · </span>{t(`settings.accent.${ACCENTS.includes(now.accent) ? now.accent : ACCENT_PRESETS[0].value}`)}</span></>;
};

export function DisplayPage({ theme, onTheme, toast, onBack }) {
  const { t } = useT();
  const icon = useAppIcon();
  const now = cleanTheme(theme);
  const set = (patch) => onTheme({ ...now, ...patch });
  const [textSize, setTextSize] = useState(readTextSize);
  const [quality, setQuality] = useState(readMediaQuality);
  const saved = isHexColor(now.custom) ? now.custom : DEFAULT_CUSTOM_ACCENT;
  // 색 고르개를 끄는 동안과 16진 값을 쓰는 동안은 화면에만 미리 보여 주고, 저장은 확정할 때 한 번만 합니다(서버 설정 저장에 분당 한도가 있음).
  const [live, setLive] = useState('');
  const color = live || saved;
  const [text, setText] = useState(saved.slice(1));
  const [bad, setBad] = useState(false); // 색이 아닌 값을 적고 칸을 떠남: 말없이 되돌리지 않고 까닭을 보여요(PA7-18)
  useEffect(() => { setText(saved.slice(1)); setLive(''); setBad(false); }, [saved]);
  const given = useRef(''); // 마지막으로 저장한 값(새 값이 오기 전에 화면을 나가도 다시 저장하지 않게)
  const pickCustom = (hex) => { setLive(''); if (hex === saved && now.accent === 'custom') return; given.current = hex; set({ accent: 'custom', custom: hex }); };
  const preview = (hex) => { setLive(hex); applyAccent(document.documentElement, 'custom', hex); };
  const unpreview = () => { setLive(''); applyAccent(document.documentElement, now.accent, saved); };
  const commitText = () => { const h = hexOf(text); setBad(!h); if (h) { setText(h.slice(1)); pickCustom(h); } else unpreview(); };
  // 확정 전에 화면을 나가면 보이던 미리보기를 그때 저장합니다(그대로 두면 화면에만 남고 다시 켜면 이전 색, Mac 과 같음). 미리 보이지 않는 세 자리(e0b)도 칸을 떠날 때와 같이 저장해요.
  const unsaved = useRef(null);
  // 기본 색을 고른 뒤에는 저장하지 않아요(미리보기가 방금 고른 색을 덮지 않게).
  const typed = now.accent === 'custom' && text !== saved.slice(1) ? hexOf(text) : '';
  const rest = live || (typed !== given.current && typed);
  unsaved.current = rest ? () => pickCustom(rest) : null;
  useEffect(() => () => unsaved.current?.(), []);
  return (
    <Page title={t('nav.rail.themeMenu')} onBack={onBack}>
      {/* 고른 밝기·글자 크기·색이 바로 보이는 미리보기 하나(DP-101). 고르는 동안에도 보이게 맨 위 */}
      <div className="look-preview" aria-hidden="true">
        <span className="look-them"><b>{t('mobile.me.previewName')}</b>{t('mobile.me.previewLine')}</span>
        <span className="look-mine">{t('mobile.me.previewReply')}</span>
        <span className="look-write"><i /><b><Icon.Up size={17} sw={2.4} /></b></span>
      </div>
      <Section className="seg-section" title={t('settings.appearance.mode')}>
        <div className="text-size-pick">
          {/* '시스템 설정 따르기'는 한 줄로: 그 칸은 글 너비만큼, 나머지 칸이 남은 너비를 나눠요 */}
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('settings.appearance.mode')} style={{ gridTemplateColumns: THEME_MODES.map((m) => (m === 'system' ? 'max-content' : 'minmax(0, 1fr)')).join(' ') }}>
            {THEME_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={now.mode === m} className={now.mode === m ? 'on' : ''}
                onClick={() => { if (now.mode !== m) { haptic('select'); set({ mode: m }); } }}><span>{t(`settings.mode.${m}`)}</span></button>
            ))}
          </SlideGroup>
        </div>
      </Section>
      <Section className="seg-section" title={t('mobile.me.textSize')}>
        <div className="text-size-pick">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('mobile.me.textSize')} style={{ gridTemplateColumns: `repeat(${TEXT_SIZES.length}, minmax(0, 1fr))` }}>
            {TEXT_SIZES.map((s) => (
              <button key={s.value} type="button" role="radio" aria-checked={textSize === s.value} className={textSize === s.value ? 'on' : ''}
                onClick={() => { if (textSize !== s.value) { haptic('select'); setTextSize(saveTextSize(s.value)); } }}><span>{t(`mobile.me.size.${s.value}`)}</span></button>
            ))}
          </SlideGroup>
        </div>
      </Section>
      <Section className="seg-section" title={t('settings.appearance.media')}>
        <div className="text-size-pick">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('settings.appearance.media')} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            {MEDIA_QUALITIES.map((v) => (
              <button key={v} type="button" role="radio" aria-checked={quality === v} className={quality === v ? 'on' : ''}
                onClick={() => { if (quality !== v) { haptic('select'); setQuality(saveMediaQuality(v)); } }}><span>{t(`settings.appearance.${v === 'original' ? 'mediaOriginal' : 'mediaNormal'}`)}</span></button>
            ))}
          </SlideGroup>
        </div>
      </Section>
      <Section title={t('settings.accent.label')}>
        <div className="accent-picker" style={{ '--word': longestWord(ACCENTS.map((a) => t(`settings.accent.${a}`))) }} role="radiogroup" aria-label={t('settings.accent.label')} onKeyDown={(e) => {
          // 외부 키보드: 화살표로 옆 색을 고릅니다(고른 칸에만 Tab 이 섬).
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const radios = [...e.currentTarget.querySelectorAll('[role="radio"]')];
          const i = (radios.indexOf(e.target) + step + ACCENTS.length) % ACCENTS.length;
          if (ACCENTS[i] === 'custom') { if (isHexColor(now.custom)) pickCustom(color); } else { setLive(''); set({ accent: ACCENTS[i] }); }
          radios[i]?.focus();
        }}>
          {ACCENTS.map((a) => (a === 'custom' ? (
            // 한 번 누르면 색 고르기가 바로 열려요. 고르기 전에는 앱 색이 그대로예요.
            <label key={a} className={`accent-swatch accent-custom${now.accent === a ? ' on' : ''}`}>
              <span className="accent-dot" style={{ '--c': color }} aria-hidden="true" /><span className="accent-name" aria-hidden="true">{t('settings.accent.custom')}</span>
              <ColorWell value={color} picked={isHexColor(now.custom)} role="radio" aria-checked={now.accent === a} tabIndex={now.accent === a ? 0 : -1} aria-label={t('settings.accent.custom')} onPreview={preview} onPick={pickCustom} onCancel={unpreview} onTap={() => haptic('select')} />
            </label>
          ) : (
            <button key={a} type="button" role="radio" aria-checked={now.accent === a} tabIndex={now.accent === a ? 0 : -1} className={`accent-swatch accent-${a}`} aria-label={t(`settings.accent.${a}`)}
              onClick={() => { haptic('select'); setLive(''); set({ accent: a }); }}>
              <span className="accent-dot" aria-hidden="true" /><span className="accent-name">{t(`settings.accent.${a}`)}</span>
            </button>
          )))}
        </div>
        {now.accent === 'custom' ? (
          <div className="accent-edit">
            <span className="accent-hash" aria-hidden="true">#</span>
            <input className={`accent-hex${bad ? ' bad' : ''}`} type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={7} value={text} aria-label={t('settings.accent.hex')} aria-invalid={bad} placeholder="e0527a"
              onChange={(e) => { setText(e.target.value); setBad(false); const h = e.target.value.length > 5 && hexOf(e.target.value); if (h) preview(h); }} onBlur={commitText} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitText(); } }} />
            {bad ? <p className="field-error accent-bad" role="alert">{t('settings.accent.hexBad')}</p> : null}
          </div>
        ) : null}
      </Section>
      <Section className="seg-section" title={t('settings.tint.label')}>
        <div className="text-size-pick">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('settings.tint.label')} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            {['point', 'full'].map((v) => {
              const on = (now.tint === 'full' ? 'full' : 'point') === v;
              return (
                <button key={v} type="button" role="radio" aria-checked={on} className={on ? 'on' : ''}
                  onClick={() => { if (!on) { haptic('select'); set({ tint: v }); } }}><span>{t(`settings.tint.${v}`)}</span></button>
              );
            })}
          </SlideGroup>
        </div>
      </Section>
      <Section title={t('settings.appIcon.label')}>
        <SlideGroup className="icon-picker" variant="ring" item='.icon-choice[aria-checked="true"] .icon-seat' role="radiogroup" aria-label={t('settings.appIcon.label')}>
          {APP_ICON_IDS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={icon === id} className="icon-choice"
              onClick={() => { if (icon !== id) { haptic('select'); pickAppIcon(id).catch(() => toast?.(t('settings.appIcon.failed'), 'bad')); } }}><span className="icon-seat"><AppMark size={56} icon={id} /></span><span>{t(`settings.appIcon.${id}`)}</span></button>
          ))}
        </SlideGroup>
      </Section>
    </Page>
  );
}

// 언어(맥 설정 › 화면의 언어와 같은 값, 계정에 저장해 함께 씀): 자동(기기 따름) + 등록된 언어 팩. 언어 이름은 팩의 meta.name(그 언어 글자로)이에요.
export function LanguagePage({ language, onLanguage, onBack }) {
  const { t } = useT();
  const now = cleanLanguage(language);
  return (
    <Page title={t('settings.language.title')} onBack={onBack}>
      <Section>
        {languageChoices().map(({ value, name, dir, beta }) => <Choice key={value} name="language" checked={now === value} label={value === 'auto' ? t('settings.mode.system') : <span lang={value} dir={dir}>{name}</span>} hint={beta ? t('common.languageBeta') : ''} onChange={() => onLanguage(value)} />)}
      </Section>
    </Page>
  );
}

// connLost: 폰이 서버와 끊겨 다시 잇는 중(맨 위 띠가 보일 때). 그동안 Mac 상태는 알 수 없어요(U-093).
// 폰 알림 상태(off·denied·waiting·registered·failed): 1초마다 묻지 않고 바뀔 때 알림을 받아요(bridge/push.js 의 watch).
export function usePushState(push) {
  const [state, setState] = useState(push?.state || 'off');
  useEffect(() => {
    setState(push?.state || 'off');
    if (typeof push?.watch === 'function') return push.watch((s) => setState(s || 'off'));
    const timer = setInterval(() => { if (!document.hidden) setState(push?.state || 'off'); }, 1000); // watch 가 없는 옛 다리
    return () => clearInterval(timer);
  }, [push]);
  return state;
}

const NO_MAC = { on() {}, off() {}, mac: null, macs: [] }; // Mac 과 이어지지 않는 곳

export default function Settings({ room, push, user, org, onGo, onBack, toast, active = true, theme = null, language = 'auto', onReplaySetup = null, connLost = false }) {
  const { t, locale } = useT();
  const [out, setOut] = useState(false);
  const [loses, setLoses] = useState({}); // 로그아웃하면 사라지는, 이 폰에만 있는 것
  const state = usePushState(push);
  const systemDark = useSystemDark();
  const [now, setNow] = useState({ push: null, alias: '' }); // 줄 오른쪽에 보일 지금 값(계정에 저장된 것). 읽지 못하면 비워 둬요
  // 사용자 관리 줄의 배지: 내가 승인할 가입 신청 수(설정을 열 때 읽음). 앱 관리자와 회사 관리자가 받은 신청은 그 화면의 목록처럼 합쳐서 세요(같은 사람은 한 번)
  const [signups, setSignups] = useState({ app: [], org: [] });
  const [accountsKey, setAccountsKey] = useState(0);
  // 앱 관리자: 새 의견·새 신고 수도 줄 배지로(Mac 설정과 같음)
  const [newFeedback, setNewFeedback] = useState(0);
  const [newReports, setNewReports] = useState(0);
  const loadCounts = useCallback(async () => {
    const jobs = [room.api('GET', '/api/me/push-prefs').then((r) => setNow((v) => ({ ...v, push: r.prefs || null }))).catch(() => {})];
    if (user.features?.personalBot === true) jobs.push(room.api('GET', '/api/me/bot').then((r) => setNow((v) => ({ ...v, alias: r.bot?.alias || '' }))).catch(() => {}));
    if (user.isAdmin) jobs.push(room.api('GET', '/api/admin/users').then((r) => setSignups((v) => ({ ...v, app: (r.users || []).filter((u) => u.status === 'pending') }))));
    if (user.isAdmin) jobs.push(room.api('GET', '/api/feedback').then((r) => setNewFeedback((r.items || []).filter((x) => x.status === 'new').length)).catch(() => {}));
    if (user.isAdmin && user.moderationReports === true) jobs.push(room.api('GET', '/api/admin/reports?status=new').then((r) => setNewReports((r.items || []).length)).catch(() => {}));
    if (org?.me?.orgAdmin) jobs.push(room.api('GET', '/api/org/pending').then((r) => setSignups((v) => ({ ...v, org: r.users || [] }))));
    await Promise.all(jobs);
  }, [room, user.isAdmin, user.moderationReports, user.features?.personalBot, org?.me?.orgAdmin]);
  useEffect(() => { if (active) loadCounts().catch(() => {}); }, [loadCounts, active]); // 설정을 열 때마다
  const refresh = async () => { setAccountsKey((n) => n + 1); await loadCounts(); };
  const company = org && !org.isPublic ? org.domain : '';
  const orgAdmin = !!company && org?.me?.orgAdmin === true;
  const waiting = signupRequests(user.isAdmin ? signups.app : [], orgAdmin ? signups.org : []).filter((u) => !u.byOrg).length;
  // 설정 검색(iOS 설정처럼 맨 위): 찾는 동안 묶음 대신 결과만 보여요. 줄을 눌러 갔다가 돌아오면 찾던 말과 결과가 그대로예요(이 화면은 아래에 남아 있어요).
  const [query, setQuery] = useState('');
  const { mac, off } = useMacs(room?.remote || NO_MAC);
  const [canDelete, setCanDelete] = useState(false); // 계정 삭제를 받는 서버인지(계정 화면의 줄과 같은 조건). 찾기 시작할 때 한 번 물어요
  const finding = !!query.trim();
  useEffect(() => {
    if (!finding) return undefined;
    let live = true;
    Promise.resolve(room.health?.()).then((h) => { if (live) setCanDelete(h?.accountDeletion === true); }).catch(() => {});
    return () => { live = false; };
  }, [room, finding]);
  // 내 Mac 의 작업 공간 규칙 줄: 설정 › 작업 공간 화면이 줄을 보이는 조건과 같게, 찾기 시작할 때 Mac 에 한 번 물어요. 폰 사용을 꺼 두었거나 규칙을 모르는 옛 Mac 이면 그 줄들이 없어요.
  const [macRules, setMacRules] = useState({ sid: '', none: false, autoResume: false });
  const sid = mac?.sid || '';
  useEffect(() => {
    if (!finding || !sid || !room.remote?.rules) return undefined;
    let live = true;
    room.remote.rules().then((r) => ({ none: false, autoResume: typeof r?.aiAutoResume === 'boolean' }), (e) => (['remote_off', 'bad_op'].includes(e?.code) ? { none: true, autoResume: false } : null))
      .then((next) => { if (live && next) setMacRules({ sid, ...next }); });
    return () => { live = false; };
  }, [room, finding, sid, off]);
  const ruled = macRules.sid === sid ? macRules : {};
  const found = findSettings(t, query, { user, org, prefs: now.push, push: state, mac: !!mac && !off && !ruled.none, autoResume: !!ruled.autoResume, remote: !!room?.remote, canDelete, news: !!RELEASES[0], replay: !!onReplaySetup });
  const askSignOut = () => { setLoses(room.onlyHere?.() || {}); setOut(true); };
  const run = { replay: () => onReplaySetup(), addAccount: () => addAccount(room).catch((e) => toast(errorText(e), 'bad')), signOut: askSignOut };
  // 고쳐 친 말의 결과는 맨 위부터 보여요
  const field = useRef(null);
  const find = (value) => { setQuery(value); const scroll = field.current?.closest?.('.scroll'); if (scroll) scroll.scrollTop = 0; };
  const open = (r) => { globalThis.document?.activeElement?.blur?.(); if (r.run) run[r.run](); else onGo(r.go, r.at ? { at: r.at } : undefined); };
  return (
    <Page title={t('settings.title')} onBack={onBack} onPull={refresh}>
      <div ref={field} className={`settings-search${finding ? ' on' : ''}`}><SearchField value={query} onChange={find} label={t('settings.search')} /></div>
      {found ? (found.length ? <Section className="settings-found">{found.map((r) => <NavRow key={r.key} title={r.title} sub={r.place} danger={r.run === 'signOut'} chevron={!r.run} onClick={() => open(r)} />)}</Section>
        : <p className="settings-none" role="status">{t('mobile.me.findNone')}</p>) : <>
      {/* 프로필은 큰 유리 카드 하나(글라스 시안 PhoneSettings) */}
      <Section className="profile-section">
        <button type="button" className="profile-card" onClick={() => { haptic('tap'); onGo('settings.account'); }} aria-label={cardMail(user) ? t('mobile.me.accountOpen', { name: cardName(user), email: user.email }) : `${cardName(user)}, ${t('settings.nav.account')}`}>
          <Avatar id={user.id} name={cardName(user)} tone={user.tone} photoV={user.photoV} size="xl" />
          <span className="profile-text">
            <span className="profile-name">{cardName(user)}</span>
            {cardMail(user) && <span className="profile-sub">{cardMail(user)}</span>}
          </span>
          <Icon.Right size={16} className="nav-chev" />
        </button>
      </Section>
      {/* 몇 분 안에 답해야 하는 새 기기 로그인 요청은 프로필 바로 아래(있을 때만, DP-99) */}
      <Section className="device-asks"><ReplacementRequests room={room} toast={toast} active={active} /></Section>
      {/* 묶음(일반 · 봇과 에이전트 · 계정과 보안 · 개인정보와 안전 · 관리 · 앱 · 이 폰의 계정)과 줄 차례는 Mac 설정과 같아요(DP-98). 줄 아이콘은 색 타일 없이 흑백(mono) */}
      <Section title={t('mobile.me.general')}>
        <NavRow icon="Bell" tone="mono" title={t('mobile.me.pushTitle')} value={state === 'failed' ? <span className="nav-warn">{pushSummary(t, state)}</span> : pushSummary(t, state, now.push)} onClick={() => onGo('settings.push')} />
        <NavRow icon="Contrast" tone="mono" title={t('nav.rail.themeMenu')} value={themeSummary(t, theme, systemDark)} onClick={() => onGo('settings.display')} />
        <NavRow icon="Globe" tone="mono" title={t('settings.language.title')} value={cleanLanguage(language) === 'auto' ? t('settings.mode.now', { now: languageName(locale, t) }) : languageName(cleanLanguage(language), t)} onClick={() => onGo('settings.language')} />
      </Section>
      {/* 봇: 별칭·다른 사람이 내 봇 부르기·사용 기록. Mac 설정 › 봇과 같은 값이에요. */}
      <Section title={t('settings.group.agents')}>
        <NavRow icon="Laptop" tone="mono" title={t('mobile.mac.title')} value={<MacRowValue remote={room?.remote} connLost={connLost} />} onClick={() => onGo('settings.mac')} />
        <NavRow icon="Bot" tone="mono" title={t('settings.nav.bot')} value={now.alias} onClick={() => onGo('settings.bot')} />
        {/* 작업 공간 규칙은 보기만(PR-07). Mac 과 같은 이름·아이콘 */}
        {room?.remote || user.isAdmin ? <NavRow icon="Sparkle" tone="mono" title={t('settings.nav.rules')} onClick={() => onGo('settings.rules')} /> : null}
        {/* 에이전트: 보기 방식(이 폰) · 내 Mac 의 연결 · 에이전트 전송 동의를 한 화면에 묶어요(Mac 설정 › 에이전트와 같은 묶음, 2026-12-16 소유자). 보기 방식은 Mac 없이도 바꿀 수 있어 늘 보여요 */}
        <NavRow icon="Link" tone="mono" title={t('settings.nav.ai')} onClick={() => onGo('settings.agents')} />
      </Section>
      <Section title={t('mobile.me.security')}>
        <NavRow icon="Lock" tone="mono" title={t('account.login.change')} onClick={() => onGo('settings.password')} />
        <NavRow icon="Phone" tone="mono" title={t('mobile.me.devices')} onClick={() => onGo('settings.devices')} />
      </Section>
      {/* 에이전트에 보내는 자료는 설정 › 에이전트에서도 들어가요(개인정보처리방침이 알려 주는 길) */}
      <Section title={t('settings.group.privacy')}>
        <NavRow icon="Shield" tone="mono" title={t('settings.nav.consent')} onClick={() => onGo('settings.aiPermissions')} />
        {user.userBlocks === true && <NavRow icon="PersonRemove" tone="mono" title={t('settings.nav.blocked')} onClick={() => onGo('settings.blocked')} />}
        {user.moderationReports === true && <NavRow icon="Flag" tone="mono" title={t('settings.nav.reports')} onClick={() => onGo('settings.reports')} />}
      </Section>
      {company || user.isAdmin ? <Section title={t('settings.group.admin')}>
        {/* Mac 설정의 관리 묶음과 같은 차례: 회사(회사가 있거나 앱 관리자) · 사용자 관리(앱 관리자·회사 관리자) · 받은 의견 · 신고 관리 */}
        <NavRow icon="Building" tone="mono" title={t('settings.nav.org')} value={company} onClick={() => onGo('org')} />
        {user.isAdmin || orgAdmin ? <NavRow icon="People" tone="mono" title={t('settings.nav.users')} badge={waiting} onClick={() => onGo('settings.users')} /> : null}
        {user.isAdmin ? <NavRow icon="Chat" tone="mono" title={t('settings.nav.feedback')} badge={newFeedback} onClick={() => onGo('settings.feedbackAdmin')} /> : null}
        {user.isAdmin && user.moderationReports === true ? <NavRow icon="Flag" tone="mono" title={t('settings.nav.moderation')} badge={newReports} onClick={() => onGo('settings.moderation')} /> : null}
      </Section> : null}
      <Section title={t('settings.group.app')}>
        <NavRow icon="Info" tone="mono" title={t('settings.nav.about')} value={<>{RELEASES[0] && notesDot(room.prefs, RELEASES[0]) ? <NewDot className="nav-new" label={t('settings.whatsNew.unread')} /> : null}{pkg.version}</>} onClick={() => onGo('settings.about')} />
        <NavRow icon="Chat" tone="mono" title={t('nav.rail.feedback')} onClick={() => onGo('settings.feedback')} />
        {onReplaySetup ? <NavRow icon="Sparkle" tone="mono" title={t('mobile.me.replaySetup')} onClick={onReplaySetup} /> : null}
      </Section>
      {/* 계정 바꾸기·추가와 로그아웃은 맨 아래 한 묶음(DP-100): 지금 계정에 ✓, 다른 계정은 '바꾸기' */}
      <Section className="accounts-section" title={t('mobile.me.accounts')}>
        <AccountSwitch key={accountsKey} room={room} user={user} toast={toast} />
        <NavRow title={t('account.signOut')} danger onClick={askSignOut} />
      </Section>
      </>}
      {/* 로그아웃 확인: 이 폰에만 있는 글이나 북마크가 있을 때만 설명을 덧붙여요 */}
      <ConfirmSheet open={out} onClose={() => setOut(false)} title={t('mobile.me.logoutAsk')} note={loses.drafts || loses.bookmarks ? t('mobile.me.logoutLoses', loses) : undefined}
        confirm={t('account.signOut')} onConfirm={() => room.logout()} onError={(e) => toast(errorText(e), 'bad')} />
    </Page>
  );
}

// 새 기기 로그인 요청: 기다리는 것이 있을 때만 한 줄. 답은 저절로 뜨는 것과 같은 시트(NewDeviceSheet.jsx)에서 해요.
function ReplacementRequests({ room, toast, active = true }) {
  const { t } = useT();
  const [list, setList] = useState({ requests: [], approved: [] }); // approved: 승인했지만 새 기기가 아직 마치지 않은 것. 그사이에는 승인을 취소할 수 있어요
  const [failed, setFailed] = useState(0); // 이어서 못 읽은 수. 6초마다 스스로 다시 읽고, 세 번 이어 안 되면 요청이 없는 것처럼 숨기지 않고 말해요
  const load = useCallback(() => room.keyReplacementRequests?.().then((out) => { setList({ requests: out?.requests || [], approved: out?.approved || [] }); setFailed(0); })
    .catch(() => setFailed((n) => n + 1)), [room]);
  useEffect(() => {
    if (!active) return undefined; // 설정이 가려진 동안은 묻지 않아요
    load();
    const interval = setInterval(() => { if (!document.hidden) load(); }, 6000); // 앱이 뒤로 가 있으면 건너뜀(AiLimits 와 같음)
    const onEvent = (m) => { if (asksChanged(m)) load(); }; // 새 요청·끝난 요청은 6초를 기다리지 않아요
    room.on('event', onEvent);
    return () => { clearInterval(interval); room.off('event', onEvent); };
  }, [load, active, room]);
  const open = (r) => room.deviceAsk.show(r.requestId).then((shown) => { if (!shown) return load(); }).catch((e) => toast(errorText(e), 'bad'));
  const { requests, approved } = list;
  if (requests.length) return <NavRow icon="Shield" tone="warn" title={t('settings.newDevice.title')} value={t('mobile.me.requestCount', { n: requests.length })} onClick={() => open(requests[0])} />;
  if (approved.length) return <NavRow icon="Shield" title={t('settings.newDevice.title')} value={t('settings.newDevice.approved')} onClick={() => open(approved[0])} />;
  return failed > 2 ? <ErrorLine text={t('settings.newDevice.loadFail')} onRetry={load} /> : null;
}

export function AiPermissionsPage({ room, user, rooms, more, spaces, spaceId, toast, onBack, onMacGuide }) {
  const { t } = useT();
  const again = useRef(null);
  return (
    <Page title={t('composer.consent.heading')} onBack={onBack} onPull={() => again.current?.()}>
      <AiConsentSettings key={`${room.epoch}:${user.id}`} session={room} user={user} rooms={rooms} more={more} spaces={spaces} spaceId={spaceId} again={again} onMacGuide={onMacGuide} />
    </Page>
  );
}

export function ReportsPage({ room, onBack }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  const [slot, setSlot] = useState(null); // 거르기 아이콘이 들어갈 머리 오른쪽 자리
  return <Page title={t('settings.nav.reports')} onBack={onBack} onPull={() => pullRef.current?.()} right={<span className="bar-slot" ref={setSlot} />}><ReportsList api={api} pullRef={pullRef} filterSlot={slot} /></Page>;
}
// 설정 › 신고 관리(앱 관리자 + 신고 기능): Mac 과 같은 목록(GET /api/admin/reports)을 상태로 거르고, 신고를 눌러 처리 상태·메모를 저장해요.
export function ModerationPage({ room, me, onBack, toast }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  const [slot, setSlot] = useState(null);
  return <Page title={t('settings.nav.moderation')} onBack={onBack} onPull={() => pullRef.current?.()} right={<span className="bar-slot" ref={setSlot} />}><ReportsList api={api} me={me?.id} admin toast={toast} pullRef={pullRef} filterSlot={slot} /></Page>;
}
export function BlocksPage({ room, onBack, toast }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  return <Page title={t('settings.nav.blocked')} onBack={onBack} onPull={() => pullRef.current?.()}><BlockedList api={api} toast={toast} pullRef={pullRef} /></Page>;
}

/** 계정 전환: 이 폰에 로그인해 둔 다른 계정으로 비밀번호 없이 바꾸고, 다른 계정을 추가합니다(지금 계정은 로그아웃하지 않고 세워 둠). */
// 다른 계정으로 로그인: 지금 계정을 세워 두고 로그인 화면으로(email 을 주면 채워서)
const addAccount = async (room, email = '') => { markAdding((await room.accounts()).find((a) => a.current)?.key); await room.park({ email }); };

function AccountSwitch({ room, user, toast }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [asked, setAsked] = useState({}); // 서버에 물어 안, 로그인이 끝난 세워 둔 계정 { [key]: true } → '다시 로그인' 배지(로그인 화면과 같음)
  const expired = { ...asked, ...Object.fromEntries(list.filter((x) => x.ended).map((x) => [x.key, true])) };
  const load = useCallback(() => room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([])), [room]);
  useEffect(() => {
    load();
    room.accountsExpired?.().then((r) => setAsked(r || {})).catch(() => {});
    room.on?.('accounts', load);
    return () => room.off?.('accounts', load);
  }, [room, load]);
  const fail = (e) => toast(errorText(e), 'bad');
  const pick = async (a) => {
    if (a.ended) { await addAccount(room, a.email); return; } // '다시 로그인' 줄: 이메일을 채운 로그인 화면으로
    const r = await room.switchTo(a.key);
    if (r.status === 'ok') { toast(t('mobile.me.switched', { name: a.name || a.email })); return; } // 앱이 통째로 그 계정의 홈으로 바뀌어 누구인지 한 줄로 알려요
    if (r.status === 'offline') { toast(t('nav.app.acctStayed'), 'bad'); return; }
    if (cantReturn(r.reason)) { await load(); toast(goneNotice(r.reason, a.name || a.email), 'bad'); return; } // 다시 들어갈 수 없는 계정: 쓰던 계정에 두고 까닭만
    if (expired[a.key]) { await addAccount(room, r.email); return; } // 서버에 물어 '다시 로그인'이 붙어 있던 줄: 알림에서 한 번 더 누르게 하지 않아요(Mac App.jsx switchAccount 의 ended 와 같음)
    // 로그인이 끝난 것을 지금 알았어요. 지금 계정은 그대로이고, 누르면 이메일을 채운 로그인 화면으로 가요. 줄은 '다시 로그인'으로 남아요(다시 들어올 수 없는 계정이면 빠짐).
    await load();
    toast(t('nav.app.acctExpired'), 'bad', { ms: 10e3, action: { label: t('nav.app.acctRelogin'), onClick: () => { addAccount(room, r.email).catch(fail); } } });
  };
  return (
    <>
      <div className="nav-row static" aria-current="true">
        <Avatar id={user.id} name={cardName(user)} tone={user.tone} photoV={user.photoV} size="sm" />
        <span className="nav-text"><span className="nav-title">{cardName(user)}</span><span className="nav-sub">{user.email}</span></span>
        <Icon.Check size={18} className="nav-check" />
      </div>
      {list.map((a) => (
        <Busy key={a.key} className="nav-row" onClick={() => pick(a)} onError={fail}>
          <Avatar id={a.userId} name={a.name || a.email} tone={a.tone} size="sm" />
          <span className="m-savedin">
            <span className="nav-text"><span className="nav-title">{a.name || a.email}</span><span className="nav-sub">{a.email}</span></span>
            {expired[a.key] ? <span className="chip warn">{t('mobile.auth.relogin')}</span> : <span className="nav-value"><span className="nav-act">{t('mobile.me.switchAct')}</span></span>}
          </span>
        </Busy>
      ))}
      <Busy className="nav-row" onClick={() => addAccount(room)} onError={fail}>
        <span className="nav-icon mono" aria-hidden="true"><Icon.PersonAdd size={18} /></span>
        <span className="nav-text"><span className="nav-title">{t('nav.rail.addAccount')}</span></span>
      </Busy>
    </>
  );
}


export function AccountPage({ room, user, onUser, toast, onBack, onDelete }) {
  const { t } = useT();
  const [name, setName] = useState(() => profileFields(user).name);
  const [tone, setTone] = useState(user.tone ?? null);
  const [title, setTitle] = useState(() => profileFields(user).title);
  const [statusText, setStatusText] = useState(user.statusText || '');
  // 프로필 사진(Mac 설정 › 계정과 같은 값): undefined 그대로 · '' 지우기 · data URL 새 사진. 저장할 때 함께 보내요.
  const [photo, setPhoto] = useState(undefined);
  const [photoError, setPhotoError] = useState('');
  const [pickPhoto, photoNode] = usePhotoPicker({ onPick: (src) => { setPhotoError(''); setPhoto(src); }, onError: setPhotoError });
  const [look, setLook] = useState(false); // 사진·색 시트
  const hasPhoto = photo ? true : photo === undefined && user.photoV > 0;
  const [canDelete, setCanDelete] = useState(false);
  useEffect(() => {
    let active = true;
    room.health().then((health) => { if (active) setCanDelete(health.accountDeletion === true); }).catch(() => {});
    return () => { active = false; };
  }, [room]);
  const followProfile = useFollowProfile(user, { name: setName, title: setTitle, statusText: setStatusText, tone: setTone });
  const changes = profileChanges({ name, title, statusText, tone }, user);
  const dirty = Object.keys(changes).length > 0 || photo !== undefined;
  const noName = nameMissing(name, user);
  const changed = !noName && dirty;
  const privacy = useProfilePrivacy(user, { patch: (body) => room.api('PATCH', '/api/me', body), onUser, onError: (e) => toast(errorText(e), 'bad'), edit: { changes, take: followProfile } });
  const hidden = privacy?.on === true; // 비공개: 이름 칸은 임시 이름, 직함과 사진은 비어요
  // 구성원 목록에서 나 숨기기(서버가 features.selfHide 를 알릴 때만). 관리자가 숨긴 것은 여기서 알 수 없고 풀 수도 없어요.
  const [selfHidden, setSelfHidden] = useState(!!user.selfHidden);
  const [hideBusy, setHideBusy] = useState(false);
  useEffect(() => { setSelfHidden(!!user.selfHidden); }, [user.selfHidden]);
  const changeHidden = async (hidden) => {
    setHideBusy(true);
    setSelfHidden(hidden);
    try {
      const out = await room.api('PUT', '/api/me/directory-hidden', { hidden });
      if (out?.user) onUser(out.user);
      haptic('ok');
    } catch (e) {
      setSelfHidden(!hidden);
      toast(errorText(e), 'bad');
    } finally {
      setHideBusy(false);
    }
  };
  const save = async () => {
    const sentPhoto = photo;
    const out = await room.api('PATCH', '/api/me', profileBody(user, changes, photo));
    if (sentPhoto) putPhoto(out.user.id, out.user.photoV, sentPhoto);
    setPhoto((p) => (p === sentPhoto ? undefined : p));
    followProfile(out.user, changes); // 바꾼 칸만 보내고, 서버가 정리해 저장한 값으로 칸을 맞춰야 저장한 뒤에도 '저장 안 함'으로 남지 않아요
    onUser(out.user);
    haptic('ok');
  };
  return (
    <Page title={t('settings.nav.account')} onBack={onBack} dirty={dirty}
      right={<Busy className="bar-save" disabled={!changed} onClick={save} onError={(e) => toast(errorText(e), 'bad')}>{t('common.save')}</Busy>}>
      {/* 얼굴을 누르면 사진·색 시트(사진 선택 · 사진 지우기 · 색 여섯 개), 저장은 머리 오른쪽 [저장] */}
      <div className="profile-hero">
        <button type="button" className="profile-pic" onClick={() => { haptic('tap'); setLook(true); }} aria-label={t(hidden ? 'account.profile.avatarColor' : 'account.profile.photoAndColor')}>
          <Avatar id={user.id} name={hidden ? privacy.alias : name || ownName(user)} tone={tone} photoV={user.photoV} photo={hidden ? '' : photo} preview size="xl" />
          <span className="profile-pic-edit" aria-hidden="true">{hidden ? <Icon.Edit size={16} /> : <Icon.Camera size={16} />}</span>
        </button>
        {photoError ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {photoError}</p> : null}
        {photoNode}
      </div>
      <Sheet open={look} onClose={() => setLook(false)} title={t(hidden ? 'account.profile.avatarColor' : 'account.profile.photoAndColor')}>
        {hidden ? null : <SheetAction icon="Image" onClick={() => { setLook(false); pickPhoto(); }}>{t('account.profile.pickPhoto')}</SheetAction>}
        {hasPhoto && !hidden ? <SheetAction icon="Trash" danger onClick={() => { setLook(false); setPhoto(''); }}>{t('account.profile.removePhoto')}</SheetAction> : null}
        <div className="look-colors"><AvatarColors value={tone ?? (Number(user.id) || 0) % 6} onChange={setTone} /></div>
      </Sheet>
      <Section className="account-card">
        <div className="form-card">
          <ProfileOpen privacy={privacy} disabled={noName} />
          {hidden ? <div className="profile-shut"><Field label={t('account.profile.name')}><input value={privacy.alias} readOnly /></Field><Redraw privacy={privacy} /></div> : <Field label={t('account.profile.name')} hint={`${name.length}/30`}><input value={name} maxLength={30} aria-invalid={noName} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
          {noName ? <p className="field-error" role="alert">{t('account.profile.nameRequired')}</p> : null}
          {hidden ? <Field label={t('account.profile.title')}><input value="" readOnly /></Field> : <Field label={t('account.profile.title')} hint={`${title.length}/30`}><input value={title} maxLength={30} placeholder={t('account.profile.titlePh')} onChange={(e) => setTitle(e.target.value)} autoComplete="organization-title" /></Field>}
          <dl className="account-email"><dt className="field-label">{t('account.profile.email')}</dt><dd>{user.email}</dd></dl>
          <Field label={t('account.profile.status')} hint={`${statusText.length}/60`}><input value={statusText} maxLength={60} placeholder={t('account.profile.statusPh')} onChange={(e) => setStatusText(e.target.value)} /></Field>
        </div>
      </Section>
      {user.features?.selfHide === true ? (
        <Section title={t('settings.selfHide.title')}>
          <Switch checked={selfHidden} disabled={hideBusy} label={t('settings.selfHide.label')}
            hint={t('settings.selfHide.desc')} onChange={changeHidden} />
        </Section>
      ) : null}
      {/* 계정 삭제 줄 아래에 설명만(Mac 설정 › 계정과 같은 차례: 단추 먼저, 그 아래 작은 설명) */}
      {canDelete ? <Section footer={t('account.deletion.cardDesc1')}><NavRow title={t('account.deletion.card')} danger onClick={onDelete} /></Section> : null}
    </Page>
  );
}

const PHONE_HANDOFF_PLACE = { users: 'settings.users' };

function handoffText(t, item) {
  if (item.kind === 'server') return t('account.deletion.handoffServer');
  if (item.kind === 'organization') return t('account.deletion.handoffOrg', { domain: item.domain });
  if (item.kind === 'workspace') return t('account.deletion.handoffSpace', { name: item.name });
  return t('account.deletion.handoffAdmin');
}

// onGo: 넘겨야 할 권한 줄에서 그 권한을 넘기는 화면으로(사용자 관리·회사)
export function AccountDeletionPage({ room, onBack, onGo, active = true }) {
  const { t } = useT();
  const [handoffs, setHandoffs] = useState(null);
  const [problem, setProblem] = useState('');
  const [unread, setUnread] = useState(false); // 넘길 권한을 아직 읽지 못함(다시 읽어 성공하면 풀림)
  const [notice, setNotice] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(() => room.hasPendingAccountDeletion());
  const load = useCallback(async () => {
    try {
      const out = await room.api('GET', '/api/me/account-deletion');
      setHandoffs(out.handoffs || []);
      setUnread(false);
    } catch { setUnread(true); }
  }, [room]);
  useEffect(() => { if (!uncertain) load(); }, [load, uncertain]);
  // 넘겨야 할 권한이 남아 있을 때 다시 확인은 당겨서(설정 하위 화면 공통). 그래도 남아 있으면 한 줄로 말해요.
  const recheck = async () => {
    const out = await room.api('GET', '/api/me/account-deletion').catch((e) => { setNotice(''); throw e; }); // 못 읽었으면 까닭만 말해요
    const left = out.handoffs || [];
    setHandoffs(left);
    setProblem('');
    setNotice(left.length ? t('account.deletion.rechecked') : '');
  };
  // 다른 관리자를 정하고 이 화면으로 돌아오거나 앱을 다시 앞에 두면 저절로 다시 읽어요(DP-22). 못 읽으면 보이던 목록 그대로.
  const again = useRef(null);
  again.current = () => { if (!uncertain && handoffs?.length) room.api('GET', '/api/me/account-deletion').then((out) => { setHandoffs(out.handoffs || []); setNotice(''); setProblem(''); }, () => {}); };
  const wentAway = useRef(false);
  useEffect(() => {
    if (!active) { wentAway.current = true; return; }
    if (wentAway.current) { wentAway.current = false; again.current(); }
  }, [active]);
  useEffect(() => {
    const front = () => again.current();
    room.on?.('foreground', front);
    return () => room.off?.('foreground', front);
  }, [room]);

  const submit = async (event) => {
    event.preventDefault();
    if (busy || handoffs?.length || !password || !confirmed) return;
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      await room.deleteAccount(password);
      haptic('ok');
    } catch (error) {
      haptic('bad');
      const left = error.code === 'account_deletion_handoff' && Array.isArray(error.detail?.handoffs) ? error.detail.handoffs : null;
      if (left) setHandoffs(left);
      if (error.code === 'session_changed') room.api('GET', '/api/me/account-deletion').then((out) => setHandoffs(out.handoffs || []), () => {}); // 새 로그인 기준으로 다시 읽어요
      const pending = room.hasPendingAccountDeletion();
      setUncertain(pending); // 답을 모르는 요청: 결과를 스스로 확인해요
      if (!pending && !left?.length) setProblem(errorText(error));
    } finally {
      setPassword('');
      setConfirmed(false);
      setBusy(false);
    }
  };
  const result = useDeletionCheck(uncertain, () => room.checkAccountDeletion(), (r) => { setUncertain(false); setProblem(''); if (r) setNotice(t('account.deletion.notReceived')); });
  return (
    <Page title={t('account.deletion.card')} onBack={busy ? undefined : onBack} onPull={!uncertain && handoffs?.length ? recheck : undefined}>
      <Section title={t('mobile.me.delItems')}>
        <div className="account-deletion-details">
          <p>{t('account.deletion.cardDesc1')}</p>
          <p>{t('account.deletion.cardDesc2')}</p>
        </div>
      </Section>
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {notice && !handoffs?.length ? <p className="lead-note" role="status">{notice}</p> : null}
      {uncertain ? (
        // local: 끊긴 동안에도 무엇을 모르는지 그대로 말해요(다시 묻는 일은 useDeletionCheck)
        result.error ? <div className="error-line page-error"><FailRow local text={result.error.code === 'deletion_cleanup' ? errorText(result.error) : t('account.deletion.noAnswer')} label={t('account.deletion.recheck')} onRetry={result.again} /></div>
          : <p className="lead-note" role="status"><Spinner small /> {t('account.deletion.checking')}</p>
      ) : handoffs === null ? (
        // 넘길 권한을 읽지 못하면 비밀번호 칸 대신 그 자리에 한 줄(Mac 계정 삭제 창과 같음)
        unread ? <Section><NotLoadedRow onRetry={load} /></Section> : <Skeleton rows={3} kind="rows" />
      ) : handoffs.length ? (
        <>
          <Section title={t('account.deletion.handoffTitle')} footer={notice ? <>{t('mobile.me.delHint')}<br /><span role="status">{notice}</span></> : t('mobile.me.delHint')}>
            {handoffs.map((item, index) => {
              const place = onGo ? PHONE_HANDOFF_PLACE[handoffPlace(item)] : null;
              return place
                ? <NavRow key={item.spaceId || `${item.kind}:${index}`} title={handoffText(t, item)} onClick={() => onGo(place)} />
                // 폰에서 넘길 화면이 없는 권한(워크스페이스 관리자 등): 막다른 줄이 되지 않게 어디서 넘기는지 한 줄 알려요.
                : <div key={item.spaceId || `${item.kind}:${index}`} className="nav-row info-row"><span className="nav-text"><span className="nav-title">{handoffText(t, item)}</span><span className="nav-sub">{t('mobile.me.delOnMac')}</span></span></div>;
            })}
          </Section>
        </>
      ) : (
        <form onSubmit={submit} aria-busy={busy}>
          <Section title={t('mobile.me.delVerify')}>
            <div className="form-card">
              <Field label={t('account.deletion.password')}><input type="password" autoComplete="current-password" value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} required /></Field>
              <label className="account-deletion-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} /> {t('account.deletion.confirm')}</label>
            </div>
          </Section>
          <div className="page-actions">
            <button type="submit" className="btn danger-solid lg wide account-deletion-submit" disabled={busy || !password || !confirmed}>{busy ? <><Spinner small /> {t('account.deletion.requesting')}</> : t('account.deletion.title')}</button>
          </div>
        </form>
      )}
    </Page>
  );
}

// [저장]을 켤 때: Mac 설정과 같은 조건(지금 비밀번호 · 최소 글자 수 · 두 칸 같음, PH-010). 까닭은 칸 아래 Meter·Match 가 이미 보여 줘요.
export const passwordReady = ({ current, next, again, min }) => !!current && next.length >= (min || 6) && next === again;

// 비밀번호 칸 + 오른쪽 보기 단추(로그인 화면의 칸과 같은 단추, PA7-26)
function PasswordInput(props) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  return (
    <span className="pw-in">
      <input {...props} type={show ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="icon-btn" aria-label={t(show ? 'auth.hidePw' : 'auth.showPw')} aria-pressed={show} onClick={() => setShow(!show)}><Ico n={show ? 'eyeoff' : 'eye'} s={20} /></button>
    </span>
  );
}

export function PasswordPage({ room, toast, onBack }) {
  const { t } = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState('');
  const [bad, setBad] = useState(''); // 거절된 칸: 'current' · 'next' · ''
  const type = (set) => (e) => { set(e.target.value); setProblem(''); setBad(''); };
  const mark = (name) => (bad === name ? { 'aria-invalid': true, 'aria-describedby': 'pw-page-error' } : null);
  const [min, setMin] = useState(0); // 서버가 정한 최소 글자 수(가입 화면과 같은 안내, 강도 막대 아래 한 번만)
  useEffect(() => {
    let active = true;
    room.health().then((health) => { if (active) setMin(Number(health.passwordMin) || 6); }).catch(() => {});
    return () => { active = false; };
  }, [room]);
  const [busy, setBusy] = useState(false);
  const ready = passwordReady({ current, next, again, min });
  const change = async (e) => {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setProblem('');
    setBad('');
    try {
      await room.api('PATCH', '/api/me', { currentPassword: current, newPassword: next });
      haptic('ok');
      toast(t('mobile.me.pwChanged'));
      onBack();
    } catch (err) { haptic('bad'); setProblem(errorText(err)); setBad(passwordFieldOf(err)); setBusy(false); }
  };
  // [저장]은 머리에 있어 까닭도 위에서 보이게: 거절된 칸 바로 아래, 칸을 모르면 맨 위
  const why = problem ? <p id="pw-page-error" ref={toView} className={`inline-error${bad ? '' : ' top-error'}`} role="alert"><Icon.Info size={16} /> {problem}</p> : null;
  return (
    <Page title={t('account.login.change')} onBack={onBack}
      right={<button type="submit" form="pw-form" className="bar-save" disabled={!ready || busy} aria-busy={busy}>{busy ? <Spinner small /> : null}{t('common.save')}</button>}>
      <form id="pw-form" noValidate onSubmit={change}>
        {bad ? null : why}
        <Section footer={t('mobile.me.pwFooter')}>
          <div className="form-card">
            <Field label={t('account.login.current')}><PasswordInput {...mark('current')} autoComplete="current-password" enterKeyHint="next" value={current} onChange={type(setCurrent)} /></Field>
            {bad === 'current' ? why : null}
            <Field label={t('account.login.next')}><PasswordInput {...mark('next')} autoComplete="new-password" enterKeyHint="next" value={next} onChange={type(setNext)} /><Meter pw={next} min={min || 6} email={room.user?.email} /></Field>
            {bad === 'next' ? why : null}
            <Field label={t('auth.pwConfirm')}><PasswordInput autoComplete="new-password" enterKeyHint="done" value={again} onChange={type(setAgain)} /><Match a={next} b={again} /></Field>
          </div>
        </Section>
      </form>
    </Page>
  );
}

export function PushPage({ room, push, toast, onBack, phoneSettings: device = phoneSettings }) {
  const { t } = useT();
  const [prefs, setPrefs] = useState(null);
  const [problem, setProblem] = useState('');
  const state = usePushState(push);
  const wantOn = useRef(false); // 권한이 꺼져 있을 때 켜려 했는지: iPhone 설정에서 켜고 돌아오면 다시 누르지 않아도 켜요
  const fetchPrefs = useCallback(() => room.api('GET', '/api/me/push-prefs').then((r) => { setPrefs(r.prefs); setProblem(''); }), [room]);
  useEffect(() => { fetchPrefs().catch(setProblem); }, [fetchPrefs]);
  const save = async (patch) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, prefs[k]])); // 실패하면 이번에 바꾼 것만 되돌려요(연달아 누른 다른 칸은 그대로, PA7-12)
    setPrefs((p) => ({ ...p, ...patch }));
    try {
      const out = await room.api('PATCH', '/api/me/push-prefs', { ...patch, ...(tz ? { tz } : {}) });
      setPrefs(out.prefs);
    } catch (e) { setPrefs((p) => ({ ...p, ...before })); toast(errorText(e), 'bad'); }
  };
  // 권한이 없으면(아직 묻지 않음·거부) 서버 값이 켜짐이어도 이 폰에는 오지 않아요: 꺼진 모습으로 보이고, 켤 때 권한을 물어요(처음 설정과 같음).
  const on = !!prefs?.enabled && !pushBlocked(push?.permission);
  const allowed = push?.permission === 'granted';
  useEffect(() => {
    if (!wantOn.current || !allowed || !prefs) return;
    wantOn.current = false;
    if (!prefs.enabled) void save({ enabled: true });
  }, [allowed, prefs]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (v) => {
    if (!v || !pushBlocked(push?.permission)) return save({ enabled: v });
    let granted = false;
    try { granted = (await push.allow()) === 'granted'; } catch (e) { return toast(errorText(e), 'bad'); }
    if (!granted) { wantOn.current = true; return undefined; } // 권한이 꺼졌다는 줄과 [설정 열기]가 바로 위에 나와요
    return prefs.enabled ? undefined : save({ enabled: true });
  };
  // 이 폰의 등록이 서버에서 빠졌으면(no_device) 다시 등록하고 한 번 더 보내요. 아직 보내지 않은 것이라 두 번 오지 않아요.
  const sendTest = async () => {
    const send = () => room.api('POST', '/api/me/push/test');
    let r = await send();
    if (r?.reason === 'no_device' && push?.recheck) { await push.recheck({ force: true }); r = await send(); }
    if (r?.sent) { haptic('ok'); toast(t('mobile.me.pushTestSent')); return; }
    if (r?.reason === 'off') { await fetchPrefs(); return; } // 다른 기기에서 껐어요: 스위치를 지금 값으로
    toast(t(r?.reason === 'no_server' ? 'mobile.me.pushState.off' : 'mobile.me.pushState.failed'), 'bad');
  };
  const openSettings = () => { wantOn.current = true; device.open().catch(() => toast(t('mobile.photos.settingsFailed'), 'bad')); };
  const unavailable = state === 'off'; // 이 빌드에서 알림을 쓸 수 없으면 한 줄만 둬요
  const dayLong = prefs?.hours?.mode !== 'off' && prefs?.hours?.start === prefs?.hours?.end;
  return (
    <Page title={t('mobile.me.pushTitle')} onBack={onBack} onPull={async () => { await fetchPrefs(); }}>
      {/* 할 일이 있을 때만 알려요(D-24): 권한 꺼짐 = 설정 열기, 등록 실패 = ↻ */}
      {unavailable ? <Section><NavRow static chevron={false} title={t('mobile.me.pushState.off')} /></Section> : null}
      {state === 'denied' ? (device.can()
        ? <Section><NavRow chevron={false} title={t('mobile.me.pushState.denied')} value={<span className="nav-act whole">{t('mobile.photos.settings')}</span>} onClick={openSettings} /></Section>
        : <Section><NavRow static chevron={false} title={t('mobile.me.pushState.denied')} /></Section>) : null}
      {state === 'failed' ? <Section><NotLoadedRow text={t('mobile.me.pushState.failed')} onRetry={() => push?.recheck?.({ force: true })} /></Section> : null}
      {problem && !prefs && !unavailable ? <ErrorState error={problem} onRetry={() => fetchPrefs().catch(setProblem)} /> : null}
      {!prefs && !problem && !unavailable ? <Skeleton rows={4} kind="rows" /> : null}
      {prefs && !unavailable ? (
        <>
          <Section>
            <Switch checked={on} onChange={toggle} label={t('mobile.me.pushReceive')} />
          </Section>
          <Section title={t('mobile.me.pushWhat')}>
            <Choice name="scope" checked={prefs.scope === 'important'} disabled={!on} onChange={() => save({ scope: 'important' })} label={t('mobile.me.pushImportant')} hint={t('mobile.me.pushImportantHint')} />
            <Choice name="scope" checked={prefs.scope === 'all'} disabled={!on} onChange={() => save({ scope: 'all' })} label={t('mobile.me.pushAll')} />
          </Section>
          {/* 내 에이전트(Mac 이 알림): 끝남 · 나를 기다림. Mac 설정 › 알림의 폰 알림 두 칸과 같은 값 */}
          <Section title={t('mobile.me.pushAgents')}>
            <Switch checked={prefs.agentDone !== false} disabled={!on} onChange={(v) => save({ agentDone: v })} label={t('mobile.me.pushAgentDone')} />
            <Switch checked={prefs.agentNeedsYou !== false} disabled={!on} onChange={(v) => save({ agentNeedsYou: v })} label={t('mobile.me.pushAgentNeedsYou')} />
          </Section>
          {/* 내 서비스 봇: 확인을 기다림·일이 멈춤. 옛 서버는 이 칸이 없어요 */}
          {room.user?.features?.serviceBots === true && prefs.svcBots !== undefined ? (
            <Section title={t('bots.serviceBot')}>
              <Switch checked={prefs.svcBots} disabled={!on} onChange={(v) => save({ svcBots: v })} label={t('mobile.me.pushSvcBots')} />
            </Section>
          ) : null}
          {/* Mac 설정 › 알림과 같은 두 칸(PH-027): 방해 금지 = 바로 켜고 끄기, 알림 받는 시간 = 항상·평일만·매일 + 시작·끝 시각(계정에 한 값, 내 폰 모두 같음).
              옛 서버(hours 없음)는 예전 방해 금지 시간 칸 그대로 */}
          {prefs.hours ? (
            <>
              <Section>
                <Switch checked={!!prefs.dnd} disabled={!on} onChange={(v) => save({ dnd: v })} label={t('settings.notify.dnd')} />
              </Section>
              <Section title={t('settings.notify.hours')} footer={dayLong ? t('settings.notify.allDay') : null}>
                {PUSH_HOURS_MODES.map(([mode, key]) => (
                  <Choice key={mode} name="push-hours" checked={prefs.hours.mode === mode} disabled={!on} onChange={() => save({ hours: { ...prefs.hours, mode } })} label={t(key)} />
                ))}
                {prefs.hours.mode !== 'off' ? (
                  <div className="time-row">
                    <label><span>{t('settings.notify.start')}</span><input type="time" value={prefs.hours.start} disabled={!on} onChange={(e) => e.target.value && save({ hours: { ...prefs.hours, start: e.target.value } })} /></label>
                    <label><span>{t('settings.notify.end')}</span><input type="time" value={prefs.hours.end} disabled={!on} onChange={(e) => e.target.value && save({ hours: { ...prefs.hours, end: e.target.value } })} /></label>
                  </div>
                ) : null}
              </Section>
              <Section>
                <Switch checked={prefs.deferToMac} disabled={!on} onChange={(v) => save({ deferToMac: v })} label={t('mobile.me.pushDefer')} hint={t('mobile.me.pushDeferHint')} />
              </Section>
            </>
          ) : (
            <Section title={t('mobile.me.pushQuiet')}>
              <Switch checked={!!prefs.quiet} disabled={!on} onChange={(v) => save({ quiet: v ? { from: '22:00', to: '08:00' } : null })} label={t('mobile.me.pushQuietTime')} hint={prefs.quiet ? t('mobile.me.pushQuietOn', { from: prefs.quiet.from, to: prefs.quiet.to }) : t('mobile.me.pushQuietOff')} />
              {prefs.quiet ? (
                <div className="time-row">
                  <label><span>{t('mobile.me.pushFrom')}</span><input type="time" value={prefs.quiet.from} disabled={!on} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.to && save({ quiet: { ...prefs.quiet, from: e.target.value } })} /></label>
                  <label><span>{t('mobile.me.pushTo')}</span><input type="time" value={prefs.quiet.to} disabled={!on} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.from && save({ quiet: { ...prefs.quiet, to: e.target.value } })} /></label>
                </div>
              ) : null}
              <Switch checked={prefs.deferToMac} disabled={!on} onChange={(v) => save({ deferToMac: v })} label={t('mobile.me.pushDefer')} hint={t('mobile.me.pushDeferHint')} />
            </Section>
          )}
          {/* 시험 알림(Mac 설정 › 알림과 같은 일): 이 폰에 실제로 한 번 보내 닿는지 봐요(30초에 한 번). 받을 수 있을 때만 */}
          {state === 'registered' && on ? <Section><Busy className="nav-row" onClick={sendTest} onError={(e) => toast(errorText(e), 'bad')}><span className="nav-text"><span className="nav-title act">{t('mobile.me.pushTestRow')}</span></span></Busy></Section> : null}
          <p className="lead-note"><Icon.Lock size={16} /> {t('mobile.me.pushPrivacy')}</p>
        </>
      ) : null}
    </Page>
  );
}

// twin: 이름이 같은 기기가 또 있음. 그때만 처음 로그인한 날로 어느 쪽인지 가려요(PA7-32)
// d.state: 로그아웃된 기기(서버 ended). kept 남은 글이 있을 수 있음 · asked 지우라고 해 둠 · none 남은 것이 없다고 알려 옴
const deviceLines = (t, d, twin) => [
  d.state ? t(`account.devices.out.${d.state}`, { last: shortWhen(d.lastSeen) }) : t('account.devices.sub', { mobile: d.client === 'mobile', current: !!d.current, last: shortWhen(d.lastSeen) }),
  ...(twin ? [t('account.devices.firstLogin', { at: whenText(d.createdAt) })] : []),
];
function DeviceText({ d, twin = false }) {
  const { t } = useT();
  return <>
    <span className="kind-icon gray" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
    <span className="note-text">
      <span className="note-title">{d.device || (d.client === 'mobile' ? t('account.devices.phone') : 'Mac')}{d.current ? <span className="chip accent">{t('mobile.me.devThis')}</span> : null}</span>
      {deviceLines(t, d, twin).map((line, i) => <span key={i} className="note-sub">{line}</span>)}
    </span>
  </>;
}

// 기기 이름 바꾸기 시트(PATCH /api/me/devices/:id, Mac 설정의 이름 바꾸기 창과 같은 값): 대화 그룹 이름 바꾸기 시트와 같은 모양.
// 옛 서버는 이 경로가 없어(not_found) 까닭을 알려요.
function DeviceRenameSheet({ room, d, toast, onClose, onDone }) {
  const { t } = useT();
  const [name, setName] = useState('');
  useEffect(() => { if (d) setName(d.device || ''); }, [d]);
  const changed = !!d && name.trim() !== (d.device || ''); // 비우고 저장하면 자동 이름으로(Mac 과 같음, PH-023)
  const save = async () => {
    await room.api('PATCH', `/api/me/devices/${d.id}`, { name: name.trim() });
    onDone();
  };
  const fail = (e) => toast(e?.code === 'not_found' ? t('account.devices.renameOldServer') : errorText(e), 'bad');
  return (
    <Sheet open={!!d} onClose={onClose} title={t('account.devices.renameTitle')}>
      <label className="field row-rename">
        <span className="sr-only">{t('account.devices.newName')}</span>
        <input value={name} maxLength={60} autoFocus enterKeyHint="done" placeholder={d?.client === 'mobile' ? t('account.devices.phone') : 'Mac'}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && changed) { e.preventDefault(); save().catch((err) => { haptic('bad'); fail(err); }); } }} />
      </label>
      <p className="sheet-note">{t('account.devices.renameAutoHint')}</p>
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
        <Busy className="btn primary lg" disabled={!changed} onClick={save} onError={fail}>{t('common.save')}</Busy>
      </div>
    </Sheet>
  );
}

export function DevicesPage({ room, toast, onBack }) {
  const { t } = useT();
  const who = `${room.serverUrl}|${room.user?.id}`;
  const [list, setList] = useState(() => lastDevices(who)); // 앞서 받은 것이 있으면 그것부터(Mac 과 같음)
  const [gone, setGone] = useState([]); // 로그아웃된 기기(30일). 옛 서버는 주지 않아요
  const [ask, setAsk] = useState(null); // 로그아웃시킬 기기, 남은 글을 지울 로그아웃된 기기(확인 시트)
  const [acts, setActs] = useState(null); // 동작 시트를 연 기기(Mac 의 ⋯ 메뉴와 같은 목록)
  const [renaming, setRenaming] = useState(null); // 이름을 바꿀 기기
  const [problem, setProblem] = useState(''); // 읽지 못함, 또는 로그아웃의 답을 잃어 목록이 맞는지 모름: 이어지면 스스로 다시 읽어요(Mac 과 같음)
  const fetchList = useCallback(() => room.api('GET', '/api/me/devices').then((r) => { setList(keepDevices(who, r.devices)); setGone(r.ended || []); setProblem(''); }), [room, who]);
  const load = useCallback(() => fetchList().catch(setProblem), [fetchList]);
  useEffect(() => { load(); }, [load]);
  // 내 다른 기기에서 이름을 바꾸거나 로그인·로그아웃하면 서버가 devices.changed 를 보내요: 다시 읽어요.
  useEffect(() => {
    const onEvent = (m) => { if (m?.type === 'devices.changed') fetchList().catch(() => {}); };
    room.on?.('event', onEvent);
    return () => room.off?.('event', onEvent);
  }, [room, fetchList]);
  const renamed = () => {
    setRenaming(null);
    haptic('ok');
    return load();
  };
  const rows = [...(list || []), ...gone];
  const twin = (d) => rows.some((x) => x.id !== d.id && x.client === d.client && (x.device || '') === (d.device || ''));
  const which = (d) => (d && twin(d) ? deviceLines(t, d, true).join(' · ') : ''); // 이름이 같은 기기를 화면 읽기로도 구별하게, 줄에 보이는 글을 이름에 이어요
  const end = async (d) => {
    // 다른 곳에서 이미 끝낸 기기(no_device)도 바라던 결과예요: 오류를 띄우지 않고 목록만 다시 읽어요(PA7-32)
    await room.api('DELETE', `/api/me/devices/${d.id}`).catch((e) => { if (e?.code !== 'no_device') throw e; });
    if (d.current) return room.expire('device_removed');
    setList((l) => keepDevices(who, l.filter((x) => x.id !== d.id))); // 다시 읽지 못해도 끝낸 기기는 바로 빠짐
    haptic('ok');
    return load();
  };
  const listed = (d) => !!d && rows.some((x) => x.id === d.id); // 시트를 연 기기가 다른 곳에서 끝나면 시트도 닫아요
  return (
    <Page title={t('mobile.me.devices')} onBack={onBack} onPull={fetchList}>
      {problem && !list ? <ErrorState error={problem} onRetry={load} /> : null}
      {!list && !problem ? <Skeleton rows={3} kind="devices" /> : null}
      {/* 화면 제목이 '로그인한 기기'라 같은 말의 묶음 제목은 두지 않아요(r6) */}
      {list ? (
        <Section>
          {list.map((d) => (
            // 줄 전체를 누르면 동작 시트(⋯ 없음). 이 기기 줄은 이름 바꾸기만(로그아웃은 계정의 [로그아웃]).
            <button key={d.id} type="button" className="note-row device-row tap" aria-haspopup="dialog" aria-label={[t('account.devices.menuFor', { name: d.device || t('account.devices.device') }), which(d)].filter(Boolean).join(' · ')}
                onClick={() => { haptic('tap'); setActs(d); }}><DeviceText d={d} twin={twin(d)} /><Icon.Right size={16} className="nav-chev" /></button>
          ))}
          {problem ? <NotLoadedRow later error={problem} onRetry={load} /> : null}
        </Section>
      ) : null}
      {list && gone.length ? (
        <Section title={t('account.devices.outTitle')}>
          {/* 할 일이 하나라 동작 시트 없이 바로 물어요. 이미 지우라고 했으면 눌리지 않는 줄. 남은 것이 없다는 줄도 눌려요(그 기기가 그렇게 말했을 뿐이라) */}
          {gone.map((d) => (d.state !== 'asked'
            ? <button key={d.id} type="button" className="note-row device-row tap" aria-haspopup="dialog" onClick={() => { haptic('tap'); setAsk(d); }}><DeviceText d={d} twin={twin(d)} /><Icon.Right size={16} className="nav-chev" /></button>
            : <div key={d.id} className="note-row device-row"><DeviceText d={d} twin={twin(d)} /></div>))}
        </Section>
      ) : null}
      {/* 기기 동작(Mac 과 같은 목록·이름): 이름 바꾸기 · 이 기기에서 로그아웃 */}
      <Sheet open={listed(acts)} onClose={() => setActs(null)} which={which(acts)} title={acts?.device || (acts?.client === 'mobile' ? t('account.devices.phone') : 'Mac')}>
        <SheetAction icon="Edit" onClick={() => { const d = acts; setActs(null); setRenaming(d); }}>{t('account.devices.rename')}</SheetAction>
        {!acts?.current ? <SheetAction icon="Exit" danger onClick={() => { const d = acts; setActs(null); setAsk(d); }}>{t('account.devices.signOut')}</SheetAction> : null}
      </Sheet>
      <DeviceRenameSheet room={room} d={renaming} toast={toast} onClose={() => setRenaming(null)} onDone={renamed} />
      <ConfirmSheet open={listed(ask)} onClose={() => setAsk(null)} which={which(ask)} title={t(ask?.state ? 'account.devices.askWipe' : 'account.devices.askSignOut', { name: ask?.device || t('account.devices.thisDevice') })}
        confirm={t(ask?.state ? 'common.delete' : 'account.signOut')}
        onConfirm={async () => { const d = ask; await end(d); setAsk(null); }} onError={(e) => { toast(errorText(e), 'bad'); if (e?.code === 'offline') setProblem(e); else load(); }} />
    </Page>
  );
}

/**
 * 설정 › 작업 공간(보기만, 소유자 결정 PR-07): Mac 설정 › 작업 공간의 규칙을 같은 이름으로 보여 줘요. 바꾸기는 Mac 에서만.
 * Mac 이 꺼져 있거나 옛 Mac 이면 까닭 한 줄.
 */
export function RulesPage({ room, admin = false, toast, onBack }) {
  const remote = room.remote;
  // 앱 관리자: 서버 전체 설정인 '질문 조사 때 채널의 최근 메시지 참고 허용'을 맨 아래 관리 묶음에서 바꿔요(Mac 설정 › 작업 공간과 같은 자리)
  const extra = admin ? <ContextAllowedSection room={room} toast={toast} /> : null;
  if (!remote) return <RulesView onBack={onBack} extra={extra} />;
  return <RulesLive remote={remote} onBack={onBack} extra={extra} />;
}

function ContextAllowedSection({ room, toast }) {
  const { t } = useT();
  const [on, setOn] = useState(null); // null: 읽기 전이거나 이 설정이 없는 옛 서버
  const [failed, setFailed] = useState(''); // 읽지 못함: 묶음을 숨기지 않고 다시 읽는 줄(PA7-24)
  const load = useCallback(() => room.api('GET', '/api/admin/settings').then((r) => { setFailed(''); setOn('questionContextAllowed' in (r.settings || {}) ? !!r.settings.questionContextAllowed : null); }, (e) => setFailed(errorText(e))), [room]);
  useEffect(() => { void load(); }, [load]);
  if (failed) return <Section title={t('settings.rules.adminGroup')} className="rules-admin"><NotLoadedRow text={failed} onRetry={load} /></Section>;
  if (on === null) return null;
  const change = async (v) => {
    try {
      const r = await room.api('PATCH', '/api/admin/settings', { questionContextAllowed: v });
      setOn(!!r.settings?.questionContextAllowed);
      haptic('ok');
    } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); }
  };
  return (
    <Section title={t('settings.rules.adminGroup')} className="rules-admin">
      <Switch checked={on} label={t('settings.users.context')} onChange={change} />
    </Section>
  );
}

// Mac 이 켜져 있는지는 설정 › Mac 연결과 같은 출처(켜진 Mac 목록, useMacs)로 봐요.
// 목록에는 켜져 있는데 답이 없으면 '꺼져 있다'고 하지 않고 답이 없다고 그 자리 한 줄로 알리고 누르면 다시 물어요(U-124 와 같은 말).
function RulesLive({ remote, onBack, extra = null }) {
  const { t } = useT();
  const { mac } = useMacs(remote);
  const [rules, setRules] = useState(null);
  const [problem, setProblem] = useState(null);
  const again = useReread();
  const sid = mac?.sid || '';
  const problemOf = (e) => (e?.code === 'bad_op' ? { text: errorText(e), retry: false }
    : e?.code === 'offline' || e?.code === 'timeout' ? { text: t('mobile.me.rulesMacNoAnswer'), retry: true } : { text: errorText(e), retry: true });
  useEffect(() => {
    if (!sid) { again.done(); return undefined; }
    let live = true;
    if (!again.again.current) setProblem(null); // 다시 읽는 동안 실패 줄을 그대로 둬요
    remote.rules().then((r) => { if (live) { setRules(r); setProblem(null); } }, (e) => { if (live) setProblem(problemOf(e)); }).finally(() => { if (live) again.done(); });
    return () => { live = false; };
  }, [remote, sid, again, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const pullRules = sid ? async () => { setRules(await remote.rules()); setProblem(null); } : undefined;
  return <RulesView remote={remote} onBack={onBack} on={!!sid} rules={rules} problem={problem} onRetry={again.reread} onPull={pullRules} extra={extra} />;
}

function RulesView({ remote = null, onBack, on = false, rules = null, problem = null, onRetry, onPull, extra = null }) {
  const { t } = useT();
  // 다시 읽을 수 있는 실패는 누르면 다시 읽는 한 줄, 옛 Mac 처럼 다시 읽어도 안 되는 까닭은 글만.
  const onOff = (v) => (v ? t('settings.org.onShort') : t('settings.org.offShort'));
  const kv = (title, value) => <KvRow title={title} value={value} />;
  const n = (v, unit) => (v == null ? '–' : t('mobile.me.rulesValue', { n: v, unit }));
  return (
    <Page title={t('settings.nav.rules')} onBack={onBack} onPull={onPull}>
      {!on ? <Section><p className="section-empty">{t(macWhy(remote))}</p></Section>
        : problem && !rules ? <Section>{problem.retry ? <NotLoadedRow text={problem.text} onRetry={onRetry} /> : <ErrorLine className="section-empty" text={problem.text} />}</Section>
          : !rules ? <Section><p className="section-empty"><Spinner small /> {t('common.loading')}</p></Section> : (
            <>
              <p className="section-foot page-note">{t('mobile.me.rulesFooter')}</p>
              <Section title={t('settings.rules.tasks')}>
                {kv(t('settings.rules.review'), onOff(rules.reviewBeforeShare))}
                {kv(t('settings.rules.auto'), onOff(rules.aiAutoAnswer))}
                {kv(t('settings.rules.flow'), onOff(rules.flowAutoJoin))}
              </Section>
              {/* Mac 설정과 같은 묶음(U-075): 에이전트 작업 · 검색 */}
              {/* 한도가 풀리면 자동으로 이어서 하기(Mac 설정, 폰은 보기만). 옛 Mac 은 이 칸이 없어 묶음을 숨겨요. */}
              {typeof rules.aiAutoResume === 'boolean' ? <Section title={t('settings.rules.agentWork')}>{kv(t('settings.rules.autoResume'), onOff(rules.aiAutoResume))}</Section> : null}
              <Section title={t('settings.rules.search')}>{kv(t('settings.rules.askAi'), onOff(rules.askAi))}</Section>
              <Section title={t('settings.rules.phone')}>
                {kv(t('settings.rules.remote'), onOff(rules.remoteAi))}
                {kv(t('settings.rules.remoteApprove'), onOff(rules.remoteApprovals))}
              </Section>
              <Section title={t('settings.rules.limits')} footer={t('settings.rules.limitsHint')}>
                {kv(t('settings.rules.mySettings'), onOff(rules.investigateWithMySettings))}
                {kv(t('settings.rules.limitAsker'), n(rules.limits?.perAskerPerHour, t('settings.rules.perHour')))}
                {kv(t('settings.rules.limitTotal'), n(rules.limits?.totalPerHour, t('settings.rules.perHour')))}
                {kv(t('settings.rules.limitConcurrent'), n(rules.limits?.concurrent, t('settings.rules.count')))}
                {kv(t('settings.rules.limitUsage'), n(rules.usageWarnAt, '%'))}
              </Section>
            </>
          )}
      {extra}
    </Page>
  );
}

// 설정 › 회사(결정 D9): 회사 전체에 걸리는 설정만(기본 워크스페이스 · 회사 전용 가입). 가입 신청·가입 방식·관리자·숨긴 계정은 설정 › 사용자 관리로.
// 앱 관리자에게는 서버의 회사 목록(도메인 · 구성원 수)을 보기만으로 보여요. 회사 이름은 따로 없어 도메인이 이름이에요.
export function OrgPage({ room, user, toast, onBack }) {
  const { t } = useT();
  const appAdmin = user?.isAdmin === true;
  const [org, setOrg] = useState(null);
  const [companies, setCompanies] = useState(null);
  const [problem, setProblem] = useState('');
  const [homeOpen, setHomeOpen] = useState(false); // 회사 기본 워크스페이스를 바꾸는 시트
  const [askOnly, setAskOnly] = useState(null); // 회사 전용 가입을 켤지(true)·끌지(false) 묻는 중
  const fetchOrg = useCallback(async () => {
    const [o, u] = await Promise.all([room.api('GET', '/api/org'), appAdmin ? room.api('GET', '/api/admin/users') : null]);
    setOrg(o);
    if (u) setCompanies(companiesOf(u.users || []));
    setProblem('');
  }, [room, appAdmin]);
  const load = useCallback(() => fetchOrg().catch(setProblem), [fetchOrg]);
  useEffect(() => { load(); }, [load]);
  // 회사 기본 워크스페이스·회사 전용 가입(Mac 설정 › 회사와 같은 규칙). 옛 서버는 값이 없어 그리지 않아요.
  // 회사 전용을 켜면 관리자가 아닌 회사 계정이 전체 워크스페이스에서 빠지고 회사 워크스페이스 안에서만 지내요. 기본 워크스페이스가 있어야 켤 수 있어요.
  const home = org?.homeSpace || null;
  const onlyOn = org?.settings?.companyOnly === true;
  const willLimit = (org?.members || []).filter((member) => !member.role && !member.companyOnly && member.canScope !== false).length;
  const setOnly = async (on) => {
    await room.api('PATCH', '/api/org/settings', { companyOnly: on });
    haptic('ok');
    await load();
  };
  const myRole = org?.me?.orgRole === 'main' ? t('mobile.me.roleMain') : org?.me?.orgRole === 'sub' ? t('settings.users.subAdmin') : t('mobile.me.roleMember');
  const mine = org && !org.isPublic;
  return (
    <Page title={t('settings.nav.org')} onBack={onBack} onPull={fetchOrg}>
      {problem && !org ? <ErrorState error={problem} onRetry={load} /> : null}
      {!org && !problem ? <Skeleton rows={2} kind="rows" /> : null}
      {mine ? (
        <>
          <Section>
            <InfoRow icon="Building" tone="mono" title={org.domain}
              sub={org.members ? t('mobile.me.orgMembers', { n: org.members.length }) : org.admin ? t('mobile.me.orgAdminIs', { name: org.admin.name }) : t('mobile.me.orgAdminNone')} />
            <KvRow title={t('mobile.me.myRights')} value={myRole} />
          </Section>
          {'homeSpace' in org ? (
            <Section title={t('settings.org.home')} footer={t('settings.org.homeDesc')}>
              {org.me?.canAppoint
                ? <NavRow icon="Layers" tone="mono" title={home ? home.name : t('settings.org.homeNone')} value={t('settings.org.homeChange')} onClick={() => setHomeOpen(true)} />
                : <KvRow title={home ? home.name : t('settings.org.homeNone')} data-org-home />}
            </Section>
          ) : null}
          {'companyOnly' in (org.settings || {}) ? (
            <Section footer={org.me?.canAppoint && !home && !onlyOn ? t('settings.org.companyOnlyNeedHome') : t('settings.org.companyOnlyDesc')}>
              {org.me?.canAppoint
                ? <Switch checked={onlyOn} disabled={!home && !onlyOn} label={t('settings.org.companyOnly')} onChange={(v) => setAskOnly(v)} />
                : <KvRow title={t('settings.org.companyOnly')} value={onlyOn ? t('settings.org.onShort') : t('settings.org.offShort')} />}
            </Section>
          ) : null}
          <Sheet open={homeOpen} title={t('settings.org.homeTitle')} onClose={() => setHomeOpen(false)}>
            {homeOpen ? <OrgHomeForm room={room} org={org} toast={toast} onDone={async () => { setHomeOpen(false); await load(); }} /> : null}
          </Sheet>
          <ConfirmSheet open={askOnly !== null} title={askOnly ? t('settings.org.askCompanyOnly', { n: willLimit }) : t('settings.org.askCompanyOnlyOff')} onClose={() => setAskOnly(null)}
            danger={false} confirm={t('account.login.apply')} onConfirm={async () => { await setOnly(askOnly); setAskOnly(null); }} onError={(e) => toast(errorText(e), 'bad')} />
        </>
      ) : org && !appAdmin ? <Section><InfoRow icon="Building" tone="mono" title={t('mobile.me.orgNone')} sub={t('mobile.me.orgPublic', { domain: org.domain })} /></Section> : null}
      {/* 앱 관리자: 회사 목록(보기만). 한 줄에 도메인과 구성원 수(가입 신청이 있으면 도메인 아래 대기 수), */}
      {appAdmin && companies ? (
        <Section title={t('settings.org.companies')} className="org-companies">
          {companies.length ? companies.map((c) => (
            <KvRow key={c.domain} data-company={c.domain} title={c.domain} sub={c.pending ? t('settings.users.waiting', { n: c.pending }) : null} value={t('mobile.me.orgMembers', { n: c.members })} />
          )) : <p className="section-empty">{t('settings.org.noCompanies')}</p>}
        </Section>
      ) : null}
    </Page>
  );
}

function InfoRow({ icon, tone = 'accent', title, sub }) {
  const Glyph = Icon[icon];
  return (
    <div className="nav-row info-row">
      <span className={`nav-icon ${tone}`} aria-hidden="true"><Glyph size={18} sw={1.8} /></span>
      <span className="nav-text"><span className="nav-title">{title}</span>{sub ? <span className="nav-sub">{sub}</span> : null}</span>
    </div>
  );
}

// 앱 정보: 버전 · 새로운 기능(노트가 있을 때만) · 고객 지원 · 개인정보처리방침 · 이용약관 줄만.
// 고객 지원·정책 링크는 설정 줄(높이 48, 오른쪽 바깥 링크 표시)로 그려 누르는 칸을 44pt 이상으로 둡니다(최종 검토 G14).
const SERVICE_PAGES = [['/support', 'auth.page.support', 'Question'], ['/privacy', 'auth.page.privacy', 'Shield'], ['/terms', 'auth.page.terms', 'Doc']];

export function AboutPage({ onBack, onWhatsNew = null, prefs = null, releases = RELEASES }) {
  const { t } = useT();
  const latest = onWhatsNew ? releases[0] : null;
  const unread = !!latest && notesDot(prefs, latest);
  return (
    <Page title={t('settings.nav.about')} onBack={onBack}>
      <div className="about-hero">
        <MBrand sm />
        <p className="about-name">{BRAND_NAME}</p>
      </div>
      <Section>
        <NavRow static icon="Info" tone="mono" title={t('settings.about.version')} value={pkg.version} />
        {latest ? <NavRow icon="Sparkle" tone="mono" title={t('settings.whatsNew.title')} value={<>{unread ? <NewDot className="nav-new" label={t('settings.whatsNew.unread')} /> : null}</>} onClick={onWhatsNew} /> : null}
        {SERVICE_PAGES.map(([path, label, icon]) => (
          <NavRow key={path} icon={icon} tone="mono" title={t(label)} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(PUBLIC_SITE_ORIGIN + path)} />
        ))}
      </Section>
    </Page>
  );
}
