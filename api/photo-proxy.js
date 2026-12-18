// api/photo-proxy.js — Same-origin proxy for Google Photos thumbnails so browser face detection works without CORS tainting
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const rawUrl = String(req.query.url || '').trim();
  const w = Math.min(900, Math.max(200, Number(req.query.w) || 560));

  let parsed;
  try { parsed = new URL(rawUrl); } catch { return res.status(400).json({ error: 'Invalid photo URL' }); }
  if (parsed.protocol !== 'https:' || !['lh3.googleusercontent.com', 'photos.googleusercontent.com'].includes(parsed.hostname)) {
    return res.status(403).json({ error: 'Host not allowed' });
  }

  try {
    const base = parsed.origin + parsed.pathname.replace(/=[a-zA-Z0-9_-]+$/, '');
    const pic = await fetch(`${base}=w${w}`, { signal: AbortSignal.timeout(15000) });
    if (!pic.ok) return res.status(502).json({ error: `HTTP ${pic.status}` });
    const buf = Buffer.from(await pic.arrayBuffer());
    res.setHeader('Content-Type', pic.headers.get('content-type') || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
