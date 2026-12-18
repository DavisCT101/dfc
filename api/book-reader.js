// api/book-reader.js — Fetches & paginates global books for in-website reading & audio narration (no external redirect)
// The whole book text is downloaded and paginated ONCE, then served from an in-memory cache so that
// turning pages (and auto-advancing audio) is instant instead of re-fetching the book every time.
const ALLOWED_HOSTS = ['openlibrary.org', 'archive.org', 'gutendex.com', 'gutenberg.org', 'googleapis.com', 'books.google.com'];

const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE = 40;
const bookCache = new Map(); // bookId -> { ts, pages, sourceType, availableFormats, notice }
const inflight = new Map();  // bookId -> Promise

function isAllowedHost(host) {
  const h = String(host || '').toLowerCase();
  return ALLOWED_HOSTS.some(a => h === a || h.endsWith(`.${a}`));
}

function setBounded(map, key, val, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

async function safeFetch(rawUrl, timeoutMs = 15000) {
  let cur = String(rawUrl || '').trim();
  for (let hop = 0; hop <= 5; hop++) {
    const u = new URL(cur);
    if (!['http:', 'https:'].includes(u.protocol) || !isAllowedHost(u.hostname)) {
      throw new Error(`Host not allowed: ${u.hostname}`);
    }
    const r = await fetch(cur, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'DFC-Library/2.0 (Educational Campus Fellowship)' }
    });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) throw new Error('Redirect missing location');
      cur = new URL(loc, cur).toString();
      continue;
    }
    return r;
  }
  throw new Error('Too many redirects');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|blockquote|br|tr)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanGutenberg(raw) {
  let t = String(raw || '').replace(/\r\n/g, '\n');
  const s = t.match(/\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i);
  if (s) t = t.slice(s.index + s[0].length);
  const e = t.match(/\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i);
  if (e) t = t.slice(0, e.index);
  return t.trim();
}

function paginateText(rawText, charsPerPage = 1900) {
  const norm = String(rawText || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!norm) return [];
  let paras = norm.split(/\n{2,}/).map(p => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (paras.length === 1 && norm.length > charsPerPage * 1.5) {
    paras = norm.split('\n').map(p => p.trim()).filter(Boolean);
  }
  const pages = [];
  let cur = [], len = 0;
  for (const p of paras) {
    if (len + p.length > charsPerPage && cur.length) {
      pages.push(cur);
      cur = [p];
      len = p.length;
    } else {
      cur.push(p);
      len += p.length;
    }
  }
  if (cur.length) pages.push(cur);
  return pages;
}

/* Download + paginate a whole book exactly once per cache window. */
async function loadExternalBook(book) {
  const key = String(book.id);
  const cached = bookCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  const running = inflight.get(key);
  if (running) return running;

  const job = (async () => {
    let pages = [];
    let sourceType = 'summary_only';
    let notice = '';
    const availableFormats = [];
    const formats = book.formats || {};

    if (book.source === 'gutendex') {
      if (formats.epubUrl) availableFormats.push('epub');
      if (formats.txtUrl) availableFormats.push('txt');
      if (formats.htmlUrl) availableFormats.push('html');
      let raw = '';
      if (formats.txtUrl) {
        const r = await safeFetch(formats.txtUrl, 18000);
        if (r.ok) raw = cleanGutenberg(await r.text());
      }
      if (!raw && formats.htmlUrl) {
        const r = await safeFetch(formats.htmlUrl, 18000);
        if (r.ok) raw = cleanGutenberg(stripHtml(await r.text()));
      }
      if (raw) {
        pages = paginateText(raw);
        sourceType = 'full_text';
      }
    } else if ((book.source === 'archive' || book.source === 'openlibrary') && book.iaId) {
      const mRes = await safeFetch(`https://archive.org/metadata/${encodeURIComponent(book.iaId)}`, 12000);
      if (mRes.ok) {
        const meta = await mRes.json();
        const files = Array.isArray(meta.files) ? meta.files : [];
        const pdfFile = files.find(f => /\.pdf$/i.test(f.name) && !/_bw\.pdf$/i.test(f.name)) || files.find(f => /\.pdf$/i.test(f.name));
        const epubFile = files.find(f => /\.epub$/i.test(f.name));
        const txtFile = files.find(f => /_djvu\.txt$/i.test(f.name)) || files.find(f => /\.txt$/i.test(f.name) && !/meta/i.test(f.name));
        if (pdfFile && book.accessType === 'public') availableFormats.push('pdf');
        if (epubFile && book.accessType === 'public') availableFormats.push('epub');
        if (txtFile && book.accessType === 'public') availableFormats.push('txt');

        if (txtFile) {
          const txtUrl = `https://archive.org/download/${encodeURIComponent(book.iaId)}/${encodeURIComponent(txtFile.name)}`;
          const r = await safeFetch(txtUrl, 20000);
          if (r.ok) {
            const raw = await r.text();
            if (raw.trim().length > 120) {
              pages = paginateText(raw);
              sourceType = 'full_text';
            }
          }
        }
      }
    }

    if (!pages.length) {
      pages = [[book.description || `${book.title} by ${book.author || 'Unknown'}.`]];
      if (sourceType !== 'full_text') {
        notice = 'Full text is restricted or unavailable from this source. Showing book overview; pick a "Full Book + Audio" title to read and download the complete book.';
      }
    }
    if (sourceType === 'full_text' && !availableFormats.includes('txt')) availableFormats.push('txt');

    return { pages, sourceType, availableFormats, notice };
  })().finally(() => inflight.delete(key));

  inflight.set(key, job);

  let data;
  try {
    data = await job;
  } catch (e) {
    // Never cache failures, but keep the error flowing to the caller.
    throw e;
  }

  setBounded(bookCache, key, { ts: Date.now(), data }, MAX_CACHE);
  return data;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const { book, page = 1 } = req.body || {};
  if (!book || !book.id || !book.source) return res.status(400).json({ error: 'Book metadata required.' });

  try {
    const data = await loadExternalBook(book);

    const totalPages = data.pages.length || 1;
    const pg = Math.min(Math.max(1, Number(page) || 1), totalPages);
    const paragraphs = data.pages[pg - 1] || [];
    return res.status(200).json({
      bookId: book.id,
      title: book.title,
      author: book.author || (book.authors || []).join(', '),
      page: pg,
      totalPages,
      paragraphs,
      sourceType: data.sourceType,
      availableFormats: data.availableFormats,
      notice: data.notice
    });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
