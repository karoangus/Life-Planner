#!/usr/bin/env node
/* ============================================================
   Life Planner — bump the version everywhere it appears.

   Usage:  node scripts/bump-version.mjs 24.24
   or:     npm run bump -- 24.24

   Touches:
     • package.json            24.23.0 → 24.24.0  (+ package-lock via npm)
     • js/core.js              LP_APP_VERSION
     • app-version.json        the version the web update check compares
     • sw.js                   VERSION + CACHE_NAME (cache-bust)
     • index.html              all ?v= query strings
     • update-manifest.json    version + release download URLs
     • tests/calendar-inactive.test.mjs  the version assertion
     • README.md               prose mentions
     • android/app/build.gradle versionName (if the project exists)

   After a bump:  npx cap sync android   (refreshes the native version)
   Then push — the CI workflow builds the EXE + APK and publishes the
   GitHub Release that the app's update check points at.
   ============================================================ */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW = String(process.argv[2] || '').trim();

if (!/^\d+\.\d+$/.test(NEW)) {
  console.error('Usage: node scripts/bump-version.mjs <major.minor>   e.g. 24.24');
  process.exit(1);
}
const CORE = NEW;
const FULL = NEW + '.0';

const current = JSON.parse(readFileSync(path.join(ROOT, 'app-version.json'), 'utf8')).version;
if (current === CORE) {
  console.error('Already at ' + CORE + ' — nothing to do.');
  process.exit(0);
}

const touched = [];
function edit(file, fn) {
  const p = path.join(ROOT, file);
  if (!existsSync(p)) { touched.push(skip(file, 'not found')); return; }
  const src = readFileSync(p, 'utf8');
  let out;
  try { out = fn(src); } catch (e) { console.error('✗ ' + file + ': ' + e.message); process.exit(1); }
  if (out === src) { console.error('✗ ' + file + ': pattern not found (already bumped?)'); process.exit(1); }
  writeFileSync(p, out);
  touched.push('✓ ' + file);
}
function skip(file, why) { console.log('• ' + file + ': ' + why); return '• ' + file; }

/* 1. package.json (major.minor.0) */
edit('package.json', s => {
  const j = JSON.parse(s);
  if (j.version === FULL) throw new Error('package.json already ' + FULL);
  j.version = FULL;
  return JSON.stringify(j, null, 2) + '\n';
});

/* 2. core version constant */
edit('js/core.js', s => s.replace(/const LP_APP_VERSION='[^']*'/, `const LP_APP_VERSION='${CORE}'`));

/* 3. the file the web update check compares against */
edit('app-version.json', s => s.replace(/"version":\s*"[^"]*"/, `"version": "${CORE}"`));

/* 4. service worker: VERSION + cache name (the ?v= bust already handles
      content; bumping the cache name gives old installs a clean slate) */
edit('sw.js', s => s
  .replace(/const VERSION = '[^']*'/, `const VERSION = '${CORE}'`)
  .replace(/life-planner-cache-v(\d+)/, (m, n) => `life-planner-cache-v${Number(n) + 1}`));

/* 5. all ?v= query strings in index.html + the settings version fallback
   (enhancements.js overwrites it at runtime, but keep the static copy honest) */
edit('index.html', s => s
  .replace(/\?v=\d+\.\d+/g, `?v=${CORE}`)
  .replace(/<strong id="settingsVersion">\d+\.\d+<\/strong>/, `<strong id="settingsVersion">${CORE}</strong>`));

/* 6. the native-shell update manifest (version + deterministic release URLs).
   The tag segment must be v<CORE> (the tag CI actually creates — see
   build-releases.yml); v<FULL> 404s because no such tag exists. */
edit('update-manifest.json', s => {
  const m = JSON.parse(s);
  m.version = CORE;
  m.publishedAt = new Date().toISOString().slice(0, 10);
  if (m.windows && m.windows.url) {
    m.windows.url = `https://github.com/karoangus/Life-Planner/releases/download/v${CORE}/LifePlanner-${FULL}-setup.exe`;
  }
  if (m.android && m.android.url) {
    m.android.url = `https://github.com/karoangus/Life-Planner/releases/download/v${CORE}/LifePlanner-${FULL}.apk`;
  }
  return JSON.stringify(m, null, 2) + '\n';
});

/* 7. the test that asserts the reported version
   (the regexes match without the trailing paren — don't add one back) */
edit('tests/calendar-inactive.test.mjs', s => s
  .replace(/assert\.equal\(version,\s*'\d+\.\d+'/, `assert.equal(version,'${CORE}'`)
  .replace(/ok\('the app reports version \d+\.\d+'/, `ok('the app reports version ${CORE}'`));

/* 8. README — ONLY the version badge. The changelog below it is a
   historical record: each release keeps its own number, and new
   entries are added manually (see the v24.24 entry for the pattern). */
edit('README.md', s => s.replace(/(img\.shields\.io\/badge\/نسخه-)\d+\.\d+/, (m, p) => p + CORE));

/* 9. native android versionCode + versionName (if the project has been
      generated). versionCode is derived from major.minor so it always
      grows with the version. */
edit('android/app/build.gradle', s => {
  const major = Number(CORE.split('.')[0]);
  const minor = Number(CORE.split('.')[1]);
  return s
    .replace(/versionCode \d+/, `versionCode ${major * 100 + minor}`)
    .replace(/versionName "[^"]*"/, `versionName "${CORE}"`);
});

console.log('\n' + touched.join('\n'));
console.log(`\nbumped ${current} → ${CORE} (package ${FULL}).`);

/* Refresh the lockfile (best effort — needs node_modules or npm cache) */
const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['install', '--package-lock-only'], { cwd: ROOT, stdio: 'inherit' });
if (r.status === 0) {
  console.log('✓ package-lock.json refreshed');
} else {
  console.log('⚠ could not refresh package-lock.json automatically — run: npm install --package-lock-only');
}
console.log('\nNext steps:');
console.log('  1) npx cap sync android');
console.log('  2) push — CI builds the EXE + APK and publishes release v' + CORE);
