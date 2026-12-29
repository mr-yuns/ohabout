// --audit 이 남긴 audit.json 들을 모아 FINDINGS.md 를 만듭니다(제품 코드는 고치지 않음).
//   node scripts/shotFindings.mjs <출력 폴더(mac/·phone/ 이 들어 있는)> > FINDINGS.md
// 한글 검사는 영어(en) 결과만 쓰고, 견본 자료(seed: true)는 빼고 세어요. 사전 키를 찾을 수 있으면 "그럴듯한 키"를 달아요.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { keysOfKo } from './shotLang.mjs';

// 견본·장면이 직접 넣은 글이 담기는 곳(번역 대상이 아님): 고정 공지 줄, 내가 보낸 에이전트 질문·답, 찾기 글 조각, 가입 대기 관리자 줄, 저장된 계정,
// 그리고 로그인 장면이 화면 상태로 넣은 오류·안내 글(장면 파일 안의 한국어 문구)
const SEED_PLACE = /msg-clip|notice-line|ai-me|ai-answer|ai-text|ak-q|palette-snippet|au-admrow|saved-account|m-savedrow|m-savedx|memo-text|msg-body/;
const INJECTED_AUTH = /au-err|au-note|m-err|m-note|au-warn/;
const SR_ONLY = /sr-only|skip-link|visually-hidden/; // 화면 낭독 전용(일부러 1픽셀로 잘라 둠)
const root = resolve(process.argv[2] || '.');
const load = (platform, lang) => { const f = join(root, platform, lang, 'audit.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };
const out = [];
const counts = {};
const clip = (s, n = 90) => String(s).replace(/\s+/g, ' ').slice(0, n);
for (const platform of ['mac', 'phone']) {
  for (const lang of ['en', 'ko']) {
    const files = [load(platform, lang), load(platform, lang + '-auth')].filter(Boolean);
    if (!files.length) continue;
    const audit = Object.assign({}, ...files);
    const c = (counts[`${platform}/${lang}`] = { scenes: Object.keys(audit).length, hangul: 0, clipped: 0, truncated: 0, offscreen: 0 });
    out.push(`\n## ${platform} / ${lang}\n`);
    for (const [scene, r] of Object.entries(audit)) {
      const hangul = (r.hangul || []).filter((x) => !x.seed && x.text.trim().length > 1 && !SEED_PLACE.test(x.selector) && !(/(^|\.)(auth|m\.auth)\./.test(scene) && INJECTED_AUTH.test(x.selector))); // 한 글자는 아바타·타일의 이름 머리글자
      const seeds = (r.hangul || []).filter((x) => x.seed).length;
      const lines = [];
      for (const x of hangul) { const keys = keysOfKo(x.text); lines.push(`- Hangul (${x.kind}): "${clip(x.text)}" \`${x.selector}\`${keys.length ? ' — key: ' + keys.slice(0, 3).map((k) => '`' + k + '`').join(', ') : ''}`); c.hangul++; }
      for (const x of (r.clipped || []).filter((y) => !SR_ONLY.test(y.selector) && !(y.client[0] <= 2 && y.client[1] <= 2))) { lines.push(`- Clipped: "${clip(x.text)}" \`${x.selector}\` scroll ${x.scroll} vs client ${x.client}`); c.clipped++; }
      for (const x of (r.truncated || []).filter((y) => !y.hangul && !y.seed && !SR_ONLY.test(y.selector))) { lines.push(`- Truncated with ellipsis: "${clip(x.text)}" \`${x.selector}\` scroll ${x.scroll} vs client ${x.client}`); c.truncated++; }
      for (const x of (r.offscreen || []).filter((y) => !SR_ONLY.test(y.selector))) { lines.push(`- Off-screen: "${clip(x.text)}" \`${x.selector}\` x ${x.rect} (viewport ${x.viewport})`); c.offscreen++; }
      if (r.error) lines.push(`- audit error: ${r.error}`);
      if (lines.length) out.push(`### ${scene}${seeds ? ` (seed Korean ignored: ${seeds})` : ''}\n${lines.join('\n')}\n`);
    }
  }
}
console.log(['# i18n screenshot audit findings', '', 'Counts (scenes audited / Hangul leftovers (non-seed, en only) / clipped / truncated with ellipsis (UI text, not user content) / off-screen):', ...Object.entries(counts).map(([k, v]) => `- ${k}: ${v.scenes} / ${v.hangul} / ${v.clipped} / ${v.truncated} / ${v.offscreen}`), ...out].join('\n'));
