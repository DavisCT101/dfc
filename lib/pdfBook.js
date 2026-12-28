/* lib/pdfBook.js — shared server-side PDF helpers for the DFC Library API routes.
 *
 * Used by api/book-text.js (extract readable text) and api/book-page.js (render a page image so the
 * reader can show "how the page looks" instantly while the text is being synchronised).
 *
 * pdfjs-dist / @napi-rs/canvas are declared in package.json for the deployed (Vercel) site. When the
 * CMS runs locally through local-server.js they are resolved from ../server/node_modules instead, so
 * no extra install is required for local development. Every loader degrades gracefully: when a
 * dependency is missing the route answers 501 and the browser falls back to client-side pdf.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SERVER_MODULES = path.resolve(__dirname, '../../server/node_modules');
const PREBUILT_DIR = path.join(PROJECT_ROOT, 'assets', 'books', 'book-covers');

const DOC_CACHE_LIMIT = 6;
const PAGE_CACHE_LIMIT = 600;
const IMAGE_CACHE_LIMIT = 240;

const metaCache = new Map();  // absPath -> { mtimeMs, totalPages }
const pageCache = new Map();  // `${absPath}:${mtimeMs}:${page}` -> payload
const imageCache = new Map(); // `${absPath}:${mtimeMs}:${page}:${width}` -> Buffer
const docCache = new Map();   // absPath -> { mtimeMs, doc }

let pdfjsPromise = null;
let canvasModule = null;
let canvasChecked = false;

function setBounded(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

/* Vercel ships only the files it can trace from this file. pdf.js looks its worker up through a
   computed URL, so pdf.worker.mjs never made it into the serverless bundle and every book-text /
   book-page call came back 500 with "Cannot find module .../pdf.worker.mjs" — which left the
   reader stuck on page 1 (the text fetch fails before the PDF view can advance).
   Importing it by its literal specifier puts the file in the bundle and pre-loads it, so pdf.js
   finds the copy that is actually there. */
async function includePdfWorker() {
  try {
    await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  } catch { /* already evaluated, or the host bundles it differently — pdf.js will resolve it itself */ }
}

async function loadPdfjs() {
  if (pdfjsPromise) return pdfjsPromise;
  pdfjsPromise = (async () => {
    await includePdfWorker();
    try {
      return await import('pdfjs-dist/legacy/build/pdf.mjs');
    } catch {
      const fallback = path.join(SERVER_MODULES, 'pdfjs-dist/legacy/build/pdf.mjs');
      if (!fs.existsSync(fallback)) return null;
      return await import(pathToFileURL(fallback).href);
    }
  })().catch(() => null);
  return pdfjsPromise;
}

function loadCanvas() {
  if (canvasChecked) return canvasModule;
  canvasChecked = true;
  try {
    canvasModule = require('@napi-rs/canvas');
  } catch {
    try {
      canvasModule = require(path.join(SERVER_MODULES, '@napi-rs/canvas'));
    } catch {
      canvasModule = null;
    }
  }
  return canvasModule;
}

/**
 * Resolve a client supplied "/assets/books/..." path to a real file inside the project.
 * Rejects anything that escapes the project directory (path traversal).
 * Query strings are already URL-decoded by Express/Vercel, so a literal "%xx" inside a
 * filename is preserved; decoding is only tried as a fallback when the raw path is absent.
 */
function resolvePdfPath(raw) {
  const input = String(raw || '').trim();
  if (!input) return null;
  if (/^https?:\/\//i.test(input)) return null;

  const candidates = [input];
  try {
    const decoded = decodeURIComponent(input);
    if (decoded !== input) candidates.push(decoded);
  } catch {
    /* malformed escape — keep the raw value only */
  }

  const booksDir = path.join(PROJECT_ROOT, 'assets', 'books') + path.sep;
  for (const candidate of candidates) {
    const rel = candidate.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/^assets\/books\//.test(rel)) continue;
    const resolved = path.resolve(PROJECT_ROOT, rel);
    if (!resolved.startsWith(booksDir)) continue;   // no ../.. escapes out of assets/books
    if (fs.existsSync(resolved)) return resolved;
  }
  return null;
}

const TMP_PDF_DIR = path.join(os.tmpdir(), 'dfc-books');

/** The "assets/books/..." path inside a client value, or '' when it is not one. */
function vaultRelative(raw) {
  const input = String(raw || '').trim().replace(/\\/g, '/');
  if (!input || /^https?:\/\//i.test(input)) return '';
  const rel = input.replace(/^\/+/, '');
  if (!/^assets\/books\/[^?#]+$/.test(rel)) return '';
  if (rel.split('/').includes('..')) return '';
  return rel;
}

/**
 * Vercel serves assets/books/*.pdf as static files but does not copy them into the
 * serverless function, so resolvePdfPath() finds nothing in production. Fetch the file
 * from the site itself and keep it in /tmp for the lifetime of the warm invocation.
 */
async function fetchVaultPdf(rel, req) {
  const headers = (req && req.headers) || {};
  const proto = String(headers['x-forwarded-proto'] || 'https').split(',')[0];
  const host = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0];
  if (!host || !rel) return null;
  const url = `${proto}://${host}/${rel}`;
  const dest = path.join(TMP_PDF_DIR, crypto.createHash('sha1').update(url).digest('hex') + '.pdf');
  if (fs.existsSync(dest)) return dest;
  const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length) return null;
  fs.mkdirSync(TMP_PDF_DIR, { recursive: true });
  fs.writeFileSync(dest, buf);
  return dest;
}

/** resolvePdfPath() that also works when the PDF only exists as a deployed static file. */
async function resolvePdfFile(raw, req) {
  const local = resolvePdfPath(raw);
  if (local) return local;
  try {
    return await fetchVaultPdf(vaultRelative(raw), req);
  } catch {
    return null;
  }
}

async function getPdfDoc(absPath) {
  const pdfjs = await loadPdfjs();
  if (!pdfjs) {
    const err = new Error('Server-side PDF reader is unavailable.');
    err.status = 501;
    throw err;
  }

  const stat = fs.statSync(absPath);
  const hit = docCache.get(absPath);
  if (hit && hit.mtimeMs === stat.mtimeMs) return { doc: hit.doc, mtimeMs: stat.mtimeMs };

  const bytes = new Uint8Array(fs.readFileSync(absPath));
  const doc = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;

  if (hit && hit.doc && typeof hit.doc.destroy === 'function') {
    try { hit.doc.destroy(); } catch { /* ignore */ }
  }
  setBounded(docCache, absPath, { mtimeMs: stat.mtimeMs, doc }, DOC_CACHE_LIMIT);
  return { doc, mtimeMs: stat.mtimeMs };
}

/** Convert pdfjs textContent items into clean, readable paragraphs (mirrors the full-stack service). */
function buildParagraphsFromPdfItems(items) {
  const lines = [];
  let currentLine = '';
  let lastY = null;

  for (const item of items || []) {
    const str = item.str ?? '';
    const y = Array.isArray(item.transform) ? item.transform[5] : null;
    const yJump = lastY !== null && y !== null ? Math.abs(y - lastY) : 0;

    if (lastY !== null && yJump > 6 && currentLine.trim()) {
      lines.push({ text: currentLine.trim(), gapAfter: yJump });
      currentLine = '';
    }

    if (currentLine && str && !currentLine.endsWith(' ') && !str.startsWith(' ')) {
      currentLine += ' ';
    }
    currentLine += str;

    if (item.hasEOL) {
      if (currentLine.trim()) lines.push({ text: currentLine.trim(), gapAfter: 0 });
      currentLine = '';
      lastY = null;
      continue;
    }

    if (y !== null) lastY = y;
  }

  if (currentLine.trim()) lines.push({ text: currentLine.trim(), gapAfter: 0 });

  const paragraphs = [];
  let para = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].text.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if ((i === 0 || i === lines.length - 1) && /^\d{1,4}$/.test(line)) continue;

    if (!para) para = line;
    else if (para.endsWith('-') && /^[a-z]/.test(line)) para = para.slice(0, -1) + line;
    else para += ' ' + line;

    const endsSentence = /[.!?:”"']$/.test(line);
    const nextLine = lines[i + 1]?.text || '';
    const nextStartsParagraph =
      lines[i].gapAfter > 16 ||
      (endsSentence && line.length < 58 && /^[A-Z“"0-9]/.test(nextLine));

    if (nextStartsParagraph) {
      paragraphs.push(para.trim());
      para = '';
    }
  }
  if (para.trim()) paragraphs.push(para.trim());
  return paragraphs;
}

async function getPageMeta(absPath) {
  const stat = fs.statSync(absPath);
  const hit = metaCache.get(absPath);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit;
  const { doc } = await getPdfDoc(absPath);
  const value = { mtimeMs: stat.mtimeMs, totalPages: doc.numPages || 1 };
  setBounded(metaCache, absPath, value, 100);
  return value;
}

/** Extract { text, paragraphs, isScanned, documentHasText, totalPages, page } for one PDF page. */
async function getPageText(absPath, requestedPage) {
  const meta = await getPageMeta(absPath);
  const page = Math.min(Math.max(1, Number(requestedPage) || 1), meta.totalPages);
  const key = `${absPath}:${meta.mtimeMs}:${page}`;

  const cached = pageCache.get(key);
  if (cached) return { ...cached, page, totalPages: meta.totalPages };

  const { doc } = await getPdfDoc(absPath);
  const pdfPage = await doc.getPage(page);
  const tc = await pdfPage.getTextContent();
  const paragraphs = buildParagraphsFromPdfItems(tc.items);
  const text = paragraphs.join('\n\n');
  const isScanned = text.trim().length < 10;

  let documentHasText = !isScanned;
  if (isScanned && page <= 3) {
    for (let probe = 1; probe <= Math.min(5, meta.totalPages); probe++) {
      if (probe === page) continue;
      const pObj = await doc.getPage(probe);
      const pTc = await pObj.getTextContent();
      const chars = pTc.items.map(i => i.str).join('').trim().length;
      if (chars > 20) {
        documentHasText = true;
        break;
      }
    }
  }

  const payload = { text, paragraphs, isScanned, documentHasText };
  setBounded(pageCache, key, payload, PAGE_CACHE_LIMIT);
  return { ...payload, page, totalPages: meta.totalPages };
}

/** Stable id for a vault PDF, used to name pre-generated cover images. */
function prebuiltKey(absPath) {
  const rel = path.relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
  return crypto.createHash('sha1').update(rel).digest('hex').slice(0, 20);
}

/** Pre-generated static image (see scripts/generate-covers.js) — served without touching pdf.js. */
function prebuiltPagePath(absPath, page, width) {
  return path.join(PREBUILT_DIR, `${prebuiltKey(absPath)}-p${page}-w${width}.jpg`);
}

function prebuiltPageBuffer(absPath, page, width) {
  try {
    const p = prebuiltPagePath(absPath, page, width);
    if (fs.existsSync(p)) return fs.readFileSync(p);
  } catch {
    /* fall through to a live render */
  }
  return null;
}

/** Render one PDF page to a JPEG buffer so the reader can show the real page layout instantly. */
async function renderPageJpeg(absPath, requestedPage, width = 820) {
  const w = Math.min(1400, Math.max(320, Number(width) || 820));

  // Covers (and any other pre-generated page) are plain static files — no PDF work at all.
  const prebuilt = prebuiltPageBuffer(absPath, Number(requestedPage) || 1, w);
  if (prebuilt) {
    const meta = metaCache.get(absPath);
    return { buffer: prebuilt, page: Number(requestedPage) || 1, totalPages: meta ? meta.totalPages : 0 };
  }

  const canvasPkg = loadCanvas();
  const pdfjs = await loadPdfjs();
  if (!canvasPkg || !pdfjs) {
    const err = new Error('Server-side page rendering is unavailable.');
    err.status = 501;
    throw err;
  }

  const meta = await getPageMeta(absPath);
  const page = Math.min(Math.max(1, Number(requestedPage) || 1), meta.totalPages);
  const key = `${absPath}:${meta.mtimeMs}:${page}:${w}`;

  const cached = imageCache.get(key);
  if (cached) return { buffer: cached, page, totalPages: meta.totalPages };

  const { doc } = await getPdfDoc(absPath);
  const pdfPage = await doc.getPage(page);
  const base = pdfPage.getViewport({ scale: 1 });
  const viewport = pdfPage.getViewport({ scale: w / base.width });

  const canvas = canvasPkg.createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await pdfPage.render({ canvasContext: ctx, viewport }).promise;
  const buffer = await canvas.encode('jpeg', 78);

  setBounded(imageCache, key, buffer, IMAGE_CACHE_LIMIT);
  return { buffer, page, totalPages: meta.totalPages };
}

module.exports = {
  PROJECT_ROOT,
  PREBUILT_DIR,
  resolvePdfPath,
  resolvePdfFile,
  prebuiltKey,
  prebuiltPagePath,
  getPageText,
  renderPageJpeg
};
