import { readFileSync, writeFileSync } from 'node:fs';
import { releaseHistory, releaseMarkdown, releaseWords, FIX_LINE } from '../src/lib/whatsNew.js';

// GitHub 릴리스(버전 태그 v<버전>)에 붙일 변경 내역을 만듭니다(앱을 내보내는 릴리스 스크립트가 부름).
//   git log --no-merges --format=%s <지난 태그>..<커밋> | node scripts/release-notes.mjs <버전> <지난 버전(없으면 빈 글자)>
//   node scripts/release-notes.mjs --site   → 웹사이트의 변경 내역(server/src/ohabout-site/releases.mjs)을 다시 만듭니다. 노트를 고칠 때마다 돌려요.
// - 그 버전의 릴리스 노트(src/whats-new.md)가 있으면 앱의 새로운 기능 창, 웹사이트와 같은 내용을 씁니다.
// - 없으면(노트를 쓰지 않은 작은 배포) 커밋 제목으로 만들되 이렇게 줄입니다:
//   feat 커밋만 "새 기능" 항목으로 쓰고, 그 밖의 변경(fix·perf·chore …)은 낱낱이 쓰지 않고 "버그 수정 및 기능 개선" 한 줄로만 알립니다.
//   합친 커밋(Merge …)은 뺍니다.
// 시험: test/releaseNotes.test.mjs

/** 웹사이트의 변경 내역 파일 내용. 서버 이미지에는 server/ 만 들어가서 앱의 노트를 바로 읽지 못하므로, 같은 글을 옮겨 둬요. */
export function siteReleases(history) {
  const releases = history.map((release) => ({ version: release.id, date: release.date, ko: releaseWords(release, 'ko'), en: releaseWords(release, 'en') }));
  return `// Generated from app/src/whats-new.md. Do not edit: change the notes there, then run \`node app/scripts/release-notes.mjs --site\`.\nexport const releases = ${JSON.stringify(releases, null, 2)};\n`;
}

/** 커밋 제목 목록 → 변경 내역 Markdown */
export function releaseNotes(version, prev, subjects, history = []) {
  const release = history.find(item => item.id === version);
  if (release) return releaseMarkdown(release);

  const items = (subjects || []).map((s) => String(s || '').trim()).filter((s) => s && !/^Merge\b/.test(s));
  const features = [];
  let others = 0;
  for (const s of items) {
    const m = /^(\w+)(\([^)]*\))?!?:\s*(.+)$/.exec(s);
    if (m && m[1].toLowerCase() === 'feat') features.push(m[3]);
    else others += 1;
  }
  const out = [`Oh! About ${version}${prev ? ` · 이전 버전 ${prev}` : ''}`, ''];
  if (features.length) out.push('### 새 기능', '', ...features.map((t) => `- ${t}`), '');
  if (others) out.push(FIX_LINE, '');
  if (!items.length) out.push('동일한 소스를 재배포했습니다.', '');
  return out.join('\n').trim() + '\n';
}

// Keep the in-app changelog independent of public download links.
export function githubReleaseNotes(version, prev, subjects, history) {
  const intro = '[Download for Mac](https://www.ohabout.com/install) · [Mac 설치 안내](https://www.ohabout.com/ko/install) · Apple Silicon · macOS 13+';
  const help = '[Getting started](https://www.ohabout.com/docs/getting-started) · [Report a problem](https://github.com/mr-yuns/ohabout/issues/new/choose)';
  return `${intro}\n\n${releaseNotes(version, prev, subjects, history)}\n${help}\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const history = releaseHistory(readFileSync(new URL('../src/whats-new.md', import.meta.url), 'utf8'));
  if (process.argv[2] === '--site') {
    writeFileSync(new URL('../../server/src/ohabout-site/releases.mjs', import.meta.url), siteReleases(history));
  } else {
    const chunks = [];
    process.stdin.on('data', (d) => chunks.push(d));
    process.stdin.on('end', () => {
      process.stdout.write(githubReleaseNotes(process.argv[2], process.argv[3] || '', Buffer.concat(chunks).toString('utf8').split('\n'), history));
    });
  }
}
