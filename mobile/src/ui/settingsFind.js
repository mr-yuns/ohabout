// 설정 검색(설정 첫 화면의 찾기 칸): 폰 설정에 있는 줄의 표와 찾기 규칙이에요.
// - 줄 이름은 화면이 쓰는 사전 이름 그대로라(at) 화면에서 그 줄을 찾는 데도 써요(SettingSpot.jsx). 이름을 바꾸면 함께 바뀌어요.
// - 낱말(words)은 Mac 설정 검색과 같은 사전(settings.keys.*)이에요. Mac 에만 있는 낱말(settings.keys.…Mac)은 쓰지 않아요.
// - when: 이 계정·역할·서버·폰에 그 줄이 있을 때만. 화면이 줄을 보이는 조건과 같아야 해요.
import { bestFirst } from '../../../app/electron/choseong.mjs';
import { platformSearchKeys } from '@app/lib/agentCatalog.js';
import { languageKeys } from '@app/lib/languageKeys.js';
import { matchesSetting, searchSettings } from '@app/lib/settingsSearch.js';

/**
 * 화면 한 장: go(화면 이름), title(줄 이름), group(첫 화면의 묶음 이름), words(낱말의 사전 이름), rows(그 화면 안의 줄 [이름, 조건, 그 줄만의 낱말]).
 * run: 화면이 아니라 바로 하는 줄(처음 설정 다시 보기 · 계정 추가 · 로그아웃).
 * c: { user, org(회사 정보), prefs(폰 알림 값), push(폰 알림 상태), mac(켜져 있고 폰 사용을 허용한 내 Mac 이 있음), autoResume(그 Mac 에 자동 이어서 하기 줄이 있음), remote(Mac 과 이어지는 폰), canDelete(계정 삭제를 받는 서버), news(새로운 기능 노트), replay }
 */
const company = (c) => !!c.org && !c.org.isPublic && !!c.org.domain;
const orgAdmin = (c) => company(c) && c.org.me?.orgAdmin === true;
const admin = (c) => c.user?.isAdmin === true;
const pushRows = (c) => c.push !== 'off' && !!c.prefs;
const rule = (c) => !!c.mac;
const feature = (name) => (c) => c.user?.features?.[name] === true;

export const PAGES = [
  { go: 'settings.account', title: 'settings.nav.account', group: 'settings.title', words: () => ['account'], rows: [
    ['account.profile.photoAndColor'], ['account.profile.name'], ['account.profile.title'], ['account.profile.status'],
    // 회사 사람(companyPlace)에게는 "회사 밖에도 공개"로 보여요(@app/lib/profileEdit.js openText)
    ...[['account.profile.openTo.', false], ['account.profile.outside.openTo.', true]].flatMap(([at, company]) => ['name', 'title', 'email']
      .map((key) => [at + key, (c) => feature('profilePrivacy')(c) && (c.user?.companyPlace === true) === company])),
    ['settings.selfHide.label', feature('selfHide')], ['account.deletion.card', (c) => !!c.canDelete, 'accountDelete'],
  ] },
  { go: 'settings.push', title: 'mobile.me.pushTitle', group: 'mobile.me.general', words: (c) => (pushRows(c) ? ['notify', 'sound'] : ['sound']), rows: [
    ['mobile.me.pushReceive', pushRows], ['mobile.me.pushWhat', pushRows], ['mobile.me.pushAgentDone', pushRows], ['mobile.me.pushAgentNeedsYou', pushRows],
    ['settings.notify.dnd', (c) => pushRows(c) && !!c.prefs.hours], ['settings.notify.hours', (c) => pushRows(c) && !!c.prefs.hours],
    ['mobile.me.pushQuietTime', (c) => pushRows(c) && !c.prefs.hours], ['mobile.me.pushDefer', pushRows],
    ['mobile.me.pushTestRow', (c) => pushRows(c) && c.push === 'registered' && !!c.prefs.enabled],
  ] },
  { go: 'settings.display', title: 'nav.rail.themeMenu', group: 'mobile.me.general', words: () => ['appearance'], rows: [
    ['settings.appearance.mode', null, 'mode'], ['mobile.me.textSize', null, 'font'], ['settings.appearance.media', null, 'media'], ['settings.accent.label'], ['settings.tint.label'],
  ] },
  { go: 'settings.language', title: 'settings.language.title', group: 'mobile.me.general', words: () => ['language'] },
  { go: 'settings.mac', title: 'mobile.mac.title', group: 'settings.group.agents', words: () => ['macConnect'], rows: [['mobile.mac.howTitle']] },
  { go: 'settings.bot', title: 'settings.nav.bot', group: 'settings.group.agents', words: (c) => (feature('personalBot')(c) ? ['bot'] : []), rows: [
    ['settings.bot.cAlias', feature('personalBot')], ['settings.bot.cMemory', feature('sealed')], ['settings.bot.cUsage', feature('personalBot')], ['settings.isolation.title'],
  ] },
  { go: 'settings.rules', title: 'settings.nav.rules', group: 'settings.group.agents', when: (c) => !!c.remote || admin(c), words: (c) => [...(c.mac ? ['rules'] : []), ...(admin(c) ? ['rulesAdmin'] : [])], rows: [
    ['settings.rules.review', rule], ['settings.rules.auto', rule], ['settings.rules.flow', rule], ['settings.rules.autoResume', (c) => rule(c) && !!c.autoResume], ['settings.rules.askAi', rule],
    ['settings.rules.remote', rule], ['settings.rules.remoteApprove', rule], ['settings.rules.limits', rule], ['settings.rules.mySettings', rule], ['settings.rules.limitUsage', rule], ['settings.users.context', admin],
  ] },
  { go: 'settings.agents', title: 'settings.nav.ai', group: 'settings.group.agents', words: (c) => (feature('botPlatform')(c) ? ['ai', 'platforms'] : []), rows: [
    ['settings.agents.platform', feature('botPlatform')], ['ai.view.title'], ['settings.agents.connections', (c) => !!c.remote],
  ] },
  { go: 'settings.password', title: 'account.login.change', group: 'mobile.me.security', words: () => ['password'] },
  { go: 'settings.devices', title: 'mobile.me.devices', group: 'mobile.me.security', words: () => ['devices'] },
  { go: 'settings.aiPermissions', title: 'settings.nav.consent', group: 'settings.group.privacy', words: () => ['consent'] },
  { go: 'settings.blocked', title: 'settings.nav.blocked', group: 'settings.group.privacy', when: (c) => c.user?.userBlocks === true, words: () => ['blocked'] },
  { go: 'settings.reports', title: 'settings.nav.reports', group: 'settings.group.privacy', when: (c) => c.user?.moderationReports === true, words: () => ['reports'] },
  { go: 'org', title: 'settings.nav.org', group: 'settings.group.admin', when: (c) => company(c) || admin(c), words: (c) => (company(c) ? ['org'] : []), rows: [
    ['settings.org.home', (c) => company(c) && 'homeSpace' in c.org], ['settings.org.companyOnly', (c) => company(c) && 'companyOnly' in (c.org.settings || {})], ['settings.org.companies', admin],
  ] },
  { go: 'settings.users', title: 'settings.nav.users', group: 'settings.group.admin', when: (c) => admin(c) || orgAdmin(c), words: () => ['users'], rows: [
    ['settings.users.signupApproval', admin],
    ['mobile.me.mainTitle', (c) => orgAdmin(c) && c.org.me.orgRole === 'main' && !!c.org.admins?.some?.((a) => a.role === 'main')],
    ['settings.users.subAdmin', (c) => orgAdmin(c) && !!c.org.me.canAppoint && !!c.org.members?.some?.((m) => m.role !== 'main')],
    ['settings.org.hiddenTitle', (c) => orgAdmin(c) && Array.isArray(c.org.members)],
    ['mobile.admin.scope', (c) => orgAdmin(c) && !!c.org.homeSpace && !!c.org.members?.some?.((m) => 'canScope' in m)],
    ['settings.users.audit', admin],
  ] },
  { go: 'settings.feedbackAdmin', title: 'settings.nav.feedback', group: 'settings.group.admin', when: admin, words: () => ['feedback'] },
  { go: 'settings.moderation', title: 'settings.nav.moderation', group: 'settings.group.admin', when: (c) => admin(c) && c.user.moderationReports === true, words: () => ['moderation'] },
  { go: 'settings.about', title: 'settings.nav.about', group: 'settings.group.app', words: () => ['about'], rows: [
    ['settings.about.version'], ['settings.whatsNew.title', (c) => !!c.news], ['auth.page.support', null, 'support'], ['auth.page.privacy'], ['auth.page.terms'],
  ] },
  { go: 'settings.feedback', title: 'nav.rail.feedback', group: 'settings.group.app', words: () => ['feedbackSend'] },
  { run: 'replay', title: 'mobile.me.replaySetup', group: 'settings.group.app', when: (c) => !!c.replay, words: () => ['setup'] },
  { run: 'addAccount', title: 'nav.rail.addAccount', group: 'mobile.me.accounts', words: () => ['addAccount'] },
  { run: 'signOut', title: 'account.signOut', group: 'mobile.me.accounts', words: () => ['signOut'] },
];

const wordsOf = (t, c, page) => (page.words?.(c) || []).map((k) => (k === 'platforms' ? platformSearchKeys()
  : t(`settings.keys.${k}`, k === 'language' ? { language: languageKeys() } : k === 'about' ? { news: !!c.news } : undefined))).join(' ');

// 이름이 맞는 줄을 잘 맞는 것부터, 그 뒤에 낱말로만 맞은 줄과 화면. 그 화면의 줄이 이미 나왔으면 낱말로 맞은 화면은 또 보이지 않아요.
function findIn(t, q, c) {
  const named = [];
  const worded = [];
  for (const page of PAGES) {
    if (page.when && !page.when(c)) continue;
    const title = t(page.title);
    let shown = false;
    const self = { key: page.go || page.run, title, place: t(page.group), ...(page.go ? { go: page.go } : { run: page.run }) };
    if (matchesSetting(title, q)) named.push(self);
    for (const [at, when, words] of page.rows || []) {
      if (when && !when(c)) continue;
      const row = { key: `${page.go}:${at}`, title: t(at), place: title, go: page.go, at };
      const list = matchesSetting(row.title, q) ? named : words && matchesSetting(t(`settings.keys.${words}`), q) ? worded : null;
      if (list) { list.push(row); shown = true; }
    }
    if (!shown && !named.includes(self) && matchesSetting(wordsOf(t, c, page), q)) worded.push(self);
  }
  return [...bestFirst(named, q, (r) => r.title), ...worded];
}

/**
 * 찾은 줄. → [{ key, title(줄 이름), place(어느 화면), go, at(화면 안 줄의 사전 이름) } 또는 { key, title, place, run }]
 * 찾을 말이 없으면(비었거나 첫 글자를 치는 중) null. 규칙은 Mac 설정과 같아요(@app/lib/settingsSearch.js).
 */
export const findSettings = (t, query, c) => searchSettings(query, (q) => findIn(t, q, c));
