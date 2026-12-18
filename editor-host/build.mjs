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

/** The CRM origins allowed to show the editor in a frame, and the only ones the bridge answers. */
function allowedParents() {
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
  return parents;
}

function securityPolicy() {
  const parents = allowedParents();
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

/**
 * Meroidea's colours (src/app/globals.css). The editor is a separate site, so it cannot read the
 * CRM's stylesheet: these mirror its tokens and must change with them.
 */
const BRAND = {
  primary: '#4b49ac',
  primaryHover: '#3d3b94',
  primaryActive: '#34327f',
  background: '#f5f7ff',
  card: '#ffffff',
  muted: '#eef1fa',
  accent: '#e8eefc',
  border: '#e3e7f2',
  input: '#d5dbea',
  foreground: '#1f2937',
  mutedForeground: '#5b6474',
};

/**
 * The editor follows the computer's dark mode unless told otherwise, so inside the CRM it could
 * open black. This adds a light theme in Meroidea's colours, layered over the upstream files
 * rather than changing them:
 * - meroidea-theme.js runs first on the editor page and pins the light theme in the editor's own
 *   storage (this site's origin, which the CRM page cannot write to);
 * - meroidea-theme.css recolours the editor's frame;
 * - meroidea-office.css recolours the Word, Excel, PowerPoint and PDF screens, loaded after
 *   their own stylesheet so it wins.
 */
async function applyMeroideaTheme() {
  const light = 'theme-classic-light';
  await writeFile(
    join(site, 'meroidea-theme.js'),
    [
      '// Meroidea: always the light theme (see /source.txt).',
      '(function () {',
      '  try {',
      "    localStorage.setItem('ran-theme', 'light');",
      `    localStorage.setItem('ui-theme-id', '${light}');`,
      `    localStorage.setItem('ui-theme-site-driven', '${light}');`,
      "    localStorage.removeItem('ui-theme');",
      '  } catch (e) {}',
      '  var root = document.documentElement;',
      "  root.setAttribute('data-ran-theme', 'light');",
      "  root.setAttribute('theme', 'light');",
      "  root.style.colorScheme = 'light';",
      '})();',
      '',
    ].join('\n'),
  );
  await writeFile(
    join(site, 'meroidea-theme.css'),
    `:root, :root[data-ran-theme] {
  color-scheme: light;
  --ran-color-primary: ${BRAND.primary};
  --ran-color-primary-hover: ${BRAND.primaryHover};
  --ran-color-primary-active: ${BRAND.primaryActive};
  --ran-color-primary-text: #ffffff;
  --ran-color-bg: ${BRAND.card};
  --ran-color-bg-subtle: ${BRAND.background};
  --ran-color-bg-elevated: ${BRAND.card};
  --ran-color-bg-muted: ${BRAND.muted};
  --ran-color-bg-hover: ${BRAND.accent};
  --ran-color-text: ${BRAND.foreground};
  --ran-color-text-secondary: ${BRAND.mutedForeground};
  --ran-color-border: ${BRAND.border};
  --ran-color-border-secondary: ${BRAND.border};
}
`,
  );
  const header = ['document', 'spreadsheet', 'presentation', 'pdf', 'visio'];
  const office = [
    ...header.flatMap((kind) => [
      `--toolbar-header-${kind}: ${BRAND.primary}`,
      `--text-toolbar-header-on-background-${kind}: ${BRAND.primary}`,
      `--highlight-toolbar-tab-underline-${kind}: ${BRAND.primary}`,
    ]),
    `--background-normal: ${BRAND.card}`,
    `--background-toolbar: ${BRAND.background}`,
    `--background-toolbar-additional: ${BRAND.background}`,
    `--background-accent-button: ${BRAND.primary}`,
    `--background-primary-dialog-button: ${BRAND.primary}`,
    `--highlight-primary-dialog-button-hover: ${BRAND.primaryHover}`,
    `--highlight-button-hover: ${BRAND.accent}`,
    `--highlight-button-pressed: ${BRAND.primary}`,
    `--highlight-button-pressed-hover: ${BRAND.primaryHover}`,
    `--highlight-text-select: ${BRAND.primary}`,
    `--border-toolbar: ${BRAND.border}`,
    `--border-divider: ${BRAND.border}`,
    `--border-regular-control: ${BRAND.input}`,
    `--border-control-focus: ${BRAND.primary}`,
    `--border-preview-select: ${BRAND.primary}`,
    `--text-normal: ${BRAND.foreground}`,
    `--text-secondary: ${BRAND.mutedForeground}`,
    `--text-link: ${BRAND.primary}`,
    `--text-link-hover: ${BRAND.primaryHover}`,
    `--text-link-active: ${BRAND.primary}`,
    `--text-link-visited: ${BRAND.primary}`,
    `--canvas-background: ${BRAND.muted}`,
  ];
  await writeFile(
    join(site, 'meroidea-office.css'),
    `:root body.theme-classic-light, :root body.theme-light, :root body.theme-white {\n  ${office.join(';\n  ')};\n}\n`,
  );

  const page = join(site, 'editor.html');
  let html = await readFile(page, 'utf8');
  const presentation = '<script src="./theme-presentation.js"></script>';
  const tokens = '<link rel="stylesheet" href="./app-tokens.css" />';
  if (!html.includes(presentation) || !html.includes(tokens)) {
    throw new Error('editor.html changed: review where the Meroidea theme is linked');
  }
  html = html
    .replace(presentation, `<script src="./meroidea-theme.js"></script>\n    ${presentation}`)
    .replace(tokens, `${tokens}\n    <link rel="stylesheet" href="./meroidea-theme.css" />`);
  await writeFile(page, html);

  const linked = [];
  for (const file of await walk(join(site, 'web-apps/apps'))) {
    if (!/^[a-z]+\/main\/index[a-z_.]*\.html$/.test(file)) continue;
    const path = join(site, 'web-apps/apps', file);
    const source = await readFile(path, 'utf8');
    const link = /<link[^>]*resources\/css\/app\.css[^>]*>/.exec(source)?.[0];
    if (!link) continue;
    await writeFile(
      path,
      source.replace(link, `${link}\n<link rel="stylesheet" href="/meroidea-office.css">`),
    );
    linked.push(`/web-apps/apps/${file}`);
  }
  if (linked.length < 4) {
    throw new Error(`the Meroidea theme reached only ${linked.length} office editor pages`);
  }
  return linked;
}

/**
 * MeroAI in documents (ADR-112): our own module, meroidea-bridge.js, loaded by editor.html. It
 * answers only the CRM page that framed the editor, reads the open document through the editor's
 * own document tools, and writes MeroAI's words in. The tools live in a hashed upstream chunk;
 * the build finds it by the tools it must hold, so an upgrade that moves them fails here.
 */
async function addMeroAIBridge() {
  const assets = join(site, 'assets');
  const needed = [
    'get_document_text',
    'get_presentation_text',
    'get_selection',
    'create_slide',
    'set_cell',
  ];
  const candidates = [];
  for (const file of await readdir(assets)) {
    if (!file.endsWith('.js')) continue;
    const source = await readFile(join(assets, file), 'utf8');
    if (
      needed.every((name) => source.includes(`name:\`${name}\``)) &&
      /export\{[^}]+\}\s*;?\s*$/.test(source)
    ) {
      candidates.push(file);
    }
  }
  if (candidates.length !== 1) {
    throw new Error(
      `expected one editor tools module, found ${candidates.length}: review the bridge`,
    );
  }
  const bridge = (await readFile(join(here, 'meroidea-bridge.js'), 'utf8'))
    .replace('__ALLOWED_PARENTS__', JSON.stringify(allowedParents()))
    .replace('__TOOLS_MODULE__', JSON.stringify(`./assets/${candidates[0]}`));
  if (bridge.includes('__ALLOWED_PARENTS__') || bridge.includes('__TOOLS_MODULE__')) {
    throw new Error('meroidea-bridge.js placeholders were not filled');
  }
  await writeFile(join(site, 'meroidea-bridge.js'), bridge);

  const page = join(site, 'editor.html');
  const html = await readFile(page, 'utf8');
  const theme = '<script src="./meroidea-theme.js"></script>';
  if (!html.includes(theme)) throw new Error('editor.html: the theme script is missing');
  await writeFile(
    page,
    html.replace(theme, `${theme}\n    <script type="module" src="./meroidea-bridge.js"></script>`),
  );
}

/**
 * Lets an open editor pick up a new release of our own files without a hard refresh. The
 * editor's service worker is upstream's and identical in every build of ours, so it never
 * reinstalls, and it keeps:
 * - root files such as meroidea-bridge.js stale-while-revalidate, which would show a change one
 *   open late;
 * - everything under web-apps/ cache-first in a cache named after the upstream files. Upstream
 *   renames that cache whenever those files change, but the office pages we link
 *   meroidea-office.css from are not upstream's bytes, so a cached copy would never be replaced.
 *
 * So every link we add names its file by content (`?v=<hash>`): editor.html is always fetched
 * from the network first, so it names the current files, and a new name is a new cache entry.
 * meroidea-theme.js, which runs first on the editor page, also carries an id of this release.
 * When a browser has not seen that id, it deletes from the editor's caches the office pages we
 * changed and any other copy of our files, then remembers the id. The editor fetches the office
 * pages only once a document is open, well after this has finished.
 */
async function keepMeroideaFilesCurrent(changedVendorPages) {
  const version = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const current = {};
  for (const name of ['meroidea-bridge.js', 'meroidea-theme.css', 'meroidea-office.css']) {
    current[`/${name}`] = `?v=${version(await readFile(join(site, name)))}`;
  }

  const officeLink = '<link rel="stylesheet" href="/meroidea-office.css">';
  const release = createHash('sha256');
  for (const page of changedVendorPages) {
    const path = join(site, page);
    const source = await readFile(path, 'utf8');
    if (source.split(officeLink).length !== 2) throw new Error(`${page}: review the theme link`);
    const versioned = source.replace(
      officeLink,
      `<link rel="stylesheet" href="/meroidea-office.css${current['/meroidea-office.css']}">`,
    );
    await writeFile(path, versioned);
    release.update(page).update(versioned);
  }
  const theme = join(site, 'meroidea-theme.js');
  const themeSource = await readFile(theme, 'utf8');
  release.update(themeSource).update(JSON.stringify(current));

  await writeFile(
    theme,
    `${themeSource}
// Meroidea: drop copies of our files that an earlier release left in the editor's caches.
(function () {
  var RELEASE = ${JSON.stringify(release.digest('hex').slice(0, 16))};
  var PAGES = ${JSON.stringify(changedVendorPages)};
  var CURRENT = ${JSON.stringify(current)};
  var KEY = 'meroidea-release';
  try {
    if (!window.caches || localStorage.getItem(KEY) === RELEASE) return;
  } catch (e) {
    return;
  }
  var self = document.currentScript && new URL(document.currentScript.src);
  if (self) CURRENT[self.pathname] = self.search;
  function stale(request) {
    var url = new URL(request.url);
    if (url.origin !== location.origin) return false;
    if (PAGES.indexOf(url.pathname) !== -1) return true;
    return Object.prototype.hasOwnProperty.call(CURRENT, url.pathname) && url.search !== CURRENT[url.pathname];
  }
  caches
    .keys()
    .then(function (names) {
      return Promise.all(
        names
          .filter(function (name) { return name.indexOf('document-editor-') === 0; })
          .map(function (name) {
            return caches.open(name).then(function (cache) {
              return cache.keys().then(function (requests) {
                return Promise.all(requests.filter(stale).map(function (r) { return cache.delete(r); }));
              });
            });
          }),
      );
    })
    .then(function () {
      try {
        localStorage.setItem(KEY, RELEASE);
      } catch (e) {}
    })
    .catch(function () {});
})();
`,
  );
  const themeVersion = `?v=${version(await readFile(theme))}`;

  const page = join(site, 'editor.html');
  let html = await readFile(page, 'utf8');
  const links = [
    ['src="./meroidea-theme.js"', `src="./meroidea-theme.js${themeVersion}"`],
    ['href="./meroidea-theme.css"', `href="./meroidea-theme.css${current['/meroidea-theme.css']}"`],
    ['src="./meroidea-bridge.js"', `src="./meroidea-bridge.js${current['/meroidea-bridge.js']}"`],
  ];
  for (const [from, to] of links) {
    if (html.split(from).length !== 2) throw new Error(`editor.html: expected one ${from}`);
    html = html.replace(from, to);
  }
  await writeFile(page, html);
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

  const changedVendorPages = await applyMeroideaTheme();
  await addMeroAIBridge();
  await keepMeroideaFilesCurrent(changedVendorPages);

  await writeFile(
    join(site, 'source.txt'),
    [
      'This editor is a build of ranuts/document, licensed under AGPL-3.0',
      '(a modified version of the ONLYOFFICE editors, copyright Ascensio System SIA).',
      `Source: https://github.com/ranuts/document/tree/${UPSTREAM.revision}`,
      'Licence: see /LICENSE and /NOTICE.',
      '',
      'This site keeps only the files the editor needs, serves the x2t converter already',
      'decompressed, and replaces the upstream home page (/index.html) with a plain page.',
      'It also adds a light colour theme in Meroidea colours: /meroidea-theme.js and',
      '/meroidea-theme.css, linked from editor.html, and /meroidea-office.css, linked from the',
      "office editors' pages after their own stylesheet, and /meroidea-bridge.js, linked from",
      'editor.html, which lets the CRM page read the open document and add text to it through',
      "the editor's own document tools. These links name each file by its content (?v=), and",
      "/meroidea-theme.js clears earlier copies of these files from the editor's caches once per",
      'release, so an open editor picks up a new release. No upstream file is otherwise changed.',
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
