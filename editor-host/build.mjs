// Builds the document editor site (ADR-108): a static copy of the in-browser office editor that
// the CRM opens in a frame. It is a separate Vercel project with its own address, because the
// editor registers a service worker for its whole origin and must never share one with the CRM.
//
// Nothing is vendored into git. The build downloads one pinned layer of the upstream image,
// refuses it unless its SHA-256 matches, keeps only what editing needs, and writes Vercel's
// Build Output (`.vercel/output`) with the headers the editor needs and a strict security policy.
//
//   node build.mjs            download, verify, trim and write .vercel/output
//   node build.mjs --local    also accept a layer already saved at $EDITOR_LAYER_FILE
//
// Environment:
//   EDITOR_ALLOWED_PARENTS  space-separated origins allowed to show the editor in a frame
//                           (frame-ancestors), e.g. "https://crm.meroidea.com"
//   EDITOR_LAYER_FILE       optional path to the layer tarball, to skip the download
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The pinned editor: ranuts/document v2.42.0 (AGPL-3.0), source revision below. The layer is
 * content-addressed, so a matching digest proves these are exactly the bytes that were reviewed.
 * To upgrade, change all four values together and re-run the browser tests.
 */
const UPSTREAM = {
  image: 'ranuts/document',
  revision: '5e39f0fecf7ad081fffb8287547c7afdda511da6',
  layer: 'sha256:2a3368e64bd6af27861e8a489e9db9ddaa46f9ca98fe290f8f110f866220e8cf',
  layerBytes: 209734402,
};

/** Top-level entries of the upstream site that editing needs; everything else is left out. */
const KEEP = [
  'editor.html',
  'assets',
  'sdkjs',
  'web-apps',
  'fonts',
  'libs',
  'ranui',
  'ran-fonts',
  'icons',
  'app-tokens.css',
  'ran-tokens.a23fa669.css',
  'theme-presentation.js',
  'sw.js',
  'sw-register.js',
  'document_editor_service_worker.js',
  'manifest.json',
  'meta.json',
  'plugins.json',
  'themes.json',
  'LICENSE',
  'NOTICE',
  'licenses',
];
/** In-browser AI models: the editor works without them, and the security policy blocks their use. */
const DROP = [/^assets\/wllama-.*\.wasm$/, /^assets\/webllm\.worker-.*\.js$/];

const out = join(here, '.vercel', 'output');
const site = join(out, 'static');
const work = join(here, '.work');

async function downloadLayer(target) {
  const tokenResponse = await fetch(
    `https://ghcr.io/token?scope=repository:${UPSTREAM.image}:pull`,
  );
  if (!tokenResponse.ok) throw new Error(`registry token: HTTP ${tokenResponse.status}`);
  const { token } = await tokenResponse.json();
  const response = await fetch(`https://ghcr.io/v2/${UPSTREAM.image}/blobs/${UPSTREAM.layer}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok || !response.body) throw new Error(`layer: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target));
}

async function verify(file) {
  const hash = createHash('sha256');
  let size = 0;
  await pipeline(
    createReadStream(file),
    new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        size += chunk.length;
        done();
      },
    }),
  );
  const digest = `sha256:${hash.digest('hex')}`;
  if (digest !== UPSTREAM.layer || size !== UPSTREAM.layerBytes) {
    throw new Error(`editor layer refused: got ${digest} (${size} bytes)`);
  }
}

async function walk(dir, base = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await walk(join(dir, entry.name), relative)));
    else files.push(relative);
  }
  return files;
}

function securityPolicy() {
  const parents = (process.env.EDITOR_ALLOWED_PARENTS ?? '').trim().split(/\s+/).filter(Boolean);
  for (const parent of parents) {
    if (
      !/^https:\/\/[a-z0-9.-]+$/.test(parent) &&
      !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(parent)
    ) {
      throw new Error(`EDITOR_ALLOWED_PARENTS: not an origin: ${parent}`);
    }
  }
  if (parents.length === 0) throw new Error('Set EDITOR_ALLOWED_PARENTS to the CRM origin');
  // The editor never needs the network beyond its own files: documents arrive from the CRM page
  // through postMessage and go back the same way. connect-src 'self' keeps it that way, which
  // also stops its optional AI assistant from sending anything to an outside service.
  return [
    "default-src 'self'",
    // The office editors evaluate code they generate at runtime; they cannot run without these.
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "media-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    // The editor frames its own pages, so 'self' is needed alongside the CRM.
    `frame-ancestors 'self' ${parents.join(' ')}`,
  ].join('; ');
}

function routes() {
  const immutable = 'public, max-age=31536000, immutable';
  return [
    {
      src: '/(.*)',
      headers: {
        'Content-Security-Policy': securityPolicy(),
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'no-cache',
      },
      continue: true,
    },
    { src: '/assets/(.*)', headers: { 'Cache-Control': immutable }, continue: true },
    {
      src: '/ran-fonts/(.*)',
      headers: { 'Cache-Control': 'public, max-age=604800' },
      continue: true,
    },
    {
      src: '/fonts/(.*)',
      headers: { 'Cache-Control': immutable, 'Content-Type': 'font/ttf' },
      continue: true,
    },
    {
      src: '/sdkjs/common/wasm/x2t/x2t\\.wasm\\.br',
      headers: { 'Cache-Control': immutable, 'Content-Type': 'application/wasm' },
      continue: true,
    },
    { src: '/', dest: '/index.html' },
    { src: '/editor/?', dest: '/editor.html' },
    { handle: 'filesystem' },
    { src: '/(.*)', status: 404 },
  ];
}

async function main() {
  await rm(out, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const layer = process.env.EDITOR_LAYER_FILE || join(work, 'layer.tar.gz');
  if (!existsSync(layer)) await downloadLayer(layer);
  await verify(layer);

  const extracted = join(work, 'extracted');
  await rm(extracted, { recursive: true, force: true });
  await mkdir(extracted, { recursive: true });
  const tar = spawnSync('tar', ['-xzf', layer, '-C', extracted, 'public'], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error('could not unpack the editor layer');

  await mkdir(site, { recursive: true });
  for (const entry of KEEP) {
    const from = join(extracted, 'public', entry);
    if (!existsSync(from)) throw new Error(`editor layer is missing ${entry}`);
    await cp(from, join(site, entry), { recursive: true });
  }
  for (const file of await walk(site)) {
    if (DROP.some((pattern) => pattern.test(file))) await rm(join(site, file));
  }

  // The converter is stored compressed and its loader expects the browser to undo that on the
  // way in. Serving it already decoded keeps it working without relying on the CDN to pass a
  // hand-set Content-Encoding through unchanged.
  const wasm = join(site, 'sdkjs/common/wasm/x2t/x2t.wasm.br');
  const decoded = gunzipSync(await readFile(wasm));
  if (decoded.subarray(0, 4).toString('latin1') !== '\0asm')
    throw new Error('x2t is not WebAssembly');
  await writeFile(wasm, decoded);

  // The editor's service worker caches `/` and `/index.html` when it installs, then everything
  // index.html links to. Upstream that is its marketing page; here it is a plain page with no
  // links. If any file it caches is missing, the worker never installs and every document then
  // waits out the editor's 15-second font timeout before it opens.
  await writeFile(
    join(site, 'index.html'),
    [
      '<!doctype html>',
      '<html lang="en"><head><meta charset="utf-8"><title>Document editor</title></head>',
      '<body><p>This address serves the document editor used inside Meroidea.',
      'Its source and licence are described in /source.txt.</p></body></html>',
      '',
    ].join('\n'),
  );
  const worker = await readFile(join(site, 'sw.js'), 'utf8');
  const cached = new Set();
  for (const name of ['ASSETS_TO_CACHE', 'APP_ASSETS_TO_CACHE', 'EDITOR_BOOTSTRAP_HTML']) {
    const list = worker.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\]);`))?.[1];
    if (!list) throw new Error(`sw.js no longer has ${name}: review the build`);
    for (const [, entry] of list.matchAll(/['"]\.?\/([^'"]*)['"]/g)) cached.add(entry);
  }
  for (const entry of cached) {
    const file = entry === '' ? 'index.html' : entry === 'editor' ? 'editor.html' : entry;
    if (!existsSync(join(site, file)))
      throw new Error(`the service worker caches /${entry}, which is missing`);
  }

  // Every file the editor page names must be in the site, or the editor half-loads.
  const page = await readFile(join(site, 'editor.html'), 'utf8');
  for (const [, reference] of page.matchAll(/(?:href|src)="(?:\.\/)?([^"#?:]+)"/g)) {
    if (!existsSync(join(site, reference))) throw new Error(`editor.html needs ${reference}`);
  }

  await writeFile(
    join(site, 'source.txt'),
    [
      'This editor is an unmodified build of ranuts/document, licensed under AGPL-3.0',
      '(a modified version of the ONLYOFFICE editors, copyright Ascensio System SIA).',
      `Source: https://github.com/ranuts/document/tree/${UPSTREAM.revision}`,
      'Licence: see /LICENSE and /NOTICE.',
      '',
      'This site keeps only the files the editor needs, serves the x2t converter already',
      'decompressed, and replaces the upstream home page (/index.html) with a plain page.',
      'The script that does this, unchanged, is at /build.mjs.txt.',
      '',
    ].join('\n'),
  );
  await cp(fileURLToPath(import.meta.url), join(site, 'build.mjs.txt'));
  await writeFile(
    join(out, 'config.json'),
    JSON.stringify({ version: 3, routes: routes() }, null, 2),
  );

  const files = await walk(site);
  let bytes = 0;
  for (const file of files) bytes += (await stat(join(site, file))).size;
  console.log(`editor site: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
  await rm(join(work, 'extracted'), { recursive: true, force: true });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
