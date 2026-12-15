// 설정 탭(나): 계정(이름·직함), 비밀번호 바꾸기, 폰 알림, 내 기기 목록과 끝내기, 회사 정보와 가입 승인(회사 관리자),
// 앱 정보, 로그아웃. 설정 첫 화면은 묶음 목록이고 줄을 누르면 한 화면씩 들어갑니다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BRAND_NAME, PUBLIC_SITE_ORIGIN, SUPPORT_EMAIL } from '@core/brand.mjs';
import { Avatar, AvatarColors, Busy, Choice, ConfirmSheet, ErrorLine, Field, Header, HelpFold, Icon, NavRow, Section, Sheet, SheetAction, Skeleton, Spinner, Switch, errorText, haptic, putPhoto, usePull } from './parts.jsx';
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
import { botOthersOf, cleanTheme } from '@core/settings.mjs';
import { TEXT_SIZES, readTextSize, saveTextSize } from './textSize.js';
import { VIEW_MODES } from '@app/lib/aiKeys.js';
import { setAiView, useAiView } from '@app/lib/aiView.js';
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
const ISOLATION_STATE_KEY = { ok: 'stateOk', stale: 'stateStale', failed: 'stateFailed', unknown: 'stateUnknown', missing: 'stateUnknown', checking: 'stateChecking' };

// onPull: 서버에서 읽어 보여 주는 화면은 당겨서 새로 고침(실패하면 맨 위 한 줄 + [다시 시도], 보이던 값은 그대로). 입력 화면은 주지 않아요.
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
// shared/onShared: 공유 설정 값과 바꾸기(sharedSettings.js). 봇 설정을 바꾸면 옛 앱이 읽는 게임 심판 허용도 함께 맞춰요.
export function BotPage({ room, user, shared, onShared, toast, onBack, onMemory }) {
  const { t } = useT();
  const supported = user?.features?.personalBot === true; // 옛 서버는 별칭·사용 기록 경로가 없어요(기본값 스위치만 보임)
  const [bot, setBot] = useState(null); // { alias, defaultName, name }
  const [alias, setAlias] = useState('');
  const [aliasError, setAliasError] = useState('');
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
      setAlias(b.bot.alias || '');
      setUsage(u);
    } catch (e) {
      if (pulled) throw e;
      setUsage({ error: errorText(e) });
    }
  }, [room, supported]);
  useEffect(() => { void load(); }, [load]);
  const saveAlias = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next, t);
    if (problem) { setAliasError(problem); return; }
    try {
      const r = await room.api('PUT', '/api/me/bot', { alias: next });
      setBot(r.bot);
      setAlias(r.bot.alias || '');
      setAliasError('');
      haptic('ok');
      toast(r.bot.alias ? t('settings.bot.renamed', { to: withJosa(r.bot.alias, TO_JOSA), alias: r.bot.alias }) : t('settings.bot.renamedDefault', { name: defaultName }));
    } catch (e) {
      setAliasError(errorText(e));
    }
  };
  const others = botOthersOf(null, shared?.bot, shared?.gameReferee) !== 'off';
  const chainOn = shared?.bot?.chain !== false; // 봇끼리 서로 부르기의 기본값(새 채널의 처음 값, 기본 켜짐, Mac 과 같은 설정)
  // 봇 기본 플랫폼(Mac 설정 › 봇 › 기본 플랫폼과 같은 값, 3.5): 고정하지 않은 대화도 함께 바뀌어요. 봇은 Mac 에서 답하므로 Mac 에서 연결한 플랫폼이어야 해요.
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
  const defaultName = defaultBotName(user?.name, t);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  return (
    <Page title={t('settings.nav.bot')} onBack={onBack} onPull={supported ? () => load(true) : undefined}>
      <Section footer={supported ? t('settings.bot.aliasDesc', { name: defaultName }) : t('settings.bot.noAlias')}>
        {supported ? (
          <div className="form-card">
            <Field label={t('settings.bot.cAlias')}>
              <input value={alias} placeholder={defaultName} maxLength={BOT_ALIAS_MAX + 10} disabled={!bot} aria-invalid={!!aliasError || undefined}
                onChange={(e) => { setAlias(e.target.value); setAliasError(''); }} />
            </Field>
          </div>
        ) : null}
      </Section>
      {aliasError ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {aliasError}</p> : null}
      {supported ? (
        <div className="page-actions">
          <Busy className="btn primary wide" disabled={!bot || cleanAlias(alias) === (bot?.alias || '')} onClick={saveAlias}>{t('common.save')}</Busy>
          {/* 비활성 단추에는 까닭 한 줄(점검 PX-036) */}
          {bot && cleanAlias(alias) === (bot?.alias || '') ? <p className="page-actions-hint">{t('mobile.me.nothingChanged')}</p> : null}
        </div>
      ) : null}
      {user?.features?.botPlatform === true ? (
        <Section title={t('settings.bot.platform')} footer={gone ? t('settings.bot.platformDisconnectedDesc', { name: platformName(platform) }) : undefined}>
          <NavRow icon="Bot" tone="t1" title={t('settings.bot.cPlatform')} value={gone ? t('settings.bot.platformDisconnected', { name: platformName(platform) }) : platformName(platform)} disabled={!bot} onClick={() => setPlatformOpen((v) => !v)} />
          <HelpFold className="bot-setting-help" title={t('mobile.me.platformHelp')}><p>{t('mobile.me.platformFooter', { unset: !!(bot && !platform) })}</p></HelpFold>
        </Section>
      ) : null}
      {user?.features?.botPlatform === true ? (
        <Sheet open={platformOpen} onClose={() => setPlatformOpen(false)} title={t('settings.bot.cPlatform')}>
          <Section footer={macAis === 'off' ? t('mobile.me.platformNoMac') : undefined}>
            {macAis === null ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub"><Spinner small /> {t('mobile.me.platformLoading')}</span></span></div> : null}
            {[...sheetPlatformIds(CHAT_PLATFORM_IDS, macAis, platform), 'none'].map((id) => (
              <Choice key={id} name="bot-platform" lead={<AgentIcon icon={id === 'none' ? 'none' : agentIconOf(id)} label={platformName(id)} size={22} />} checked={platform === id} label={platformName(id)} hint={id === platform && gone ? t('settings.bot.platformDisconnected', { name: platformName(id) }) : undefined} onChange={() => { setPlatformOpen(false); if (platform !== id) void setPlatform(id); }} />
            ))}
            {macAis === 'off' ? <NavRow title={t('mobile.me.platformNoMacRetry')} value={t('common.retry')} chevron={false} onClick={() => loadAis(true)} /> : null}
          </Section>
        </Sheet>
      ) : null}
      <Section title={t('settings.bot.others')} footer={t('mobile.me.othersFooter')}>
        <Switch checked={others} disabled={!onShared} label={t('settings.bot.cOthers')} hint={t('mobile.me.othersHelp')}
          onChange={(v) => onShared?.('bot', { others: v ? 'members' : 'off', chain: chainOn })} />{/* 기본 플랫폼은 PUT /api/me/bot 으로만 바뀜 */}
        <Switch checked={chainOn} disabled={!onShared || !others} label={t('settings.bot.chain')} hint={t('mobile.me.chainHelp')}
          onChange={(v) => onShared?.('bot', { others: others ? 'members' : 'off', chain: v })} />
      </Section>
      {supported ? (
        <Section title={t('settings.bot.cUsage')} footer={t('mobile.me.usageHint')}>
          {!usage ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">{t('mobile.me.usageLoading')}</span></span></div>
            : usage.error ? <NavRow title={usage.error} value={t('common.retry')} onClick={() => { setUsage(null); void load(); }} />
              : (
                <>
                  <NavRow chevron={false} title={t('settings.bot.statCalls')} value={t('mobile.me.usageRange', { n7: usage.days7 || 0, n30: usage.days30 || 0 })} />
                  {usage.referee?.n30 > 0 ? <NavRow chevron={false} title={t('settings.bot.statReferee')} value={t('mobile.me.usageRange', { n7: usage.referee.n7 || 0, n30: usage.referee.n30 || 0 })} /> : null}
                  {usage.chain?.n30 > 0 ? <NavRow chevron={false} title={t('settings.bot.cChainUsage')} value={t('mobile.me.usageRange', { n7: usage.chain.n7 || 0, n30: usage.chain.n30 || 0 })} /> : null}
                  {people.map((p) => <NavRow key={`p${p.userId}`} chevron={false} icon="Person" tone="t2" title={p.name || t('settings.bot.unknown')} value={t('settings.bot.times', { n: p.n30 || 0 })} />)}
                  {rooms.map((r) => <NavRow key={`r${r.roomId}`} chevron={false} icon="Chat" tone="t4" title={r.dm ? t('settings.bot.dm') : r.title == null ? t('settings.bot.leftRoom', { room: t('settings.bot.channels'), dm: false }) : r.title} value={t('settings.bot.times', { n: r.n30 || 0 })} />)}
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
        <HelpFold className="bot-setting-help" title={t('mobile.me.safeHelp')}><p>{t('settings.isolation.help')}</p></HelpFold>
        {isolation && !isolation.platforms?.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">{t('mobile.me.isoEmpty')}</span></span></div> : null}
      </Section>
      {user?.features?.sealed === true && onMemory ? (
        <Section title={t('settings.bot.cMemory')} footer={t('mobile.me.memFooter')}>
          <NavRow icon="Bookmark" tone="t3" title={t('settings.bot.cMemory')} sub={t('mobile.me.memSub')} onClick={onMemory} />
        </Section>
      ) : null}
    </Page>
  );
}

// 화면 테마(맥 설정 › 화면과 같은 값, 계정에 저장해 함께 씀): 밝기 세 가지, 강조색 아홉 가지와 직접 고르기(docs/design/principles.md 2장). 색 계산은 @core/accent.mjs(맥과 같은 함수).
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
  const aiView = useAiView(); // AI 대화(에이전트 탭·채널 작업 공간)에서 끝난 작업을 보이는 방식, 이 폰 하나에 한 값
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
      <Section className="seg-section" title={t('settings.appearance.mode')} footer={t('mobile.me.themeFooter')}>
        <div className="text-size-pick">
          {/* '시스템 설정 따르기'는 한 줄로: 그 칸은 글 너비만큼, 나머지 칸이 남은 너비를 나눠요 */}
          <div className="seg seg-n" role="radiogroup" aria-label={t('settings.appearance.mode')} style={{ gridTemplateColumns: THEME_MODES.map((m) => (m === 'system' ? 'max-content' : 'minmax(0, 1fr)')).join(' ') }}>
            {THEME_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={now.mode === m} className={now.mode === m ? 'on' : ''}
                onClick={() => { if (now.mode !== m) { haptic('select'); set({ mode: m }); } }}><span style={{ whiteSpace: 'nowrap' }}>{t(`settings.mode.${m}`)}</span></button>
            ))}
          </div>
        </div>
      </Section>
      <Section className="seg-section" title={t('mobile.me.textSize')} footer={t('mobile.me.textSizeFooter')}>
        <div className="text-size-pick">
          <div className="seg seg-n" role="radiogroup" aria-label={t('mobile.me.textSize')} style={{ gridTemplateColumns: `repeat(${TEXT_SIZES.length}, minmax(0, 1fr))` }}>
            {TEXT_SIZES.map((s) => (
              <button key={s.value} type="button" role="radio" aria-checked={textSize === s.value} className={textSize === s.value ? 'on' : ''}
                onClick={() => { if (textSize !== s.value) { haptic('select'); setTextSize(saveTextSize(s.value)); } }}><span>{t(`mobile.me.size.${s.value}`)}</span></button>
            ))}
          </div>
          <div className="text-size-preview" aria-hidden="true">
            <span className="text-size-preview-name">{t('mobile.me.previewName')}</span>
            <span className="text-size-preview-line">{t('mobile.me.previewLine')}</span>
          </div>
        </div>
      </Section>
      <Section className="seg-section" title={t('mobile.me.aiView')} footer={t('mobile.me.aiViewFooter')}>
        <div className="text-size-pick">
          <div className="seg seg-n" role="radiogroup" aria-label={t('mobile.me.aiView')} style={{ gridTemplateColumns: `repeat(${VIEW_MODES.length}, minmax(0, 1fr))` }}>
            {VIEW_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={aiView === m} className={aiView === m ? 'on' : ''}
                onClick={() => { if (aiView !== m) { haptic('select'); setAiView(m); } }}><span>{t(`ai.view.${m}`)}</span></button>
            ))}
          </div>
        </div>
      </Section>
      <Section title={t('settings.accent.label')} footer={t('mobile.me.accentFooter')}>
        <div className="accent-picker" role="radiogroup" aria-label={t('settings.accent.label')} onKeyDown={(e) => {
          // 외부 키보드: 화살표로 옆 색을 고릅니다(고른 칸에만 Tab 이 섬).
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const i = (ACCENTS.findIndex((a) => a === now.accent) + step + ACCENTS.length) % ACCENTS.length;
          if (ACCENTS[i] === 'custom') pickCustom(color); else set({ accent: ACCENTS[i] });
          e.currentTarget.querySelectorAll('[role="radio"]')[i]?.focus();
        }}>
          {/* 견본 aria-label 도 settings.accent.* 라 '직접 고르기' 그대로(Phase 8 후보: 말씨 '선택') */}
          {ACCENTS.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={now.accent === a} tabIndex={now.accent === a ? 0 : -1} className={`accent-swatch accent-${a}`} aria-label={t(`settings.accent.${a}`)}
              onClick={() => { haptic('select'); if (a === 'custom') pickCustom(color); else set({ accent: a }); }}>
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
export default function Settings({ room, push, user, org, onGo, onBack, toast, tab = false, theme = null, language = 'auto', onReplaySetup = null, connLost = false }) {
  const { t } = useT();
  const [out, setOut] = useState(false);
  const [state, setState] = useState(push?.state || 'off');
  useEffect(() => {
    const timer = setInterval(() => setState(push?.state || 'off'), 1000);
    return () => clearInterval(timer);
  }, [push]);
  // 앱 관리자: Mac 설정 › 사용자 관리 줄처럼 승인 기다리는 사람 수를 줄에 표시(설정 탭을 열 때 한 번 읽음)
  const [waiting, setWaiting] = useState(0);
  // 회사 관리자: 회사 가입 신청 수는 회사 줄의 배지로(따로 '가입 승인' 줄을 두지 않음)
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
  useEffect(() => { loadCounts().catch(() => {}); }, [loadCounts]);
  const refresh = async () => { setAccountsKey((n) => n + 1); setState(push?.state || 'off'); await loadCounts(); };
  const company = org && !org.isPublic ? org.domain : '';
  return (
    <Page title={t('settings.title')} onBack={onBack} tab={tab} onPull={refresh}>
      {/* 프로필은 큰 유리 카드 하나, 이 폰의 다른 계정·다른 계정 추가는 그 아래 묶음(글라스 시안 PhoneSettings). 아이콘 칸 색은 아바타 색(t0~t5)이라 강조색을 바꿔도 그대로예요. */}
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
      <Section title={t('mobile.me.appearance')}>
        <NavRow icon="Contrast" tone="t3" title={t('nav.rail.themeMenu')} value={themeSummary(t, theme)} onClick={() => onGo('settings.display')} />
        <NavRow icon="Compass" tone="t2" title={t('settings.language.title')} value={cleanLanguage(language) === 'auto' ? t('settings.mode.system') : languageName(cleanLanguage(language), t)} onClick={() => onGo('settings.language')} />
        <NavRow icon="Bell" tone="t4" title={t('mobile.me.pushTitle')} value={state === 'denied' || state === 'failed' ? <span className="nav-warn">{pushShortText(t, state)}</span> : pushShortText(t, state)} onClick={() => onGo('settings.push')} />
      </Section>
      {/* 봇: 별칭·다른 사람이 내 봇 부르기·사용 기록. Mac 설정 › 봇과 같은 값이에요. */}
      <Section title={t('settings.group.agents')}>
        <NavRow icon="Laptop" tone="t0" title={t('mobile.mac.title')} value={<MacRowValue remote={room?.remote} connLost={connLost} />} onClick={() => onGo('settings.mac')} />
        <NavRow icon="Bot" tone="t1" title={t('settings.nav.bot')} onClick={() => onGo('settings.bot')} />
        <NavRow icon="Shield" tone="t5" title={t('composer.consent.heading')} onClick={() => onGo('settings.aiPermissions')} />
        {user?.features?.svcBotConnectors === true || room?.remote ? <NavRow icon="Link" tone="t2" title={t('settings.nav.connections')} onClick={() => onGo('settings.connections')} /> : null}
        {/* 작업 공간 규칙은 보기만(PR-07). Mac 과 같은 이름·아이콘 */}
        {room?.remote ? <NavRow icon="Sparkle" tone="t3" title={t('settings.nav.rules')} onClick={() => onGo('settings.rules')} /> : null}
      </Section>
      <Section title={t('mobile.me.security')}>
        <NavRow icon="Lock" tone="t1" title={t('account.login.change')} onClick={() => onGo('settings.password')} />
        <NavRow icon="Phone" tone="t0" title={t('mobile.me.devices')} onClick={() => onGo('settings.devices')} />
        <ReplacementRequests room={room} toast={toast} />
      </Section>
      <Section title={t('settings.group.admin')}>
        <NavRow icon="Building" tone="t2" title={t('settings.nav.org')} value={company || (org?.isPublic ? t('mobile.me.none') : '')} badge={org?.me?.orgAdmin ? orgWaiting : 0} onClick={() => onGo('org', orgWaiting ? { focus: 'pending' } : undefined)} />
        {/* 앱 관리자만(Mac 설정의 관리 묶음과 같은 차례): 사용자 관리 · 개선 요청 · 신고 관리 */}
        {user.isAdmin ? <NavRow icon="People" tone="t0" title={t('settings.nav.users')} badge={waiting} onClick={() => onGo('settings.users')} /> : null}
        {user.isAdmin ? <NavRow icon="Chat" tone="t4" title={t('settings.nav.feedback')} badge={newFeedback} onClick={() => onGo('settings.feedbackAdmin')} /> : null}
        {user.isAdmin && user.moderationReports === true ? <NavRow icon="Flag" tone="t5" title={t('settings.nav.moderation')} badge={newReports} onClick={() => onGo('settings.moderation')} /> : null}
      </Section>
      {user.userBlocks === true || user.moderationReports === true ? (
        <Section title={t('settings.group.privacy')}>
          {user.userBlocks === true && <NavRow icon="Lock" tone="t5" title={t('settings.nav.blocked')} onClick={() => onGo('settings.blocked')} />}
          {user.moderationReports === true && <NavRow icon="Flag" tone="t5" title={t('settings.nav.reports')} onClick={() => onGo('settings.reports')} />}
        </Section>
      ) : null}
      <Section title={t('settings.group.app')}>
        <NavRow icon="Info" tone="t5" title={t('settings.nav.about')} value={`${pkg.version}`} onClick={() => onGo('settings.about')} />
        <NavRow icon="Chat" tone="t2" title={t('nav.rail.feedback')} onClick={() => onGo('settings.feedback')} />
        {onReplaySetup ? <NavRow icon="Sparkle" tone="t3" title={t('mobile.me.replaySetup')} onClick={onReplaySetup} /> : null}
      </Section>
      {/* 계정 추가·바꾸기는 로그아웃 바로 위(내 계정 일은 맨 아래 한곳, ACTION-MAP §6) */}
      <Section className="accounts-section">
        <AccountSwitch key={accountsKey} room={room} toast={toast} />
      </Section>
      <Section className="logout-section" footer={t('mobile.me.logoutFooter')}>
        <NavRow title={t('account.signOut')} danger onClick={() => setOut(true)} />
      </Section>
      {/* 로그아웃 확인: Mac 확인 창과 같은 틀 — 제목 + 설명, [취소] [로그아웃](빨강 채움) */}
      <ConfirmSheet open={out} onClose={() => setOut(false)} title={t('mobile.me.logoutAsk')} note={t('mobile.me.logoutNote')}
        confirm={t('account.signOut')} onConfirm={() => room.logout()} onError={(e) => toast(errorText(e), 'bad')} />
    </Page>
  );
}

function ReplacementRequests({ room, toast }) {
  const { t } = useT();
  const [requests, setRequests] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => room.keyReplacementRequests?.().then((out) => setRequests(out?.requests || [])).catch(() => setRequests([])), [room]);
  useEffect(() => {
    load();
    const interval = setInterval(load, 6000);
    return () => clearInterval(interval);
  }, [load]);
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
        <p className="sheet-note">{t('mobile.me.requestDevice', { device: selected.device || t('settings.newDevice.unknown') })}</p>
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
  return <Page title={t('settings.nav.reports')} onBack={onBack} onPull={() => pullRef.current?.()}><ReportsList api={api} pullRef={pullRef} /></Page>;
}
// 설정 › 신고 관리(앱 관리자 + 신고 기능): Mac 과 같은 목록(GET /api/admin/reports)을 상태로 거르고, 신고를 눌러 처리 상태·메모를 저장해요.
export function ModerationPage({ room, onBack }) {
  const { t } = useT();
  const api = useCallback((...args) => room.api(...args), [room]);
  const pullRef = useRef(null);
  return <Page title={t('settings.nav.moderation')} onBack={onBack} onPull={() => pullRef.current?.()}><p className="page-lead">{t('settings.moderationSub')}</p><ReportsList api={api} admin pullRef={pullRef} /></Page>;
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
        <span className="nav-icon t0" aria-hidden="true"><Icon.PersonAdd size={18} /></span>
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
    <Page title={t('settings.nav.account')} onBack={onBack}>
      <div className="profile-hero">
        <button type="button" className="profile-pic" onClick={() => { haptic('tap'); pickPhoto(); }} aria-label={t('account.profile.pickPhoto')}>
          <Avatar id={user.id} name={name || user.name} tone={tone} photoV={user.photoV} photo={photo} size="xl" />
          <span className="profile-pic-edit" aria-hidden="true"><Icon.Camera size={16} /></span>
        </button>
        <div className="profile-pic-btns">
          <button type="button" className="btn sm" onClick={() => { haptic('tap'); pickPhoto(); }}>{t('account.profile.pickPhoto')}</button>
          {hasPhoto ? <button type="button" className="btn text sm" onClick={() => { haptic('tap'); setPhoto(''); }}>{t('account.profile.removePhoto')}</button> : null}
        </div>
        {photoError ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {photoError}</p> : null}
        <AvatarColors value={tone ?? (Number(user.id) || 0) % 6} onChange={setTone} />
        {photoNode}
      </div>
      <Section className="account-card" footer={t('mobile.me.photoNote')}>
        <div className="form-card">
          <Field label={t('account.profile.name')} hint={`${name.length}/30`}><input value={name} maxLength={30} aria-invalid={!name.trim()} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          {!name.trim() ? <p className="field-error" role="alert">{t('account.profile.nameRequired')}</p> : null}
          <Field label={t('mobile.me.titleOptional')} hint={`${title.length}/30`}><input value={title} maxLength={30} placeholder={t('account.profile.titlePh')} onChange={(e) => setTitle(e.target.value)} autoComplete="organization-title" /></Field>
          <dl className="account-email"><dt className="field-label">{t('account.profile.email')}</dt><dd>{user.email}</dd></dl>
          <Field label={t('mobile.me.statusOptional')} hint={`${statusText.length}/60`}><input value={statusText} maxLength={60} placeholder={t('account.profile.statusPh')} onChange={(e) => setStatusText(e.target.value)} /></Field>
          {dirty ? <p className="account-dirty" role="status"><i aria-hidden="true" />{t('account.profile.dirty')}</p> : null}
          <div className="account-actions">
            {dirty ? <button type="button" className="btn text lg" onClick={revert}>{t('account.profile.revert')}</button> : null}
            <Busy className="btn primary lg" disabled={!changed} onClick={save} onError={(e) => toast(errorText(e), 'bad')}>{t('common.save')}</Busy>
          </div>
          {!dirty ? <p className="page-actions-hint">{t('mobile.me.nothingChanged')}</p> : null}
        </div>
      </Section>
      {user.features?.selfHide === true ? (
        <Section title={t('settings.selfHide.title')}>
          <Switch checked={selfHidden} disabled={hideBusy} label={t('settings.selfHide.label')}
            hint={t('settings.selfHide.desc')} onChange={changeHidden} />
        </Section>
      ) : null}
      {/* 계정 삭제 줄 아래에 설명만(Mac 설정 › 계정과 같은 차례: 단추 먼저, 그 아래 작은 설명) */}
      {canDelete ? <Section footer={t('account.deletion.cardDesc1')}><NavRow icon="Trash" tone="danger" title={t('account.deletion.card')} danger onClick={onDelete} /></Section> : null}
    </Page>
  );
}

const PHONE_HANDOFF_PLACE = { users: 'settings.users', org: 'org' };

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
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {notice ? <p className="lead-note" role="status">{notice}</p> : null}
      {uncertain ? (
        <div className="page-actions">
          <Busy className="btn wide" onClick={check} onError={(error) => setProblem(errorText(error))}>{t('account.deletion.checkResult')}</Busy>
        </div>
      ) : handoffs === null ? (
        problem ? <div className="page-actions"><Busy className="btn wide" onClick={load}>{t('common.retry')}</Busy></div> : <Skeleton rows={3} kind="rows" />
      ) : handoffs.length ? (
        <>
          <Section title={t('account.deletion.handoffTitle')} footer={t('mobile.me.delPullHint')}>
            {handoffs.map((item, index) => {
              const place = onGo ? PHONE_HANDOFF_PLACE[handoffPlace(item)] : null;
              return place
                ? <NavRow key={item.spaceId || `${item.kind}:${index}`} title={handoffText(t, item)} onClick={() => onGo(place)} />
                : <div key={item.spaceId || `${item.kind}:${index}`} className="nav-row info-row"><span className="nav-text"><span className="nav-title">{handoffText(t, item)}</span></span></div>;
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

export function PasswordPage({ room, toast, onBack }) {
  const { t } = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState('');
  const [min, setMin] = useState(0); // 서버가 정한 최소 글자 수(가입 화면과 같은 안내)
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
          <Field label={t('account.login.next')} hint={min ? t('mobile.me.pwMin', { min }) : undefined}><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /><Meter pw={next} min={min || 6} /></Field>
          <Field label={t('auth.pwConfirm')}><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /><Match a={next} b={again} /></Field>
        </div>
      </Section>
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      <div className="page-actions">
        <Busy className="btn primary wide" disabled={!current || !next || !again} onClick={change} onError={(e) => setProblem(errorText(e))}>{t('account.login.apply')}</Busy>
        {!current || !next || !again ? <p className="page-actions-hint">{t('mobile.me.pwFillAll')}</p> : null}
      </div>
    </Page>
  );
}

export function PushPage({ room, push, toast, onBack }) {
  const { t } = useT();
  const [prefs, setPrefs] = useState(null);
  const [problem, setProblem] = useState('');
  const [state, setState] = useState(push?.state || 'off');
  const fetchPrefs = useCallback(() => room.api('GET', '/api/me/push-prefs').then((r) => { setPrefs(r.prefs); setProblem(''); }), [room]);
  useEffect(() => {
    fetchPrefs().catch((e) => setProblem(errorText(e)));
    const timer = setInterval(() => setState(push?.state || 'off'), 1000);
    return () => clearInterval(timer);
  }, [fetchPrefs, push]);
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
  const unavailable = state === 'off'; // 이 빌드에서 알림을 쓸 수 없으면 스위치를 꺼 둬요(안내 문구와 어긋나지 않게)
  return (
    <Page title={t('mobile.me.pushTitle')} onBack={onBack} onPull={async () => { setState(push?.state || 'off'); await fetchPrefs(); }}>
      <div className={`state-card ${state}`}>
        <Icon.Bell size={20} />
        <span>{pushStateText(t, state)}</span>
      </div>
      {state === 'ask' ? <div className="acts2" style={{ margin: '0 var(--left) 12px' }}><Busy className="btn primary wide" onClick={() => push.allow()} onError={(e) => toast(errorText(e), 'bad')}>{t('mobile.me.pushAllow')}</Busy></div> : null}
      {problem && !prefs ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem} <button type="button" className="link-btn" onClick={() => { setProblem(''); fetchPrefs().catch((e) => setProblem(errorText(e))); }}>{t('common.retry')}</button></p> : null}
      {!prefs && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {prefs ? (
        <>
          <Section>
            <Switch checked={prefs.enabled && !unavailable} disabled={unavailable} onChange={(v) => save({ enabled: v })} label={t('mobile.me.pushReceive')} />
          </Section>
          <Section title={t('mobile.me.pushWhat')}>
            <Choice name="scope" checked={prefs.scope === 'important'} disabled={!prefs.enabled || unavailable} onChange={() => save({ scope: 'important' })} label={t('mobile.me.pushImportant')} hint={t('mobile.me.pushImportantHint')} />
            <Choice name="scope" checked={prefs.scope === 'all'} disabled={!prefs.enabled || unavailable} onChange={() => save({ scope: 'all' })} label={t('mobile.me.pushAll')} />
          </Section>
          <Section title={t('mobile.me.pushQuiet')}>
            <Switch checked={!!prefs.quiet} disabled={!prefs.enabled || unavailable} onChange={(v) => save({ quiet: v ? { from: '22:00', to: '08:00' } : null })} label={t('mobile.me.pushQuietTime')} hint={prefs.quiet ? t('mobile.me.pushQuietOn', { from: prefs.quiet.from, to: prefs.quiet.to }) : t('mobile.me.pushQuietOff')} />
            {prefs.quiet ? (
              <div className="time-row">
                <label><span>{t('mobile.me.pushFrom')}</span><input type="time" value={prefs.quiet.from} disabled={!prefs.enabled || unavailable} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.to && save({ quiet: { ...prefs.quiet, from: e.target.value } })} /></label>
                <label><span>{t('mobile.me.pushTo')}</span><input type="time" value={prefs.quiet.to} disabled={!prefs.enabled || unavailable} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.from && save({ quiet: { ...prefs.quiet, to: e.target.value } })} /></label>
              </div>
            ) : null}
            <Switch checked={prefs.deferToMac} disabled={!prefs.enabled || unavailable} onChange={(v) => save({ deferToMac: v })} label={t('mobile.me.pushDefer')} hint={t('mobile.me.pushDeferHint')} />
          </Section>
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

export function DevicesPage({ room, toast, onBack }) {
  const { t } = useT();
  const [list, setList] = useState(null);
  const [ask, setAsk] = useState(null); // 로그아웃시킬 기기(확인 시트)
  const [acts, setActs] = useState(null); // 동작 시트를 연 기기(Mac 의 ⋯ 메뉴와 같은 목록)
  const [problem, setProblem] = useState('');
  const fetchList = useCallback(() => room.api('GET', '/api/me/devices').then((r) => { setList(r.devices); setProblem(''); }), [room]);
  const load = useCallback(() => fetchList().catch((e) => setProblem(errorText(e))), [fetchList]);
  useEffect(() => { load(); }, [load]);
  const end = async (d) => {
    await room.api('DELETE', `/api/me/devices/${d.id}`);
    if (d.current) return room.expire('device_removed');
    haptic('ok');
    toast(t('account.devices.signedOut'));
    return load();
  };
  return (
    <Page title={t('mobile.me.devices')} onBack={onBack} onPull={fetchList}>
      {/* 못 불러왔을 때 Mac(ErrorLine)처럼 다시 시도할 수 있게 */}
      {problem && !list ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem} <button type="button" className="link-btn" onClick={() => { setProblem(''); load(); }}>{t('common.retry')}</button></p> : null}
      {!list && !problem ? <Skeleton rows={3} kind="devices" /> : null}
      {list ? (
        <Section title={t('account.devices.title')} footer={t('mobile.me.devEndedFooter')}>
          {list.map((d) => (
            <div key={d.id} className="note-row device-row">
              <span className="kind-icon gray" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
              <span className="note-text">
                <span className="note-title">{d.device || (d.client === 'mobile' ? t('account.devices.phone') : 'Mac')}{d.current ? <span className="chip accent">{t('mobile.me.devThis')}</span> : null}</span>
                <span className="note-sub">{t('account.devices.sub', { mobile: d.client === 'mobile', current: false, last: shortWhen(d.lastSeen), push: !!d.push })}</span>
                <span className="note-sub">{t('mobile.me.devFirstLogin', { at: dateText(d.createdAt) })}</span>
              </span>
              {!d.current ? <button type="button" className="icon-btn device-more" aria-label={t('account.devices.menuFor', { name: d.device || t('account.devices.device') })} aria-haspopup="dialog" onClick={() => { haptic('tap'); setActs(d); }}><Icon.More size={20} /></button> : null}
            </div>
          ))}
        </Section>
      ) : null}
      {/* 기기 동작(Mac 과 같은 목록·이름): 이름 바꾸기 · 이 기기에서 로그아웃 */}
      <Sheet open={!!acts} onClose={() => setActs(null)} title={acts?.device || (acts?.client === 'mobile' ? t('account.devices.phone') : 'Mac')}>
        <SheetAction icon="Edit" onClick={() => { setActs(null); toast(t('account.devices.renameHint')); }}>{t('account.devices.rename')}</SheetAction>
        <SheetAction icon="Exit" danger onClick={() => { const d = acts; setActs(null); setAsk(d); }}>{t('account.devices.signOut')}</SheetAction>
      </Sheet>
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
export function RulesPage({ room, onBack }) {
  const remote = room.remote;
  if (!remote) return <RulesView onBack={onBack} />;
  return <RulesLive remote={remote} onBack={onBack} />;
}

// Mac 이 켜져 있는지는 설정 › Mac 연결과 같은 출처(켜진 Mac 목록, useMacs)로 봐요.
// 목록에는 켜져 있는데 답이 없으면 '꺼져 있다'고 하지 않고 답이 없다고 알리고 [다시 시도]를 둬요(U-124 와 같은 말).
function RulesLive({ remote, onBack }) {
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
  return <RulesView onBack={onBack} on={!!sid} rules={rules} problem={problem} onRetry={() => { haptic('tap'); setAgain((x) => x + 1); }} onPull={pullRules} />;
}

function RulesView({ onBack, on = false, rules = null, problem = null, onRetry, onPull }) {
  const { t } = useT();
  const onOff = (v) => <span className="nav-value">{v ? t('settings.org.onShort') : t('settings.org.offShort')}</span>;
  const kv = (title, value) => <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{title}</span></span>{value}</div>;
  const n = (v, unit) => <span className="nav-value">{v == null ? '–' : t('mobile.me.rulesValue', { n: v, unit })}</span>;
  return (
    <Page title={t('settings.nav.rules')} onBack={onBack} onPull={onPull}>
      {!on ? <Section><p className="section-empty">{t('mobile.me.rulesNoMac')}</p></Section>
        : problem && !rules ? <Section><ErrorLine className="section-empty" text={problem.text} onRetry={problem.retry ? onRetry : null} /></Section>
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
    </Page>
  );
}

// focus: 'pending' 이면 열자마자 가입 승인 묶음으로 내려가요(설정 › 가입 승인, PR-07)
export function OrgPage({ room, toast, onBack, focus = '' }) {
  const { t } = useT();
  const [org, setOrg] = useState(null);
  const [pending, setPending] = useState([]);
  const focused = useRef(false);
  useEffect(() => {
    if (focus !== 'pending' || !org || focused.current) return;
    focused.current = true;
    requestAnimationFrame(() => document.querySelector('.org-pending')?.scrollIntoView({ block: 'start' }));
  }, [focus, org]);
  const [problem, setProblem] = useState('');
  const [handoff, setHandoff] = useState(null); // undefined: 같은 회사 구성원을 고르는 중
  const [appointing, setAppointing] = useState(false); // 서브 관리자로 지정할 사람을 고르는 중
  const [appointPick, setAppointPick] = useState(null); // 고른 사람(아래 [지정]으로 확정)
  const [rejecting, setRejecting] = useState(null); // 가입 신청을 거절할지 묻는 중인 사람
  const [approvingAll, setApprovingAll] = useState(false); // [모두 승인]을 확인하는 중
  const [askAuto, setAskAuto] = useState(false); // 가입 방식을 '승인 없이 바로 가입'으로 바꿀지 묻는 중
  const [hiding, setHiding] = useState(false); // 구성원 목록에서 숨길 사람을 고르는 중
  const [hidePick, setHidePick] = useState(null); // 고른 사람(아래 [숨기기]로 확정)
  const [homeOpen, setHomeOpen] = useState(false); // 회사 기본 워크스페이스를 바꾸는 시트
  const [askOnly, setAskOnly] = useState(null); // 회사 전용 가입을 켤지(true)·끌지(false) 묻는 중
  const [scoping, setScoping] = useState(false); // 회사 전용으로 바꿀 사람을 고르는 중
  const [scopeAsk, setScopeAsk] = useState(null); // { member, on } 회사 전용으로 바꾸거나 다시 열지 묻는 중
  const fetchOrg = useCallback(async () => {
    const o = await room.api('GET', '/api/org');
    setOrg(o);
    setProblem('');
    if (o.me?.orgAdmin) setPending((await room.api('GET', '/api/org/pending')).users || []);
  }, [room]);
  const load = useCallback(() => fetchOrg().catch((e) => setProblem(errorText(e))), [fetchOrg]);
  useEffect(() => {
    load();
    const on = (m) => { if (m?.kind === 'org_pending') load(); };
    room.on('notify', on);
    return () => room.off('notify', on);
  }, [room, load]);
  const decide = async (u, status) => {
    await room.api('PATCH', `/api/org/users/${u.id}`, { status });
    haptic('ok');
    toast(status === 'active' ? t('settings.users.approved', { name: u.name }) : t('settings.users.declined', { name: u.name }));
    await load();
  };
  const setSubAdmin = async (member) => {
    const sub = member.role !== 'sub';
    await room.api('PATCH', `/api/org/admins/${member.id}`, { sub });
    toast(sub ? t('mobile.me.subSet', { name: member.name }) : t('mobile.me.subUnset', { name: member.name }));
    await load();
  };
  const transfer = async (member) => {
    await room.api('PATCH', `/api/org/admins/main/${member.id}`, {});
    setHandoff(null);
    toast(t('settings.org.handedOff', { name: member.name }));
    await load();
  };
  // 가입 방식(대표 회사 관리자만 고름, 서버가 확인). 바로 가입은 가입 때 메일 확인을 하는 서버에서만 고를 수 있어요.
  const autoOn = org?.settings?.autoApprove === true;
  const autoAvailable = org?.settings?.autoApproveAvailable === true;
  const setJoin = async (auto) => {
    await room.api('PATCH', '/api/org/settings', { autoApprove: auto });
    haptic('ok');
    toast(auto ? t('mobile.me.autoOnToast') : t('settings.org.autoOff'));
    await load();
  };
  // 구성원 목록에서 숨기기(회사 관리자·서브 관리자, 같은 회사 계정만. 서버가 확인): 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠져요.
  const setHidden = async (member, hidden) => {
    await room.api('PATCH', `/api/org/users/${member.id}/hidden`, { hidden });
    haptic('ok');
    toast(hidden ? t('settings.users.hidden', { name: member.name }) : t('settings.users.shownAgain', { name: member.name }));
    await load();
  };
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
  // 계정마다 전체 워크스페이스에 다시 열거나 회사 전용으로 닫기(회사 관리자·서브 관리자, 앱 관리자 계정은 아님. 서버가 확인).
  const scopeShown = (org?.members || []).some((member) => 'canScope' in member) && !!home;
  const limited = (org?.members || []).filter((member) => member.companyOnly);
  const scopeOthers = (org?.members || []).filter((member) => !member.companyOnly && member.canScope);
  const setScope = async (member, on) => {
    await room.api('PATCH', `/api/org/users/${member.id}/scope`, { companyOnly: on });
    haptic('ok');
    toast(on ? t('settings.org.scopeClosed', { name: member.name }) : t('settings.org.scopeOpened', { name: member.name }));
    await load();
  };
  // hidden: 관리자가 숨김(다시 보이게 할 수 있음) · selfHidden: 본인이 숨김(본인만 바꿈, '본인이 숨김'으로만 보여 줘요)
  const hiddenMembers = (org?.members || []).filter((member) => member.hidden || member.selfHidden);
  // canHide: 서브 관리자는 회사 관리자·앱 관리자 계정을 바꾸지 못해요(서버가 알려 줌, 옛 서버는 값이 없어 모두 바꿀 수 있는 것으로 봐요).
  const hideable = (org?.members || []).filter((member) => !member.hidden && !member.selfHidden && member.canHide !== false);
  const candidates = (org?.members || []).filter((member) => member.role !== 'main');
  const subs = (org?.members || []).filter((member) => member.role === 'sub');
  const appointable = candidates.filter((member) => member.role !== 'sub');
  const myRole = org?.me?.orgRole === 'main' ? t('mobile.me.roleMain') : org?.me?.orgRole === 'sub' ? t('settings.users.subAdmin') : t('mobile.me.roleMember');
  const initial = (name) => String(name || '?').trim()[0] || '?';
  return (
    <Page title={t('settings.nav.org')} onBack={onBack} onPull={fetchOrg}>
      {problem && !org ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem} <button type="button" className="link-btn" onClick={() => { setProblem(''); load(); }}>{t('common.retry')}</button></p> : null}
      {!org && !problem ? <Skeleton rows={2} kind="rows" /> : null}
      {org ? (
        <>
          <Section>
            <InfoRow icon="Building" tone="t2" title={org.isPublic ? t('mobile.me.orgNone') : org.domain}
              sub={org.isPublic ? t('mobile.me.orgPublic', { domain: org.domain }) : org.members ? t('mobile.me.orgMembers', { n: org.members.length }) : org.admin ? t('mobile.me.orgAdminIs', { name: org.admin.name }) : t('mobile.me.orgAdminNone')} />
            <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('mobile.me.myRights')}</span></span><span className="nav-value">{myRole}</span></div>
            {!org.isPublic && !org.me?.canAppoint ? <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('settings.org.signup')}</span></span><span className="nav-value">{autoOn ? t('mobile.me.joinAuto') : t('settings.org.orgShort')}</span></div> : null}
          </Section>
          {org.me?.canAppoint ? (
            <Section title={t('settings.org.method')} footer={autoAvailable ? (autoOn ? t('mobile.me.joinFooterAuto') : t('mobile.me.joinFooterOrg')) : t('mobile.me.joinFooterNoAuto')}>
              <Choice name="org-join" checked={!autoOn} label={t('settings.org.orgApproval')} onChange={() => { if (autoOn) setJoin(false).catch((e) => toast(errorText(e), 'bad')); }} />
              <Choice name="org-join" checked={autoOn} disabled={!autoAvailable} label={t('settings.org.autoJoin')} hint={t('mobile.me.joinAutoHint')} onChange={() => { if (!autoOn) setAskAuto(true); }} />
            </Section>
          ) : null}
          {!org.isPublic && 'homeSpace' in org ? (
            <Section title={t('settings.org.home')} footer={t('settings.org.homeDesc')}>
              {org.me?.canAppoint
                ? <NavRow icon="Layers" tone="t2" title={home ? home.name : t('settings.org.homeNone')} value={t('settings.org.homeChange')} onClick={() => setHomeOpen(true)} />
                : <div className="nav-row info-row kv" data-org-home><span className="nav-text"><span className="nav-title">{home ? home.name : t('settings.org.homeNone')}</span></span></div>}
            </Section>
          ) : null}
          {!org.isPublic && 'companyOnly' in (org.settings || {}) ? (
            <Section footer={org.me?.canAppoint && !home && !onlyOn ? t('settings.org.companyOnlyNeedHome') : t('settings.org.companyOnlyDesc')}>
              {org.me?.canAppoint
                ? <Switch checked={onlyOn} disabled={!home && !onlyOn} label={t('settings.org.companyOnly')} onChange={(v) => setAskOnly(v)} />
                : <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">{t('settings.org.companyOnly')}</span></span><span className="nav-value">{onlyOn ? t('settings.org.onShort') : t('settings.org.offShort')}</span></div>}
            </Section>
          ) : null}
          {org.me?.orgAdmin && scopeShown ? (
            <Section title={t('settings.org.scopeTitle')} footer={t('settings.org.scopeDesc')}>
              {limited.map((member) => (
                <div className="org-person" key={member.id} data-org-scope={member.id}>
                  <span className="avatar">{initial(member.name)}</span>
                  <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
                  {member.canScope ? <button type="button" className="btn sm" onClick={() => setScopeAsk({ member, on: false })}>{t('settings.org.scopeOpen')}</button> : null}
                </div>
              ))}
              {!limited.length ? <p className="section-empty">{t('settings.org.scopeNone')}</p> : null}
              {scopeOthers.length ? <NavRow icon="Lock" tone="t3" title={t('settings.org.scopeAdd')} chevron={false} onClick={() => setScoping(true)} /> : null}
            </Section>
          ) : null}
          {org.me?.orgAdmin ? (
            <Section className="org-pending" title={t('settings.org.pending')} footer={autoOn ? t('mobile.me.pendingFooterAuto') : t('mobile.me.pendingFooterOrg')}>
              {/* [모두 승인](소유자 결정 MX-P02, Mac 과 같게): 줄의 [승인]은 보조, 여러 건이면 목록 위 주 단추 하나 */}
              {pending.length > 1 ? <div className="org-bulk"><button type="button" className="btn sm primary" onClick={() => setApprovingAll(true)}>{t('ui.approveAll')}</button></div> : null}
              {pending.length ? pending.map((u) => (
                <div key={u.id} className="org-person">
                  <span className="avatar">{initial(u.name)}</span>
                  <span className="tx"><b>{u.name}{u.title ? ` · ${u.title}` : ''}</b><small>{u.email} · {shortWhen(u.createdAt)}</small></span>
                  <button type="button" className="btn sm" onClick={() => setRejecting(u)}>{t('ui.reject')}</button>
                  <Busy className="btn sm" onClick={() => decide(u, 'active')} onError={(e) => toast(errorText(e), 'bad')}>{t('ui.approve')}</Busy>
                </div>
              )) : <p className="section-empty">{t('mobile.me.pendingNone')}</p>}
            </Section>
          ) : null}
          {org.me?.orgRole === 'main' && Array.isArray(org.admins) && org.admins.some((admin) => admin.role === 'main') ? (
            <Section title={t('mobile.me.mainTitle')} footer={t('mobile.me.mainFooter')}>
              {org.admins.filter((admin) => admin.role === 'main').map((admin) => (
                <div className="org-person" key={admin.id}>
                  <span className="avatar">{initial(admin.name)}</span>
                  <span className="tx"><b>{t('mobile.me.mainMe', { name: admin.name })}</b><small>{admin.email}</small></span>
                </div>
              ))}
              {candidates.length ? <NavRow title={t('mobile.me.handoffAction')} onClick={() => setHandoff(undefined)} /> : null}
            </Section>
          ) : null}
          {org.me?.canAppoint && (subs.length || appointable.length) ? (
            <Section title={t('settings.users.subAdmin')}>
              {subs.map((member) => (
                <div className="org-person" key={member.id}>
                  <span className="avatar">{initial(member.name)}</span>
                  <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
                  <Busy className="btn sm" onClick={() => setSubAdmin(member)} onError={(error) => toast(errorText(error), 'bad')}>{t('mobile.me.subRevoke')}</Busy>
                </div>
              ))}
              {appointable.length ? <NavRow icon="PersonAdd" tone="t0" title={t('mobile.me.subPick')} chevron={false} onClick={() => { setAppointPick(null); setAppointing(true); }} /> : null}
            </Section>
          ) : null}
          {org.me?.orgAdmin && Array.isArray(org.members) ? (
            <Section title={t('settings.org.hiddenTitle')} footer={t('settings.org.hiddenDesc')}>
              {hiddenMembers.map((member) => (
                <div className="org-person" key={member.id}>
                  <span className="avatar">{initial(member.name)}</span>
                  <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
                  {member.hidden && member.canHide !== false
                    ? <Busy className="btn sm" onClick={() => setHidden(member, false)} onError={(error) => toast(errorText(error), 'bad')}>{t('settings.users.showAgain')}</Busy>
                    : !member.hidden ? <span className="nav-value">{t('settings.users.selfHiddenTag')}</span> : null}
                </div>
              ))}
              {hideable.length ? <NavRow icon="Eye" tone="t3" title={t('mobile.me.hiddenPick')} chevron={false} onClick={() => { setHidePick(null); setHiding(true); }} /> : null}
            </Section>
          ) : null}
          <Sheet open={org.me?.canAppoint && handoff !== null} title={t('mobile.me.handoffTitle')} onClose={() => setHandoff(null)}>
            {handoff ? <>
              <p className="sheet-note">{t('mobile.me.handoffAsk', { name: handoff.name })}</p>
              <div className="sheet-actions">
                <button type="button" className="btn text lg" onClick={() => { haptic('tap'); setHandoff(null); }}>{t('common.cancel')}</button>
                <Busy className="btn lg danger-solid" onClick={() => transfer(handoff)} onError={(error) => toast(errorText(error), 'bad')}>{t('mobile.me.handoffAction')}</Busy>
              </div>
            </> : candidates.map((member) => <button key={member.id} type="button" className="sheet-item" onClick={() => setHandoff(member)}>{member.name} · {member.email}</button>)}
          </Sheet>
          <Sheet open={appointing} title={t('mobile.me.subPick')} onClose={() => setAppointing(false)}>
            {appointable.map((member) => (
              <button key={member.id} type="button" role="radio" aria-checked={appointPick?.id === member.id} className="sheet-item" onClick={() => { haptic('select'); setAppointPick(member); }}>
                <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
                {appointPick?.id === member.id ? <Icon.Check size={20} /> : null}
              </button>
            ))}
            <div className="sheet-actions one"><Busy className="btn lg primary" disabled={!appointPick} onClick={async () => { await setSubAdmin(appointPick); setAppointing(false); setAppointPick(null); }} onError={(error) => toast(errorText(error), 'bad')}>{t('settings.users.assign')}</Busy></div>
          </Sheet>
          <Sheet open={hiding} title={t('settings.users.hideFromList')} onClose={() => setHiding(false)}>
            {hideable.map((member) => (
              <button key={member.id} type="button" role="radio" aria-checked={hidePick?.id === member.id} className="sheet-item" onClick={() => { haptic('select'); setHidePick(member); }}>
                <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
                {hidePick?.id === member.id ? <Icon.Check size={20} /> : null}
              </button>
            ))}
            <p className="sheet-note">{t('mobile.me.hideNote')}</p>
            <div className="sheet-actions one"><Busy className="btn lg primary" disabled={!hidePick} onClick={async () => { await setHidden(hidePick, true); setHiding(false); setHidePick(null); }} onError={(error) => toast(errorText(error), 'bad')}>{t('settings.users.hide')}</Busy></div>
          </Sheet>
          <Sheet open={homeOpen} title={t('settings.org.homeTitle')} onClose={() => setHomeOpen(false)}>
            {homeOpen ? <OrgHomeForm room={room} org={org} toast={toast} onDone={async () => { setHomeOpen(false); await load(); }} /> : null}
          </Sheet>
          <ConfirmSheet open={askOnly !== null} title={askOnly ? t('settings.org.askCompanyOnly', { n: willLimit }) : t('settings.org.askCompanyOnlyOff')} onClose={() => setAskOnly(null)}
            danger={false} confirm={t('account.login.apply')} onConfirm={async () => { await setOnly(askOnly); setAskOnly(null); }} onError={(e) => toast(errorText(e), 'bad')} />
          <Sheet open={scoping} title={t('settings.org.scopeAdd')} onClose={() => setScoping(false)}>
            {scopeOthers.map((member) => (
              <button key={member.id} type="button" className="sheet-item" onClick={() => { setScoping(false); setScopeAsk({ member, on: true }); }}>
                <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
              </button>
            ))}
          </Sheet>
          <ConfirmSheet open={!!scopeAsk} title={scopeAsk ? (scopeAsk.on ? t('settings.org.askScopeClose', { name: scopeAsk.member.name }) : t('settings.org.askScopeOpen', { name: scopeAsk.member.name })) : ''} onClose={() => setScopeAsk(null)}
            danger={false} confirm={scopeAsk?.on ? t('settings.org.scopeMake') : t('settings.org.scopeOpen')}
            onConfirm={async () => { const a = scopeAsk; await setScope(a.member, a.on); setScopeAsk(null); }} onError={(e) => toast(errorText(e), 'bad')} />
          <ConfirmSheet open={askAuto} title={t('mobile.me.askAutoTitle')} onClose={() => setAskAuto(false)} note={t('mobile.me.askAutoNote')}
            danger={false} confirm={t('account.login.apply')} onConfirm={async () => { await setJoin(true); setAskAuto(false); }} onError={(e) => toast(errorText(e), 'bad')} />
          <ConfirmSheet open={approvingAll} title={t('ui.approveAllAsk', { n: pending.length })} onClose={() => setApprovingAll(false)}
            danger={false} confirm={t('ui.approveAll')} onConfirm={async () => {
                // 중간에 실패해도 앞서 승인한 수를 알리고 목록을 다시 읽어요(목록 읽기 실패만 onError 가 알림)
                let n = 0;
                let err = null;
                try { for (const u of pending) { await room.api('PATCH', `/api/org/users/${u.id}`, { status: 'active' }); n += 1; } } catch (e) { err = e; }
                setApprovingAll(false);
                await load();
                if (err) toast(n ? t('ui.approvePartial', { n, failed: pending.length - n }) : errorText(err), 'bad');
                else { haptic('ok'); toast(t('ui.approvedN', { n })); }
              }} onError={(e) => toast(errorText(e), 'bad')} />
          <ConfirmSheet open={!!rejecting} title={rejecting ? t('mobile.me.rejectAsk', { name: rejecting.name }) : ''} onClose={() => setRejecting(null)} note={t('mobile.me.rejectNote')}
            confirm={t('ui.reject')} onConfirm={async () => { const u = rejecting; await decide(u, 'rejected'); setRejecting(null); }} onError={(e) => toast(errorText(e), 'bad')} />
        </>
      ) : null}
    </Page>
  );
}

// 눌러도 가지 않는 설명 줄(아이콘 칸 + 두 줄). 설정 묶음 안에서 NavRow 와 같은 모양이에요.
function InfoRow({ icon, tone = 'accent', title, sub }) {
  const Glyph = Icon[icon];
  return (
    <div className="nav-row info-row">
      <span className={`nav-icon ${tone}`} aria-hidden="true"><Glyph size={18} sw={1.8} /></span>
      <span className="nav-text"><span className="nav-title">{title}</span>{sub ? <span className="nav-sub">{sub}</span> : null}</span>
    </div>
  );
}

// 고객 지원·정책 링크: 폰에서는 설정 줄(높이 48, 오른쪽 바깥 링크 표시)로 그려 누르는 칸을 44pt 이상으로 둡니다(최종 검토 G14, 12px 글자·29px 칸이었음).
const SERVICE_PAGES = [['/support', 'auth.page.support', 'Question'], ['/privacy', 'auth.page.privacy', 'Shield'], ['/terms', 'auth.page.terms', 'Doc']];
function ServiceRows() {
  const { t } = useT();
  return (
    <Section title={t('auth.linksLabel')}>
      {SERVICE_PAGES.map(([path, label, icon]) => (
        <NavRow key={path} icon={icon} tone="t5" title={t(label)} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(PUBLIC_SITE_ORIGIN + path)} />
      ))}
      <NavRow icon="Mail" tone="t5" title={t('settings.about.support')} sub={SUPPORT_EMAIL} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(`mailto:${SUPPORT_EMAIL}`)} />
    </Section>
  );
}

export function AboutPage({ onBack, onWhatsNew = null }) {
  const { t } = useT();
  return (
    <Page title={t('settings.nav.about')} onBack={onBack}>
      <div className="about-hero">
        <MBrand sm />
        <p className="about-name">{BRAND_NAME}</p>
        <p className="about-ver">{t('mobile.me.aboutVersion', { version: pkg.version })}</p>
      </div>
      <Section title={t('mobile.me.aboutGuard')} footer={t('mobile.me.aboutGuardFooter')}>
        <InfoRow icon="Phone" tone="t0" title={t('mobile.me.aboutKept')} sub={t('mobile.me.aboutKeptSub')} />
        <InfoRow icon="Link" tone="t1" title={t('room.info.links')} sub={t('mobile.me.aboutLinkSub')} />
        <InfoRow icon="Lock" tone="t3" title={t('mobile.me.aboutChannel')} sub={t('mobile.me.aboutChannelSub')} />
      </Section>
      {RELEASES.length && onWhatsNew ? <Section><NavRow icon="Sparkle" tone="t3" title={t('settings.whatsNew.title')} value={RELEASES[0].id} onClick={onWhatsNew} /></Section> : null}
      <ServiceRows />
    </Page>
  );
}
