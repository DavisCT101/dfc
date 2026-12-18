// api/book-download.js — Streams global book files locally through the website (zero redirects)
const ALLOWED_HOSTS = ['openlibrary.org', 'archive.org', 'gutendex.com', 'gutenberg.org', 'googleapis.com', 'books.google.com'];

function isAllowedHost(host) {
  const h = String(host || '').toLowerCase();
  return ALLOWED_HOSTS.some(a => h === a || h.endsWith(`.${a}`));
}

function sanitizeName(name) {
  return String(name || 'book').replace(/[<>:"/\\|?*\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 110) || 'book';
}
// Header values must be latin1-only: keep an ASCII fallback name and send the real one as filename*.
function asciiName(name) {
  return (
    String(name || '')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 90) || 'book'
  );
}
const rfc5987 = s =>
  encodeURIComponent(s).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

async function safeFetch(rawUrl, timeoutMs = 25000) {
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

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const { book, format = 'auto' } = req.body || {};
  if (!book || !book.id || !book.source) return res.status(400).json({ error: 'Book metadata required.' });

  try {
    const baseName = sanitizeName(book.title);
    const formats = book.formats || {};
    let targetUrl = '';
    let ext = 'pdf';
    let contentType = 'application/octet-stream';

    if (book.source === 'gutendex') {
      const order = format === 'txt' ? ['txt', 'epub', 'html'] : format === 'html' ? ['html', 'txt', 'epub'] : ['epub', 'txt', 'html'];
      for (const fmt of order) {
        if (fmt === 'epub' && formats.epubUrl) { targetUrl = formats.epubUrl; ext = 'epub'; contentType = 'application/epub+zip'; break; }
        if (fmt === 'txt' && formats.txtUrl) { targetUrl = formats.txtUrl; ext = 'txt'; contentType = 'text/plain; charset=utf-8'; break; }
        if (fmt === 'html' && formats.htmlUrl) { targetUrl = formats.htmlUrl; ext = 'html'; contentType = 'text/html; charset=utf-8'; break; }
      }
    } else if ((book.source === 'archive' || book.source === 'openlibrary') && book.iaId) {
      const mRes = await safeFetch(`https://archive.org/metadata/${encodeURIComponent(book.iaId)}`, 12000);
      if (mRes.ok) {
        const meta = await mRes.json();
        const files = Array.isArray(meta.files) ? meta.files : [];
        const pdfFile = files.find(f => /\.pdf$/i.test(f.name) && !/_bw\.pdf$/i.test(f.name)) || files.find(f => /\.pdf$/i.test(f.name));
        const epubFile = files.find(f => /\.epub$/i.test(f.name));
        const txtFile = files.find(f => /_djvu\.txt$/i.test(f.name)) || files.find(f => /\.txt$/i.test(f.name) && !/meta/i.test(f.name));
        const order = format === 'epub' ? ['epub', 'pdf', 'txt'] : format === 'txt' ? ['txt', 'epub', 'pdf'] : ['pdf', 'epub', 'txt'];
        for (const fmt of order) {
          if (fmt === 'pdf' && pdfFile) { targetUrl = `https://archive.org/download/${encodeURIComponent(book.iaId)}/${encodeURIComponent(pdfFile.name)}`; ext = 'pdf'; contentType = 'application/pdf'; break; }
          if (fmt === 'epub' && epubFile) { targetUrl = `https://archive.org/download/${encodeURIComponent(book.iaId)}/${encodeURIComponent(epubFile.name)}`; ext = 'epub'; contentType = 'application/epub+zip'; break; }
          if (fmt === 'txt' && txtFile) { targetUrl = `https://archive.org/download/${encodeURIComponent(book.iaId)}/${encodeURIComponent(txtFile.name)}`; ext = 'txt'; contentType = 'text/plain; charset=utf-8'; break; }
        }
      }
    } else if (book.source === 'googlebooks') {
      if (format === 'epub' && formats.epubUrl) { targetUrl = formats.epubUrl; ext = 'epub'; contentType = 'application/epub+zip'; }
      else if (formats.pdfUrl) { targetUrl = formats.pdfUrl; ext = 'pdf'; contentType = 'application/pdf'; }
    }

    if (!targetUrl) return res.status(404).json({ error: 'No direct downloadable file available for this edition.' });

    const upstream = await safeFetch(targetUrl, 30000);
    if (!upstream.ok) return res.status(403).json({ error: 'This edition is lending-restricted by the publisher.' });
    const buf = Buffer.from(await upstream.arrayBuffer());
    const filename = `${asciiName(baseName)}.${ext}`;
    const unicodeFilename = `${baseName}.${ext}`;

    res.setHeader('Content-Type', upstream.headers.get('content-type') || contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${rfc5987(unicodeFilename)}`
    );
    res.setHeader('X-Download-Filename', filename);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Download-Filename');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
