// 시험이 화면·설정 코드를 묶을 때 등록표(app/core/i18n/packs.mjs)를 시험용 등록표(./packs.mjs)로 바꿔 넣는 묶음 도구 플러그인.
// 앱 코드는 그대로 두고, 셋째·넷째 언어 팩(pt·ar)이 등록된 것처럼 언어 목록·설정값 검사·고르기 화면을 시험해요.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REAL_PACKS = path.resolve(here, '../../../core/i18n/packs.mjs');
export const FIXTURE_PACKS = path.join(here, 'packs.mjs');

/** esbuild: packs.mjs 로 풀리는 import 를 시험용 등록표로 */
export const esbuildSwapPacks = () => ({
  name: 'swap-i18n-packs',
  setup(build) {
    build.onResolve({ filter: /(^|\/)packs\.mjs$/ }, (args) => (path.resolve(args.resolveDir, args.path) === REAL_PACKS ? { path: FIXTURE_PACKS } : undefined));
  },
});

/** vite(폰 시험의 ssrLoadModule): 같은 일 */
export const viteSwapPacks = () => ({
  name: 'swap-i18n-packs',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!/(^|\/)packs\.mjs$/.test(source)) return null;
    const hit = await this.resolve(source, importer, { ...options, skipSelf: true });
    return hit && hit.id.split('?')[0] === REAL_PACKS ? FIXTURE_PACKS : null;
  },
});
