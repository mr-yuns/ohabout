// --audit 이 남긴 audit.json 들을 모아 FINDINGS.md 를 만듭니다(제품 코드는 고치지 않음).
//   node scripts/shotFindings.mjs <출력 폴더(mac/·phone/ 이 들어 있는)> > FINDINGS.md
// 한글 검사는 영어(en) 결과만 쓰고, 견본 자료(seed: true)는 빼고 세어요. 사전 키를 찾을 수 있으면 "그럴듯한 키"를 달아요.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { keysOfKo } from './shotLang.mjs';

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
    const c = (counts[`${platform}/${lang}`] = { scenes: Object.keys(audit).length, hangul: 0, clipped: 0, offscreen: 0 });
    out.push(`\n## ${platform} / ${lang}\n`);
    for (const [scene, r] of Object.entries(audit)) {
      const hangul = (r.hangul || []).filter((x) => !x.seed && x.text.trim().length > 1); // 한 글자는 아바타·타일의 이름 머리글자
      const seeds = (r.hangul || []).filter((x) => x.seed).length;
      const lines = [];
      for (const x of hangul) { const keys = keysOfKo(x.text); lines.push(`- Hangul (${x.kind}): "${clip(x.text)}" \`${x.selector}\`${keys.length ? ' — key: ' + keys.slice(0, 3).map((k) => '`' + k + '`').join(', ') : ''}`); c.hangul++; }
      for (const x of r.clipped || []) { lines.push(`- Clipped: "${clip(x.text)}" \`${x.selector}\` scroll ${x.scroll} vs client ${x.client}`); c.clipped++; }
      for (const x of r.offscreen || []) { lines.push(`- Off-screen: "${clip(x.text)}" \`${x.selector}\` x ${x.rect} (viewport ${x.viewport})`); c.offscreen++; }
      if (r.error) lines.push(`- audit error: ${r.error}`);
      if (lines.length) out.push(`### ${scene}${seeds ? ` (seed Korean ignored: ${seeds})` : ''}\n${lines.join('\n')}\n`);
    }
  }
}
console.log(['# i18n screenshot audit findings', '', 'Counts (scenes audited / Hangul leftovers (non-seed, en only) / clipped / off-screen):', ...Object.entries(counts).map(([k, v]) => `- ${k}: ${v.scenes} / ${v.hangul} / ${v.clipped} / ${v.offscreen}`), ...out].join('\n'));
