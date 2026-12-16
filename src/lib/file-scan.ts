/**
 * The upload threat scan (ADR-109). Every file a person or a customer sends in passes through
 * `scanFile` before it is kept. It runs in-house on the bytes, so passports and contracts never
 * go to an outside service.
 *
 * What it is: a structural check for active and hidden content, the ways Office files, PDFs and
 * pictures are used to attack the person who opens them:
 * - Office (docx, xlsx, pptx): macros, ActiveX, embedded programs and OLE objects, remote
 *   templates and other external links that load content on open (the Follina family), DDE
 *   fields, Excel 4 macro sheets, zip bombs, path tricks, and data hidden after the archive.
 * - PDF: launch and import actions and rich media; scripts that use the features attacks rely
 *   on (form logic such as field formatting is allowed: government forms use it); attached
 *   files, opened and checked by what they contain. Also inside compressed object streams and
 *   behind #xx name escapes.
 * - Pictures: programs, archives, PDFs or scripts hidden after the picture's end.
 * - Any file: a Windows program anywhere inside it, or a web page or server script.
 *
 * What it is not: a signature antivirus. It does not know every piece of known malware, and an
 * attack inside content it cannot read (an encrypted PDF's object streams) can get past it.
 * Pure: no I/O, so it runs the same in tests.
 */
import { inflateRawSync, inflateSync } from 'node:zlib';

export type ThreatCode =
  | 'macro'
  | 'activex'
  | 'embedded_program'
  | 'embedded_object'
  | 'external_content'
  | 'dde'
  | 'zip_bomb'
  | 'path_trick'
  | 'hidden_data'
  | 'encrypted_archive'
  | 'not_valid'
  | 'pdf_script'
  | 'pdf_action'
  | 'pdf_embedded_file'
  | 'web_content';

export type ScanVerdict = { safe: true } | { safe: false; threat: ThreatCode; message: string };

const MESSAGES: Record<ThreatCode, string> = {
  macro: 'it contains macros (code that runs when the file is opened)',
  activex: 'it contains ActiveX controls',
  embedded_program: 'it has a program hidden inside it',
  embedded_object: 'it has an embedded object that can run code when opened',
  external_content: 'it loads content from outside the file when opened',
  dde: 'it contains a field that can run commands (DDE)',
  zip_bomb: 'it expands to far more than its size (a zip bomb)',
  path_trick: 'its contents use file paths that try to escape their folder',
  hidden_data: 'it has extra data hidden after the end of the file',
  encrypted_archive: 'it is password-protected, so it cannot be checked',
  not_valid: 'it is damaged or not the kind of file its name says',
  pdf_script: 'it contains scripts of a kind used in attacks',
  pdf_action: 'it can open programs, other files or send data when opened',
  pdf_embedded_file: 'it has a file attached inside it that cannot be checked',
  web_content: 'it contains web page or server script code',
};

function blocked(threat: ThreatCode): ScanVerdict {
  return {
    safe: false,
    threat,
    message: `This file was blocked for your safety: ${MESSAGES[threat]}. Remove that and upload it again, or ask the sender for a clean copy.`,
  };
}

const SAFE: ScanVerdict = { safe: true };

/** Limits for what a file may expand to while it is inspected. */
const MAX_ENTRIES = 5_000;
const MAX_TOTAL_UNCOMPRESSED = 300 * 1024 * 1024;
const MAX_PART_BYTES = 40 * 1024 * 1024;
const MAX_RATIO = 250;
const MAX_PDF_INFLATED = 150 * 1024 * 1024;
const MAX_NESTING = 2;

type FileKind = 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'image' | 'other';

function kindOf(extensionOrMime: string): FileKind {
  const value = extensionOrMime.trim().toLowerCase().replace(/^\./, '');
  if (value === 'docx' || value.includes('wordprocessingml')) return 'docx';
  if (value === 'xlsx' || value.includes('spreadsheetml')) return 'xlsx';
  if (value === 'pptx' || value.includes('presentationml')) return 'pptx';
  if (value === 'pdf' || value === 'application/pdf') return 'pdf';
  if (/^(jpe?g|png|gif|webp|heic|heif)$/.test(value) || value.startsWith('image/')) return 'image';
  return 'other';
}

/**
 * Scans a whole file. `type` is its extension ("docx") or media type ("application/pdf"), as
 * already decided from the file's leading bytes by the caller.
 */
export function scanFile(bytes: Uint8Array, type: string): ScanVerdict {
  try {
    return scanKnown(bytes, type);
  } catch (error) {
    // A file that breaks the reader is refused rather than waved through.
    return blocked(error instanceof RangeError ? 'zip_bomb' : 'not_valid');
  }
}

function scanKnown(bytes: Uint8Array, type: string): ScanVerdict {
  const anywhere = scanAnywhere(bytes);
  if (!anywhere.safe) return anywhere;
  const kind = kindOf(type);
  switch (kind) {
    case 'docx':
    case 'xlsx':
    case 'pptx':
      return scanOffice(bytes, kind, 0);
    case 'pdf':
      return scanPdf(bytes);
    case 'image':
      return scanImage(bytes);
    default:
      return SAFE;
  }
}

// ---------------------------------------------------------------------------------------------
// Any file

/** The stub every Windows program starts with; 39 bytes, so it never turns up by chance. */
const DOS_STUB = 'This program cannot be run in DOS mode';

function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset + start, Math.max(0, end - start)).toString(
    'latin1',
  );
}

function scanAnywhere(bytes: Uint8Array): ScanVerdict {
  const text = latin1(bytes);
  if (text.includes(DOS_STUB)) return blocked('embedded_program');
  // A Windows program renamed to look like a document.
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return blocked('embedded_program');
  return SAFE;
}

/** Signatures of things that must never ride along inside another file. */
const SMUGGLED: [RegExp, ThreatCode][] = [
  [/PK\x03\x04/, 'hidden_data'],
  [/%PDF-/, 'hidden_data'],
  [/Rar!\x1a\x07/, 'hidden_data'],
  [/7z\xbc\xaf\x27\x1c/, 'hidden_data'],
  [/\x7fELF[\x01\x02][\x01\x02]\x01/, 'embedded_program'],
  [/<\?php|<script[\s>]|<%@|<html[\s>]|<iframe[\s>]|<svg[\s>]/i, 'web_content'],
];

function scanTrailing(bytes: Uint8Array, from: number): ScanVerdict {
  if (from >= bytes.length) return SAFE;
  const tail = latin1(bytes, from);
  for (const [pattern, threat] of SMUGGLED) if (pattern.test(tail)) return blocked(threat);
  return SAFE;
}

// ---------------------------------------------------------------------------------------------
// Pictures

function scanImage(bytes: Uint8Array): ScanVerdict {
  // Script and page markup have no place anywhere in a picture's bytes.
  const markup = /<\?php|<script[\s>]|<%@|<iframe[\s>]/i;
  if (markup.test(latin1(bytes))) return blocked('web_content');
  const end = imageEnd(bytes);
  return end === null ? SAFE : scanTrailing(bytes, end);
}

/** Where the picture's own data ends, or null when the format is not one we walk. */
function imageEnd(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // PNG: chunks up to and including IEND.
  if (bytes[0] === 0x89 && latin1(bytes, 1, 4) === 'PNG') {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      const type = latin1(bytes, offset + 4, offset + 8);
      offset += 12 + length;
      if (type === 'IEND') return offset;
    }
    return bytes.length;
  }
  // JPEG: segments up to the scan, then the entropy-coded data up to its end-of-image marker.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
      const marker = bytes[offset + 1]!;
      if (marker === 0xd9) return offset + 2;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      offset += 2 + length;
      if (marker === 0xda) {
        for (let i = offset; i + 1 < bytes.length; i++) {
          if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
            const end = i + 2;
            // Phones add a second picture (MPO) or vendor trailers after the first one; a
            // trailer is fine as long as nothing smuggled is in it, which scanTrailing checks.
            return end;
          }
        }
        return bytes.length;
      }
    }
    return null;
  }
  // WebP: one RIFF container whose size is in its header.
  if (latin1(bytes, 0, 4) === 'RIFF' && latin1(bytes, 8, 12) === 'WEBP') {
    return Math.min(bytes.length, 8 + view.getUint32(4, true));
  }
  // HEIC/HEIF: a run of ISO boxes.
  if (latin1(bytes, 4, 8) === 'ftyp') {
    let offset = 0;
    while (offset + 8 <= bytes.length) {
      let size = view.getUint32(offset);
      if (size === 1 && offset + 16 <= bytes.length) {
        size = Number(view.getBigUint64(offset + 8));
      } else if (size === 0) {
        return bytes.length;
      }
      if (size < 8) return offset;
      offset += size;
    }
    return Math.min(offset, bytes.length);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Office files (ZIP packages)

type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
};

type ZipRead = { ok: true; entries: ZipEntry[] } | { ok: false; verdict: ScanVerdict };

function readZip(bytes: Uint8Array): ZipRead {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = (threat: ThreatCode): ZipRead => ({ ok: false, verdict: blocked(threat) });
  if (bytes.length < 22) return fail('not_valid');
  // The end-of-directory record sits in the last 22 bytes plus at most a 64 KB comment.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return fail('not_valid');
  const commentLength = view.getUint16(eocd + 20, true);
  // Anything after the archive's own end is a second file riding along.
  if (eocd + 22 + commentLength !== bytes.length) return fail('hidden_data');
  const count = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || directoryOffset === 0xffffffff) return fail('not_valid'); // zip64
  if (count > MAX_ENTRIES) return fail('zip_bomb');
  if (directoryOffset + directorySize > eocd) return fail('not_valid');

  const entries: ZipEntry[] = [];
  let offset = directoryOffset;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > eocd || view.getUint32(offset, true) !== 0x02014b50) return fail('not_valid');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = Buffer.from(
      bytes.buffer,
      bytes.byteOffset + offset + 46,
      Math.min(nameLength, bytes.length - offset - 46),
    ).toString('utf8');
    entries.push({ name, method, flags, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLen;
  }
  return { ok: true, entries };
}

function entryData(bytes: Uint8Array, entry: ZipEntry): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) return null;
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const end = start + entry.compressedSize;
  if (end > bytes.length) return null;
  const raw = bytes.subarray(start, end);
  if (entry.method === 0) return raw;
  if (entry.method !== 8) return null;
  try {
    return inflateRawSync(raw, { maxOutputLength: MAX_PART_BYTES });
  } catch (error) {
    // Past the size cap: a part that expands without end.
    if (error instanceof RangeError) throw error;
    return null;
  }
}

const MAIN_TYPES: Record<'docx' | 'xlsx' | 'pptx', RegExp> = {
  docx: /wordprocessingml\.(document|template)\.main\+xml/,
  xlsx: /spreadsheetml\.(sheet|template)\.main\+xml/,
  pptx: /presentationml\.(presentation|template|slideshow)\.main\+xml/,
};

const PROGRAM_NAME =
  /\.(exe|dll|scr|com|pif|cpl|msi|msp|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|jar|lnk|reg|sh|apk|app|dmg|iso|img|vhd|vhdx|chm|xll|scf|url)$/i;

/** External links may only be web or mail addresses, and only as ordinary hyperlinks. */
const LINK_TYPE = /\/hyperlink$/;

function scanOffice(bytes: Uint8Array, kind: 'docx' | 'xlsx' | 'pptx', depth: number): ScanVerdict {
  const zip = readZip(bytes);
  if (!zip.ok) return zip.verdict;
  let total = 0;
  for (const entry of zip.entries) {
    if (entry.flags & 0x1) return blocked('encrypted_archive');
    const segments = entry.name.split('/');
    if (
      entry.name.startsWith('/') ||
      entry.name.includes('\\') ||
      entry.name.includes('\0') ||
      /^[a-zA-Z]:/.test(entry.name) ||
      segments.includes('..')
    ) {
      return blocked('path_trick');
    }
    total += entry.uncompressedSize;
    if (total > MAX_TOTAL_UNCOMPRESSED || entry.uncompressedSize > MAX_PART_BYTES) {
      return blocked('zip_bomb');
    }
    if (
      entry.uncompressedSize > 1024 * 1024 &&
      entry.uncompressedSize > MAX_RATIO * Math.max(1, entry.compressedSize)
    ) {
      return blocked('zip_bomb');
    }
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('vbaproject.bin') || lower.endsWith('vbadata.xml')) return blocked('macro');
    if (lower.includes('/macrosheets/')) return blocked('macro');
    if (lower.includes('/activex/')) return blocked('activex');
    if (PROGRAM_NAME.test(lower)) return blocked('embedded_program');
    if (lower.includes('/embeddings/') && /(\.bin|oleobject[^/]*)$/.test(lower)) {
      return blocked('embedded_object');
    }
  }

  const byName = new Map(zip.entries.map((entry) => [entry.name, entry]));
  const read = (name: string): string | null => {
    const entry = byName.get(name);
    if (!entry) return null;
    const data = entryData(bytes, entry);
    return data ? Buffer.from(data).toString('utf8') : null;
  };

  const contentTypes = read('[Content_Types].xml');
  if (!contentTypes || !MAIN_TYPES[kind].test(contentTypes)) {
    // A macro-enabled file renamed to .docx/.xlsx/.pptx still declares itself macro-enabled.
    if (contentTypes && /macroEnabled/i.test(contentTypes)) return blocked('macro');
    return blocked('not_valid');
  }
  if (/macroEnabled|vbaProject|ms-excel\.macrosheet|ms-excel\.intlmacrosheet/i.test(contentTypes)) {
    return blocked('macro');
  }
  if (/activeX/i.test(contentTypes)) return blocked('activex');

  for (const entry of zip.entries) {
    const name = entry.name;
    const lower = name.toLowerCase();
    if (lower.endsWith('.rels')) {
      const rels = read(name);
      if (rels === null) return blocked('not_valid');
      const verdict = scanRelationships(rels);
      if (!verdict.safe) return verdict;
    } else if (lower.endsWith('.xml')) {
      if (!/^(word|xl|ppt)\//.test(lower)) continue;
      const xml = read(name);
      if (xml === null) return blocked('not_valid');
      if (/<(\w+:)?ddeLink[\s>]/.test(xml)) return blocked('dde');
      if (hasDdeField(xml)) return blocked('dde');
    } else if (lower.includes('/embeddings/') && depth < MAX_NESTING) {
      // Charts and objects embed whole Office files; those are checked the same way.
      const inner = lower.endsWith('.docx')
        ? 'docx'
        : lower.endsWith('.xlsx')
          ? 'xlsx'
          : lower.endsWith('.pptx')
            ? 'pptx'
            : null;
      if (!inner) {
        if (/\.(docm|xlsm|pptm|dotm|xlam|ppam|xlsb|doc|xls|ppt)$/.test(lower)) {
          return blocked('embedded_object');
        }
        continue;
      }
      const data = entryData(bytes, entry);
      if (!data) return blocked('not_valid');
      const verdict = scanOffice(data, inner, depth + 1);
      if (!verdict.safe) return verdict;
    }
  }
  return SAFE;
}

function scanRelationships(xml: string): ScanVerdict {
  for (const match of xml.matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)) {
    const attributes = match[1] ?? '';
    const attr = (key: string) =>
      new RegExp(`\\b${key}\\s*=\\s*"([^"]*)"`).exec(attributes)?.[1] ??
      new RegExp(`\\b${key}\\s*=\\s*'([^']*)'`).exec(attributes)?.[1] ??
      '';
    const target = decodeXml(attr('Target')).trim();
    const type = attr('Type');
    const external = /^external$/i.test(attr('TargetMode'));
    if (!external) {
      // Internal targets are part names; anything with a scheme is not.
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('\\\\')) {
        return blocked('external_content');
      }
      continue;
    }
    const web = /^(https?:\/\/|mailto:)/i.test(target);
    if (!web || !LINK_TYPE.test(type)) return blocked('external_content');
  }
  return SAFE;
}

/** Word field codes that run commands, also when split across runs of text. */
function hasDdeField(xml: string): boolean {
  if (/\binstr\s*=\s*"[^"]*\bDDE(AUTO)?\b/i.test(xml)) return true;
  let codes = '';
  for (const match of xml.matchAll(/<(?:\w+:)?instrText\b[^>]*>([^<]*)</g)) codes += match[1];
  return /\bDDE(AUTO)?\b/i.test(decodeXml(codes));
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

// ---------------------------------------------------------------------------------------------
// PDF

/** Actions that open programs or other files, or play embedded media: never needed in a document. */
const PDF_ACTIONS = new Set(['Launch', 'ImportData', 'GoToE', 'RichMedia']);
/** Keys that mean the PDF carries scripts (form logic is common; its code is checked below). */
const PDF_SCRIPT_KEYS = new Set(['JavaScript', 'JS', 'XFA']);

const PDF_NAME = /\/([^\s/[\]<>(){}%]+)/g;

/**
 * Script features that form logic does not use and attacks do: heap sprays and shellcode,
 * the APIs behind known Reader exploits, dropping or fetching files, and obfuscated eval.
 * Government and tax forms (field formatting, alerts, web links) pass.
 */
const ATTACK_SCRIPT = [
  /\bunescape\s*\(/,
  /%u[0-9a-f]{4}\s*%u[0-9a-f]{4}/i,
  /\butil\.printf\s*\(/,
  /\bCollab\.(collectEmailInfo|getIcon)\b/,
  /\bmedia\.newPlayer\b/,
  /\bspell\.customDictionaryOpen\b/,
  /\bgetAnnots\s*\(/,
  /\b(exportDataObject|importDataObject|createDataObject)\s*\(/,
  /\bapp\.openDoc\s*\(/,
  /\bSOAP\.(connect|request|stream)\b/,
  /\bNet\.(HTTP|Discovery|SOAP)\b/,
  /\bXMLData\.parse\b/,
];
const OBFUSCATED_EVAL = /\beval\s*\(/;
const OBFUSCATION =
  /String\.fromCharCode|\\x[0-9a-f]{2}\\x[0-9a-f]{2}|\.replace\s*\(\s*\/[^/]{1,3}\/g/i;

function attackScript(raw: string): boolean {
  const text = withDecodedStrings(raw);
  if (ATTACK_SCRIPT.some((pattern) => pattern.test(text))) return true;
  return OBFUSCATED_EVAL.test(text) && OBFUSCATION.test(text);
}

/**
 * Scripts are usually stored as PDF strings, which may be hex (often UTF-16) or carry octal
 * escapes; this appends their decoded text so the checks read the code itself.
 */
function withDecodedStrings(text: string): string {
  const decoded: string[] = [text];
  for (const match of text.matchAll(/<([0-9A-Fa-f\s]{4,})>/g)) {
    if (text[match.index! - 1] === '<') continue;
    const hex = match[1]!.replace(/\s+/g, '');
    const bytes = Buffer.from(hex.length % 2 ? `${hex}0` : hex, 'hex');
    decoded.push(
      bytes[0] === 0xfe && bytes[1] === 0xff
        ? Buffer.from(bytes.subarray(2, 2 + ((bytes.length - 2) & ~1)))
            .swap16()
            .toString('utf16le')
        : bytes.toString('latin1'),
    );
  }
  if (/\\[0-7]/.test(text)) {
    decoded.push(
      text.replace(/\\([0-7]{1,3})/g, (_, octal: string) =>
        String.fromCharCode(parseInt(octal, 8)),
      ),
    );
  }
  return decoded.join('\n');
}

/** Finds the PDF names in this text, decoding #xx escapes, and reports what they mean. */
function pdfNames(text: string): { action: boolean; script: boolean } {
  const found = { action: false, script: false };
  for (const match of text.matchAll(PDF_NAME)) {
    let name = match[1]!;
    if (name.includes('#')) {
      name = name.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      );
    }
    if (PDF_ACTIONS.has(name)) found.action = true;
    if (PDF_SCRIPT_KEYS.has(name)) found.script = true;
  }
  return found;
}

type PdfStream = { id: string | null; dict: string; start: number; end: number };

function splitPdf(text: string): { outside: string; streams: PdfStream[] } {
  // Dictionaries outside streams: blank out stream contents first, so the words a page shows
  // (which live in its content streams) are never mistaken for keys.
  const streams: PdfStream[] = [];
  // The keyword follows its dictionary's closing ">>" (a name such as /octet-stream does not).
  const streamPattern = /(?<=>>\s*)stream\r?\n/g;
  let outside = '';
  let cursor = 0;
  for (let match = streamPattern.exec(text); match; match = streamPattern.exec(text)) {
    const start = match.index + match[0].length;
    const end = text.indexOf('endstream', start);
    if (end === -1) break;
    // The stream's dictionary: everything since its object began.
    const objectStart = text.lastIndexOf(' obj', match.index);
    const dict = text.slice(Math.max(cursor, objectStart), match.index);
    const id = /(\d+)\s+\d+$/.exec(text.slice(Math.max(0, objectStart - 24), objectStart))?.[1];
    streams.push({ id: id ?? null, dict, start, end });
    outside += text.slice(cursor, start);
    cursor = end;
    streamPattern.lastIndex = end + 9;
  }
  outside += text.slice(cursor);
  return { outside, streams };
}

function scanPdf(bytes: Uint8Array, depth = 0): ScanVerdict {
  const text = latin1(bytes);
  if (!text.startsWith('%PDF-')) return blocked('not_valid');
  const { outside, streams } = splitPdf(text);
  const names = pdfNames(outside);
  if (names.action) return blocked('pdf_action');
  // Encrypted strings and streams cannot be read without the key; the dictionaries around
  // them are still checked above. (Locked government forms are encrypted this way.)
  const encrypted = /\/Encrypt\b/.test(outside);

  let inflated = 0;
  let hasScript = names.script;
  /** Every dictionary in the file: outside streams, and packed in object streams. */
  const dictionaries: string[] = [outside];
  const contents = new Map<PdfStream, string>();
  for (const stream of streams) {
    // Pictures are drawn, never run; leave their pixels alone.
    if (/\/Subtype\s*\/Image\b/.test(stream.dict) || encrypted) continue;
    const raw = bytes.subarray(stream.start, stream.end);
    let data: Uint8Array | null = null;
    if (/\/FlateDecode\b/.test(stream.dict)) {
      try {
        data = inflateSync(raw, { maxOutputLength: MAX_PART_BYTES });
      } catch (error) {
        if (error instanceof RangeError) return blocked('zip_bomb');
        continue;
      }
      inflated += data.length;
      if (inflated > MAX_PDF_INFLATED) return blocked('zip_bomb');
    } else if (!/\/Filter\b/.test(stream.dict)) {
      data = raw;
    }
    if (!data) continue;
    const content = latin1(data);
    contents.set(stream, content);
    if (/\/Type\s*\/ObjStm\b/.test(stream.dict)) {
      // Object streams pack many dictionaries into one compressed stream.
      const packed = pdfNames(content);
      if (packed.action) return blocked('pdf_action');
      hasScript ||= packed.script;
      dictionaries.push(content);
    } else if (/\/Type\s*\/EmbeddedFile\b/.test(stream.dict)) {
      const verdict = scanAttachment(data, depth);
      if (!verdict.safe) return verdict;
    }
  }

  if (hasScript) {
    // Script code sits in strings in those dictionaries, or in streams they point at: the
    // ones named by /JS, by an XFA form, or attached. Page drawing streams are not code.
    const codeIds = new Set<string>();
    for (const dictionary of dictionaries) {
      for (const match of dictionary.matchAll(/\/JS\s*(\d+)\s+\d+\s+R/g)) codeIds.add(match[1]!);
      for (const match of dictionary.matchAll(/\/XFA\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/g)) {
        for (const ref of match[1]!.matchAll(/(\d+)\s+\d+\s+R/g)) codeIds.add(ref[1]!);
      }
    }
    const code = [...dictionaries];
    for (const [stream, content] of contents) {
      if ((stream.id && codeIds.has(stream.id)) || /\/Type\s*\/EmbeddedFile\b/.test(stream.dict)) {
        code.push(content);
      }
    }
    if (code.some(attackScript)) return blocked('pdf_script');
  }

  // Something appended after the last end-of-file marker.
  const eof = text.lastIndexOf('%%EOF');
  return eof === -1 ? SAFE : scanTrailing(bytes, eof + 5);
}

/**
 * A file attached inside a PDF (or an XFA form's own packets, which use the same kind of
 * stream). Text, XML, pictures and clean PDFs and Office files may stay; programs, web pages,
 * archives and anything unrecognised may not.
 */
function scanAttachment(data: Uint8Array, depth: number): ScanVerdict {
  const anywhere = scanAnywhere(data);
  if (!anywhere.safe) return anywhere;
  const head = latin1(data, 0, Math.min(data.length, 512));
  if (head.startsWith('%PDF-')) {
    return depth < MAX_NESTING ? scanPdf(data, depth + 1) : blocked('pdf_embedded_file');
  }
  if (head.startsWith('PK\x03\x04')) {
    const kind = officeKind(data);
    return kind && depth < MAX_NESTING
      ? scanOffice(data, kind, depth + 1)
      : blocked('pdf_embedded_file');
  }
  if (imageEnd(data) !== null) return scanImage(data);
  if (data.includes(0)) return blocked('pdf_embedded_file');
  const textual = latin1(data, 0, Math.min(data.length, 4096)).trimStart().toLowerCase();
  if (/^(<!doctype html|<html|<svg|<script|<\?php|#!)/.test(textual)) return blocked('web_content');
  return SAFE;
}

/** Which Office kind a ZIP package declares itself to be, from its content types. */
function officeKind(data: Uint8Array): 'docx' | 'xlsx' | 'pptx' | null {
  const zip = readZip(data);
  if (!zip.ok) return null;
  const types = zip.entries.find((entry) => entry.name === '[Content_Types].xml');
  const xml = types ? entryData(data, types) : null;
  if (!xml) return null;
  const text = Buffer.from(xml).toString('utf8');
  for (const kind of ['docx', 'xlsx', 'pptx'] as const) {
    if (MAIN_TYPES[kind].test(text)) return kind;
  }
  // A macro-enabled package: scanned as Word, which refuses it for its macros.
  return /macroEnabled/i.test(text) ? 'docx' : null;
}
