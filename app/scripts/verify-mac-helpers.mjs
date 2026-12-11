// Electron compares the helper's resolved executable path to a path derived from
// the raw CFBundleName, even on a case-insensitive macOS volume.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export function verifyMacHelpers(bundle) {
  const contents = join(bundle, 'Contents');
  const name = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleName', 'raw', '-o', '-', join(contents, 'Info.plist')], { encoding: 'utf8' }).trim();
  const frameworks = join(contents, 'Frameworks');
  const helpers = readdirSync(frameworks);
  for (const suffix of ['', ' (GPU)', ' (Renderer)', ' (Plugin)']) {
    const executable = `${name} Helper${suffix}`;
    const helper = `${executable}.app`;
    // existsSync would accept a different spelling on the release Mac.
    if (!helpers.includes(helper) || !readdirSync(join(frameworks, helper, 'Contents', 'MacOS')).includes(executable)) {
      throw new Error(`CFBundleName "${name}" requires the exact helper path "${helper}/Contents/MacOS/${executable}"`);
    }
  }
}
