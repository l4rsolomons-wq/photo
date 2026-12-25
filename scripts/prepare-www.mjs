#!/usr/bin/env node
/* Copies the web app (repo root) into www/ for Capacitor packaging.
   www/ is generated — never edit it by hand and never commit it. */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons']) {
  const src = join(root, name);
  if (!existsSync(src)) { console.error('missing ' + name); process.exit(1); }
  cpSync(src, join(out, name), { recursive: true });
}
console.log('www/ prepared from web sources');
