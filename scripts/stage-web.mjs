#!/usr/bin/env node
/* ============================================================
   Life Planner — stage the web app for the Capacitor (Android) build.

   Copies exactly the files the app needs into webapp-dist/ —
   nothing else (no .git, no docs/, no tests/, no legacy/).
   Run before `npx cap sync android` (the CI workflow does this
   automatically).

   Keep this list in sync with electron-builder's "files" array in
   package.json — both describe "the app, nothing else".
   ============================================================ */
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'webapp-dist');

const FILES = [
  'index.html',
  'life-planner-recovery.html',
  'offline.html',
  'sw.js',
  'manifest.json',
  'app-version.json',
  'update-manifest.json',
  'icon-192.png',
  'icon-512.png'
];
const DIRS = ['css', 'js', 'fonts', 'audio'];

for (const f of FILES) {
  if (!existsSync(path.join(ROOT, f))) {
    console.error('stage-web: missing file: ' + f);
    process.exit(1);
  }
}
for (const d of DIRS) {
  if (!existsSync(path.join(ROOT, d))) {
    console.error('stage-web: missing dir: ' + d);
    process.exit(1);
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let entries = 0;
for (const f of FILES) {
  cpSync(path.join(ROOT, f), path.join(OUT, f));
  entries += 1;
}
for (const d of DIRS) {
  cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true });
  entries += 1;
}
console.log('stage-web: ' + entries + ' entries staged into webapp-dist/');
