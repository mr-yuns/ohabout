import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dependencyNotices } from './scripts/dependencyNotices.mjs';
import { i18nPacks, MAC_MOBILE_KEEP, preloadDynamic } from './scripts/i18nPacks.mjs';

export default defineConfig({
  // 언어 사전은 보는 사람 언어 팩만 먼저 받고(main.jsx), 폰 전용 사전(mobile)은 Mac 이 쓰는 칸만 남겨요.
  plugins: [i18nPacks({ keepMobile: MAC_MOBILE_KEEP }), preloadDynamic(['/src/boot.jsx'], { cssFirst: true }), react(), dependencyNotices({
    runtimeRoot: fileURLToPath(new URL('.', import.meta.url)),
    native: [
      { name: 'Unicode Emoji 및 CLDR 데이터', version: '18.0', file: fileURLToPath(new URL('./licenses/unicode-data-license.txt', import.meta.url)) },
      // 설정 › 에이전트 연결의 플랫폼 아이콘(src/assets/agents, src/components/AgentIcon.jsx)은 Orca(MIT)에서 가져왔습니다. 로고는 각 회사의 상표입니다.
      { name: 'Orca 에이전트 아이콘(stablyai/orca)', version: '2026-11', file: fileURLToPath(new URL('./licenses/orca-agent-icons-MIT.txt', import.meta.url)) },
    ],
    fallback: { 'standardwebhooks@1.1.1': fileURLToPath(new URL('./licenses/standardwebhooks-1.1.1.txt', import.meta.url)) },
  })],
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5199, strictPort: true },
});
