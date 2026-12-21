// 설정 탭(나): 계정(이름·직함), 비밀번호 바꾸기, 폰 알림, 내 기기 목록과 끝내기, 회사 정보와 가입 승인(회사 관리자),
// 앱 정보, 로그아웃. 설정 첫 화면은 묶음 목록이고 줄을 누르면 한 화면씩 들어갑니다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BRAND_NAME, PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { Avatar, AvatarColors, Busy, Choice, ConfirmSheet, ErrorLine, ErrorState, Field, Header, HelpFold, Icon, NavRow, NotLoadedRow, RetryIcon, Section, Sheet, SheetAction, Skeleton, SlideGroup, Spinner, Switch, errorText, haptic, putPhoto, usePull, useScreenFail } from './parts.jsx';
import { usePhotoPicker } from './AccountPhoto.jsx';
import { Match, Meter } from '@app/components/authParts.jsx';
import { dateText, shortWhen } from '@app/lib/format.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import pkg from '../../package.json';
import AiConsentSettings from './AiConsentSettings.jsx';
import { BlockedList, ReportsList } from './ReportsBlocks.jsx';
import { MBrand } from './brand.jsx';
import { markAdding } from './addAccount.js';
import { OrgHomeForm } from './OrgHome.jsx';
import { MacRowValue } from './SetupMac.jsx';
import { handoffPlace } from '@app/lib/accountDeletion.js';
import { companiesOf } from '@app/lib/org.js';
import { splitDesc } from '@app/lib/descLine.js';
import { useMacs } from './AiParts.jsx';
import { RELEASES } from './SettingsApp.jsx';
import { reasonText } from '@core/isolationReason.mjs';
import { BOT_ALIAS_MAX, isolationRows, aliasProblem, cleanAlias, defaultBotName, withJosa } from '@core/botName.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { connectedInInfo, platformDisconnected, sheetPlatformIds } from '@core/platformPick.mjs';
import { aiLabelOf } from '@app/lib/format.js';
import './settingsAccount.css';
import './settingsFinal.css';
import { cleanTheme } from '@core/settings.mjs';
import { TEXT_SIZES, readTextSize, saveTextSize } from './textSize.js';
import { cleanLanguage } from '@core/i18n/locale.mjs';
import { useT, languageChoices, languageName } from '@app/lib/i18n.jsx';
import { ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent, customAccent, isHexColor } from '@core/accent.mjs';

const TO_JOSA = '으로로'; // hangul-ok: josa pattern read by the ko helper withJosa (never shown)
// 상태 → 사전 이름(언어를 바꾸면 그리는 때 다시 읽어요)
const PUSH_STATE_IDS = ['off', 'denied', 'ask', 'waiting', 'registered', 'failed'];
const PUSH_SHORT_KEY = { off: 'off', ask: 'off', denied: 'off', waiting: 'waiting', registered: 'on', failed: 'failed' };
const pushStateText = (t, state) => (PUSH_STATE_IDS.includes(state) ? t(`mobile.me.pushState.${state}`) : '');
const pushShortText = (t, state) => (PUSH_SHORT_KEY[state] ? t(`mobile.me.pushShort.${PUSH_SHORT_KEY[state]}`) : '');
const ISO_TONE = { ok: 'ok', stale: 'warn', failed: 'bad' };
// 폰 알림의 알림 받는 시간(Mac 설정 › 알림과 같은 값·이름, 서버 pushHours.mjs): '항상'은 시간 제한 없음(값 off)
const PUSH_HOURS_MODES = [['off', 'settings.notify.always'], ['weekdays', 'settings.notify.weekdays'], ['daily', 'settings.notify.daily']];
const ISOLATION_STATE_KEY = { ok: 'stateOk', stale: 'stateStale', failed: 'stateFailed', unknown: 'stateUnknown', missing: 'stateUnknown', checking: 'stateChecking' };

// onPull: 서버에서 읽어 보여 주는 화면은 당겨서 새로 고침(실패하면 앱 맨 위 안내 띠 + ↻, 보이던 값은 그대로). 입력 화면은 주지 않아요.
export function Page({ title, onBack, children, right, tab = false, onPull }) {
  const pull = usePull(onPull);
  const bind = onPull ? pull.bind : undefined;
  const top = onPull ? pull.indicator : null;
  // 설정 탭의 첫 화면: 큰 제목, 뒤로 가기 없음(탭 막대로 오고 감). 안쪽 화면(계정·비밀번호 등)은 한 장씩 쌓입니다.
  if (tab) {
    return (
      <div className="screen tab-screen settings-tab">
        <BigHead title={title} />
        <div className="scroll grouped" {...bind}>{top}<BigTitle title={title} />{children}</div>
      </div>
    );
  }
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} right={right} />
      <div className="scroll grouped" {...bind}>{top}{children}</div>
    </div>
  );
}

// 봇 설정(Mac 설정 › 봇과 같은 내용·같은 값): 별칭(서버 personal_bots), 다른 사람이 내 봇 부르기의 기본값(계정 설정 bot, Mac 과 공유),
// 사용 기록(다른 사람이 부른 횟수, 서버 bot_calls). 대화마다 따로 정하는 것은 대화 정보에서 해요.
// 기본 플랫폼은 Mac 처럼 설정 › 에이전트 › 기본값으로 옮겼어요(DefaultPlatformSection, PH-028).
export function BotPage({ room, user, toast, onBack, onMemory, onAlias, active = true }) {
  const { t } = useT();
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요(별칭 자리에 안내만 보임)
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [usage, setUsage] = useState(null); // null 불러오는 중 · { error } · 서버 묶음
  // 안전 실행 상태 표(Mac 설정 › 봇 › 안전 실행 상태와 같은 표, 2b): Mac 이 계정 상태 botIsolation 에 올린 것을 읽기만 해요. 확인은 Mac 에서 해요.
  const [isolation, setIsolation] = useState(null);
  useEffect(() => {
    let live = true;
    room.api('GET', '/api/me/settings').then((r) => { if (live) setIsolation(r?.settings?.botIsolation?.value || { platforms: [] }); }).catch(() => { if (live) setIsolation({ platforms: [] }); });
    const onEvent = (msg) => { if (msg?.type === 'settings.changed' && msg.key === 'botIsolation' && live) setIsolation(msg.value || { platforms: [] }); };
    room.on('event', onEvent);
    return () => { live = false; room.off('event', onEvent); };
  }, [room]);
  // pulled: 당겨서 새로 고침이면 실패를 던져 맨 위 한 줄로 알리고, 보이던 값은 그대로 둬요.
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
  const defaultName = defaultBotName(user?.name, t);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  return (
    <Page title={t('settings.nav.bot')} onBack={onBack} onPull={supported ? () => load(true) : undefined}>
      {/* 별칭은 줄 하나 → 고치는 화면(머리 [저장]) */}
      <Section>
        {supported ? <NavRow icon="Edit" tone="accent" title={t('settings.bot.cAlias')} value={bot ? (bot.alias || defaultName) : ''} disabled={!bot} onClick={() => onAlias?.()} />
          : <NavRow static chevron={false} title={t('settings.bot.cAlias')} sub={t('settings.bot.noAlias')} />}
      </Section>
      {supported ? (
        <Section title={t('settings.bot.cUsage')} footer={t('mobile.me.usageHint')}>
          {!usage ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.me.usageLoading')}</span></span></div>
            : usage.error ? <NotLoadedRow text={usage.error} onRetry={() => { setUsage(null); return load(); }} />
              : (
                <>
                  <NavRow static chevron={false} title={t('settings.bot.statCalls')} value={t('mobile.me.usageRange', { n7: usage.days7 || 0, n30: usage.days30 || 0 })} />
                  {usage.referee?.n30 > 0 ? <NavRow static chevron={false} title={t('settings.bot.statReferee')} value={t('mobile.me.usageRange', { n7: usage.referee.n7 || 0, n30: usage.referee.n30 || 0 })} /> : null}
                  {usage.chain?.n30 > 0 ? <NavRow static chevron={false} title={t('settings.bot.cChainUsage')} value={t('mobile.me.usageRange', { n7: usage.chain.n7 || 0, n30: usage.chain.n30 || 0 })} /> : null}
                  {people.map((p) => <NavRow key={`p${p.userId}`} static chevron={false} icon="Person" tone="t2" title={p.name || t('settings.bot.unknown')} value={t('settings.bot.times', { n: p.n30 || 0 })} />)}
                  {rooms.map((r) => <NavRow key={`r${r.roomId}`} static chevron={false} icon="Chat" tone="t4" title={r.dm ? t('settings.bot.dm') : r.title == null ? t('settings.bot.leftRoom', { room: t('settings.bot.channels'), dm: false }) : r.title} value={t('settings.bot.times', { n: r.n30 || 0 })} />)}
                  {!usage.days30 && !usage.referee?.n30 && !usage.chain?.n30 ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('settings.bot.usageNone')}</span></span></div> : null}
                </>
              )}
        </Section>
      ) : null}
      <Section title={t('settings.isolation.title')}>
        {!isolation ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.me.isoLoading')}</span></span></div>
          : isolationRows(isolation.platforms).map((r) => {
            // 상태 글은 색으로도 구분(확인함 초록·다시 확인 주황·실패 빨강), 설치 안 된 것은 '설치 안 됨'. 알 수 없는 오류 원문은 줄 아래 '자세히' 안에(점검 PX-035)
            const raw = r.state === 'failed' && !r.reason && r.why ? r.why : '';
            const sub = r.state === 'missing' ? t('mobile.me.isoMissing') : r.state === 'failed' ? (r.reason ? reasonText(r.reason) : t('mobile.me.isoFailedSub')) : r.why || r.version || undefined;
            const value = r.state === 'missing' ? t('mobile.me.isoNotInstalled') : t(`settings.isolation.${ISOLATION_STATE_KEY[r.state] || ISOLATION_STATE_KEY.unknown}`);
            return (
              <React.Fragment key={r.id}>
                <NavRow chevron={false} static lead={<AgentIcon icon={agentIconOf(r.id)} label={aiLabelOf(r.id) || r.id} size={22} />} title={aiLabelOf(r.id) || r.id} sub={sub}
                  value={<span className={`iso-state ${ISO_TONE[r.state] || ''}`.trim()}>{value}</span>} />
                {raw ? <HelpFold className="bot-setting-help iso-raw" title={t('chat.markdown.details')}><p>{raw}</p></HelpFold> : null}
              </React.Fragment>
            );
          })}
        {/* 비어 있다는 안내가 카드의 내용이라 먼저, 설명 접기는 맨 아래(사용 기록·플랫폼 카드와 같은 순서, 점검 R5) */}
        {isolation && !isolation.platforms?.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('mobile.me.isoEmpty')}</span></span></div> : null}
        <HelpFold className="bot-setting-help" title={t('mobile.me.safeHelp')}><p>{t('settings.isolation.help')}</p></HelpFold>
      </Section>
      {user?.features?.sealed === true && onMemory ? (
        <Section title={t('settings.bot.cMemory')} footer={t('mobile.me.memFooter')}>
          <NavRow icon="Bookmark" tone="t3" title={t('settings.bot.cMemory')} sub={t('mobile.me.memSub')} onClick={onMemory} />
        </Section>
      ) : null}
    </Page>
  );
}

// 설정 › 에이전트 › 기본값의 기본 플랫폼(Mac 설정 › 에이전트 맨 위 '기본값'과 같은 자리·이름, 용어집, PH-028. 예전에는 설정 › 봇에 있었어요).
// 봇 기본 플랫폼과 같은 값(서버 bot.platform, 3.5)이라 고정하지 않은 채널·다이렉트 메시지의 봇 플랫폼도 함께 바뀌어요. 봇은 Mac 에서 답하므로 Mac 에서 연결한 플랫폼이어야 해요.
// shared: 공유 설정 값(sharedSettings.js, 서버 값을 받기 전에 처음 보일 때 씀). 옛 서버(features.botPlatform 없음)면 그리지 않아요.
export function DefaultPlatformSection({ room, user, shared, toast }) {
  const { t } = useT();
  const [bot, setBot] = useState(null); // { platform, … } (/api/me/bot)
  const [failed, setFailed] = useState(''); // 읽지 못한 까닭(줄 대신 [다시 시도])
  const loadBot = useCallback(() => room.api('GET', '/api/me/bot').then((b) => { setBot(b.bot); setFailed(''); }, (e) => setFailed(errorText(e))), [room]);
  const [platformOpen, setPlatformOpen] = useState(false);
  // Mac 설정과 같은 규칙: 이 Mac 에 연결한 플랫폼만 고르게 해요. macAis: null = 받는 중, 'off' = Mac 이 꺼졌거나 닿지 않음, 배열 = 받음.
  // Mac 정보는 처음·시트를 열 때·Mac 이 (다시) 켜질 때·앱이 앞으로 돌아올 때 다시 받아요(늦게 켜진 Mac 의 목록이 채워지게).
  const [macAis, setMacAis] = useState(null);
  const platformsOn = user?.features?.botPlatform === true;
  const loadAis = useCallback((manual) => {
    const remote = room.remote;
    if (!platformsOn || !remote?.info) return undefined;
    let live = true;
    if (manual === true) setMacAis(null);
    remote.info().then((v) => { if (live) setMacAis(v?.ais || []); }).catch(() => { if (live) setMacAis('off'); });
    return () => { live = false; };
  }, [room, platformsOn]);
  useEffect(() => {
    if (!platformsOn || !room.remote?.info) return undefined;
    let stop = loadAis();
    const again = () => { stop?.(); stop = loadAis(); };
    room.remote.on?.('macs', again);
    room.on?.('foreground', again);
    return () => { stop?.(); room.remote.off?.('macs', again); room.off?.('foreground', again); };
  }, [room, platformsOn, loadAis]);
  useEffect(() => { if (platformOpen) loadAis(); }, [platformOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const platform = bot?.platform ?? shared?.bot?.platform ?? '';
  const platformName = (id) => (id === 'none' ? t('settings.agents.none') : aiLabelOf(id) || id || t('settings.bot.notChosen'));
  const isOn = connectedInInfo(Array.isArray(macAis) ? macAis : null);
  const gone = Array.isArray(macAis) && platformDisconnected(platform, isOn);
  const setPlatform = async (next) => {
    try {
      const r = await room.api('PUT', '/api/me/bot', { platform: next });
      setBot(r.bot);
      haptic('ok');
      setPlatformOpen(false);
      if (next === 'none') toast(t('settings.bot.platformOff', { none: t('settings.agents.none'), rooms: r.rooms }));
      else toast(t('settings.bot.platformSet', { to: withJosa(platformName(next), TO_JOSA), name: platformName(next), rooms: r.rooms }));
    } catch (e) {
      toast(errorText(e), 'bad');
    }
  };
  useEffect(() => { if (platformsOn) void loadBot(); }, [platformsOn, loadBot]);
  if (!platformsOn) return null;
  return (
    <>
      {failed ? (
        <Section title={t('settings.agents.defaults')}><NotLoadedRow text={failed} onRetry={loadBot} /></Section>
      ) : (
        <Section title={t('settings.agents.defaults')} footer={gone ? t('settings.bot.platformDisconnectedDesc', { name: platformName(platform) }) : undefined}>
          <NavRow icon="Bot" tone="t1" title={t('settings.agents.platform')} value={<>{platform && platform !== 'none' ? <AgentIcon icon={agentIconOf(platform)} label={platformName(platform)} size={14} /> : null}{gone ? t('settings.bot.platformDisconnected', { name: platformName(platform) }) : platformName(platform)}</>} disabled={!bot} onClick={() => setPlatformOpen((v) => !v)} />
          <HelpFold className="bot-setting-help" title={t('mobile.me.platformHelp')}><p>{t('mobile.me.platformFooter', { unset: !!(bot && !platform) })}</p></HelpFold>
        </Section>
      )}
      <Sheet open={platformOpen} onClose={() => setPlatformOpen(false)} title={t('settings.agents.platform')}>
        <Section footer={macAis === 'off' ? t('mobile.me.platformNoMac') : undefined}>
          {macAis === null ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub"><Spinner small /> {t('mobile.me.platformLoading')}</span></span></div> : null}
          {[...sheetPlatformIds(CHAT_PLATFORM_IDS, macAis, platform), 'none'].map((id) => (
            <Choice key={id} name="bot-platform" lead={<AgentIcon icon={id === 'none' ? 'none' : agentIconOf(id)} label={platformName(id)} size={22} />} checked={platform === id} label={platformName(id)} hint={id === platform && gone ? t('settings.bot.platformDisconnected', { name: platformName(id) }) : undefined} onChange={() => { setPlatformOpen(false); if (platform !== id) void setPlatform(id); }} />
          ))}
          {/* Mac 의 플랫폼 목록을 받지 못함: 줄을 누르면 다시 받아요. 오른쪽은 글자 대신 ↻(2026-12-21 소유자: 글자 다시 시도 단추 없이 아이콘) */}
          {macAis === 'off' ? <NavRow title={t('mobile.me.platformNoMacRetry')} value={<Icon.Refresh size={18} />} chevron={false} onClick={() => loadAis(true)} /> : null}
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
  useEffect(() => {
    let live = true;
    room.api('GET', '/api/me/bot').then((b) => { if (live) { setBot(b.bot); setAlias(b.bot.alias || ''); } }).catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [room]);
  const defaultName = defaultBotName(user?.name, t);
  const save = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next, t);
    if (problem) { setError(problem); return; }
    try {
      const r = await room.api('PUT', '/api/me/bot', { alias: next });
      haptic('ok');
      toast(r.bot.alias ? t('settings.bot.renamed', { to: withJosa(r.bot.alias, TO_JOSA), alias: r.bot.alias }) : t('settings.bot.renamedDefault', { name: defaultName }));
      onBack();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const same = !bot || cleanAlias(alias) === (bot.alias || '');
  return (
    <Page title={t('settings.bot.cAlias')} onBack={onBack} right={<Busy className="bar-save" disabled={same} onClick={save}>{t('common.save')}</Busy>}>
      <Section footer={t('settings.bot.aliasDesc', { name: defaultName })}>
        <div className="form-card">
          <Field label={t('settings.bot.cAlias')}>
            <input value={alias} placeholder={defaultName} maxLength={BOT_ALIAS_MAX + 10} disabled={!bot} aria-invalid={!!error || undefined}
              onChange={(e) => { setAlias(e.target.value); setError(''); }} />
          </Field>
        </div>
      </Section>
      {error ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
    </Page>
  );
}

// 화면 테마(맥 설정 › 화면과 같은 값, 계정에 저장해 함께 씀). 미리보기는 글씨 크기 아래 하나, 칸마다 설명은 두지 않아요. 밝기 세 가지, 강조색 아홉 가지와 직접 고르기(docs/design/principles.md 2장). 색 계산은 @core/accent.mjs(맥과 같은 함수).
const THEME_MODES = ['system', 'light', 'dark'];
const ACCENTS = [...ACCENT_PRESETS.map((a) => a.value), 'custom'];
// '직접 고르기'(settings.accent.custom)는 base 의 문구를 이 단계에서는 byte 그대로 둔 것이고, '선택'으로 말씨를 바꾸는 일은 Phase 8 후보예요(키를 동적으로 풀어 screenTerms 가 정적 글로 보지 않음).
const themeSummary = (t, theme) => {
  const now = cleanTheme(theme);
  return `${t(`settings.mode.${THEME_MODES.includes(now.mode) ? now.mode : THEME_MODES[0]}`)} · ${t(`settings.accent.${ACCENTS.includes(now.accent) ? now.accent : ACCENT_PRESETS[0].value}`)}`;
};
const hexOf = (text) => { const t = String(text || '').trim().replace(/^#/, ''); return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : ''; };

export function DisplayPage({ theme, onTheme, onBack }) {
  const { t } = useT();
  const now = cleanTheme(theme);
  const set = (patch) => onTheme({ ...now, ...patch });
  const [textSize, setTextSize] = useState(readTextSize);
  const saved = isHexColor(now.custom) ? now.custom : DEFAULT_CUSTOM_ACCENT;
  // 색 고르개를 끄는 동안과 16진 값을 쓰는 동안은 화면에만 미리 보여 주고, 저장은 확정할 때 한 번만 합니다(서버 설정 저장에 분당 한도가 있음).
  const [live, setLive] = useState('');
  const color = live || saved;
  const result = customAccent(color);
  const [text, setText] = useState(saved.slice(1));
  useEffect(() => { setText(saved.slice(1)); setLive(''); }, [saved]);
  const pickCustom = (hex) => { setLive(''); if (hex === saved && now.accent === 'custom') return; set({ accent: 'custom', custom: hex }); };
  const preview = (hex) => { setLive(hex); applyAccent(document.documentElement, 'custom', hex); };
  const commitText = () => { const h = hexOf(text); if (h) pickCustom(h); else { setText(saved.slice(1)); setLive(''); applyAccent(document.documentElement, now.accent, saved); } };
  // 확정 전에 화면을 나가면 보이던 미리보기를 그때 저장합니다(그대로 두면 화면에만 남고 다시 켜면 이전 색, Mac 과 같음).
  const unsaved = useRef(null);
  // 기본 색을 고른 뒤에는 저장하지 않아요(미리보기가 방금 고른 색을 덮지 않게, Codex 리뷰 PR #74).
  unsaved.current = live && now.accent === 'custom' ? () => pickCustom(live) : null;
  useEffect(() => () => unsaved.current?.(), []);
  // 색 고르개의 확정은 네이티브 change 이벤트입니다(React 의 onChange 는 끄는 내내 불림).
  const pickerRef = useRef(null);
  useEffect(() => {
    const el = pickerRef.current;
    if (!el) return undefined;
    const done = () => pickCustom(el.value.toLowerCase());
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  });
  return (
    <Page title={t('nav.rail.themeMenu')} onBack={onBack}>
      <Section className="seg-section" title={t('settings.appearance.mode')}>
        <div className="text-size-pick">
          {/* '시스템 설정 따르기'는 한 줄로: 그 칸은 글 너비만큼, 나머지 칸이 남은 너비를 나눠요 */}
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('settings.appearance.mode')} style={{ gridTemplateColumns: THEME_MODES.map((m) => (m === 'system' ? 'max-content' : 'minmax(0, 1fr)')).join(' ') }}>
            {THEME_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={now.mode === m} className={now.mode === m ? 'on' : ''}
                onClick={() => { if (now.mode !== m) { haptic('select'); set({ mode: m }); } }}><span style={{ whiteSpace: 'nowrap' }}>{t(`settings.mode.${m}`)}</span></button>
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
          <div className="text-size-preview" aria-hidden="true">
            <span className="text-size-preview-name">{t('mobile.me.previewName')}</span>
            <span className="text-size-preview-line">{t('mobile.me.previewLine')}</span>
          </div>
        </div>
      </Section>
      <Section title={t('settings.accent.label')}>
        <div className="accent-picker" role="radiogroup" aria-label={t('settings.accent.label')} onKeyDown={(e) => {
          // 외부 키보드: 화살표로 옆 색을 고릅니다(고른 칸에만 Tab 이 섬).
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const i = (ACCENTS.findIndex((a) => a === now.accent) + step + ACCENTS.length) % ACCENTS.length;
          if (ACCENTS[i] === 'custom') pickCustom(color); else { setLive(''); set({ accent: ACCENTS[i] }); }
          e.currentTarget.querySelectorAll('[role="radio"]')[i]?.focus();
        }}>
          {/* 견본 aria-label 도 settings.accent.* 라 '직접 고르기' 그대로(Phase 8 후보: 말씨 '선택') */}
          {ACCENTS.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={now.accent === a} tabIndex={now.accent === a ? 0 : -1} className={`accent-swatch accent-${a}`} aria-label={t(`settings.accent.${a}`)}
              onClick={() => { haptic('select'); if (a === 'custom') pickCustom(color); else { setLive(''); set({ accent: a }); } }}>
              <span className="accent-dot" style={a === 'custom' ? { '--c': color } : undefined} aria-hidden="true" /><span className="accent-name">{a === 'custom' ? t('mobile.me.accentCustom') : t(`settings.accent.${a}`)}</span>
            </button>
          ))}
        </div>
        {now.accent === 'custom' ? (
          <div className="accent-edit">
            <label className="accent-pick"><input ref={pickerRef} type="color" value={color} aria-label={t('settings.accent.pick')} onChange={(e) => preview(e.target.value.toLowerCase())} /></label>
            <span className="accent-hash" aria-hidden="true">#</span>
            <input className={`accent-hex${text && !hexOf(text) ? ' bad' : ''}`} type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={7} value={text} aria-label={t('settings.accent.hex')} aria-invalid={!!text && !hexOf(text)} placeholder="e0527a"
              onChange={(e) => { setText(e.target.value); const h = hexOf(e.target.value); if (h) preview(h); }} onBlur={commitText} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitText(); } }} />
            <span className="accent-preview" aria-hidden="true"><i style={{ background: result.light }} /><i style={{ background: result.dark }} /></span>
            {result.adjusted ? <span className="accent-note" role="status">{t('settings.accent.adjusted')}</span> : null}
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
    </Page>
  );
}

// 언어(맥 설정 › 화면의 언어와 같은 값, 계정에 저장해 함께 씀): 자동(기기 따름) + 등록된 언어 팩. 언어 이름은 팩의 meta.name(그 언어 글자로)이에요.
export function LanguagePage({ language, onLanguage, onBack }) {
  const { t } = useT();
  const now = cleanLanguage(language);
  return (
    <Page title={t('settings.language.title')} onBack={onBack}>
      <Section footer={t('settings.language.hintPhone')}>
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

export default function Settings({ room, push, user, org, onGo, onBack, toast, tab = false, active = true, theme = null, language = 'auto', onReplaySetup = null, connLost = false }) {
  const { t } = useT();
  const [out, setOut] = useState(false);
  const state = usePushState(push);
  // 앱 관리자: Mac 설정 › 사용자 관리 줄처럼 승인 기다리는 사람 수를 줄에 표시(설정 탭을 열 때 한 번 읽음)
  const [waiting, setWaiting] = useState(0);
  // 회사 관리자: 회사 가입 신청 수도 사용자 관리 줄의 배지로(가입 신청은 사용자 관리 한 곳, D9)
  const [orgWaiting, setOrgWaiting] = useState(0);
  const [accountsKey, setAccountsKey] = useState(0);
  // 앱 관리자: 새 의견·새 신고 수도 줄 배지로(Mac 설정과 같음)
  const [newFeedback, setNewFeedback] = useState(0);
  const [newReports, setNewReports] = useState(0);
  const loadCounts = useCallback(async () => {
    const jobs = [];
    if (user.isAdmin) jobs.push(room.api('GET', '/api/admin/users').then((r) => setWaiting((r.users || []).filter((u) => u.status === 'pending').length)));
    if (user.isAdmin) jobs.push(room.api('GET', '/api/feedback').then((r) => setNewFeedback((r.items || []).filter((x) => x.status === 'new').length)).catch(() => {}));
    if (user.isAdmin && user.moderationReports === true) jobs.push(room.api('GET', '/api/admin/reports?status=new').then((r) => setNewReports((r.items || []).length)).catch(() => {}));
    if (org?.me?.orgAdmin) jobs.push(room.api('GET', '/api/org/pending').then((r) => setOrgWaiting((r.users || []).length)));
    await Promise.all(jobs);
  }, [room, user.isAdmin, user.moderationReports, org?.me?.orgAdmin]);
  useEffect(() => { if (active) loadCounts().catch(() => {}); }, [loadCounts, active]); // 설정 탭을 열 때마다(탭은 숨겨 둔 채 유지돼요)
  const refresh = async () => { setAccountsKey((n) => n + 1); await loadCounts(); };
  const company = org && !org.isPublic ? org.domain : '';
  const orgAdmin = !!company && org?.me?.orgAdmin === true;
  return (
    <Page title={t('settings.title')} onBack={onBack} tab={tab} onPull={refresh}>
      {/* 프로필은 큰 유리 카드 하나(글라스 시안 PhoneSettings) */}
      <Section className="profile-section">
        <button type="button" className="profile-card" onClick={() => { haptic('tap'); onGo('settings.account'); }} aria-label={t('mobile.me.accountOpen', { name: user.name, email: user.email })}>
          <Avatar id={user.id} name={user.name} tone={user.tone} photoV={user.photoV} size="xl" />
          <span className="profile-text">
            <span className="profile-name">{user.name}</span>
            <span className="profile-sub">{user.email}</span>
          </span>
          <Icon.Right size={16} className="nav-chev" />
        </button>
      </Section>
      {/* 묶음 6개(일반 · 봇과 에이전트 · 계정과 보안 · 관리 · 앱 · 계정 추가와 로그아웃), 줄 아이콘은 색 타일 없이 흑백(mono) */}
      <Section title={t('mobile.me.general')}>
        <NavRow icon="Contrast" tone="mono" title={t('nav.rail.themeMenu')} value={themeSummary(t, theme)} onClick={() => onGo('settings.display')} />
        <NavRow icon="Compass" tone="mono" title={t('settings.language.title')} value={cleanLanguage(language) === 'auto' ? t('settings.mode.system') : languageName(cleanLanguage(language), t)} onClick={() => onGo('settings.language')} />
        <NavRow icon="Bell" tone="mono" title={t('mobile.me.pushTitle')} value={state === 'denied' || state === 'failed' ? <span className="nav-warn">{pushShortText(t, state)}</span> : pushShortText(t, state)} onClick={() => onGo('settings.push')} />
      </Section>
      {/* 봇: 별칭·다른 사람이 내 봇 부르기·사용 기록. Mac 설정 › 봇과 같은 값이에요. */}
      <Section title={t('settings.group.agents')}>
        <NavRow icon="Laptop" tone="mono" title={t('mobile.mac.title')} value={<MacRowValue remote={room?.remote} connLost={connLost} />} onClick={() => onGo('settings.mac')} />
        <NavRow icon="Bot" tone="mono" title={t('settings.nav.bot')} onClick={() => onGo('settings.bot')} />
        {/* 작업 공간 규칙은 보기만(PR-07). Mac 과 같은 이름·아이콘 */}
        {room?.remote || user.isAdmin ? <NavRow icon="Sparkle" tone="mono" title={t('settings.nav.rules')} onClick={() => onGo('settings.rules')} /> : null}
        {/* 에이전트: 보기 방식(이 폰) · 내 Mac 의 연결 · 에이전트 전송 동의를 한 화면에 묶어요(Mac 설정 › 에이전트와 같은 묶음, 2026-12-16 소유자). 보기 방식은 Mac 없이도 바꿀 수 있어 늘 보여요 */}
        <NavRow icon="Link" tone="mono" title={t('settings.nav.ai')} onClick={() => onGo('settings.agents')} />
      </Section>
      <Section title={t('mobile.me.security')}>
        <NavRow icon="Lock" tone="mono" title={t('account.login.change')} onClick={() => onGo('settings.password')} />
        <NavRow icon="Phone" tone="mono" title={t('mobile.me.devices')} onClick={() => onGo('settings.devices')} />
        <ReplacementRequests room={room} toast={toast} active={active} />
        {user.userBlocks === true && <NavRow icon="PersonRemove" tone="mono" title={t('settings.nav.blocked')} onClick={() => onGo('settings.blocked')} />}
        {user.moderationReports === true && <NavRow icon="Flag" tone="mono" title={t('settings.nav.reports')} onClick={() => onGo('settings.reports')} />}
      </Section>
      {company || user.isAdmin ? <Section title={t('settings.group.admin')}>
        {/* Mac 설정의 관리 묶음과 같은 차례: 회사(회사가 있거나 앱 관리자) · 사용자 관리(앱 관리자·회사 관리자) · 받은 의견 · 신고 관리 */}
        <NavRow icon="Building" tone="mono" title={t('settings.nav.org')} value={company} onClick={() => onGo('org')} />
        {user.isAdmin || orgAdmin ? <NavRow icon="People" tone="mono" title={t('settings.nav.users')} badge={(user.isAdmin ? waiting : 0) + (orgAdmin ? orgWaiting : 0)} onClick={() => onGo('settings.users', waiting || orgWaiting ? { focus: 'pending' } : undefined)} /> : null}
        {user.isAdmin ? <NavRow icon="Chat" tone="mono" title={t('settings.nav.feedback')} badge={newFeedback} onClick={() => onGo('settings.feedbackAdmin')} /> : null}
        {user.isAdmin && user.moderationReports === true ? <NavRow icon="Flag" tone="mono" title={t('settings.nav.moderation')} badge={newReports} onClick={() => onGo('settings.moderation')} /> : null}
      </Section> : null}
      <Section title={t('settings.group.app')}>
        <NavRow icon="Info" tone="mono" title={t('settings.nav.about')} value={`${pkg.version}`} onClick={() => onGo('settings.about')} />
        <NavRow icon="Chat" tone="mono" title={t('nav.rail.feedback')} onClick={() => onGo('settings.feedback')} />
        {onReplaySetup ? <NavRow icon="Sparkle" tone="mono" title={t('mobile.me.replaySetup')} onClick={onReplaySetup} /> : null}
      </Section>
      {/* 계정 추가·바꾸기와 로그아웃은 맨 아래 한 묶음. 로그아웃 설명은 확인 시트에만 */}
      <Section className="accounts-section">
        <AccountSwitch key={accountsKey} room={room} toast={toast} />
        <NavRow title={t('account.signOut')} danger onClick={() => setOut(true)} />
      </Section>
      {/* 로그아웃 확인: Mac 확인 창과 같은 틀 — 제목 + 설명, [취소] [로그아웃](빨강 채움) */}
      <ConfirmSheet open={out} onClose={() => setOut(false)} title={t('mobile.me.logoutAsk')} note={t('mobile.me.logoutNote')}
        confirm={t('account.signOut')} onConfirm={() => room.logout()} onError={(e) => toast(errorText(e), 'bad')} />
    </Page>
  );
}

function ReplacementRequests({ room, toast, active = true }) {
  const { t } = useT();
  const [requests, setRequests] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => room.keyReplacementRequests?.().then((out) => setRequests(out?.requests || [])).catch(() => setRequests([])), [room]);
  useEffect(() => {
    if (!active) return undefined; // 설정 탭이 숨은 동안은 묻지 않아요
    load();
    const interval = setInterval(() => { if (!document.hidden) load(); }, 6000); // 앱이 뒤로 가 있으면 건너뜀(AiLimits 와 같음)
    return () => clearInterval(interval);
  }, [load, active]);
  if (!requests.length) return null;
  const approve = async () => {
    setBusy(true);
    try { await room.approveKeyReplacement(selected.requestId); toast(t('mobile.me.approvedToast')); setSelected(null); await load(); }
    catch (error) { toast(errorText(error), 'bad'); }
    finally { setBusy(false); }
  };
  const reject = async () => {
    setBusy(true);
    try { await room.rejectKeyReplacement(selected.requestId); toast(t('mobile.me.declinedToast')); setSelected(null); await load(); }
    catch (error) { toast(errorText(error), 'bad'); }
    finally { setBusy(false); }
  };
  return <>
    <NavRow icon="Shield" tone="warn" title={t('settings.newDevice.title')} value={t('mobile.me.requestCount', { n: requests.length })} onClick={() => setSelected(requests[0])} />
    <Sheet open={!!selected} onClose={() => { if (!busy) setSelected(null); }} title={t('settings.newDevice.title')}>
      {selected && <>
        <p className="sheet-note">{t('settings.newDevice.desc')}</p>
        <p className="sheet-note">{selected.device ? t('settings.newDevice.reported', { device: selected.device }) : t('settings.newDevice.unknown')}</p>
        <div className="sheet-actions">
          <Busy className="btn lg danger" disabled={busy} onClick={reject}>{t('ui.reject')}</Busy>
          <Busy className="btn lg primary" disabled={busy} onClick={approve}>{t('ui.approve')}</Busy>
        </div>
      </>}
    </Sheet>
  </>;
}

export function AiPermissionsPage({ room, user, rooms, spaces, spaceId, onBack }) {
  const { t } = useT();
  return (
    <Page title={t('composer.consent.heading')} onBack={onBack}>
      <AiConsentSettings key={`${room.epoch}:${user.id}`} session={room} user={user} rooms={rooms} spaces={spaces} spaceId={spaceId} />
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
export function ModerationPage({ room, onBack }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  const [slot, setSlot] = useState(null);
  return <Page title={t('settings.nav.moderation')} onBack={onBack} onPull={() => pullRef.current?.()} right={<span className="bar-slot" ref={setSlot} />}><p className="page-lead">{t('settings.moderationSub')}</p><ReportsList api={api} admin pullRef={pullRef} filterSlot={slot} /></Page>;
}
export function BlocksPage({ room, onBack, toast }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  return <Page title={t('settings.nav.blocked')} onBack={onBack} onPull={() => pullRef.current?.()}><BlockedList api={api} toast={toast} pullRef={pullRef} /></Page>;
}

/** 계정 전환: 이 폰에 로그인해 둔 다른 계정으로 비밀번호 없이 바꾸고, 다른 계정을 추가합니다(지금 계정은 로그아웃하지 않고 세워 둠). */
function AccountSwitch({ room, toast }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [expired, setExpired] = useState({}); // 로그인이 끝난 세워 둔 계정 { [key]: true } → '다시 로그인' 배지(로그인 화면과 같음)
  useEffect(() => {
    room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([]));
    room.accountsExpired?.().then((r) => setExpired(r || {})).catch(() => {});
  }, [room]);
  const fail = (e) => toast(errorText(e), 'bad');
  const pick = async (a) => {
    const r = await room.switchTo(a.key);
    if (r.status !== 'ok') toast(r.status === 'offline' ? t('mobile.me.offline') : t('nav.app.acctExpired'), 'bad');
  };
  return (
    <>
      {list.map((a) => (
        <Busy key={a.key} className="nav-row" onClick={() => pick(a)} onError={fail}>
          <Avatar id={a.userId} name={a.name || a.email} size="sm" />
          <span className="nav-text"><span className="nav-title">{a.name || a.email}</span><span className="nav-sub">{a.email}</span></span>
          {expired[a.key] ? <span className="chip warn">{t('mobile.auth.relogin')}</span> : null}
          <Icon.Right size={16} className="nav-chev" />
        </Busy>
      ))}
      {/* 예전의 '계정 전환' 묶음 설명은 줄 아래 한 줄로 줄였어요 */}
      <Busy className="nav-row" onClick={async () => { markAdding((await room.accounts()).find((a) => a.current)?.key); await room.park(); }} onError={fail}>
        <span className="nav-icon mono" aria-hidden="true"><Icon.PersonAdd size={18} /></span>
        <span className="nav-text"><span className="nav-title">{t('nav.rail.addAccount')}</span><span className="nav-sub">{t('mobile.me.addAccountSub')}</span></span>
      </Busy>
    </>
  );
}

export function AccountPage({ room, user, onUser, toast, onBack, onDelete }) {
  const { t } = useT();
  const [name, setName] = useState(user.name || '');
  const [tone, setTone] = useState(user.tone ?? null);
  const [title, setTitle] = useState(user.title || '');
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
  const dirty = tone !== (user.tone ?? null) || name.trim() !== user.name || title.trim() !== (user.title || '') || statusText.trim() !== (user.statusText || '').trim() || photo !== undefined;
  const changed = !!name.trim() && dirty;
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
      toast(hidden ? t('settings.selfHide.hidden') : t('settings.selfHide.shown'));
    } catch (e) {
      setSelfHidden(!hidden);
      toast(errorText(e), 'bad');
    } finally {
      setHideBusy(false);
    }
  };
  // 되돌리기: 저장하지 않은 칸·색·사진을 마지막으로 저장한 값으로(Mac 계정의 [되돌리기])
  const revert = () => { haptic('tap'); setName(user.name || ''); setTitle(user.title || ''); setStatusText(user.statusText || ''); setTone(user.tone ?? null); setPhoto(undefined); setPhotoError(''); };
  const save = async () => {
    const sentPhoto = photo;
    const out = await room.api('PATCH', '/api/me', { name: name.trim(), title: title.trim(), statusText: statusText.trim(), ...(tone !== (user.tone ?? null) ? { tone } : {}), ...(photo !== undefined ? { photo } : {}) });
    if (sentPhoto) putPhoto(out.user.id, out.user.photoV, sentPhoto);
    setPhoto((p) => (p === sentPhoto ? undefined : p));
    // 서버가 정리해 저장한 값으로 칸을 맞춰요(보이지 않는 글자·겹친 빈칸을 뺀 값). 그래야 저장한 뒤에도 '저장 안 함'으로 남지 않아요.
    setName(out.user.name || ''); setTitle(out.user.title || ''); setStatusText(out.user.statusText || ''); setTone(out.user.tone ?? null);
    onUser(out.user);
    haptic('ok');
    toast(t('mobile.me.saved'));
  };
  return (
    <Page title={t('settings.nav.account')} onBack={onBack}
      right={<Busy className="bar-save" disabled={!changed} onClick={save} onError={(e) => toast(errorText(e), 'bad')}>{t('common.save')}</Busy>}>
      {/* 얼굴을 누르면 사진·색 시트(사진 선택 · 사진 지우기 · 색 여섯 개), 저장은 머리 오른쪽 [저장] */}
      <div className="profile-hero">
        <button type="button" className="profile-pic" onClick={() => { haptic('tap'); setLook(true); }} aria-label={t('account.profile.photoAndColor')}>
          <Avatar id={user.id} name={name || user.name} tone={tone} photoV={user.photoV} photo={photo} size="xl" />
          <span className="profile-pic-edit" aria-hidden="true"><Icon.Camera size={16} /></span>
        </button>
        {photoError ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {photoError}</p> : null}
        {photoNode}
      </div>
      <Sheet open={look} onClose={() => setLook(false)} title={t('account.profile.photoAndColor')}>
        <SheetAction icon="Image" onClick={() => { setLook(false); pickPhoto(); }}>{t('account.profile.pickPhoto')}</SheetAction>
        {hasPhoto ? <SheetAction icon="Trash" danger onClick={() => { setLook(false); setPhoto(''); }}>{t('account.profile.removePhoto')}</SheetAction> : null}
        <div className="look-colors"><AvatarColors value={tone ?? (Number(user.id) || 0) % 6} onChange={setTone} /></div>
      </Sheet>
      <Section className="account-card" footer={t('mobile.me.photoNote')}>
        <div className="form-card">
          <Field label={t('account.profile.name')} hint={`${name.length}/30`}><input value={name} maxLength={30} aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          {!name.trim() ? <p className="field-error" role="alert">{t('account.profile.nameRequired')}</p> : null}
          <Field label={t('mobile.me.titleOptional')} hint={`${title.length}/30`}><input value={title} maxLength={30} placeholder={t('account.profile.titlePh')} onChange={(e) => setTitle(e.target.value)} autoComplete="organization-title" /></Field>
          <dl className="account-email"><dt className="field-label">{t('account.profile.email')}</dt><dd>{user.email}</dd></dl>
          <Field label={t('mobile.me.statusOptional')} hint={`${statusText.length}/60`}><input value={statusText} maxLength={60} placeholder={t('account.profile.statusPh')} onChange={(e) => setStatusText(e.target.value)} /></Field>
          {dirty ? <p className="account-dirty" role="status"><i aria-hidden="true" />{t('account.profile.dirty')}<button type="button" className="link-btn" onClick={revert}>{t('account.profile.revert')}</button></p> : null}
        </div>
      </Section>
      {user.features?.selfHide === true ? (
        <Section title={t('settings.selfHide.title')}>
          <Switch checked={selfHidden} disabled={hideBusy} label={t('settings.selfHide.label')}
            hint={splitDesc(t('settings.selfHide.desc')).line} onChange={changeHidden} />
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
export function AccountDeletionPage({ room, onBack, onGo }) {
  const { t } = useT();
  const [handoffs, setHandoffs] = useState(null);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(() => room.hasPendingAccountDeletion());
  const load = useCallback(async () => {
    setProblem('');
    try {
      const out = await room.api('GET', '/api/me/account-deletion');
      setHandoffs(out.handoffs || []);
    } catch (error) { setProblem(errorText(error)); }
  }, [room]);
  useEffect(() => { if (!uncertain) load(); }, [load, uncertain]);
  // 넘겨야 할 권한이 남아 있을 때 다시 확인은 당겨서(설정 하위 화면 공통). 그래도 남아 있으면 '다시 확인했어요.' 한 줄.
  const recheck = async () => {
    const out = await room.api('GET', '/api/me/account-deletion');
    const left = out.handoffs || [];
    setHandoffs(left);
    setProblem('');
    setNotice(left.length ? t('account.deletion.rechecked') : '');
  };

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
      if (error.code === 'account_deletion_handoff' && Array.isArray(error.detail?.handoffs)) setHandoffs(error.detail.handoffs);
      const pending = room.hasPendingAccountDeletion();
      setUncertain(pending);
      setProblem(pending && error.code !== 'deletion_cleanup' ? t('account.deletion.noAnswer') : errorText(error));
    } finally {
      setPassword('');
      setConfirmed(false);
      setBusy(false);
    }
  };
  const check = async () => {
    const result = await room.checkAccountDeletion();
    if (result?.state === 'not_received' || !result) {
      setUncertain(false);
      setProblem('');
      if (result) setNotice(t('account.deletion.notReceived'));
    }
  };
  return (
    <Page title={t('account.deletion.card')} onBack={busy ? undefined : onBack} onPull={!uncertain && handoffs?.length ? recheck : undefined}>
      <Section title={t('mobile.me.delItems')}>
        <div className="account-deletion-details">
          <p>{t('account.deletion.cardDesc1')}</p>
          <p>{t('account.deletion.cardDesc2')}</p>
        </div>
      </Section>
      {/* 넘길 권한 목록을 읽지 못함(handoffs 가 아직 없음): 실패 글 옆 ↻ 로 다시 읽어요(Mac 계정 삭제 창과 같음, 2026-12-21 소유자: 글자 다시 시도 단추 없이 아이콘) */}
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {handoffs === null && !uncertain ? <span>{problem} <RetryIcon onClick={load} /></span> : problem}</p> : null}
      {notice ? <p className="lead-note" role="status">{notice}</p> : null}
      {uncertain ? (
        <div className="page-actions">
          <Busy className="btn wide" onClick={check} onError={(error) => setProblem(errorText(error))}>{t('account.deletion.checkResult')}</Busy>
        </div>
      ) : handoffs === null ? (
        problem ? null : <Skeleton rows={3} kind="rows" />
      ) : handoffs.length ? (
        <>
          <Section title={t('account.deletion.handoffTitle')} footer={t('mobile.me.delPullHint')}>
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

// [바꾸기]를 켤 때: Mac 설정과 같은 조건(지금 비밀번호 · 최소 글자 수 · 두 칸 같음, PH-010). 까닭은 칸 아래 Meter·Match 가 이미 보여 줘요.
export const passwordReady = ({ current, next, again, min }) => !!current && next.length >= (min || 6) && next === again;

export function PasswordPage({ room, toast, onBack }) {
  const { t } = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState('');
  const [min, setMin] = useState(0); // 서버가 정한 최소 글자 수(가입 화면과 같은 안내, 강도 막대 아래 한 번만)
  useEffect(() => {
    let active = true;
    room.health().then((health) => { if (active) setMin(Number(health.passwordMin) || 6); }).catch(() => {});
    return () => { active = false; };
  }, [room]);
  const change = async () => {
    setProblem('');
    if (next !== again) throw new Error(t('auth.pwDiffer'));
    await room.api('PATCH', '/api/me', { currentPassword: current, newPassword: next });
    setCurrent(''); setNext(''); setAgain('');
    haptic('ok');
    toast(t('mobile.me.pwChanged'));
  };
  return (
    <Page title={t('account.login.change')} onBack={onBack}>
      <Section footer={t('mobile.me.pwFooter')}>
        <div className="form-card">
          <Field label={t('account.login.current')}><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label={t('account.login.next')}><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /><Meter pw={next} min={min || 6} /></Field>
          <Field label={t('auth.pwConfirm')}><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /><Match a={next} b={again} /></Field>
        </div>
      </Section>
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      <div className="page-actions">
        <Busy className="btn primary wide lg" disabled={!passwordReady({ current, next, again, min })} onClick={change} onError={(e) => setProblem(errorText(e))}>{t('account.login.apply')}</Busy>
      </div>
    </Page>
  );
}

export function PushPage({ room, push, toast, onBack }) {
  const { t } = useT();
  const [prefs, setPrefs] = useState(null);
  const [problem, setProblem] = useState('');
  const state = usePushState(push);
  const fetchPrefs = useCallback(() => room.api('GET', '/api/me/push-prefs').then((r) => { setPrefs(r.prefs); setProblem(''); }), [room]);
  useEffect(() => { fetchPrefs().catch((e) => setProblem(errorText(e))); }, [fetchPrefs]);
  const save = async (patch) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const before = prefs;
    setPrefs((p) => ({ ...p, ...patch }));
    try {
      const out = await room.api('PATCH', '/api/me/push-prefs', { ...patch, ...(tz ? { tz } : {}) });
      setPrefs(out.prefs);
    } catch (e) { setPrefs(before); toast(errorText(e), 'bad'); }
  };
  const sendTest = async () => {
    const r = await room.api('POST', '/api/me/push/test');
    if (r?.sent) { haptic('ok'); toast(t('mobile.me.pushTestSent')); return; }
    toast(t(r?.reason === 'off' ? 'mobile.me.pushTestOff' : 'mobile.me.pushTestNoDevice'), 'bad');
  };
  const unavailable = state === 'off'; // 이 빌드에서 알림을 쓸 수 없으면 위 안내 한 줄만 둬요
  return (
    <Page title={t('mobile.me.pushTitle')} onBack={onBack} onPull={async () => { await fetchPrefs(); }}>
      <div className={`state-card ${state}`}>
        <Icon.Bell size={20} />
        <span>{pushStateText(t, state)}</span>
      </div>
      {state === 'ask' ? <div className="page-actions"><Busy className="btn primary wide lg" onClick={() => push.allow()} onError={(e) => toast(errorText(e), 'bad')}>{t('mobile.me.pushAllow')}</Busy></div> : null}
      {/* 이 빌드에서 폰 알림을 쓸 수 없으면 위 한 줄만 보여요(아래 칸은 숨김) */}
      {problem && !prefs && !unavailable ? <ErrorState text={problem} onRetry={() => { setProblem(''); return fetchPrefs().catch((e) => setProblem(errorText(e))); }} /> : null}
      {!prefs && !problem && !unavailable ? <Skeleton rows={4} kind="rows" /> : null}
      {prefs && !unavailable ? (
        <>
          <Section>
            <Switch checked={prefs.enabled} onChange={(v) => save({ enabled: v })} label={t('mobile.me.pushReceive')} />
          </Section>
          <Section title={t('mobile.me.pushWhat')}>
            <Choice name="scope" checked={prefs.scope === 'important'} disabled={!prefs.enabled} onChange={() => save({ scope: 'important' })} label={t('mobile.me.pushImportant')} hint={t('mobile.me.pushImportantHint')} />
            <Choice name="scope" checked={prefs.scope === 'all'} disabled={!prefs.enabled} onChange={() => save({ scope: 'all' })} label={t('mobile.me.pushAll')} />
          </Section>
          {/* 내 에이전트(Mac 이 알림): 끝남 · 나를 기다림. Mac 설정 › 알림의 폰 알림 두 칸과 같은 값 */}
          <Section title={t('mobile.me.pushAgents')}>
            <Switch checked={prefs.agentDone !== false} disabled={!prefs.enabled} onChange={(v) => save({ agentDone: v })} label={t('mobile.me.pushAgentDone')} hint={t('mobile.me.pushAgentDoneHint')} />
            <Switch checked={prefs.agentNeedsYou !== false} disabled={!prefs.enabled} onChange={(v) => save({ agentNeedsYou: v })} label={t('mobile.me.pushAgentNeedsYou')} hint={t('mobile.me.pushAgentNeedsYouHint')} />
          </Section>
          {/* Mac 설정 › 알림과 같은 두 칸(PH-027): 방해 금지 = 바로 켜고 끄기, 알림 받는 시간 = 항상·평일만·매일 + 시작·끝 시각(계정에 한 값, 내 폰 모두 같음).
              옛 서버(hours 없음)는 예전 방해 금지 시간 칸 그대로 */}
          {prefs.hours ? (
            <>
              <Section>
                <Switch checked={!!prefs.dnd} disabled={!prefs.enabled} onChange={(v) => save({ dnd: v })} label={t('settings.notify.dnd')} hint={t('mobile.me.pushDndHint')} />
              </Section>
              <Section title={t('settings.notify.hours')} footer={t('mobile.me.pushHoursHint')}>
                {PUSH_HOURS_MODES.map(([mode, key]) => (
                  <Choice key={mode} name="push-hours" checked={prefs.hours.mode === mode} disabled={!prefs.enabled} onChange={() => save({ hours: { ...prefs.hours, mode } })} label={t(key)} />
                ))}
                {prefs.hours.mode !== 'off' ? (
                  <div className="time-row">
                    <label><span>{t('settings.notify.start')}</span><input type="time" value={prefs.hours.start} disabled={!prefs.enabled} onChange={(e) => e.target.value && save({ hours: { ...prefs.hours, start: e.target.value } })} /></label>
                    <label><span>{t('settings.notify.end')}</span><input type="time" value={prefs.hours.end} disabled={!prefs.enabled} onChange={(e) => e.target.value && save({ hours: { ...prefs.hours, end: e.target.value } })} /></label>
                  </div>
                ) : null}
              </Section>
              <Section>
                <Switch checked={prefs.deferToMac} disabled={!prefs.enabled} onChange={(v) => save({ deferToMac: v })} label={t('mobile.me.pushDefer')} hint={t('mobile.me.pushDeferHint')} />
              </Section>
            </>
          ) : (
            <Section title={t('mobile.me.pushQuiet')}>
              <Switch checked={!!prefs.quiet} disabled={!prefs.enabled} onChange={(v) => save({ quiet: v ? { from: '22:00', to: '08:00' } : null })} label={t('mobile.me.pushQuietTime')} hint={prefs.quiet ? t('mobile.me.pushQuietOn', { from: prefs.quiet.from, to: prefs.quiet.to }) : t('mobile.me.pushQuietOff')} />
              {prefs.quiet ? (
                <div className="time-row">
                  <label><span>{t('mobile.me.pushFrom')}</span><input type="time" value={prefs.quiet.from} disabled={!prefs.enabled} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.to && save({ quiet: { ...prefs.quiet, from: e.target.value } })} /></label>
                  <label><span>{t('mobile.me.pushTo')}</span><input type="time" value={prefs.quiet.to} disabled={!prefs.enabled} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.from && save({ quiet: { ...prefs.quiet, to: e.target.value } })} /></label>
                </div>
              ) : null}
              <Switch checked={prefs.deferToMac} disabled={!prefs.enabled} onChange={(v) => save({ deferToMac: v })} label={t('mobile.me.pushDefer')} hint={t('mobile.me.pushDeferHint')} />
            </Section>
          )}
          {/* [시험 알림](Mac 설정 › 알림과 같은 이름): 이 폰에 실제로 한 번 보내 닿는지 봐요(30초에 한 번) */}
          {state === 'registered' ? (
            <Section footer={t('mobile.me.pushTestHint')}>
              <div className="push-test"><Busy className="btn" disabled={!prefs.enabled} onClick={sendTest} onError={(e) => toast(errorText(e), 'bad')}>{t('settings.notify.test')}</Busy></div>
            </Section>
          ) : null}
          <p className="lead-note"><Icon.Lock size={16} /> {t('mobile.me.pushPrivacy')}</p>
        </>
      ) : null}
    </Page>
  );
}

function DeviceText({ d }) {
  const { t } = useT();
  return <>
    <span className="kind-icon gray" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
    <span className="note-text">
      <span className="note-title">{d.device || (d.client === 'mobile' ? t('account.devices.phone') : 'Mac')}{d.current ? <span className="chip accent">{t('mobile.me.devThis')}</span> : null}</span>
      <span className="note-sub">{t('account.devices.sub', { mobile: d.client === 'mobile', current: false, last: shortWhen(d.lastSeen), push: !!d.push })}</span>
      <span className="note-sub">{t('mobile.me.devFirstLogin', { at: dateText(d.createdAt) })}</span>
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
  const [list, setList] = useState(null);
  const [ask, setAsk] = useState(null); // 로그아웃시킬 기기(확인 시트)
  const [acts, setActs] = useState(null); // 동작 시트를 연 기기(Mac 의 ⋯ 메뉴와 같은 목록)
  const [renaming, setRenaming] = useState(null); // 이름을 바꿀 기기
  const [problem, setProblem] = useState('');
  const fetchList = useCallback(() => room.api('GET', '/api/me/devices').then((r) => { setList(r.devices); setProblem(''); }), [room]);
  const load = useCallback(() => fetchList().catch((e) => setProblem(errorText(e))), [fetchList]);
  useEffect(() => { load(); }, [load]);
  // 내 다른 기기에서 이름을 바꾸면 서버가 devices.changed 를 보내요: 다시 읽어요.
  useEffect(() => {
    const onEvent = (m) => { if (m?.type === 'devices.changed') fetchList().catch(() => {}); };
    room.on?.('event', onEvent);
    return () => room.off?.('event', onEvent);
  }, [room, fetchList]);
  const renamed = () => {
    setRenaming(null);
    haptic('ok');
    toast(t('account.devices.renamed'));
    return load();
  };
  const end = async (d) => {
    await room.api('DELETE', `/api/me/devices/${d.id}`);
    if (d.current) return room.expire('device_removed');
    haptic('ok');
    toast(t('account.devices.signedOut'));
    return load();
  };
  return (
    <Page title={t('mobile.me.devices')} onBack={onBack} onPull={fetchList}>
      {/* 못 불러왔을 때: 중립 빈 화면, 까닭과 ↻(= 다시 읽기)는 앱 맨 위 안내 띠 */}
      {problem && !list ? <ErrorState text={problem} onRetry={() => { setProblem(''); return load(); }} /> : null}
      {!list && !problem ? <Skeleton rows={3} kind="devices" /> : null}
      {/* 화면 제목이 '로그인한 기기'라 같은 말의 묶음 제목은 두지 않아요(r6) */}
      {list ? (
        <Section footer={t('mobile.me.devEndedFooter')}>
          {list.map((d) => (
            // 줄 전체를 누르면 동작 시트(⋯ 없음). 이 기기 줄은 이름 바꾸기만(로그아웃은 계정의 [로그아웃]).
            <button key={d.id} type="button" className="note-row device-row tap" aria-haspopup="dialog" aria-label={t('account.devices.menuFor', { name: d.device || t('account.devices.device') })}
                onClick={() => { haptic('tap'); setActs(d); }}><DeviceText d={d} /><Icon.Right size={16} className="nav-chev" /></button>
          ))}
        </Section>
      ) : null}
      {/* 기기 동작(Mac 과 같은 목록·이름): 이름 바꾸기 · 이 기기에서 로그아웃 */}
      <Sheet open={!!acts} onClose={() => setActs(null)} title={acts?.device || (acts?.client === 'mobile' ? t('account.devices.phone') : 'Mac')}>
        <SheetAction icon="Edit" onClick={() => { const d = acts; setActs(null); setRenaming(d); }}>{t('account.devices.rename')}</SheetAction>
        {!acts?.current ? <SheetAction icon="Exit" danger onClick={() => { const d = acts; setActs(null); setAsk(d); }}>{t('account.devices.signOut')}</SheetAction> : null}
      </Sheet>
      <DeviceRenameSheet room={room} d={renaming} toast={toast} onClose={() => setRenaming(null)} onDone={renamed} />
      <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={t('account.devices.askSignOut', { name: ask?.device || t('account.devices.thisDevice') })}
        note={t('mobile.me.devEndNote')} confirm={t('account.signOut')}
        onConfirm={async () => { const d = ask; await end(d); setAsk(null); }} onError={(e) => toast(errorText(e), 'bad')} />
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
  const [on, setOn] = useState(null);
  useEffect(() => {
    room.api('GET', '/api/admin/settings').then((r) => setOn('questionContextAllowed' in (r.settings || {}) ? !!r.settings.questionContextAllowed : null)).catch(() => {});
  }, [room]);
  if (on === null) return null;
  const change = async (v) => {
    try {
      const r = await room.api('PATCH', '/api/admin/settings', { questionContextAllowed: v });
      setOn(!!r.settings?.questionContextAllowed);
      haptic('ok');
      toast(v ? t('settings.users.ctxOn') : t('settings.users.ctxOff'));
    } catch (e) { haptic('bad'); toast(errorText(e), 'bad'); }
  };
  return (
    <Section title={t('settings.rules.adminGroup')} className="rules-admin">
      <Switch checked={on} label={t('settings.users.context')} hint={t('settings.users.contextDesc')} onChange={change} />
    </Section>
  );
}

// Mac 이 켜져 있는지는 설정 › Mac 연결과 같은 출처(켜진 Mac 목록, useMacs)로 봐요.
// 목록에는 켜져 있는데 답이 없으면 '꺼져 있다'고 하지 않고 답이 없다고 앱 맨 위 안내 띠로 알리고 ↻ 로 다시 물어요(U-124 와 같은 말).
function RulesLive({ remote, onBack, extra = null }) {
  const { t } = useT();
  const { mac } = useMacs(remote);
  const [rules, setRules] = useState(null);
  const [problem, setProblem] = useState(null);
  const [again, setAgain] = useState(0);
  const sid = mac?.sid || '';
  const problemOf = (e) => (e?.code === 'bad_op' ? { text: t('mobile.me.rulesOldMac'), retry: false }
    : e?.code === 'offline' || e?.code === 'timeout' ? { text: t('mobile.me.rulesMacNoAnswer'), retry: true } : { text: errorText(e), retry: true });
  useEffect(() => {
    if (!sid) return undefined;
    let live = true;
    setProblem(null);
    remote.rules().then((r) => { if (live) setRules(r); }, (e) => { if (live) setProblem(problemOf(e)); });
    return () => { live = false; };
  }, [remote, sid, again, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const pullRules = sid ? async () => { setRules(await remote.rules()); setProblem(null); } : undefined;
  return <RulesView onBack={onBack} on={!!sid} rules={rules} problem={problem} onRetry={() => { haptic('tap'); setAgain((x) => x + 1); }} onPull={pullRules} extra={extra} />;
}

function RulesView({ onBack, on = false, rules = null, problem = null, onRetry, onPull, extra = null }) {
  const { t } = useT();
  // 다시 읽을 수 있는 실패는 앱 맨 위 안내 띠에 까닭 + ↻(= 다시 읽기), 칸에는 중립 한 줄. 옛 Mac 처럼 다시 읽어도 안 되는 까닭만 칸에 남겨요.
  useScreenFail(on && problem?.retry && !rules ? problem.text : '', onRetry);
  const onOff = (v) => <span className="nav-value">{v ? t('settings.org.onShort') : t('settings.org.offShort')}</span>;
  const kv = (title, value) => <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{title}</span></span>{value}</div>;
  const n = (v, unit) => <span className="nav-value">{v == null ? '–' : t('mobile.me.rulesValue', { n: v, unit })}</span>;
  return (
    <Page title={t('settings.nav.rules')} onBack={onBack} onPull={onPull}>
      {!on ? <Section><p className="section-empty">{t('mobile.me.rulesNoMac')}</p></Section>
        : problem && !rules ? <Section>{problem.retry ? <p className="section-empty">{t('mobile.parts.loadFailed')}</p> : <ErrorLine className="section-empty" text={problem.text} />}</Section>
          : !rules ? <Section><p className="section-empty"><Spinner small /> {t('common.loading')}</p></Section> : (
            <>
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
              <Section title={t('settings.rules.limits')} footer={t('mobile.me.rulesFooter')}>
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
  const load = useCallback(() => fetchOrg().catch((e) => setProblem(errorText(e))), [fetchOrg]);
  useEffect(() => { load(); }, [load]);
  // 회사 기본 워크스페이스·회사 전용 가입(Mac 설정 › 회사와 같은 규칙). 옛 서버는 값이 없어 그리지 않아요.
  // 회사 전용을 켜면 관리자가 아닌 회사 계정이 전체 워크스페이스에서 빠지고 회사 워크스페이스 안에서만 지내요. 기본 워크스페이스가 있어야 켤 수 있어요.
  const home = org?.homeSpace || null;
  const onlyOn = org?.settings?.companyOnly === true;
  const willLimit = (org?.members || []).filter((member) => !member.role && !member.companyOnly && member.canScope !== false).length;
  const setOnly = async (on) => {
    await room.api('PATCH', '/api/org/settings', { companyOnly: on });
    haptic('ok');
    toast(on ? t('settings.org.companyOnlyOn') : t('settings.org.companyOnlyOff'));
    await load();
  };
  const myRole = org?.me?.orgRole === 'main' ? t('mobile.me.roleMain') : org?.me?.orgRole === 'sub' ? t('settings.users.subAdmin') : t('mobile.me.roleMember');
  const mine = org && !org.isPublic;
  return (
    <Page title={t('settings.nav.org')} onBack={onBack} onPull={fetchOrg}>
      {problem && !org ? <ErrorState text={problem} onRetry={() => { setProblem(''); return load(); }} /> : null}
      {!org && !problem ? <Skeleton rows={2} kind="rows" /> : null}
      {mine ? (
        <>
          <Section>
            <InfoRow icon="Building" tone="t2" title={org.domain}
              sub={org.members ? t('mobile.me.orgMembers', { n: org.members.length }) : org.admin ? t('mobile.me.orgAdminIs', { name: org.admin.name }) : t('mobile.me.orgAdminNone')} />
            <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('mobile.me.myRights')}</span></span><span className="nav-value">{myRole}</span></div>
          </Section>
          {'homeSpace' in org ? (
            <Section title={t('settings.org.home')} footer={t('settings.org.homeDesc')}>
              {org.me?.canAppoint
                ? <NavRow icon="Layers" tone="t2" title={home ? home.name : t('settings.org.homeNone')} value={t('settings.org.homeChange')} onClick={() => setHomeOpen(true)} />
                : <div className="nav-row info-row kv" data-org-home><span className="nav-text"><span className="nav-title">{home ? home.name : t('settings.org.homeNone')}</span></span></div>}
            </Section>
          ) : null}
          {'companyOnly' in (org.settings || {}) ? (
            <Section footer={org.me?.canAppoint && !home && !onlyOn ? t('settings.org.companyOnlyNeedHome') : t('settings.org.companyOnlyDesc')}>
              {org.me?.canAppoint
                ? <Switch checked={onlyOn} disabled={!home && !onlyOn} label={t('settings.org.companyOnly')} onChange={(v) => setAskOnly(v)} />
                : <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('settings.org.companyOnly')}</span></span><span className="nav-value">{onlyOn ? t('settings.org.onShort') : t('settings.org.offShort')}</span></div>}
            </Section>
          ) : null}
          <Sheet open={homeOpen} title={t('settings.org.homeTitle')} onClose={() => setHomeOpen(false)}>
            {homeOpen ? <OrgHomeForm room={room} org={org} toast={toast} onDone={async () => { setHomeOpen(false); await load(); }} /> : null}
          </Sheet>
          <ConfirmSheet open={askOnly !== null} title={askOnly ? t('settings.org.askCompanyOnly', { n: willLimit }) : t('settings.org.askCompanyOnlyOff')} onClose={() => setAskOnly(null)}
            danger={false} confirm={t('account.login.apply')} onConfirm={async () => { await setOnly(askOnly); setAskOnly(null); }} onError={(e) => toast(errorText(e), 'bad')} />
        </>
      ) : org && !appAdmin ? <Section><InfoRow icon="Building" tone="t2" title={t('mobile.me.orgNone')} sub={t('mobile.me.orgPublic', { domain: org.domain })} /></Section> : null}
      {/* 앱 관리자: 회사 목록(보기만). 한 줄에 도메인과 구성원 수(가입 신청이 있으면 도메인 아래 대기 수), 목록 아래 대략적인 수라는 안내 */}
      {appAdmin && companies ? (
        <Section title={t('settings.org.companies')} className="org-companies" footer={companies.length ? t('settings.org.companiesNote') : null}>
          {companies.length ? companies.map((c) => (
            <div key={c.domain} className="nav-row info-row kv" data-company={c.domain}><span className="nav-text"><span className="nav-title">{c.domain}</span>{c.pending ? <span className="nav-sub">{t('settings.users.waiting', { n: c.pending })}</span> : null}</span><span className="nav-value">{t('mobile.me.orgMembers', { n: c.members })}</span></div>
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

// 앱 정보: 버전 · 고객 지원 · 개인정보처리방침 · 이용약관 줄만. 버전 줄은 릴리스 노트가 있으면 눌러 열어요.
// 고객 지원·정책 링크는 설정 줄(높이 48, 오른쪽 바깥 링크 표시)로 그려 누르는 칸을 44pt 이상으로 둡니다(최종 검토 G14).
const SERVICE_PAGES = [['/support', 'auth.page.support', 'Question'], ['/privacy', 'auth.page.privacy', 'Shield'], ['/terms', 'auth.page.terms', 'Doc']];

export function AboutPage({ onBack, onWhatsNew = null }) {
  const { t } = useT();
  const notes = RELEASES.length > 0 && !!onWhatsNew;
  return (
    <Page title={t('settings.nav.about')} onBack={onBack}>
      <div className="about-hero">
        <MBrand sm />
        <p className="about-name">{BRAND_NAME}</p>
      </div>
      <Section>
        {notes ? <NavRow icon="Info" tone="mono" title={t('settings.about.version')} value={pkg.version} onClick={onWhatsNew} />
          : <NavRow static icon="Info" tone="mono" title={t('settings.about.version')} value={pkg.version} />}
        {SERVICE_PAGES.map(([path, label, icon]) => (
          <NavRow key={path} icon={icon} tone="mono" title={t(label)} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(PUBLIC_SITE_ORIGIN + path)} />
        ))}
      </Section>
    </Page>
  );
}
