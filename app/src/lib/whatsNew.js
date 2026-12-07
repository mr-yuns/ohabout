// 릴리스 노트(app/src/whats-new.md): 앱의 릴리스 노트 창과 GitHub 릴리스(scripts/release-notes.mjs)가 함께 읽습니다.
// 작성 규칙은 whats-new.md 머리 주석과 docs/ci.md 의 "릴리스 노트"에 있습니다. 노트가 하나도 없으면 앱은 릴리스 노트 창·단추·점을 모두 숨깁니다.
//
// 구획 하나의 모양:
//   ## 1.1.0 · 2026-12-01
//
//   - **기능 이름**: 사용자가 무엇을 할 수 있는지 한두 문장.
//
//   버그 수정 및 기능 개선
//
// 새 기능만 항목으로 쓰고, 고친 것·다듬은 것은 낱낱이 쓰지 않고 맨 끝의 "버그 수정 및 기능 개선" 한 줄로만 알립니다.

/** 고친 것·다듬은 것을 모아 알리는 한 줄(낱낱이 쓰지 않음) */
export const FIX_LINE = '버그 수정 및 기능 개선'; // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
/** 노트가 없는 빌드를 써 본 사람에게 적어 두는 값: 첫 정식 노트가 나오면 '본 적 없는 노트'로 점을 띄웁니다. */
export const NO_NOTES = 'none';

const HEADER = /^(\d+\.\d+\.\d+) · (\d{4}-\d{2}-\d{2})$/;
const FEATURE = /^- \*\*([^*]+)\*\*: (.+)$/;
const FIRST = '1.1.0'; // 정식 출시 버전(2026-11 결정). 개발 빌드가 1.0.x 를 써서 정식판은 1.1.0 부터 // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)

const clean = (markdown) => String(markdown || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n');
const validDate = (date) => !Number.isNaN(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date;
// 문장 수: 마침표·물음표·느낌표 뒤 띄어쓰기로 나눈 덩어리를 셉니다(끝에 마침표가 없어도 한 문장).
const sentences = (text) => text.split(/(?<=[.!?])\s+/).filter(Boolean).length;
const compareVersion = (a, b) => a.localeCompare(b, 'en', { numeric: true });

// 구획 하나를 읽어 { id, date, features, fixes, problems } 로 돌려줍니다.
function readSection(section) {
  const newline = section.indexOf('\n');
  const head = (newline < 0 ? section : section.slice(0, newline)).trim();
  const lines = (newline < 0 ? '' : section.slice(newline + 1)).split('\n').map((line) => line.trim()).filter(Boolean);
  const problems = [];
  const header = HEADER.exec(head);
  const id = header ? header[1] : head;
  if (!header) problems.push(`제목 "## ${head}" 은 "## 버전 · YYYY-MM-DD" 모양이어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  else if (!validDate(header[2])) problems.push(`${id}: 날짜 ${header[2]} 는 없는 날이에요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  else if (compareVersion(id, FIRST) < 0) problems.push(`${id}: 릴리스 노트는 정식 ${FIRST} 부터 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  const features = [];
  let fixes = false;
  for (const line of lines) {
    const feature = FEATURE.exec(line);
    if (line === FIX_LINE) {
      if (fixes) problems.push(`${id}: "${FIX_LINE}" 는 한 번만 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      fixes = true;
    } else if (feature) {
      const name = feature[1].trim();
      const text = feature[2].trim();
      if (fixes) problems.push(`${id}: "${FIX_LINE}" 는 새 기능 항목 뒤 맨 끝에 써요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      if (!name || !text) problems.push(`${id}: 새 기능 항목에 기능 이름과 설명이 모두 있어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      else if (sentences(text) > 2) problems.push(`${id}: "${name}" 설명은 한두 문장으로 줄여 주세요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
      features.push({ name, text });
    } else {
      problems.push(`${id}: "${line}" — 새 기능 항목("- **기능 이름**: 설명")과 "${FIX_LINE}" 한 줄만 작성할 수 있어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
    }
  }
  if (!features.length && !fixes) problems.push(`${id}: 새 기능 항목이나 "${FIX_LINE}" 가 있어야 해요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  return { id, date: header ? header[2] : '', features, fixes, problems };
}

/**
 * 노트 Markdown → 버전 목록(적힌 차례 그대로, 최신이 맨 앞). 규칙에 맞지 않는 구획은 빼고 돌려줍니다(어긋난 곳은 releaseProblems 가 알림).
 * @returns {{ id: string, date: string, features: { name: string, text: string }[], fixes: boolean }[]}
 */
export function releaseHistory(markdown) {
  return clean(markdown).split(/^##\s+/m).slice(1).map(readSection)
    .filter((release) => !release.problems.length)
    .map(({ id, date, features, fixes }) => ({ id, date, features, fixes }));
}

/** 노트가 작성 규칙에 어긋난 곳(사람이 읽을 문장 목록). 비어 있으면 맞음. 노트가 하나도 없는 파일도 맞음(정식 출시 전). */
export function releaseProblems(markdown) {
  const [lead, ...sections] = clean(markdown).split(/^##\s+/m);
  const problems = [];
  if (lead.trim()) problems.push('첫 "## 버전 · 날짜" 제목 앞에는 주석(<!-- -->) 말고 다른 글을 작성하지 않아요.'); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  const read = sections.map(readSection);
  for (const release of read) problems.push(...release.problems);
  const seen = new Set();
  read.forEach((release, i) => {
    if (seen.has(release.id)) problems.push(`${release.id}: 같은 버전이 두 번 있어요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
    seen.add(release.id);
    const before = read[i - 1];
    if (before && compareVersion(before.id, release.id) < 0) problems.push(`${before.id} 다음에 ${release.id}: 최신 버전부터 차례로 작성해 주세요.`); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  });
  return problems;
}

/** 버전 하나 → GitHub 릴리스 본문 Markdown(앱 창과 같은 내용) */
export function releaseMarkdown(release) {
  const out = [];
  if (release.features.length) out.push('### 새 기능', '', ...release.features.map((f) => `- **${f.name}**: ${f.text}`), ''); // hangul-ok: release-note validator text for maintainers and the GitHub release body (Korean data)
  if (release.fixes) out.push(FIX_LINE, '');
  return out.join('\n').trim() + '\n';
}

// 저장값: 예전 앱은 제목, 그 뒤 앱은 버전, 노트가 없던 빌드는 NO_NOTES. 첫 설치(저장값 없음)와 노트 없음에서는 알리지 않습니다.
export const notesUnseen = (latest, seen, off = false) => !!latest && !!seen && !off && latest.id !== seen;
