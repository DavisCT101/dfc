// api/book-search.js — Vercel serverless function
// GET /api/book-search?q=the+art+of+thinking+clearly+by+rolf&source=all
// Searches Internet Archive (open PDF/EPUB/TXT), Open Library, Project Gutenberg (Gutendex), and Google Books.

function sanitizeArchiveQuery(raw) {
  const stop = new Set(['find', 'me', 'the', 'book', 'books', 'by', 'of', 'a', 'an', 'for']);
  const tokens = String(raw || '')
    .replace(/[^\w\s'-]/g, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t && !stop.has(t.toLowerCase()));
  return tokens.length ? tokens.join(' ') : String(raw || '').trim();
}

const SEARCH_TTL_MS = 10 * 60 * 1000;
const MAX_SEARCH_CACHE = 30;
const searchCache = new Map(); // `${q}|${source}` -> { ts, results }
const searchInflight = new Map();

function rememberSearch(key, results) {
  if (searchCache.has(key)) searchCache.delete(key);
  searchCache.set(key, { ts: Date.now(), results });
  if (searchCache.size > MAX_SEARCH_CACHE) {
    const oldest = searchCache.keys().next().value;
    searchCache.delete(oldest);
  }
}

async function fetchJson(url, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'DFC-Library/2.0 (Educational Campus Fellowship)' }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchArchive(q, limit = 10) {
  const cleanQ = sanitizeArchiveQuery(q);
  const lucene = `(${cleanQ}) AND mediatype:texts AND (format:"Text PDF" OR format:"EPUB" OR format:"DjVuTXT") AND NOT format:"LCP Encrypted PDF" AND NOT format:"ACS Encrypted PDF"`;
  const url =
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(lucene)}` +
    `&fl[]=identifier,title,creator,description,year,subject,format&rows=${limit}&output=json`;
  const j = await fetchJson(url, 11000);
  return (j.response?.docs || [])
    .filter(d => {
      const fmts = Array.isArray(d.format) ? d.format : [String(d.format || '')];
      return !fmts.some(f => /LCP Encrypted|ACS Encrypted/i.test(f));
    })
    .map(d => {
      const iaId = d.identifier;
      const authors = Array.isArray(d.creator) ? d.creator.slice(0, 3) : d.creator ? [String(d.creator)] : ['Internet Archive'];
      const rawDesc = Array.isArray(d.description) ? d.description[0] : d.description;
      return {
        id: `ia:${iaId}`,
        source: 'archive',
        sourceLabel: 'Internet Archive',
        title: String(d.title || iaId),
        author: authors.join(', '),
        authors,
        description: String(rawDesc || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || 'Full open book on Internet Archive.',
        cover: `https://archive.org/services/img/${encodeURIComponent(iaId)}`,
        iaId,
        accessType: 'public',
        hasFullText: true,
        canDownload: true,
        publishYear: d.year || '',
        subjects: Array.isArray(d.subject) ? d.subject.slice(0, 8) : d.subject ? [String(d.subject)] : [],
        license: 'Full Book + Audio · Download Locally',
        formats: {}
      };
    });
}

async function searchGutendex(q, limit = 10) {
  const j = await fetchJson(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`, 5000);
  return (j.results || []).slice(0, limit).map(b => {
    const fmt = b.formats || {};
    const htmlUrl = fmt['text/html'] || fmt['text/html; charset=utf-8'] || '';
    const epubUrl = fmt['application/epub+zip'] || '';
    const txtUrl = fmt['text/plain; charset=utf-8'] || fmt['text/plain; charset=us-ascii'] || fmt['text/plain'] || '';
    const authors = (b.authors || []).map(a => a.name).slice(0, 3);
    return {
      id: `gut:${b.id}`,
      source: 'gutendex',
      sourceLabel: 'Project Gutenberg',
      title: b.title || 'Untitled',
      author: authors.join(', ') || 'Unknown',
      authors: authors.length ? authors : ['Unknown'],
      description: (b.summaries && b.summaries[0]) || 'Public domain classic — read, listen, or download locally.',
      cover: fmt['image/jpeg'] || '',
      accessType: 'public',
      hasFullText: Boolean(txtUrl || htmlUrl),
      canDownload: Boolean(epubUrl || txtUrl || htmlUrl),
      license: 'Public Domain · Full Book + Audio',
      formats: { txtUrl, htmlUrl, epubUrl }
    };
  });
}

async function searchOpenLibrary(q, limit = 10) {
  const fields = 'key,title,author_name,first_publish_year,cover_i,subject,ebook_access,ia';
  const [pubRes, genRes] = await Promise.allSettled([
    fetchJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(`${q} ebook_access:public`)}&limit=${limit}&fields=${fields}`, 9000),
    fetchJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${Math.ceil(limit / 2)}&fields=${fields}`, 9000)
  ]);

  const seen = new Set();
  const out = [];
  for (const r of [pubRes, genRes]) {
    if (r.status !== 'fulfilled') continue;
    for (const d of r.value.docs || []) {
      const k = d.key || d.title;
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const iaId = Array.isArray(d.ia) ? d.ia[0] : null;
      const isPublic = d.ebook_access === 'public' && Boolean(iaId);
      const authors = Array.isArray(d.author_name) ? d.author_name.slice(0, 3) : ['Unknown'];
      out.push({
        id: `ol:${String(d.key || '').replace('/works/', '')}`,
        source: 'openlibrary',
        sourceLabel: isPublic ? 'Open Library (Public)' : 'Open Library',
        title: d.title || 'Untitled',
        author: authors.join(', '),
        authors,
        description: isPublic ? 'Full public-domain book — read, listen, or download locally.' : 'Summary and publication info from Open Library.',
        cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : '',
        workKey: d.key || '',
        iaId,
        accessType: isPublic ? 'public' : d.ebook_access || 'metadata',
        hasFullText: isPublic,
        canDownload: isPublic,
        publishYear: d.first_publish_year || '',
        subjects: Array.isArray(d.subject) ? d.subject.slice(0, 8) : [],
        license: isPublic ? 'Full Book + Audio' : 'Summary / Preview Only',
        formats: {}
      });
    }
  }
  return out;
}

async function searchGoogleBooks(q, limit = 8) {
  const key = process.env.GOOGLE_BOOKS_API_KEY || '';
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=${limit}&printType=books${key ? '&key=' + encodeURIComponent(key) : ''}`;
  const j = await fetchJson(url, 8000);
  return (j.items || []).map(item => {
    const v = item.volumeInfo || {};
    const access = item.accessInfo || {};
    const thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '';
    const pdfUrl = access.publicDomain && access.pdf?.isAvailable && access.pdf?.downloadLink ? access.pdf.downloadLink : '';
    const epubUrl = access.publicDomain && access.epub?.isAvailable && access.epub?.downloadLink ? access.epub.downloadLink : '';
    const isPublic = Boolean(access.publicDomain && (pdfUrl || epubUrl));
    const authors = Array.isArray(v.authors) ? v.authors.slice(0, 3) : ['Unknown'];
    return {
      id: `gb:${item.id}`,
      source: 'googlebooks',
      sourceLabel: 'Google Books',
      title: v.title || 'Untitled',
      author: authors.join(', '),
      authors,
      description: v.description || 'Summary and publication details from Google Books.',
      textSnippet: item.searchInfo?.textSnippet || '',
      cover: thumb ? thumb.replace(/^http:/, 'https:') : '',
      accessType: isPublic ? 'public' : 'preview',
      hasFullText: isPublic,
      canDownload: isPublic,
      publishYear: String(v.publishedDate || '').slice(0, 4),
      pageCount: v.pageCount || 0,
      subjects: Array.isArray(v.subjects) ? v.subjects.slice(0, 8) : [],
      license: isPublic ? 'Full Public Domain Book' : 'Summary / Excerpt Only',
      formats: { pdfUrl, epubUrl }
    };
  });
}

async function runSearch(q, source) {
  const tasks = [];
  if (source === 'all' || source === 'archive') tasks.push(searchArchive(q, source === 'all' ? 10 : 18).catch(() => []));
  if (source === 'all' || source === 'openlibrary') tasks.push(searchOpenLibrary(q, source === 'all' ? 8 : 14).catch(() => []));
  if (source === 'all' || source === 'gutendex') tasks.push(searchGutendex(q, source === 'all' ? 8 : 14).catch(() => []));
  if (source === 'all' || source === 'googlebooks') tasks.push(searchGoogleBooks(q, source === 'all' ? 8 : 14).catch(() => []));

  const parts = await Promise.all(tasks);
  const merged = [];
  const seenIa = new Set();

  for (const list of parts) {
    for (const item of list) {
      if (item.iaId) {
        if (seenIa.has(item.iaId)) continue;
        seenIa.add(item.iaId);
      }
      merged.push(item);
    }
  }

  const qTokens = sanitizeArchiveQuery(q).toLowerCase().split(/\s+/).filter(w => w.length > 2);
  const score = item => {
    const hay = `${item.title} ${item.author}`.toLowerCase();
    let s = item.hasFullText ? 50 : 0;
    if (item.cover) s += 8;
    for (const tok of qTokens) if (hay.includes(tok)) s += 15;
    return s;
  };
  merged.sort((a, b) => score(b) - score(a));
  return merged;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = String(req.query.q || '').trim();
  const source = String(req.query.source || 'all').trim();
  if (!q) return res.status(400).json({ error: 'Query required' });

  const key = `${q.toLowerCase()}|${source}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < SEARCH_TTL_MS) {
    return res.status(200).json({ query: q, count: cached.results.length, results: cached.results, cached: true });
  }

  let job = searchInflight.get(key);
  if (!job) {
    job = runSearch(q, source).then(results => {
      rememberSearch(key, results);
      return results;
    }).finally(() => searchInflight.delete(key));
    searchInflight.set(key, job);
  }

  try {
    const results = await job;
    return res.status(200).json({ query: q, count: results.length, results });
  } catch (e) {
    return res.status(502).json({ error: e.message || 'Book search failed.' });
  }
};
