// api/book-cover.js — Fetches a real book cover JPEG by title & author from Open Library / Google Books
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const title = String(req.query.t || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const author = String(req.query.a || '').replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  if (!title) return res.status(400).json({ error: 'Title required' });

  const queries = [`${title} ${author}`.trim(), title];
  for (const q of queries) {
    try {
      const r = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=6&fields=cover_i`, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'DFC-Library/2.0' }
      });
      if (r.ok) {
        const j = await r.json();
        const hit = (j.docs || []).find(d => d.cover_i);
        if (hit?.cover_i) {
          const pic = await fetch(`https://covers.openlibrary.org/b/id/${hit.cover_i}-L.jpg`, { signal: AbortSignal.timeout(8000) });
          if (pic.ok) {
            const buf = Buffer.from(await pic.arrayBuffer());
            if (buf.length > 1500) {
              res.setHeader('Content-Type', pic.headers.get('content-type') || 'image/jpeg');
              res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
              return res.status(200).send(buf);
            }
          }
        }
      }
    } catch { /* try fallback */ }
  }

  try {
    const gb = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`${title} ${author}`.trim())}&maxResults=5&printType=books`, {
      signal: AbortSignal.timeout(8000)
    });
    if (gb.ok) {
      const gj = await gb.json();
      for (const it of gj.items || []) {
        const thumb = it.volumeInfo?.imageLinks?.thumbnail || it.volumeInfo?.imageLinks?.smallThumbnail;
        if (!thumb) continue;
        const hd = thumb.replace(/^http:/, 'https:').replace(/&edge=curl/i, '').replace(/zoom=1/, 'zoom=2');
        const pic = await fetch(hd, { signal: AbortSignal.timeout(8000) });
        if (pic.ok) {
          const buf = Buffer.from(await pic.arrayBuffer());
          if (buf.length > 1500) {
            res.setHeader('Content-Type', pic.headers.get('content-type') || 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
            return res.status(200).send(buf);
          }
        }
      }
    }
  } catch { /* ignore */ }

  return res.status(404).json({ error: 'Cover not found' });
};
