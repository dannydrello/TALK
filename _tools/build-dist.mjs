// Builds dist/: exactly the files to upload to Hostinger.
//
// Run from the project folder:   node _tools/build-dist.mjs
// (or double-click build-dist.bat on Windows, or run ./build-dist.sh on Mac/Linux)
//
// It copies every website file and skips things the website does not need:
// git data, the Supabase source code, notes (.md), example configs, build tools, etc.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

// Folders and files (at any depth) that never go to the server.
const SKIP_NAMES = new Set([
  '.git', '.github', '.claude', '.vscode', '.idea', 'node_modules',
  'dist', 'dist.zip', 'qr', 'supabase', '_tools', '_partials', 'tests', 'test', '__tests__',
  'build-dist.sh', 'build-dist.bat', 'CNAME', '.gitignore', '.gitattributes',
  '.DS_Store', 'Thumbs.db', 'desktop.ini', '.env',
]);
const SKIP_PATTERNS = [
  /\.md$/i,                 // README, SETUP, notes
  /\.(csv|xlsx?)$/i,         // email lists and other data exports: never upload
  /\.(pdf|docx?)$/i,         // personal documents: never upload
  /\.example(\.|$)/i,       // config.example.js etc.
  /(^|\.)(test|spec)\.[a-z]+$/i,
  /^_preview/i,             // local preview leftovers
  /\.(log|bak|tmp|swp)$/i,
  /^\.env(\.|$)/i,
  /^salt\.php/i,            // made on the server by /get: never upload over it
];
// Dotfiles that MUST be included (Hostinger needs them).
const KEEP_DOTFILES = new Set(['.htaccess']);

function skip(name) {
  if (KEEP_DOTFILES.has(name)) return false;
  if (SKIP_NAMES.has(name)) return true;
  return SKIP_PATTERNS.some(re => re.test(name));
}

const files = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip(ent.name)) continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs);
    else if (ent.isFile()) files.push(path.relative(ROOT, abs).split(path.sep).join('/'));
  }
}
walk(ROOT);
files.sort();

// Safety net: refuse to build if a secret looks like it slipped into a website file.
const SECRET_RES = [/sbp_[a-z0-9]{20,}/i, /sb_secret_[a-z0-9_-]{10,}/i, /xkeysib-[a-z0-9]/i, /BREVO_API_KEY\s*[=:]\s*['"]?[a-z0-9]/i];
// A Supabase key is a JWT; only the "anon" one is allowed. Flag any JWT whose role is not anon.
function badJwt(text) {
  for (const m of text.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload.role && payload.role !== 'anon') return `a "${payload.role}" key`;
    } catch { /* not a JWT */ }
  }
  return null;
}
for (const f of files) {
  if (!/\.(html?|js|css|php|txt|json|xml|htaccess)$/i.test(f) && !f.endsWith('.htaccess')) continue;
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const hit = SECRET_RES.find(re => re.test(text)) || badJwt(text);
  if (hit) { console.error(`STOPPED: ${f} looks like it contains a secret (${hit}). Remove it and build again.`); process.exit(1); }
}

// Fresh dist/
fs.rmSync(DIST, { recursive: true, force: true });
for (const f of files) {
  const out = path.join(DIST, f);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), out);
}

console.log(`Built dist/ with ${files.length} files.`);
console.log('Upload everything INSIDE the dist folder to your site folder in Hostinger File Manager (including the .htaccess files).');
