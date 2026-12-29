import { BRAND_NAME } from '../core/brand.mjs';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const noticeName = /^(?:licen[cs]e|copying|notice|copyright)(?:\.[a-z]+)?$/i;
const byName = (a, b) => a.localeCompare(b, 'en');
const read = (file) => readFileSync(file, 'utf8').trim();

function bundledPackage(id) {
  const file = id.split('?')[0];
  const match = /^(.*[/\\]node_modules[/\\](?:@[^/\\]+[/\\])?[^/\\]+)(?:[/\\]|$)/.exec(file);
  if (!match) return null;
  const directory = match[1].replace(/^\0/, '');
  return existsSync(join(directory, 'package.json')) ? directory : null;
}

function installedPackages(root) {
  if (!root) return [];
  const lock = JSON.parse(read(join(root, 'package-lock.json')));
  return Object.entries(lock.packages)
    .filter(([path, pkg]) => path.startsWith('node_modules/') && !pkg.dev && existsSync(resolve(root, path, 'package.json')))
    .map(([path]) => resolve(root, path));
}

function noticeFor(directory, fallback) {
  const pkg = JSON.parse(read(join(directory, 'package.json')));
  const title = `${pkg.name}@${pkg.version}`;
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && noticeName.test(entry.name)).map((entry) => entry.name).sort(byName);
  const hasLicense = files.some((name) => !/^(notice|copyright)/i.test(name));
  const upstream = hasLicense ? null : fallback[title];
  if (!upstream && !hasLicense) {
    throw new Error(`라이선스 원문을 찾지 못했어요: ${title}`);
  }
  const texts = files.map((name) => `[${name}]\n${read(join(directory, name))}`);
  if (upstream) texts.push(`[원본 저장소의 라이선스]\n${read(upstream)}`);
  return [title, [`## ${title} · ${pkg.license || '첨부 고지 참조'}`, ...texts].join('\n\n')];
}

export function dependencyNotices({ runtimeRoot, native = [], nativePackages = [], fallback = {} } = {}) {
  return {
    name: 'ohabout-dependency-notices',
    apply: 'build',
    generateBundle(_output, bundle) {
      const directories = new Set([...installedPackages(runtimeRoot), ...nativePackages]);
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(chunk.modules)) {
          if (!module.renderedLength) continue;
          const directory = bundledPackage(id);
          if (directory) directories.add(directory);
        }
      }
      const notices = new Map();
      for (const directory of directories) {
        const [title, source] = noticeFor(directory, fallback);
        notices.set(title, source);
      }
      for (const { name, version, file } of native) {
        const title = `${name}@${version}`;
        notices.set(title, `## ${title}\n\n${read(file)}`);
      }
      const sections = [...notices.keys()].sort(byName).map((key) => notices.get(key));
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt',
        source: [`${BRAND_NAME} · 제3자 소프트웨어 고지`, ...sections].join('\n\n') + '\n' });
    },
  };
}

export function verifyPackedNotices(archive, asar) {
  const headers = new Set(asar.extractFile(archive, 'dist/THIRD_PARTY_NOTICES.txt').toString('utf8')
    .split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3).split(' · ')[0]));
  const packages = /^node_modules\/(?:@[^/]+\/)?[^/]+(?:\/node_modules\/(?:@[^/]+\/)?[^/]+)*\/package\.json$/;
  for (const entry of asar.listPackage(archive)) {
    const path = entry.replace(/^\//, '');
    if (!packages.test(path)) continue;
    const { name, version } = JSON.parse(asar.extractFile(archive, path).toString('utf8'));
    if (name && version && !headers.has(`${name}@${version}`)) throw new Error(`배포물에 의존성 고지가 없어요: ${name}@${version}`);
  }
}
