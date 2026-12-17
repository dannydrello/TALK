// Builds dist/ (the files to upload to Hostinger) and dist.zip (the same files, zipped,
// with everything at the top level of the zip).
//
// Run from the project folder:   node _tools/build-dist.mjs
// (or double-click build-dist.bat on Windows, or run ./build-dist.sh on Mac/Linux)
//
// It copies every website file and skips things the website does not need:
// git data, the Supabase source code, notes (.md), example configs, build tools, etc.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ZIP = path.join(ROOT, 'dist.zip');

// Folders and files (at any depth) that never go to the server.
const SKIP_NAMES = new Set([
  '.git', '.github', '.claude', '.vscode', '.idea', 'node_modules',
  'dist', 'dist.zip', 'supabase', '_tools', '_partials', 'tests', 'test', '__tests__',
  'build-dist.sh', 'build-dist.bat', 'CNAME', '.gitignore', '.gitattributes',
  '.DS_Store', 'Thumbs.db', 'desktop.ini', '.env',
]);
const SKIP_PATTERNS = [
  /\.md$/i,                 // README, SETUP, notes
  /\.example(\.|$)/i,       // config.example.js etc.
  /(^|\.)(test|spec)\.[a-z]+$/i,
  /^_preview/i,             // local preview leftovers
  /\.(log|bak|tmp|swp)$/i,
  /^\.env(\.|$)/i,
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

// ---- tiny zip writer (deflate, forward-slash paths, files at top level) ----
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
const locals = []; const centrals = []; let offset = 0;
const { time, date } = dosTime(new Date());
for (const f of files) {
  const data = fs.readFileSync(path.join(DIST, f));
  const name = Buffer.from(f, 'utf8');
  const crc = crc32(data);
  const deflated = zlib.deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const method = useDeflate ? 8 : 0;
  const flags = 0x0800; // names are UTF-8

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6);
  lh.writeUInt16LE(method, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
  lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
  locals.push(lh, name, body);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10); ch.writeUInt16LE(time, 12);
  ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20);
  ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, name);
  offset += lh.length + name.length + body.length;
}
const cdSize = centrals.reduce((s, b) => s + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(ZIP, Buffer.concat([...locals, ...centrals, end]));

const mb = n => (n / 1048576).toFixed(1) + ' MB';
console.log(`Built dist/ with ${files.length} files.`);
console.log(`Built dist.zip (${mb(fs.statSync(ZIP).size)}). Upload it to public_html on Hostinger and extract it there.`);
