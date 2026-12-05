// npm이 macOS용 node-pty 사전 빌드의 실행 권한을 제거하면 셸 생성이 실패합니다.
import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

if (process.platform === 'darwin') {
  const require = createRequire(import.meta.url);
  const packageDir = dirname(require.resolve('node-pty/package.json'));
  const helper = join(packageDir, 'prebuilds', `darwin-${process.arch}`, 'spawn-helper');
  if (existsSync(helper)) chmodSync(helper, statSync(helper).mode | 0o111);
}
