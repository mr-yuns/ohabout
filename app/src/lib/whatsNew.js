// 릴리스 노트(app/src/whats-new.md): 앱의 새로운 기능 창, 웹사이트의 변경 내역, GitHub 릴리스(scripts/release-notes.mjs)가 함께 읽는 하나뿐인 원본이에요.
// 작성 규칙은 whats-new.md 머리 주석과 docs/ci.md 의 "릴리스 노트"에 있습니다. 노트가 하나도 없으면 앱은 새로운 기능 창·단추·점을 모두 숨깁니다.
//
// 구획 하나의 모양(없는 구역은 두지 않음):
//   ## 1.0.1 · 2027-01-05
//
//   이번 버전을 한두 문장으로 요약해요.
//     - en One or two sentences about this version.
//
//   ### 주요 변경                                    (첫 정식 버전만 "주요 기능")
//   - **이름.** 무엇을 할 수 있는지 한 문장. (#12)
//     - en **Name.** What people can do now, in one sentence. (#12)
//   - **Mac 에만 있는 것.** (mac) 설명.
//     - en **Name.** Text.
//
//   ### 개선                                         (### 수정 도 같은 모양)
//   - 한 문장.
//     - en One sentence.
//
// 들여쓴 "- 언어 코드 글" 이 바로 위 줄의 다른 언어 글이에요. 영어(en)는 꼭 쓰고, 다른 언어 팩은 있으면 써요.
// (mac)·(phone) 은 그 앱에만 있는 것이에요. 적지 않으면 두 앱 모두에 보여요.

import { DEFAULT_LOCALE, isLocale, packMeta } from '../../core/i18n/packs.mjs';

/** 노트가 없는 버전의 GitHub 릴리스에서, 새 기능이 아닌 변경을 모아 알리는 한 줄 */
export const FIX_LINE = '버그 수정 및 기능 개선'; // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
/** 노트가 없는 빌드를 써 본 사람에게 적어 두는 값: 첫 정식 노트가 나오면 '본 적 없는 노트'로 점을 띄웁니다. */
export const NO_NOTES = 'none';
/** 노트의 첫 줄을 쓰는 언어 */
export const NOTE_LOCALE = 'ko';
// 새 노트에 꼭 있어야 하는 언어(등록된 팩 가운데 다른 언어가 기대는 글, core/i18n 의 찾는 순서와 같음)
const REQUIRED = [DEFAULT_LOCALE];

const HEADER = /^(\d+\.\d+\.\d+) · (\d{4}-\d{2}-\d{2})$/;
const FEATURE = /^- \*\*([^*]+)\.\*\*(?: \((mac|phone)\))? (.+)$/;
const ITEM = /^- (?!\*\*)(?:\((mac|phone)\) )?(.+)$/;
const WORDS = /^\s+- ([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*) (.+)$/; // 들여쓴 줄만: 다른 언어의 글
const NAMED = /^\*\*([^*]+)\.\*\* (.+)$/;
const APP_MARK = /^\((?:mac|phone)\) /;
const FIRST = '1.0.0'; // 첫 정식 버전. 번호를 새로 시작하기 전의 1.0.97 까지는 노트에 쓰지 않아요
// 구역와 제목. 차례도 이대로예요. 첫 정식 버전은 바뀐 것이 아니라 있는 것을 알리므로 "주요 기능"이라고 써요
const GROUPS = [
  { key: 'features', ko: '주요 변경', en: 'Highlights' }, // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  { key: 'improvements', ko: '개선', en: 'Improvements' }, // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  { key: 'fixed', ko: '수정', en: 'Fixes' }, // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
];
const FIRST_FEATURES = '주요 기능'; // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
const groupTitle = (group, locale, id) => (locale === NOTE_LOCALE && group.key === 'features' && id === FIRST ? FIRST_FEATURES : group[locale] || group.en);

const clean = (markdown) => String(markdown || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n');
const validDate = (date) => !Number.isNaN(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date;
// 문장 수: 마침표·물음표·느낌표 뒤 띄어쓰기로 나눈 덩어리를 셉니다(끝에 마침표가 없어도 한 문장). 제품 이름의 느낌표와 줄 끝의 PR 번호·도운 사람 "(#12, 이름)" 은 세지 않아요.
const sentences = (text) => text.replaceAll('Oh! About', 'OhAbout').replace(/\s*\(#\d[^()]*\)$/, '').split(/(?<=[.!?])\s+/).filter(Boolean).length;
const compareVersion = (a, b) => a.localeCompare(b, 'en', { numeric: true });

// 구획 하나를 읽어 { id, date, intro, features, improvements, fixed, problems, missing } 로 돌려줍니다.
// problems: 모양이 틀린 곳(앱은 그 구획을 보이지 않음). missing: 다른 언어의 글이 빠지거나 틀린 곳(검사만 막고, 앱은 있는 글로 보임).
function readSection(section) {
  const [head, ...lines] = section.split('\n').map((line) => line.trimEnd()).filter((line, i) => !i || line);
  const problems = [];
  const missing = [];
  const header = HEADER.exec(head.trim());
  const id = header ? header[1] : head.trim();
  if (!header) problems.push(`제목 "## ${id}" 은 "## 버전 · YYYY-MM-DD" 모양이어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  else if (!validDate(header[2])) problems.push(`${id}: 날짜 ${header[2]} 는 없는 날이에요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  else if (compareVersion(id, FIRST) < 0) problems.push(`${id}: 릴리스 노트는 정식 ${FIRST} 부터 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  const release = { id, date: header ? header[2] : '', intro: null, features: [], improvements: [], fixed: [] };
  let group = null;
  let last = null; // 다른 언어의 글이 붙을 바로 윗줄
  const nameOf = (item) => item.name || item.text;
  const tooLong = (item, code, text) => {
    const max = item === release.intro ? 2 : 1;
    if (sentences(text) > max) (code === NOTE_LOCALE ? problems : missing).push(`${id}: "${nameOf(item)}" 의 ${code} 글은 ${max === 2 ? '한두 문장' : '한 문장'}으로 줄여 주세요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  };
  for (const line of lines) {
    const words = WORDS.exec(line);
    if (words && last) {
      const code = words[1];
      const named = last.name ? NAMED.exec(words[2]) : null;
      if (last.name && !named) missing.push(`${id}: "${last.name}" 의 ${code} 글은 "- ${code} **이름.** 설명" 모양이어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      else if (code === NOTE_LOCALE || last.words?.[code]) missing.push(`${id}: "${nameOf(last)}" 의 ${code} 글이 두 번 있어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      else if (!isLocale(code)) missing.push(`${id}: "${nameOf(last)}" 의 ${code} 는 없는 언어 코드예요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      else {
        const text = (named ? named[2] : words[2]).trim().replace(APP_MARK, ''); // 다른 언어 줄에 따라 적은 (mac)·(phone) 은 첫 줄의 표시로 이미 알아요
        tooLong(last, code, text);
        last.words = { ...last.words, [code]: named ? { name: named[1].trim(), text } : { text } };
      }
      continue;
    }
    const title = /^### (.+)$/.exec(line)?.[1];
    if (title) {
      const next = GROUPS.find((g) => groupTitle(g, NOTE_LOCALE, id) === title);
      if (!next) problems.push(`${id}: "### ${title}" — 구역은 ${GROUPS.map((g) => groupTitle(g, NOTE_LOCALE, id)).join('·')} 만 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      else if (group && GROUPS.indexOf(next) <= GROUPS.indexOf(group)) problems.push(`${id}: 구역은 ${GROUPS.map((g) => groupTitle(g, NOTE_LOCALE, id)).join(' → ')} 차례로 한 번씩만 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      if (group && !release[group.key].length) problems.push(`${id}: "${groupTitle(group, NOTE_LOCALE, id)}" 에 항목이 없어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      group = next || group;
      last = null;
      continue;
    }
    const feature = group?.key === 'features' ? FEATURE.exec(line) : null;
    const item = group && group.key !== 'features' ? ITEM.exec(line) : null;
    if (feature) last = { name: feature[1].trim(), text: feature[3].trim(), ...(feature[2] ? { only: feature[2] } : {}) };
    else if (item) last = { text: item[2].trim(), ...(item[1] ? { only: item[1] } : {}) };
    else if (!group && !release.intro && !/^\s*[-#*]/.test(line)) last = { text: line.trim() };
    else {
      problems.push(`${id}: "${line.trim()}" — 요약 한 줄과 구역(###) 아래의 항목만 사용할 수 있어요. 주요 변경은 "- **이름.** 설명", 개선·수정은 "- 문장" 모양이에요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      continue;
    }
    if (group) release[group.key].push(last); else release.intro = last;
    tooLong(last, NOTE_LOCALE, last.text);
  }
  if (!release.intro) problems.push(`${id}: 제목 아래에 요약 한두 문장이 있어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  if (!group) problems.push(`${id}: 구역(###)가 하나는 있어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  else if (!release[group.key].length) problems.push(`${id}: "${groupTitle(group, NOTE_LOCALE, id)}" 에 항목이 없어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  for (const item of [release.intro, ...GROUPS.flatMap((g) => release[g.key])].filter(Boolean)) for (const code of REQUIRED) {
    if (!item.words?.[code]) missing.push(`${id}: "${nameOf(item)}" 아래에 들여쓴 "- ${code} …" 줄이 있어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  }
  return { ...release, problems, missing };
}

// fixes: 개선·수정이 있음(알릴 것이 있는 버전인지)
const withFixes = (release) => ({ ...release, fixes: release.improvements.length + release.fixed.length > 0 });

/**
 * 노트 Markdown → 버전 목록(적힌 차례 그대로, 최신이 맨 앞). 규칙에 맞지 않는 구획은 빼고 돌려줍니다(어긋난 곳은 releaseProblems 가 알림).
 * 다른 언어의 글이 빠진 구획은 그대로 돌려줘요(featureWords 가 있는 글로 보여요).
 * @typedef {{ name?: string, text: string, only?: 'mac'|'phone', words?: Record<string, { name?: string, text: string }> }} NoteItem 이름은 주요 변경에만 있어요
 * @returns {{ id: string, date: string, intro: NoteItem, features: NoteItem[], improvements: NoteItem[], fixed: NoteItem[], fixes: boolean }[]}
 */
export function releaseHistory(markdown) {
  return clean(markdown).split(/^##\s+/m).slice(1).map(readSection)
    .filter((release) => !release.problems.length)
    .map(({ problems, missing, ...release }) => withFixes(release));
}

/** 이 앱(mac·phone)에 있는 것만. 다른 앱에만 있는 것을 빼고 나서 알릴 것이 없는 버전은 빠져요. */
export function notesForApp(history, app) {
  const mine = (items) => items.filter((item) => !item.only || item.only === app);
  return history.map((release) => withFixes({ ...release, features: mine(release.features), improvements: mine(release.improvements), fixed: mine(release.fixed) }))
    .filter((release) => release.features.length || release.fixes);
}

/**
 * 요약이나 항목 하나의 글을 보는 사람의 언어로. 찾는 순서는 사전과 같아요: 그 언어 → 팩의 meta.fallback → en → 처음 쓴 글(ko).
 * 영어 글이 없는 옛 노트는 숨기지 않고 한국어 글을 그대로 보여요(lang 은 ko).
 * @returns {{ name: string, text: string, lang: string }}
 */
export function featureWords(feature, locale) {
  const seen = new Set();
  for (let code = locale; code && !seen.has(code); code = packMeta(code)?.fallback || (code === DEFAULT_LOCALE ? '' : DEFAULT_LOCALE)) {
    seen.add(code);
    if (code === NOTE_LOCALE) break;
    if (feature.words?.[code]) return { ...feature.words[code], lang: code };
  }
  return { name: feature.name, text: feature.text, lang: NOTE_LOCALE };
}

// 줄 끝의 PR 번호와 도운 사람은 저장소와 웹사이트에서만 보여요
const plain = (words) => ({ ...words, text: words.text.replace(/\s*\(#\d+[^)]*\)$/, '') });
/** 새로운 기능 창에 그릴 구역들(없는 구역은 뺌): 보는 사람의 언어로 [{ key, label, items: [{ name?, text, lang }] }] */
export const releaseGroups = (release, locale) => GROUPS.filter((g) => release[g.key]?.length).map((g) => ({ key: g.key, label: g.key === 'features' && release.id === FIRST ? 'first' : g.key, items: release[g.key].map((item) => plain(featureWords(item, locale))) }));

/** 노트가 작성 규칙에 어긋난 곳(사람이 읽을 문장 목록). 비어 있으면 맞음. 노트가 하나도 없는 파일도 맞음(정식 출시 전). */
export function releaseProblems(markdown) {
  const [lead, ...sections] = clean(markdown).split(/^##\s+/m);
  const problems = [];
  if (lead.trim()) problems.push('첫 "## 버전 · 날짜" 제목 앞에는 주석(<!-- -->) 말고 다른 글을 작성하지 않아요.'); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  const read = sections.map(readSection);
  for (const release of read) problems.push(...release.problems, ...release.missing);
  const seen = new Set();
  read.forEach((release, i) => {
    if (seen.has(release.id)) problems.push(`${release.id}: 같은 버전이 두 번 있어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
    seen.add(release.id);
    const before = read[i - 1];
    if (before && compareVersion(before.id, release.id) < 0) problems.push(`${before.id} 다음에 ${release.id}: 최신 버전부터 차례로 작성해 주세요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  });
  return problems;
}

const APP_NAME = { mac: 'Mac', phone: 'iPhone' };

/**
 * 버전 하나 → 한 언어로 읽는 차례 그대로의 글(GitHub 릴리스와 웹사이트의 변경 내역이 함께 써요). 없는 구역은 빠지고, 한 앱에만 있는 것은 app 에 그 앱 이름이 있어요.
 * @returns {{ intro: string, groups: { title: string, items: { name?: string, app?: string, text: string }[] }[] }}
 */
export function releaseWords(release, locale) {
  const groups = GROUPS.filter((group) => release[group.key].length).map((group) => ({
    title: groupTitle(group, locale, release.id),
    items: release[group.key].map((item) => {
      const { name, text } = featureWords(item, locale);
      return { ...(name ? { name } : {}), ...(item.only ? { app: APP_NAME[item.only] } : {}), text };
    }),
  }));
  return { intro: featureWords(release.intro, locale).text, groups };
}

/** 버전 하나 → GitHub 릴리스 본문 Markdown. 공개 저장소의 첫 언어인 영어 다음에 한국어. */
export function releaseMarkdown(release) {
  return ['en', NOTE_LOCALE].map((locale) => {
    const { intro, groups } = releaseWords(release, locale);
    return [intro, ...groups.map(({ title, items }) => `### ${title}\n\n${items.map(({ name, app, text }) => `- ${name ? `**${name}.** ` : ''}${app ? `(${app}) ` : ''}${text}`).join('\n')}`)].join('\n\n');
  }).join('\n\n') + '\n';
}

// 저장값: 예전 앱은 제목, 그 뒤 앱은 버전, 노트가 없던 빌드는 NO_NOTES. 첫 설치(저장값 없음)와 노트 없음에서는 알리지 않습니다.
export const notesUnseen = (latest, seen, off = false) => !!latest && !!seen && !off && latest.id !== seen;

// 폰의 저장 칸(prefs: get(키)·set(키, 값))에 같은 규칙으로 적고 읽어요. 처음 쓰는 기기는 지금 노트를 본 것으로 적어요.
export const rememberNotes = (prefs, latest) => { if (prefs && !prefs.get('whatsNew')) prefs.set('whatsNew', latest?.id || NO_NOTES); };
export const notesDot = (prefs, latest) => notesUnseen(latest, prefs?.get('whatsNew'));
