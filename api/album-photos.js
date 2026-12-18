// Vercel serverless function (file: api/album-photos.js).
// /api/album-photos?url=GOOGLE_PHOTOS_SHARE_LINK  ->  { title, date, photos: [picture addresses], count }
// The website shows these pictures itself, so visitors are not sent to Google Photos.
const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const uniq = a => [...new Set(a)];

function splitTitle(raw) {          // "CREATIVE NIGHT 2026 · Oct 16 – 17 📸"  ->  { name: "CREATIVE NIGHT 2026", date: "Oct 16 – 17, 2026" }
    raw = String(raw || '').trim();
    const parts = raw.split(/\s+[·•]\s+/), strip = s => s.replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();
    const name = strip(parts[0]); let date = '';
    const m = strip(parts.slice(1).join(' · ')).match(/^([A-Z][a-z]{2,8}\.?\s+\d{1,2}(?:\s*[–—-]\s*(?:[A-Z][a-z]{2,8}\.?\s+)?\d{1,2})?(?:,?\s*\d{4})?)/);
    if (m) {
        date = m[1];
        if (!/\d{4}/.test(date)) {
            const y = (name.match(/\b(20\d{2})\b/) || [])[1];
            if (y) date += ', ' + y;
            else { const mo = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(date.slice(0, 3).toLowerCase()) / 3, now = new Date(); date += ', ' + (mo > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear()) }
        }
    }
    return { name, date };
}
async function pool(items, n, fn) {  // run fn on items, n at a time, keep the order
    const out = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }));
    return out;
}

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const link = String(req.query.url || '');
    if (!/^https:\/\/(photos\.app\.goo\.gl|photos\.google\.com)\//.test(link)) return res.status(400).json({ error: 'Please use a Google Photos share link.' });
    const H = { 'User-Agent': 'Mozilla/5.0 (compatible; DFCBot/1.0)', 'Accept-Language': 'en' };
    const ogImage = h => { const m = h.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i) || h.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i); return m ? decode(m[1]) : '' };
    try {
        const page = await fetch(link, { redirect: 'follow', headers: H });
        if (/consent\.google\.com/.test(page.url)) return res.status(502).json({ error: 'Google asked for cookie consent and blocked the lookup. Try again later.' });
        const html = (await page.text()).replace(/\\u003d/g, '=').replace(/\\u0026/g, '&').replace(/\\\//g, '/');
        const t = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i) || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i);
        const info = splitTitle(decode(t ? t[1] : '').replace(/\s*-\s*Google Photos$/, ''));

        // 1) the picture addresses that are inside the album page itself
        let photos = uniq([...html.matchAll(/https:\/\/lh3\.googleusercontent\.com\/pw\/[\w-]+/g)].map(m => m[0]));

        // 2) if the page only gave a few addresses but lists more photos as links, open each photo page and read its picture
        const links = uniq([...html.matchAll(/\/share\/[\w-]+\/photo\/[\w-]+\?key=[\w-]+/g)].map(m => 'https://photos.google.com' + m[0])).slice(0, 30);
        if (links.length > photos.length) {
            const got = await pool(links, 6, async u => { try { const r = await fetch(u, { redirect: 'follow', headers: H }); const a = ogImage(await r.text()); return a ? a.replace(/=[wh]\d+.*$/, '') : null } catch (e) { return null } });
            const more = uniq(got.filter(Boolean));
            if (more.length > photos.length) photos = more;
        }
        if (!photos.length) return res.status(404).json({ error: 'No photos found. Check that the album is shared with "Anyone with the link".' });
        res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
        return res.status(200).json({ title: info.name, date: info.date, count: photos.length, photos: photos.slice(0, 300) });
    } catch (e) {
        return res.status(502).json({ error: 'Could not reach Google Photos.' });
    }
};
