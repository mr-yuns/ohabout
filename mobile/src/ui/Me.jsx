// 설정 탭(나): 계정(이름·직함), 비밀번호 바꾸기, 폰 알림, 내 기기 목록과 끝내기, 회사 정보와 가입 승인(회사 관리자),
// 앱 정보, 로그아웃. 설정 첫 화면은 묶음 목록이고 줄을 누르면 한 화면씩 들어갑니다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PUBLIC_SITE_ORIGIN } from '@core/brand.mjs';
import { Avatar, Busy, Choice, Empty, Field, Header, Icon, NavRow, Section, Sheet, Skeleton, Spinner, Switch, errorText, haptic } from './parts.jsx';
import { shortWhen } from '@app/lib/format.js';
import { BigHead, BigTitle } from './tabParts.jsx';
import pkg from '../../package.json';
import { BlockedList, ReportsList } from './ReportsBlocks.jsx';
import { MBrand } from './brand.jsx';
import { BOT_ALIAS, BOT_ALIAS_HELP, BOT_ALIAS_MAX, BOT_CHAIN_USAGE, BOT_MEMORY_ALL, ISOLATION_HELP, ISOLATION_LABEL, ISOLATION_MISSING, ISOLATION_TITLE, isolationRows, BOT_OTHERS, BOT_OTHERS_HELP, BOT_PLATFORM, BOT_PLATFORM_HELP, BOT_PLATFORM_NONE, BOT_USAGE, BOT_USAGE_HELP, aliasProblem, cleanAlias, defaultBotName, withJosa } from '@core/botName.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { aiLabelOf } from '@app/lib/format.js';
import './settingsAccount.css';
import './settingsFinal.css';
import { botOthersOf, cleanTheme } from '@core/settings.mjs';
import { TEXT_SIZES, readTextSize, saveTextSize } from './textSize.js';
import { ACCENT_ADJUSTED_NOTE, ACCENT_CUSTOM_LABEL, ACCENT_PRESETS, DEFAULT_CUSTOM_ACCENT, applyAccent, customAccent, isHexColor } from '@core/accent.mjs';

const PUSH_STATE = {
  off: '이 빌드에서는 폰 알림을 사용하지 않아요.',
  denied: '알림 권한이 꺼져 있어요. 설정 앱에서 ohabout 알림을 켜 주세요.',
  ask: '알림을 아직 켜지 않았어요. 아래 [알림 켜기]를 누르면 이 폰이 알림 권한을 물어요.',
  waiting: '알림을 등록하는 중이에요.',
  registered: '이 폰에 알림이 등록됐어요.',
  failed: '알림을 등록하지 못했어요. 메시지는 그대로 주고받을 수 있어요.',
};
const PUSH_SHORT = { off: '꺼짐', ask: '꺼짐', denied: '꺼짐', waiting: '등록 중', registered: '켜짐', failed: '등록 실패' };

function Page({ title, onBack, children, right, tab = false }) {
  // 설정 탭의 첫 화면: 큰 제목, 뒤로 가기 없음(탭 막대로 오고 감). 안쪽 화면(계정·비밀번호 등)은 한 장씩 쌓입니다.
  if (tab) {
    return (
      <div className="screen tab-screen settings-tab">
        <BigHead title={title} />
        <div className="scroll grouped"><BigTitle title={title} />{children}</div>
      </div>
    );
  }
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} right={right} />
      <div className="scroll grouped">{children}</div>
    </div>
  );
}

// 봇 설정(Mac 설정 › 봇과 같은 내용·같은 값): 별칭(서버 personal_bots), 다른 사람이 내 봇 부르기의 기본값(계정 설정 bot, Mac 과 공유),
// 사용 기록(다른 사람이 부른 횟수, 서버 bot_calls). 대화마다 따로 정하는 것은 대화 정보에서 해요.
// shared/onShared: 공유 설정 값과 바꾸기(sharedSettings.js). 봇 설정을 바꾸면 옛 앱이 읽는 게임 심판 허용도 함께 맞춰요.
export function BotPage({ room, user, shared, onShared, toast, onBack, onMemory }) {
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
  const load = useCallback(async () => {
    if (!supported) return;
    try {
      const [b, u] = await Promise.all([room.api('GET', '/api/me/bot'), room.api('GET', '/api/me/bot/usage')]);
      setBot(b.bot);
      setAlias(b.bot.alias || '');
      setUsage(u);
    } catch (e) {
      setUsage({ error: errorText(e) });
    }
  }, [room, supported]);
  useEffect(() => { void load(); }, [load]);
  const saveAlias = async () => {
    const next = cleanAlias(alias);
    const problem = aliasProblem(next);
    if (problem) { setAliasError(problem); return; }
    try {
      const r = await room.api('PUT', '/api/me/bot', { alias: next });
      setBot(r.bot);
      setAlias(r.bot.alias || '');
      setAliasError('');
      haptic('ok');
      toast(r.bot.alias ? `봇 이름을 ${withJosa(r.bot.alias, '으로로')} 정했어요.` : `봇 이름을 기본 이름(${r.bot.defaultName})으로 되돌렸어요.`);
    } catch (e) {
      setAliasError(errorText(e));
    }
  };
  const others = botOthersOf(null, shared?.bot, shared?.gameReferee) !== 'off';
  const chainOn = shared?.bot?.chain !== false; // 봇끼리 서로 부르기의 기본값(새 채널의 처음 값, 기본 켜짐, Mac 과 같은 설정)
  // 봇 기본 플랫폼(Mac 설정 › 봇 › 기본 플랫폼과 같은 값, 3.5): 고정하지 않은 대화도 함께 바뀌어요. 봇은 Mac 에서 답하므로 Mac 에서 연결한 플랫폼이어야 해요.
  const [platformOpen, setPlatformOpen] = useState(false);
  const platform = bot?.platform ?? shared?.bot?.platform ?? '';
  const platformName = (id) => (id === 'none' ? BOT_PLATFORM_NONE : aiLabelOf(id) || id || '아직 고르지 않음');
  const setPlatform = async (next) => {
    try {
      const r = await room.api('PUT', '/api/me/bot', { platform: next });
      setBot(r.bot);
      haptic('ok');
      setPlatformOpen(false);
      if (next === 'none') toast(`기본 플랫폼을 ‘${BOT_PLATFORM_NONE}’으로 바꿨어요. 새 채널·다이렉트 메시지에서는 봇이 쉬어요.${r.rooms ? ` 고정하지 않은 채널·다이렉트 메시지 ${Number(r.rooms).toLocaleString('ko-KR')}개도 바뀌었어요.` : ''}`);
      else toast(r.rooms ? `기본 플랫폼을 ${withJosa(platformName(next), '으로로')} 바꿨어요. 고정하지 않은 채널·다이렉트 메시지 ${Number(r.rooms).toLocaleString('ko-KR')}개도 바뀌었어요.` : `기본 플랫폼을 ${withJosa(platformName(next), '으로로')} 바꿨어요.`);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const defaultName = bot?.defaultName || defaultBotName(user?.name);
  const people = usage?.people || [];
  const rooms = usage?.rooms || [];
  const n = (v) => Number(v || 0).toLocaleString('ko-KR');
  return (
    <Page title="봇" onBack={onBack}>
      <Section footer={supported ? `${BOT_ALIAS_HELP} 기본 이름은 ‘${defaultName}’이에요.` : '이 서버는 아직 봇 별칭을 지원하지 않아요. 서버를 업데이트하면 정할 수 있어요.'}>
        {supported ? (
          <div className="form-card">
            <Field label={BOT_ALIAS}>
              <input value={alias} placeholder={defaultName} maxLength={BOT_ALIAS_MAX + 10} disabled={!bot} aria-invalid={!!aliasError || undefined}
                onChange={(e) => { setAlias(e.target.value); setAliasError(''); }} />
            </Field>
          </div>
        ) : null}
      </Section>
      {aliasError ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {aliasError}</p> : null}
      {supported ? (
        <div className="page-actions">
          <Busy className="btn primary wide" disabled={!bot || cleanAlias(alias) === (bot?.alias || '')} onClick={saveAlias}>저장</Busy>
        </div>
      ) : null}
      {user?.features?.botPlatform === true ? (
        <Section title="플랫폼" footer={`${BOT_PLATFORM_HELP} 봇은 Mac에서 답하므로 Mac에서 연결한 플랫폼을 선택해 주세요.${bot && !platform ? ' 아직 고르지 않았다면 Mac에서 에이전트를 연결할 때 자동으로 정해져요.' : ''}`}>
          <NavRow icon="Bot" tone="t1" title={BOT_PLATFORM} value={platformName(platform)} disabled={!bot} onClick={() => setPlatformOpen((v) => !v)} />
        </Section>
      ) : null}
      {user?.features?.botPlatform === true ? (
        <Sheet open={platformOpen} onClose={() => setPlatformOpen(false)} title={BOT_PLATFORM}>
          <Section>
            {[...CHAT_PLATFORM_IDS, 'none'].map((id) => (
              <Choice key={id} name="bot-platform" checked={platform === id} label={platformName(id)} onChange={() => { setPlatformOpen(false); if (platform !== id) void setPlatform(id); }} />
            ))}
          </Section>
        </Sheet>
      ) : null}
      <Section title="다른 사람의 호출" footer="채널·다이렉트 메시지마다 그 정보 화면에서 따로 정할 수 있어요.">
        <Switch checked={others} disabled={!onShared} label={BOT_OTHERS} hint={BOT_OTHERS_HELP}
          onChange={(v) => onShared?.('bot', { others: v ? 'members' : 'off', chain: chainOn })} />{/* 기본 플랫폼은 PUT /api/me/bot 으로만 바뀜 */}
        <Switch checked={chainOn} disabled={!onShared || !others} label="봇끼리 서로 부르기" hint="새 채널에서 봇이 다른 구성원의 봇을 불러 의견을 주고받아요. 3번까지는 바로 이어지고, 그 뒤에는 사람이 [이어 하기]를 눌러야 해요. 채널 정보에서 채널마다 바꿀 수 있어요."
          onChange={(v) => onShared?.('bot', { others: others ? 'members' : 'off', chain: v })} />
      </Section>
      {supported ? (
        <Section title={BOT_USAGE} footer={BOT_USAGE_HELP}>
          {!usage ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">사용 기록을 불러오는 중…</span></span></div>
            : usage.error ? <NavRow title={usage.error} value="다시 시도" onClick={() => { setUsage(null); void load(); }} />
              : (
                <>
                  <NavRow chevron={false} title="다른 사람이 부른 횟수" value={`7일 ${n(usage.days7)}회 · 30일 ${n(usage.days30)}회`} />
                  {usage.referee?.n30 > 0 ? <NavRow chevron={false} title="게임 심판 판정" value={`7일 ${n(usage.referee.n7)}회 · 30일 ${n(usage.referee.n30)}회`} /> : null}
                  {usage.chain?.n30 > 0 ? <NavRow chevron={false} title={BOT_CHAIN_USAGE} value={`7일 ${n(usage.chain.n7)}회 · 30일 ${n(usage.chain.n30)}회`} /> : null}
                  {people.map((p) => <NavRow key={`p${p.userId}`} chevron={false} icon="Person" tone="t2" title={p.name || '알 수 없음'} value={`${n(p.n30)}회`} />)}
                  {rooms.map((r) => <NavRow key={`r${r.roomId}`} chevron={false} icon="Chat" tone="t4" title={r.dm ? '다이렉트 메시지' : r.title == null ? '나간 채널' : r.title} value={`${n(r.n30)}회`} />)}
                  {!usage.days30 && !usage.referee?.n30 && !usage.chain?.n30 ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">지난 30일 동안 다른 사람이 내 봇을 부르지 않았어요.</span></span></div> : null}
                </>
              )}
        </Section>
      ) : null}
      <Section title={ISOLATION_TITLE} footer={ISOLATION_HELP}>
        {!isolation ? <div className="nav-row static" role="status"><span className="nav-text"><span className="nav-sub">안전 실행 상태를 불러오는 중…</span></span></div>
          : isolationRows(isolation.platforms).map((r) => (
            <NavRow key={r.id} chevron={false} title={aiLabelOf(r.id) || r.id} sub={r.state === 'missing' ? 'Mac에 설치되어 있지 않아요' : r.why || r.version || undefined} value={ISOLATION_LABEL[r.state] || ISOLATION_LABEL.unknown} />
          ))}
        {isolation && !isolation.platforms?.length ? <div className="nav-row static"><span className="nav-text"><span className="nav-sub">Mac에서 아직 안전 실행 상태를 올리지 않았어요. Mac 설정 › 봇 › 안전 실행 상태를 열어 주세요.</span></span></div> : null}
      </Section>
      {user?.features?.sealed === true && onMemory ? (
        <Section title={BOT_MEMORY_ALL} footer="봇이 채널·다이렉트 메시지에서 정한 것·진행 중인 일을 적어 둔 것이에요. Mac과 같은 값이고, 서버는 내용을 읽지 못해요.">
          <NavRow icon="Bookmark" tone="t3" title={BOT_MEMORY_ALL} sub="채널·다이렉트 메시지마다 보고 고쳐요" onClick={onMemory} />
        </Section>
      ) : null}
    </Page>
  );
}

// 화면 테마(맥 설정 › 화면과 같은 값, 계정에 저장해 함께 씀): 밝기 세 가지, 강조색 아홉 가지와 직접 고르기(docs/design/principles.md 2장). 색 계산은 @core/accent.mjs(맥과 같은 함수).
const THEME_MODES = [{ value: 'system', label: '시스템 따르기', hint: '기기의 밝게·어둡게를 따라요.' }, { value: 'light', label: '밝게' }, { value: 'dark', label: '어둡게' }];
const ACCENTS = [...ACCENT_PRESETS, { value: 'custom', label: '직접' }];
const themeSummary = (theme) => {
  const t = cleanTheme(theme);
  return `${(THEME_MODES.find((m) => m.value === t.mode) || THEME_MODES[0]).label.replace(' 따르기', '')} · ${t.accent === 'custom' ? ACCENT_CUSTOM_LABEL : ACCENT_PRESETS.find((a) => a.value === t.accent)?.label || ACCENT_PRESETS[0].label}`;
};
const hexOf = (text) => { const t = String(text || '').trim().replace(/^#/, ''); return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toLowerCase()}` : ''; };

export function DisplayPage({ theme, onTheme, onBack }) {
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
    <Page title="테마" onBack={onBack}>
      <Section title="밝기" footer="'시스템'은 기기의 밝게·어둡게를 따라요.">
        <div className="text-size-pick">
          <div className="seg seg-n" role="radiogroup" aria-label="밝기" style={{ gridTemplateColumns: `repeat(${THEME_MODES.length}, minmax(0, 1fr))` }}>
            {THEME_MODES.map((m) => (
              <button key={m.value} type="button" role="radio" aria-checked={now.mode === m.value} className={now.mode === m.value ? 'on' : ''}
                onClick={() => { if (now.mode !== m.value) { haptic('select'); set({ mode: m.value }); } }}><span>{m.value === 'system' ? '시스템' : m.label}</span></button>
            ))}
          </div>
        </div>
      </Section>
      <Section title="글씨 크기" footer="이 폰에만 적용돼요. 홈·채널·다이렉트 메시지 글씨가 모두 바뀌어요.">
        <div className="text-size-pick">
          <div className="seg seg-n" role="radiogroup" aria-label="글씨 크기" style={{ gridTemplateColumns: `repeat(${TEXT_SIZES.length}, minmax(0, 1fr))` }}>
            {TEXT_SIZES.map((t) => (
              <button key={t.value} type="button" role="radio" aria-checked={textSize === t.value} className={textSize === t.value ? 'on' : ''}
                onClick={() => { if (textSize !== t.value) { haptic('select'); setTextSize(saveTextSize(t.value)); } }}><span>{t.label}</span></button>
            ))}
          </div>
          <div className="text-size-preview" aria-hidden="true">
            <span className="text-size-preview-name">오하바웃 팀</span>
            <span className="text-size-preview-line">오늘 회의는 3시에 시작해요. 자료 미리 봐 주세요.</span>
          </div>
        </div>
      </Section>
      <Section title="강조색" footer="주 단추, 선택한 항목, 멘션, 링크 색이 바뀌어요. Mac 앱에도 같이 적용돼요.">
        <div className="accent-picker" role="radiogroup" aria-label="강조색" onKeyDown={(e) => {
          // 외부 키보드: 화살표로 옆 색을 고릅니다(고른 칸에만 Tab 이 섬).
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const i = (ACCENTS.findIndex((a) => a.value === now.accent) + step + ACCENTS.length) % ACCENTS.length;
          if (ACCENTS[i].value === 'custom') pickCustom(color); else set({ accent: ACCENTS[i].value });
          e.currentTarget.querySelectorAll('[role="radio"]')[i]?.focus();
        }}>
          {ACCENTS.map((a) => (
            <button key={a.value} type="button" role="radio" aria-checked={now.accent === a.value} tabIndex={now.accent === a.value ? 0 : -1} className={`accent-swatch accent-${a.value}`} aria-label={a.value === 'custom' ? ACCENT_CUSTOM_LABEL : a.label}
              onClick={() => { haptic('select'); if (a.value === 'custom') pickCustom(color); else set({ accent: a.value }); }}>
              <span className="accent-dot" style={a.value === 'custom' ? { '--c': color } : undefined} aria-hidden="true" /><span className="accent-name">{a.label}</span>
            </button>
          ))}
        </div>
        {now.accent === 'custom' ? (
          <div className="accent-edit">
            <label className="accent-pick"><input ref={pickerRef} type="color" value={color} aria-label="색 선택" onChange={(e) => preview(e.target.value.toLowerCase())} /></label>
            <span className="accent-hash" aria-hidden="true">#</span>
            <input className={`accent-hex${text && !hexOf(text) ? ' bad' : ''}`} type="text" inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={7} value={text} aria-label="16진 색 값" aria-invalid={!!text && !hexOf(text)} placeholder="e0527a"
              onChange={(e) => { setText(e.target.value); const h = hexOf(e.target.value); if (h) preview(h); }} onBlur={commitText} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitText(); } }} />
            <span className="accent-preview" aria-hidden="true"><i style={{ background: result.light }} /><i style={{ background: result.dark }} /></span>
            {result.adjusted ? <span className="accent-note" role="status">{ACCENT_ADJUSTED_NOTE}</span> : null}
          </div>
        ) : null}
      </Section>
    </Page>
  );
}

export default function Settings({ room, push, user, org, onGo, onBack, toast, tab = false, theme = null, onReplaySetup = null }) {
  const [out, setOut] = useState(false);
  const [state, setState] = useState(push?.state || 'off');
  useEffect(() => {
    const t = setInterval(() => setState(push?.state || 'off'), 1000);
    return () => clearInterval(t);
  }, [push]);
  const company = org && !org.isPublic ? org.domain : '';
  return (
    <Page title="설정" onBack={onBack} tab={tab}>
      {/* 프로필과 다른 계정은 한 묶음(테두리 없는 흰 묶음, 줄 사이 0.5px 선). 아이콘 색은 아바타 색(t0~t5)이라 강조색을 바꿔도 그대로예요. */}
      <Section className="profile-section">
        <button type="button" className="profile-card" onClick={() => { haptic('tap'); onGo('settings.account'); }} aria-label={`${user.name}, ${user.email}. 계정 정보 바꾸기`}>
          <Avatar id={user.id} name={user.name} tone={user.tone} photoV={user.photoV} size="xl" />
          <span className="profile-text">
            <span className="profile-name">{user.name}</span>
            <span className="profile-sub">{user.email}</span>
          </span>
          <Icon.Right size={16} className="nav-chev" />
        </button>
        <AccountSwitch room={room} toast={toast} />
      </Section>
      <Section title="화면과 알림">
        <NavRow icon="Contrast" tone="t3" title="테마" value={themeSummary(theme)} onClick={() => onGo('settings.display')} />
        <NavRow icon="Megaphone" tone="t4" title="폰 알림" value={state === 'denied' || state === 'failed' ? <span className="nav-warn">{PUSH_SHORT[state]}</span> : PUSH_SHORT[state] || ''} onClick={() => onGo('settings.push')} />
      </Section>
      {/* 봇: 별칭·다른 사람이 내 봇 부르기·사용 기록. Mac 설정 › 봇과 같은 값이에요. */}
      <Section>
        <NavRow icon="Bot" tone="t1" title="봇" onClick={() => onGo('settings.bot')} />
        {user?.features?.svcBotConnectors === true ? <NavRow icon="Link" tone="t2" title="연결" onClick={() => onGo('settings.connections')} /> : null}
      </Section>
      <Section title="보안">
        <NavRow icon="Shield" tone="t1" title="비밀번호 바꾸기" onClick={() => onGo('settings.password')} />
        <NavRow icon="Phone" tone="t0" title="내 기기" onClick={() => onGo('settings.devices')} />
        <ReplacementRequests room={room} toast={toast} />
      </Section>
      <Section>
        <NavRow icon="Building" tone="t2" title="회사" value={company || (org?.isPublic ? '없음' : '')} onClick={() => onGo('org')} />
      </Section>
      {user.userBlocks === true || user.moderationReports === true ? (
        <Section title="개인정보와 안전">
          {user.userBlocks === true && <NavRow icon="Lock" tone="t5" title="차단한 사용자" onClick={() => onGo('settings.blocked')} />}
          {user.moderationReports === true && <NavRow icon="Flag" tone="t5" title="내 신고" onClick={() => onGo('settings.reports')} />}
        </Section>
      ) : null}
      <Section title="앱">
        <NavRow icon="Info" tone="t5" title="앱 정보" value={`${pkg.version}`} onClick={() => onGo('settings.about')} />
        {onReplaySetup ? <NavRow icon="Sparkle" tone="t3" title="처음 설정 다시 보기" onClick={onReplaySetup} /> : null}
      </Section>
      <Section className="logout-section" footer="로그아웃하면 이 폰의 로그인 정보와 받아 둔 메시지가 지워져요. 메시지는 서버에 있어 다시 로그인하면 다시 받아요.">
        <NavRow title="로그아웃" danger onClick={() => setOut(true)} />
      </Section>
      <Sheet open={out} onClose={() => setOut(false)} title="로그아웃할까요?">
        <p className="sheet-note">이 폰의 로그인 정보와 받아 둔 메시지가 지워져요. 다시 로그인하면 서버에서 다시 받아요.</p>
        <Busy className="sheet-item danger strong" onClick={() => room.logout()} onError={(e) => toast(errorText(e), 'bad')}><Icon.Exit size={20} /><span>로그아웃</span></Busy>
      </Sheet>
    </Page>
  );
}

function ReplacementRequests({ room, toast }) {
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
    try { await room.approveKeyReplacement(selected.requestId); toast('로그인을 승인했어요. 새 기기에서 이어서 진행해 주세요.'); setSelected(null); await load(); }
    catch (error) { toast(errorText(error), 'bad'); }
    finally { setBusy(false); }
  };
  const reject = async () => {
    setBusy(true);
    try { await room.rejectKeyReplacement(selected.requestId); toast('로그인 요청을 거절했어요.'); setSelected(null); await load(); }
    catch (error) { toast(errorText(error), 'bad'); }
    finally { setBusy(false); }
  };
  return <>
    <NavRow icon="Shield" tone="warn" title="새 기기 로그인 요청" value={requests.length + '개'} onClick={() => setSelected(requests[0])} />
    <Sheet open={!!selected} onClose={() => { if (!busy) setSelected(null); }} title="새 기기 로그인 요청">
      {selected && <>
        <p className="sheet-note">본인이 직접 시작한 경우에만 승인하세요. 승인하면 새 기기에서 로그인을 이어 갈 수 있어요.</p>
        <p className="sheet-note">기기: {selected.device || '알 수 없는 기기'}</p>
        <Busy className="sheet-item strong" disabled={busy} onClick={approve}><Icon.Check size={20} /><span>승인</span></Busy>
        <Busy className="sheet-item danger strong" disabled={busy} onClick={reject}><Icon.Close size={20} /><span>거절</span></Busy>
      </>}
    </Sheet>
  </>;
}

export function ReportsPage({ room, onBack }) {
  const api = useCallback((...args) => room.api(...args), [room]);
  return <Page title="내 신고" onBack={onBack}><ReportsList api={api} /></Page>;
}
export function BlocksPage({ room, onBack, toast }) {
  const api = useCallback((...args) => room.api(...args), [room]);
  return <Page title="차단한 사용자" onBack={onBack}><BlockedList api={api} toast={toast} /></Page>;
}

/** 계정 전환: 이 폰에 로그인해 둔 다른 계정으로 비밀번호 없이 바꾸고, 다른 계정을 추가합니다(지금 계정은 로그아웃하지 않고 세워 둠). */
function AccountSwitch({ room, toast }) {
  const [list, setList] = useState([]);
  useEffect(() => { room.accounts().then((l) => setList(l.filter((a) => !a.current))).catch(() => setList([])); }, [room]);
  const fail = (e) => toast(errorText(e), 'bad');
  const pick = async (a) => {
    const r = await room.switchTo(a.key);
    if (r.status !== 'ok') toast(r.status === 'offline' ? '서버에 닿지 못했어요.' : '그 계정의 로그인이 끝났어요. 다시 로그인해 주세요.', 'bad');
  };
  return (
    <>
      {list.map((a) => (
        <Busy key={a.key} className="nav-row" onClick={() => pick(a)} onError={fail}>
          <Avatar id={a.userId} name={a.name || a.email} size="sm" />
          <span className="nav-text"><span className="nav-title">{a.name || a.email}</span><span className="nav-sub">{a.email}</span></span>
          <Icon.Right size={16} className="nav-chev" />
        </Busy>
      ))}
      {/* 예전의 '계정 전환' 묶음 설명은 줄 아래 한 줄로 줄였어요 */}
      <Busy className="nav-row" onClick={() => room.park()} onError={fail}>
        <span className="nav-icon t0" aria-hidden="true"><Icon.PersonAdd size={18} /></span>
        <span className="nav-text"><span className="nav-title">다른 계정 추가</span><span className="nav-sub">지금 계정은 이 폰에 그대로 남아요</span></span>
      </Busy>
    </>
  );
}

export function AccountPage({ room, user, onUser, toast, onBack, onDelete }) {
  const [name, setName] = useState(user.name || '');
  const [title, setTitle] = useState(user.title || '');
  const [statusText, setStatusText] = useState(user.statusText || '');
  const [canDelete, setCanDelete] = useState(false);
  useEffect(() => {
    let active = true;
    room.health().then((health) => { if (active) setCanDelete(health.accountDeletion === true); }).catch(() => {});
    return () => { active = false; };
  }, [room]);
  const changed = name.trim() && (name.trim() !== user.name || title.trim() !== (user.title || '') || statusText.trim() !== (user.statusText || '').trim());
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
      toast(hidden ? '구성원 목록에서 나를 숨겼어요.' : '구성원 목록에 내가 다시 보여요.');
    } catch (e) {
      setSelfHidden(!hidden);
      toast(errorText(e), 'bad');
    } finally {
      setHideBusy(false);
    }
  };
  const save = async () => {
    const out = await room.api('PATCH', '/api/me', { name: name.trim(), title: title.trim(), statusText: statusText.trim() });
    onUser(out.user);
    haptic('ok');
    toast('저장했어요.');
  };
  return (
    <Page title="계정" onBack={onBack}>
      <div className="profile-hero">
        <Avatar id={user.id} name={name || user.name} tone={user.tone} photoV={user.photoV} size="xl" />
      </div>
      <Section className="account-card" footer="사진과 아바타 색은 Mac 앱의 설정에서 바꿔요.">
        <div className="form-card">
          <Field label="이름" hint={`${name.length}/30`}><input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
          <Field label="직함(선택)" hint={`${title.length}/30`}><input value={title} maxLength={30} onChange={(e) => setTitle(e.target.value)} autoComplete="organization-title" /></Field>
          <Field label="이메일"><input value={user.email || ''} readOnly disabled autoComplete="email" /></Field>
          <Field label="상태 메시지(선택)" hint={`${statusText.length}/60`}><input value={statusText} maxLength={60} placeholder="예: 회의 중 · 15시 이후 답해요" onChange={(e) => setStatusText(e.target.value)} /></Field>
          <Busy className="btn primary wide" disabled={!changed} onClick={save} onError={(e) => toast(errorText(e), 'bad')}>저장</Busy>
        </div>
      </Section>
      {user.features?.selfHide === true ? (
        <Section title="구성원 목록">
          <Switch checked={selfHidden} disabled={hideBusy} label="구성원 목록에서 나 숨기기"
            hint="켜면 워크스페이스 구성원 목록, 사람 검색, 접속 중 목록에 내가 보이지 않아요. 이미 함께 있는 채널과 다이렉트 메시지는 그대로예요." onChange={changeHidden} />
        </Section>
      ) : null}
      {canDelete ? <Section><NavRow icon="Trash" tone="danger" title="계정 삭제" danger onClick={onDelete} /></Section> : null}
    </Page>
  );
}

function handoffText(item) {
  if (item.kind === 'server') return '서버 관리자';
  if (item.kind === 'organization') return `${item.domain} 회사 대표 관리자`;
  if (item.kind === 'workspace') return `${item.name} 워크스페이스 관리자`;
  return '관리자 권한';
}

export function AccountDeletionPage({ room, onBack }) {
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
      setProblem(pending && error.code !== 'deletion_cleanup' ? '삭제 요청의 응답을 받지 못했어요. 먼저 처리 결과를 확인해 주세요.' : errorText(error));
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
      if (result) setNotice('삭제 요청이 접수되지 않았어요. 삭제하려면 다시 본인 확인을 해 주세요.');
    }
  };
  return (
    <Page title="계정 삭제" onBack={busy ? undefined : onBack}>
      <Section title="삭제되는 자료">
        <div className="account-deletion-details">
          <p>계정과 프로필, 내가 작성한 메시지와 첨부가 삭제돼요. 모든 기기의 로그인이 끝나요.</p>
          <p>동료가 작성한 자료는 남아요. 백업과 외부 서비스에 있는 사본은 별도 절차에 따라 정리돼요.</p>
        </div>
      </Section>
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {notice ? <p className="lead-note" role="status">{notice}</p> : null}
      {uncertain ? (
        <div className="page-actions">
          <Busy className="btn wide" onClick={check} onError={(error) => setProblem(errorText(error))}>삭제 결과 확인</Busy>
        </div>
      ) : handoffs === null ? (
        problem ? <div className="page-actions"><Busy className="btn wide" onClick={load}>다시 시도</Busy></div> : <Skeleton rows={3} kind="rows" />
      ) : handoffs.length ? (
        <>
          <Section title="먼저 넘겨야 할 권한" footer="다른 관리자를 지정한 뒤 다시 확인해 주세요.">
            <ul className="account-deletion-details">{handoffs.map((item, index) => <li key={item.spaceId || `${item.kind}:${index}`}>{handoffText(item)}</li>)}</ul>
          </Section>
          <div className="page-actions"><Busy className="btn wide" onClick={load}>인계 상태 다시 확인</Busy></div>
        </>
      ) : (
        <form onSubmit={submit} aria-busy={busy}>
          <Section title="본인 확인">
            <div className="form-card">
              <Field label="지금 비밀번호"><input type="password" autoComplete="current-password" value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} required /></Field>
              <label className="account-deletion-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} /> 삭제한 계정을 되돌릴 수 없다는 점을 확인했어요.</label>
            </div>
          </Section>
          <div className="page-actions">
            <button type="submit" className="btn danger wide account-deletion-submit" disabled={busy || !password || !confirmed}>{busy ? <><Spinner small /> 삭제를 요청하는 중</> : '계정 영구 삭제'}</button>
          </div>
        </form>
      )}
    </Page>
  );
}

export function PasswordPage({ room, toast, onBack }) {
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
    if (next !== again) throw new Error('새 비밀번호 두 칸이 서로 달라요.');
    await room.api('PATCH', '/api/me', { currentPassword: current, newPassword: next });
    setCurrent(''); setNext(''); setAgain('');
    haptic('ok');
    toast('비밀번호를 바꿨어요. 다른 기기는 다시 로그인해야 해요.');
  };
  return (
    <Page title="비밀번호 바꾸기" onBack={onBack}>
      <Section footer="비밀번호를 바꾸면 다른 기기는 다시 로그인해야 해요.">
        <div className="form-card">
          <Field label="지금 비밀번호"><input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="새 비밀번호" hint={min ? `${min}자 이상` : undefined}><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label="새 비밀번호 확인"><input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        </div>
      </Section>
      {problem ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      <div className="page-actions">
        <Busy className="btn primary wide" disabled={!current || !next || !again} onClick={change} onError={(e) => setProblem(errorText(e))}>바꾸기</Busy>
      </div>
    </Page>
  );
}

export function PushPage({ room, push, toast, onBack }) {
  const [prefs, setPrefs] = useState(null);
  const [problem, setProblem] = useState('');
  const [state, setState] = useState(push?.state || 'off');
  useEffect(() => {
    room.api('GET', '/api/me/push-prefs').then((r) => setPrefs(r.prefs)).catch((e) => setProblem(errorText(e)));
    const t = setInterval(() => setState(push?.state || 'off'), 1000);
    return () => clearInterval(t);
  }, [room, push]);
  const save = async (patch) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const before = prefs;
    setPrefs((p) => ({ ...p, ...patch }));
    try {
      const out = await room.api('PATCH', '/api/me/push-prefs', { ...patch, ...(tz ? { tz } : {}) });
      setPrefs(out.prefs);
    } catch (e) { setPrefs(before); toast(errorText(e), 'bad'); }
  };
  const unavailable = state === 'off'; // 이 빌드에서 알림을 쓸 수 없으면 스위치를 꺼 둬요(안내 문구와 어긋나지 않게)
  return (
    <Page title="폰 알림" onBack={onBack}>
      <div className={`state-card ${state}`}>
        <Icon.Megaphone size={20} />
        <span>{PUSH_STATE[state] || ''}</span>
      </div>
      {state === 'ask' ? <div className="acts2" style={{ margin: '0 var(--left) 12px' }}><Busy className="btn primary wide" onClick={() => push.allow()} onError={(e) => toast(errorText(e), 'bad')}>알림 켜기</Busy></div> : null}
      {problem && !prefs ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {!prefs && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {prefs ? (
        <>
          <Section>
            <Switch checked={prefs.enabled && !unavailable} disabled={unavailable} onChange={(v) => save({ enabled: v })} label="폰 알림 받기" />
          </Section>
          <Section title="무엇을 알릴까요">
            <Choice name="scope" checked={prefs.scope === 'important'} disabled={!prefs.enabled} onChange={() => save({ scope: 'important' })} label="중요한 것만" hint="멘션·질문·판정·답·차례, 다이렉트 메시지" />
            <Choice name="scope" checked={prefs.scope === 'all'} disabled={!prefs.enabled} onChange={() => save({ scope: 'all' })} label="모든 새 메시지" />
          </Section>
          <Section title="방해 금지">
            <Switch checked={!!prefs.quiet} disabled={!prefs.enabled} onChange={(v) => save({ quiet: v ? { from: '22:00', to: '08:00' } : null })} label="방해 금지 시간" hint={prefs.quiet ? `${prefs.quiet.from} ~ ${prefs.quiet.to} 에는 알리지 않아요` : '정한 시간에는 알리지 않아요'} />
            {prefs.quiet ? (
              <div className="time-row">
                <label><span>시작</span><input type="time" value={prefs.quiet.from} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.to && save({ quiet: { ...prefs.quiet, from: e.target.value } })} /></label>
                <label><span>끝</span><input type="time" value={prefs.quiet.to} onChange={(e) => e.target.value && e.target.value !== prefs.quiet.from && save({ quiet: { ...prefs.quiet, to: e.target.value } })} /></label>
              </div>
            ) : null}
            <Switch checked={prefs.deferToMac} disabled={!prefs.enabled} onChange={(v) => save({ deferToMac: v })} label="Mac을 사용 중이면 2분 미루기" hint="Mac에서 먼저 보면 폰에는 알리지 않아요" />
          </Section>
          <p className="lead-note"><Icon.Lock size={16} /> 채널 이름과 보낸 사람 이름은 Apple 또는 Google의 푸시 서비스를 거쳐요. iPhone에서는 알림 설정에 따라 메시지 본문이 이 기기의 미리보기에 표시될 수 있어요.</p>
        </>
      ) : null}
    </Page>
  );
}

export function DevicesPage({ room, toast, onBack }) {
  const [list, setList] = useState(null);
  const [ask, setAsk] = useState(null); // 로그아웃시킬 기기(확인 시트)
  const [problem, setProblem] = useState('');
  const load = useCallback(() => room.api('GET', '/api/me/devices').then((r) => { setList(r.devices); setProblem(''); }).catch((e) => setProblem(errorText(e))), [room]);
  useEffect(() => { load(); }, [load]);
  const end = async (d) => {
    await room.api('DELETE', `/api/me/devices/${d.id}`);
    if (d.current) return room.expire('device_removed');
    haptic('ok');
    toast('그 기기의 로그인을 끝냈어요.');
    return load();
  };
  return (
    <Page title="내 기기" onBack={onBack}>
      {problem && !list ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {!list && !problem ? <Skeleton rows={3} kind="devices" /> : null}
      {list ? (
        <Section title="로그인한 기기" footer="모르는 기기가 있으면 로그인을 끝내고 비밀번호를 바꿔 주세요.">
          {list.map((d) => (
            <div key={d.id} className="note-row device-row">
              <span className="kind-icon gray" aria-hidden="true">{d.client === 'mobile' ? <Icon.Phone size={18} /> : <Icon.Laptop size={18} />}</span>
              <span className="note-text">
                <span className="note-title">{d.device || (d.client === 'mobile' ? '폰' : 'Mac')}{d.current ? <span className="chip-now">이 기기</span> : null}</span>
                <span className="note-sub">{d.client === 'mobile' ? '폰 앱' : 'Mac 앱'} · 마지막 사용 {shortWhen(d.lastSeen)}{d.push ? ' · 알림 등록' : ''}</span>
                <span className="note-sub">처음 로그인 · {new Date(d.createdAt).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
              </span>
              {!d.current ? <button type="button" className="btn small device-end" onClick={() => setAsk(d)}>끝내기</button> : null}
            </div>
          ))}
        </Section>
      ) : null}
      <Sheet open={!!ask} onClose={() => setAsk(null)} title={`‘${ask?.device || (ask?.client === 'mobile' ? '폰' : 'Mac')}’의 로그인을 끝낼까요?`}>
        <p className="sheet-note">그 기기에서 다시 로그인해야 ohabout을 사용할 수 있어요.</p>
        <div className="sheet-actions">
          <button type="button" className="btn big gray" onClick={() => setAsk(null)}>취소</button>
          <Busy className="btn big danger" onClick={async () => { const d = ask; await end(d); setAsk(null); }} onError={(e) => toast(errorText(e), 'bad')}>끝내기</Busy>
        </div>
      </Sheet>
    </Page>
  );
}

export function OrgPage({ room, toast, onBack }) {
  const [org, setOrg] = useState(null);
  const [pending, setPending] = useState([]);
  const [problem, setProblem] = useState('');
  const [handoff, setHandoff] = useState(null); // undefined: 같은 회사 구성원을 고르는 중
  const [appointing, setAppointing] = useState(false); // 서브 관리자로 지정할 사람을 고르는 중
  const [appointPick, setAppointPick] = useState(null); // 고른 사람(아래 [지정]으로 확정)
  const [rejecting, setRejecting] = useState(null); // 가입 신청을 거절할지 묻는 중인 사람
  const [askAuto, setAskAuto] = useState(false); // 가입 방식을 '승인 없이 바로 가입'으로 바꿀지 묻는 중
  const [hiding, setHiding] = useState(false); // 구성원 목록에서 숨길 사람을 고르는 중
  const [hidePick, setHidePick] = useState(null); // 고른 사람(아래 [숨기기]로 확정)
  const load = useCallback(async () => {
    try {
      const o = await room.api('GET', '/api/org');
      setOrg(o);
      setProblem('');
      if (o.me?.orgAdmin) setPending((await room.api('GET', '/api/org/pending')).users || []);
    } catch (e) { setProblem(errorText(e)); }
  }, [room]);
  useEffect(() => {
    load();
    const on = (m) => { if (m?.kind === 'org_pending') load(); };
    room.on('notify', on);
    return () => room.off('notify', on);
  }, [room, load]);
  const decide = async (u, status) => {
    await room.api('PATCH', `/api/org/users/${u.id}`, { status });
    haptic('ok');
    toast(status === 'active' ? `${u.name} 님을 승인했어요.` : `${u.name} 님의 신청을 거절했어요.`);
    await load();
  };
  const setSubAdmin = async (member) => {
    const sub = member.role !== 'sub';
    await room.api('PATCH', `/api/org/admins/${member.id}`, { sub });
    toast(sub ? `${member.name} 님을 서브 관리자로 지정했어요.` : `${member.name} 님의 서브 관리자 권한을 해제했어요.`);
    await load();
  };
  const transfer = async (member) => {
    await room.api('PATCH', `/api/org/admins/main/${member.id}`, {});
    setHandoff(null);
    toast(`${member.name} 님에게 회사 대표 권한을 넘겼어요.`);
    await load();
  };
  // 가입 방식(대표 회사 관리자만 고름, 서버가 확인). 바로 가입은 가입 때 메일 확인을 하는 서버에서만 고를 수 있어요.
  const autoOn = org?.settings?.autoApprove === true;
  const autoAvailable = org?.settings?.autoApproveAvailable === true;
  const setJoin = async (auto) => {
    await room.api('PATCH', '/api/org/settings', { autoApprove: auto });
    haptic('ok');
    toast(auto ? '이제 같은 회사 메일로 메일 확인을 마치면 바로 들어와요.' : '이제 새 가입은 회사 관리자가 승인해요.');
    await load();
  };
  // 구성원 목록에서 숨기기(회사 관리자·서브 관리자, 같은 회사 계정만. 서버가 확인): 사람 검색·접속 중·워크스페이스 구성원 목록에서만 빠져요.
  const setHidden = async (member, hidden) => {
    await room.api('PATCH', `/api/org/users/${member.id}/hidden`, { hidden });
    haptic('ok');
    toast(hidden ? `${member.name} 님을 구성원 목록에서 숨겼어요.` : `${member.name} 님이 구성원 목록에 다시 보여요.`);
    await load();
  };
  // hidden: 관리자가 숨김(다시 보이게 할 수 있음) · selfHidden: 본인이 숨김(본인만 바꿈, '본인이 숨김'으로만 보여 줘요)
  const hiddenMembers = (org?.members || []).filter((member) => member.hidden || member.selfHidden);
  // canHide: 서브 관리자는 회사 관리자·앱 관리자 계정을 바꾸지 못해요(서버가 알려 줌, 옛 서버는 값이 없어 모두 바꿀 수 있는 것으로 봐요).
  const hideable = (org?.members || []).filter((member) => !member.hidden && !member.selfHidden && member.canHide !== false);
  const candidates = (org?.members || []).filter((member) => member.role !== 'main');
  const subs = (org?.members || []).filter((member) => member.role === 'sub');
  const appointable = candidates.filter((member) => member.role !== 'sub');
  const myRole = org?.me?.orgRole === 'main' ? '회사 대표 관리자' : org?.me?.orgRole === 'sub' ? '서브 관리자' : '구성원';
  const initial = (name) => String(name || '?').trim()[0] || '?';
  return (
    <Page title="회사" onBack={onBack}>
      {problem && !org ? <p className="inline-error page-error" role="alert"><Icon.Info size={16} /> {problem}</p> : null}
      {!org && !problem ? <Skeleton rows={2} kind="rows" /> : null}
      {org ? (
        <>
          <Section>
            <InfoRow icon="Building" tone="t2" title={org.isPublic ? '회사 없음' : org.domain}
              sub={org.isPublic ? `${org.domain} 은 공개 메일이라 회사가 없어요.` : org.members ? `구성원 ${org.members.length}명` : `회사 관리자 ${org.admin ? org.admin.name : '없음'}`} />
            <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">내 권한</span></span><span className="nav-value">{myRole}</span></div>
            {!org.isPublic && !org.me?.canAppoint ? <div className="nav-row info-row kv"><span className="nav-text"><span className="nav-title">가입</span></span><span className="nav-value">{autoOn ? '메일 확인 후 바로 가입' : '회사 관리자 승인 필요'}</span></div> : null}
          </Section>
          {org.me?.canAppoint ? (
            <Section title="가입 방식" footer={autoAvailable ? (autoOn ? '같은 회사 메일로 메일 확인을 마치면 승인 없이 들어와요.' : '같은 회사 메일로 가입하면 회사 관리자가 승인해야 들어와요.') : '이 서버는 가입 때 메일 확인을 하지 않아 바로 가입을 선택할 수 없어요.'}>
              <Choice name="org-join" checked={!autoOn} label="회사 관리자 승인" onChange={() => { if (autoOn) setJoin(false).catch((e) => toast(errorText(e), 'bad')); }} />
              <Choice name="org-join" checked={autoOn} disabled={!autoAvailable} label="승인 없이 바로 가입" hint="메일 확인을 마친 같은 회사 사람" onChange={() => { if (!autoOn) setAskAuto(true); }} />
            </Section>
          ) : null}
          {org.me?.orgAdmin ? (
            <Section title="가입 승인 대기" footer={autoOn ? '바로 가입으로 바꾸기 전에 온 신청은 회사 관리자가 승인해요.' : '같은 회사 메일로 가입한 사람은 회사 관리자가 승인해야 들어와요.'}>
              {pending.length ? pending.map((u) => (
                <div key={u.id} className="org-person">
                  <span className="avatar">{initial(u.name)}</span>
                  <span className="tx"><b>{u.name}{u.title ? ` · ${u.title}` : ''}</b><small>{u.email} · {shortWhen(u.createdAt)}</small></span>
                  <button type="button" className="btn small gray" onClick={() => setRejecting(u)}>거절</button>
                  <Busy className="btn small primary" onClick={() => decide(u, 'active')} onError={(e) => toast(errorText(e), 'bad')}>승인</Busy>
                </div>
              )) : <Empty icon="People" title="기다리는 신청이 없어요" />}
            </Section>
          ) : null}
          {org.me?.orgRole === 'main' && Array.isArray(org.admins) && org.admins.some((admin) => admin.role === 'main') ? (
            <Section title="회사 대표 관리자" footer="대표 권한을 넘기면 이 계정은 일반 구성원이 됩니다.">
              {org.admins.filter((admin) => admin.role === 'main').map((admin) => (
                <div className="org-person" key={admin.id}>
                  <span className="avatar">{initial(admin.name)}</span>
                  <span className="tx"><b>{admin.name} (나)</b><small>{admin.email}</small></span>
                </div>
              ))}
              {candidates.length ? <NavRow title="대표 권한 넘기기" onClick={() => setHandoff(undefined)} /> : null}
            </Section>
          ) : null}
          {org.me?.canAppoint && (subs.length || appointable.length) ? (
            <Section title="서브 관리자">
              {subs.map((member) => (
                <div className="org-person" key={member.id}>
                  <span className="avatar">{initial(member.name)}</span>
                  <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
                  <Busy className="btn small gray" onClick={() => setSubAdmin(member)} onError={(error) => toast(errorText(error), 'bad')}>권한 해제</Busy>
                </div>
              ))}
              {appointable.length ? <NavRow icon="PersonAdd" tone="t0" title="서브 관리자로 지정" chevron={false} onClick={() => { setAppointPick(null); setAppointing(true); }} /> : null}
            </Section>
          ) : null}
          {org.me?.orgAdmin && Array.isArray(org.members) ? (
            <Section title="구성원 목록에서 숨긴 계정" footer="숨긴 계정은 워크스페이스 구성원 목록, 사람 검색, 접속 중 목록에 보이지 않아요. 로그인과 주고받은 메시지는 그대로예요.">
              {hiddenMembers.map((member) => (
                <div className="org-person" key={member.id}>
                  <span className="avatar">{initial(member.name)}</span>
                  <span className="tx"><b>{member.name}</b><small>{member.email}</small></span>
                  {member.hidden && member.canHide !== false
                    ? <Busy className="btn small gray" onClick={() => setHidden(member, false)} onError={(error) => toast(errorText(error), 'bad')}>다시 보이기</Busy>
                    : !member.hidden ? <span className="nav-value">본인이 숨김</span> : null}
                </div>
              ))}
              {hideable.length ? <NavRow icon="Eye" tone="t3" title="숨길 계정 선택" chevron={false} onClick={() => { setHidePick(null); setHiding(true); }} /> : null}
            </Section>
          ) : null}
          <Sheet open={org.me?.canAppoint && handoff !== null} title="회사 대표 인계" onClose={() => setHandoff(null)}>
            {handoff ? <>
              <p className="sheet-note">{handoff.name} 님에게 회사 대표 권한을 넘길까요?</p>
              <Busy className="sheet-item danger strong" onClick={() => transfer(handoff)} onError={(error) => toast(errorText(error), 'bad')}>대표 권한 넘기기</Busy>
            </> : candidates.map((member) => <button key={member.id} type="button" className="sheet-item" onClick={() => setHandoff(member)}>{member.name} · {member.email}</button>)}
          </Sheet>
          <Sheet open={appointing} title="서브 관리자로 지정" onClose={() => setAppointing(false)}>
            {appointable.map((member) => (
              <button key={member.id} type="button" role="radio" aria-checked={appointPick?.id === member.id} className="sheet-item" onClick={() => { haptic('select'); setAppointPick(member); }}>
                <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
                {appointPick?.id === member.id ? <Icon.Check size={20} /> : null}
              </button>
            ))}
            <div className="sheet-actions one"><Busy className="btn big primary" disabled={!appointPick} onClick={async () => { await setSubAdmin(appointPick); setAppointing(false); setAppointPick(null); }} onError={(error) => toast(errorText(error), 'bad')}>지정</Busy></div>
          </Sheet>
          <Sheet open={hiding} title="구성원 목록에서 숨기기" onClose={() => setHiding(false)}>
            {hideable.map((member) => (
              <button key={member.id} type="button" role="radio" aria-checked={hidePick?.id === member.id} className="sheet-item" onClick={() => { haptic('select'); setHidePick(member); }}>
                <span className="note-text"><span className="note-title">{member.name}</span><span className="note-sub">{member.email}</span></span>
                {hidePick?.id === member.id ? <Icon.Check size={20} /> : null}
              </button>
            ))}
            <p className="sheet-note">사람 검색과 접속 중 목록에도 안 보여요. 주고받은 메시지는 그대로예요.</p>
            <div className="sheet-actions one"><Busy className="btn big primary" disabled={!hidePick} onClick={async () => { await setHidden(hidePick, true); setHiding(false); setHidePick(null); }} onError={(error) => toast(errorText(error), 'bad')}>숨기기</Busy></div>
          </Sheet>
          <Sheet open={askAuto} title="승인 없이 바로 가입으로 바꿀까요?" onClose={() => setAskAuto(false)}>
            <p className="sheet-note">같은 회사 메일로 메일 확인을 마친 사람은 회사 관리자 승인 없이 바로 들어와요. 이미 기다리는 신청은 그대로 승인해 주세요.</p>
            <div className="sheet-actions">
              <button type="button" className="btn big gray" onClick={() => setAskAuto(false)}>취소</button>
              <Busy className="btn big primary" onClick={async () => { await setJoin(true); setAskAuto(false); }} onError={(e) => toast(errorText(e), 'bad')}>바꾸기</Busy>
            </div>
          </Sheet>
          <Sheet open={!!rejecting} title={rejecting ? `${rejecting.name}님의 가입을 거절할까요?` : ''} onClose={() => setRejecting(null)}>
            <p className="sheet-note">거절하면 같은 메일로 다시 가입 신청해야 해요.</p>
            <div className="sheet-actions">
              <button type="button" className="btn big gray" onClick={() => setRejecting(null)}>취소</button>
              <Busy className="btn big danger" onClick={async () => { const u = rejecting; await decide(u, 'rejected'); setRejecting(null); }} onError={(e) => toast(errorText(e), 'bad')}>거절</Busy>
            </div>
          </Sheet>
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
const SERVICE_PAGES = [['/support', '고객 지원', 'Question'], ['/privacy', '개인정보처리방침', 'Shield'], ['/terms', '이용약관', 'Doc']];
function ServiceRows() {
  return (
    <Section title="고객 지원 및 정책">
      {SERVICE_PAGES.map(([path, label, icon]) => (
        <NavRow key={path} icon={icon} tone="t5" title={label} chevron={false} value={<Icon.Out size={16} className="nav-out" />} onClick={() => window.room.openExternal(PUBLIC_SITE_ORIGIN + path)} />
      ))}
    </Section>
  );
}

export function AboutPage({ onBack }) {
  return (
    <Page title="앱 정보" onBack={onBack}>
      <div className="about-hero">
        <MBrand sm />
        <p className="about-name">ohabout</p>
        <p className="about-ver">버전 {pkg.version}</p>
      </div>
      <Section title="이 앱이 지키는 것" footer="봇·작업 공간 실행, 터미널, 폴더 같은 기능은 Mac 앱에만 있어요.">
        <InfoRow icon="Phone" tone="t0" title="폰에 두는 것" sub="채널·다이렉트 메시지마다 최근 메시지와 연 첨부만" />
        <InfoRow icon="Link" tone="t1" title="링크" sub="미리보기 없이 브라우저로 열어요" />
        <InfoRow icon="Lock" tone="t3" title="채널 내용" sub="구성원만 볼 수 있어요" />
      </Section>
      <ServiceRows />
    </Page>
  );
}
