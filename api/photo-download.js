// api/photo-download.js — Streams full-resolution Google Photos image as a direct local attachment download
// NOTE: HTTP header values may only contain latin1 characters. Album titles often carry emoji (📸),
// which made res.setHeader('Content-Disposition') throw and broke every download. We therefore send an
// ASCII-only fallback name plus an RFC 5987 `filename*` with the real UTF-8 name.
const asciiName = (raw, fallback) => {
  const cleaned = String(raw || '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
};
const rfc5987 = s =>
  encodeURIComponent(s).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const rawUrl = String(req.query.url || '').trim();
  const rawName = String(req.query.name || 'dfc-album-photo')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .trim()
    .slice(0, 100);
  const safeName = asciiName(rawName, 'dfc-album-photo');
  const filename = `${safeName}.jpg`;

  let parsed;
  try { parsed = new URL(rawUrl); } catch { return res.status(400).json({ error: 'Invalid photo URL' }); }
  if (parsed.protocol !== 'https:' || !['lh3.googleusercontent.com', 'photos.googleusercontent.com'].includes(parsed.hostname)) {
    return res.status(403).json({ error: 'Host not allowed' });
  }

  try {
    const base = parsed.origin + parsed.pathname.replace(/=[a-zA-Z0-9_-]+$/, '');
    const pic = await fetch(`${base}=s0`, { signal: AbortSignal.timeout(20000) });
    if (!pic.ok) return res.status(502).json({ error: `HTTP ${pic.status}` });
    const buf = Buffer.from(await pic.arrayBuffer());
    const unicodeName = `${rawName || 'dfc-album-photo'}.jpg`;
    res.setHeader('Content-Type', pic.headers.get('content-type') || 'image/jpeg');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${rfc5987(unicodeName)}`
    );
    res.setHeader('X-Download-Filename', filename);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Download-Filename');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
