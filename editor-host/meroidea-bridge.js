// Meroidea: lets MeroAI read the open document and put its writing into it (ADR-112).
//
// The CRM page asks with postMessage, and only that page is answered: the frame's own parent,
// from an origin allowed to frame the editor (EDITOR_ALLOWED_PARENTS) and named in the address.
// Nothing here touches the network: the words arrive from the CRM page and the document stays
// in this browser until the CRM page saves it.
//
// What MeroAI writes arrives as plain structured text (headings, paragraphs, lists, tables,
// slides, cells), never as markup. This file builds the markup itself with every character
// escaped, so a document can never gain a link, a picture, a script or a style it did not ask
// for. Slides and cells go through the editor's own checked tools; each change is one Undo step.
//
// build.mjs fills in the two placeholders below; this file is otherwise served as it is.

const ALLOWED_PARENTS = __ALLOWED_PARENTS__;
const TOOLS_MODULE = __TOOLS_MODULE__;

/** The most text read in one go (characters) and the most spreadsheet cells read. */
const MAX_TEXT = 400000;
const MAX_CELLS = 20000;
/** The most cells written in one go: each is a checked write of its own. */
const MAX_WRITE_CELLS = 720;

const embedOrigin = new URLSearchParams(window.location.search).get('embedOrigin');
const parentWindow = window.parent !== window ? window.parent : null;

let toolsPromise;
/** The editor's tool registry: the one module export holding every tool used here. */
function tools() {
  toolsPromise ??= import(TOOLS_MODULE).then((module) => {
    const registry = Object.values(module).find(
      (value) =>
        value &&
        typeof value === 'object' &&
        [
          'get_document_text',
          'get_presentation_text',
          'get_selection',
          'create_slide',
          'set_cell',
        ].every((name) => typeof value[name]?.execute === 'function'),
    );
    if (!registry) throw new Error('The editor’s document tools are not available.');
    return registry;
  });
  return toolsPromise;
}

/** The office editor's API, in its own frame on this origin (where the editor's tools find it). */
function editorApi() {
  const frames = [
    document.querySelector('iframe[name="frameEditor"]'),
    ...document.querySelectorAll('iframe'),
  ];
  for (const frame of frames) {
    try {
      const win = frame?.contentWindow;
      const api = win && (win.editor ?? win.Asc?.editor);
      if (api && typeof api === 'object') return api;
    } catch {
      // A frame from elsewhere: not the editor.
    }
  }
  throw new Error('The editor is not ready yet. Try again in a moment.');
}

function assertEditable(api) {
  const document = api.WordControl?.m_oLogicDocument;
  if (api.isViewMode || api.canEdit?.() === false || document?.CanEdit?.() === false) {
    throw new Error('This document is open to view only, so MeroAI cannot write in it.');
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function parseCell(address) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(String(address));
  if (!match) throw new Error('That cell could not be found.');
  let col = 0;
  for (const letter of match[1]) col = col * 26 + (letter.charCodeAt(0) - 64);
  return { row: Number(match[2]) - 1, col: col - 1 };
}

/* ------------------------------------------------------------------------------- reading */

/** A Word document's whole text, tables included, as the editor itself gives it. */
function wordText(api) {
  const document = api.WordControl?.m_oLogicDocument;
  if (typeof document?.GetText !== 'function')
    throw new Error('This document’s text could not be read.');
  return String(document.GetText({}) ?? '').replace(/\r\n?/g, '\n');
}

async function readWord(registry) {
  const text = wordText(editorApi());
  const selection = await registry.get_selection.execute({});
  return {
    text: text.slice(0, MAX_TEXT),
    truncated: text.length > MAX_TEXT,
    blank: text.trim() === '',
    selection:
      String(selection.text ?? '')
        .trim()
        .slice(0, 20000) || null,
  };
}

async function readSlides(registry) {
  const result = await registry.get_presentation_text.execute({ maxChars: 32000 });
  const slides = editorApi().WordControl?.m_oLogicDocument?.Slides?.length ?? 0;
  const text = String(result.text ?? '');
  return { text, truncated: Boolean(result.truncated), blank: text.trim() === '', slides };
}

/** Every visible sheet's filled cells, row by row, and where new rows would start. */
function readWorkbook() {
  const api = editorApi();
  const workbook = api.wbModel;
  if (!workbook || typeof workbook.getWorksheetCount !== 'function') {
    throw new Error('This is not a spreadsheet.');
  }
  const active = api.wb?.getWorksheet?.()?.model;
  const sheets = [];
  let cells = 0;
  let truncated = false;
  let nextCell = 'A1';
  for (let s = 0; s < workbook.getWorksheetCount() && !truncated; s += 1) {
    const sheet = workbook.getWorksheet(s);
    if (!sheet || sheet.getHidden?.()) continue;
    const rows = Math.min(sheet.getRowsCount?.() ?? 0, 10000);
    const cols = Math.min(sheet.getColsCount?.() ?? 0, 200);
    const lines = [];
    let lastFilled = -1;
    for (let r = 0; r < rows; r += 1) {
      const values = [];
      for (let c = 0; c < cols; c += 1) {
        const range = sheet.getRange3(r, c, r, c);
        // As shown on screen: a date as a date, a number with its format.
        const value = String(range.getValueWithFormat?.() ?? range.getValue() ?? '');
        if (value !== '') values.push(`${columnName(c)}${r + 1}=${JSON.stringify(value)}`);
      }
      if (values.length === 0) continue;
      lastFilled = r;
      cells += values.length;
      if (cells > MAX_CELLS) {
        truncated = true;
        break;
      }
      lines.push(values.join(' '));
    }
    // New rows go below what is there, after one empty row; in an empty sheet, at A1.
    if (sheet === active) nextCell = lastFilled < 0 ? 'A1' : `A${lastFilled + 3}`;
    sheets.push(
      `Sheet "${sheet.getName()}"${sheet === active ? ' (open)' : ''}\n${lines.join('\n') || '(empty)'}`,
    );
  }
  const text = sheets.join('\n\n');
  return { text, truncated, blank: cells === 0, nextCell };
}

/**
 * The editor shows a document a few seconds before its parts can be read or written. Waits for
 * the open document's own kind to be ready, so an early question is answered rather than refused.
 */
const READY = {
  docx: (api) =>
    typeof api.WordControl?.m_oLogicDocument?.GetText === 'function' &&
    !api.WordControl.m_oLogicDocument.Slides,
  pptx: (api) => Boolean(api.WordControl?.m_oLogicDocument?.Slides),
  xlsx: (api) => typeof api.wbModel?.getWorksheetCount === 'function',
};

async function whenReady(format) {
  const isReady = READY[format];
  if (!isReady) return;
  for (let tries = 0; tries < 80; tries++) {
    try {
      if (isReady(editorApi())) return;
    } catch {
      // Not there yet.
    }
    await wait(250);
  }
  throw new Error('The editor is still opening this document. Try again in a moment.');
}

async function read(format) {
  await whenReady(format);
  const registry = await tools();
  if (format === 'docx') return readWord(registry);
  if (format === 'pptx') return readSlides(registry);
  if (format === 'xlsx') return readWorkbook();
  throw new Error('MeroAI reads this kind of document another way.');
}

/* ------------------------------------------------------------------------------- writing */

const escapeHtml = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Escaped text, where **words** become bold and a new line becomes a line break. */
function inline(text) {
  return escapeHtml(text)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\r?\n/g, '<br>');
}

const ALIGN = { left: 'left', center: 'center', right: 'right' };

function blocksToHtml(blocks) {
  const html = [];
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const kind = block.kind;
    if (kind === 'heading1' || kind === 'heading2' || kind === 'heading3') {
      const level = kind.slice(-1);
      html.push(`<h${level}>${inline(block.text ?? '')}</h${level}>`);
    } else if (kind === 'paragraph') {
      const align = ALIGN[block.align];
      html.push(`<p${align ? ` style="text-align:${align}"` : ''}>${inline(block.text ?? '')}</p>`);
    } else if (kind === 'bullets' || kind === 'numbered') {
      const tag = kind === 'bullets' ? 'ul' : 'ol';
      const items = (Array.isArray(block.items) ? block.items : []).map(
        (item) => `<li>${inline(item)}</li>`,
      );
      html.push(`<${tag}>${items.join('')}</${tag}>`);
    } else if (kind === 'table') {
      const rows = (Array.isArray(block.rows) ? block.rows : []).map((row, index) => {
        const tag = index === 0 ? 'th' : 'td';
        const cells = (Array.isArray(row) ? row : []).map(
          (cell) => `<${tag} style="padding:2pt 6pt">${inline(cell)}</${tag}>`,
        );
        return `<tr>${cells.join('')}</tr>`;
      });
      html.push(
        `<table border="1" style="border-collapse:collapse;width:100%">${rows.join('')}</table><p></p>`,
      );
    }
  }
  if (html.length === 0) throw new Error('MeroAI’s writing was empty.');
  return html.join('');
}

const plain = (blocks) =>
  blocks
    .flatMap((block) => [block.text ?? '', ...(block.items ?? []), ...(block.rows ?? []).flat()])
    .join(' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, '');

const PLACEMENTS = new Set(['cursor', 'selection', 'document', 'end']);

/**
 * Where the writing goes: at the cursor; over the selected text; in place of the whole document
 * (a rewrite: everything is selected first, so the paste replaces it as one Undo step); or after
 * everything already there.
 */
async function placeWordCursor(registry, api, placement) {
  const logic = api.WordControl?.m_oLogicDocument;
  if (placement === 'document') {
    if (typeof api.asc_EditSelectAll !== 'function') {
      throw new Error('This editor cannot replace the whole document.');
    }
    api.asc_EditSelectAll();
    return;
  }
  if (placement === 'end') {
    if (typeof logic?.MoveCursorToEndPos !== 'function') {
      throw new Error('This editor cannot move to the end of the document.');
    }
    logic.RemoveSelection?.();
    logic.MoveCursorToEndPos(false);
    // Starting on a new line keeps the first new paragraph out of the last existing one.
    if (wordText(api).trim() !== '') return '<p></p>';
    return;
  }
  if (placement === 'cursor') {
    const selection = await registry.get_selection.execute({});
    if (String(selection.text ?? '').trim() !== '') {
      throw new Error(
        'Some text is selected in the document. Click where MeroAI’s writing should go, then choose Add to document.',
      );
    }
  }
}

async function writeWord(registry, payload) {
  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
  const placement = PLACEMENTS.has(payload.placement) ? payload.placement : 'cursor';
  let html = blocksToHtml(blocks);
  const api = editorApi();
  assertEditable(api);
  const before = wordText(api);
  html = ((await placeWordCursor(registry, api, placement)) ?? '') + html;
  api.pluginMethod_PasteHtml(html);
  // The paste finishes on its own schedule: wait until the document holds the new words.
  const expected = plain(blocks).slice(0, 60);
  for (let waited = 0; waited < 15000; waited += 150) {
    await wait(150);
    const after = wordText(api);
    if (after !== before && after.replace(/\s+/g, '').includes(expected))
      return { added: blocks.length };
  }
  throw new Error(
    'The writing could not be confirmed in the document. Check it, and press Ctrl+Z to undo.',
  );
}

async function writeSlides(registry, payload) {
  const slides = Array.isArray(payload.slides) ? payload.slides : [];
  if (slides.length === 0) throw new Error('MeroAI’s slides were empty.');
  const api = editorApi();
  assertEditable(api);
  const deck = api.WordControl?.m_oLogicDocument;
  // A new presentation starts with one empty slide: it is replaced rather than left in front.
  const startedBlank =
    deck?.Slides?.length === 1 &&
    String((await registry.get_presentation_text.execute({ maxChars: 2000 })).text ?? '').trim() ===
      '';
  for (const slide of slides) {
    await registry.create_slide.execute({
      title: String(slide.title ?? ''),
      body: String(slide.body ?? ''),
    });
  }
  if (
    startedBlank &&
    deck.Slides.length === slides.length + 1 &&
    typeof api.DeleteSlide === 'function'
  ) {
    api.goToPage(0);
    api.DeleteSlide();
  }
  return { added: slides.length };
}

const NUMBER = /^-?\d+(\.\d+)?%?$/;
const REF = String.raw`\$?[A-Z]{1,3}\$?[1-9]\d{0,6}`;
/** The only formulas written as formulas: totals and arithmetic on cells, nothing that fetches. */
const SAFE_FORMULA = new RegExp(
  String.raw`^=(?:(?:SUM|AVERAGE|MIN|MAX|COUNT)\(${REF}(?::${REF})?\)|(?:${REF}|\d+(?:\.\d+)?)(?:[+\-*/](?:${REF}|\d+(?:\.\d+)?))*)$`,
);

async function writeCells(registry, payload) {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  if (!rows.every((row) => Array.isArray(row) && row.every((value) => typeof value === 'string'))) {
    throw new Error('That table could not be added.');
  }
  const total = rows.reduce((sum, row) => sum + row.filter((value) => value !== '').length, 0);
  if (total === 0) throw new Error('MeroAI’s table was empty.');
  if (total > MAX_WRITE_CELLS) throw new Error('That table is too large to add in one go.');
  const api = editorApi();
  assertEditable(api);
  const start = parseCell(payload.startCell ?? 'A1');
  let written = 0;
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < rows[r].length; c += 1) {
      const value = rows[r][c].trim();
      if (value === '') continue;
      const cell = `${columnName(start.col + c)}${start.row + r + 1}`;
      // Numbers and safe formulas are kept as such; everything else is exact text. Any other
      // formula is written as text after a space, so it can never run, here or in Excel later.
      const auto = NUMBER.test(value) || SAFE_FORMULA.test(value);
      const text = value.startsWith('=') && !auto ? ` ${value}` : value;
      await registry.set_cell.execute({ cell, value: text, valueType: auto ? 'auto' : 'text' });
      written += 1;
    }
  }
  return { added: written, from: `${columnName(start.col)}${start.row + 1}` };
}

async function insert(format, payload) {
  await whenReady(format);
  const registry = await tools();
  if (format === 'docx') return writeWord(registry, payload);
  if (format === 'pptx') return writeSlides(registry, payload);
  if (format === 'xlsx') return writeCells(registry, payload);
  throw new Error('MeroAI cannot write into this kind of document.');
}

/* ------------------------------------------------------------------------------ zoom */

// With MeroAI's panel open a page at 100% is wider than the space left, so a Word page is fitted
// to the width while the panel is open (never made larger than it was) and put back when it closes.
let zoomBeforePanel = null;
// A later open or close replaces one still waiting for the editor.
let fitTurn = 0;

async function fitWidth(on) {
  const turn = ++fitTurn;
  if (!on) {
    const api = editorApi();
    if (zoomBeforePanel !== null && typeof api.zoom === 'function') api.zoom(zoomBeforePanel);
    zoomBeforePanel = null;
    return { fitted: false };
  }
  // A page still opening sets its own zoom when it is ready: wait for that, then give the editor
  // a moment to take the frame's new width, and fit to it.
  await whenReady('docx');
  await wait(600);
  if (turn !== fitTurn) return { fitted: false };
  const api = editorApi();
  if (typeof api.zoomFitToWidth !== 'function' || typeof api.zoom !== 'function') {
    return { fitted: false };
  }
  const zoomNow = () => Number(api.WordControl.m_nZoomValue);
  const before = zoomBeforePanel ?? zoomNow();
  if (!Number.isFinite(before) || before <= 0) return { fitted: false };
  api.zoomFitToWidth();
  if (zoomNow() >= before) {
    api.zoom(before);
    zoomBeforePanel = null;
    return { fitted: false };
  }
  zoomBeforePanel = before;
  return { fitted: true };
}

/* ------------------------------------------------------------------------------ messages */

window.addEventListener('message', (event) => {
  if (
    !parentWindow ||
    event.source !== parentWindow ||
    event.origin !== embedOrigin ||
    !ALLOWED_PARENTS.includes(event.origin)
  ) {
    return;
  }
  const message = event.data;
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
  if (!message.type.startsWith('meroidea:')) return;
  const payload = message.payload && typeof message.payload === 'object' ? message.payload : {};
  const answer = (type, body) =>
    parentWindow.postMessage({ id: message.id, type, payload: body }, event.origin);
  const format = String(payload.format ?? '');
  const work =
    message.type === 'meroidea:read'
      ? read(format)
      : message.type === 'meroidea:insert'
        ? insert(format, payload)
        : message.type === 'meroidea:fit-width'
          ? fitWidth(payload.on === true)
          : Promise.reject(new Error('Unknown request.'));
  work
    .then((result) => answer('meroidea:done', result))
    .catch((error) =>
      answer('document:error', {
        message: error instanceof Error ? error.message : 'The editor could not do that.',
      }),
    );
});
