// Renders one page of a DFC vault PDF ebook to a JPEG image.
const { resolvePdfFile, renderPageJpeg } = require('../pdfBook.js');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const absPath = await resolvePdfFile(req.query.pdf, req);
  if (!absPath) return res.status(400).json({ error: 'Unknown book file.' });

  try {
    const { buffer, page, totalPages } = await renderPageJpeg(
      absPath,
      Number(req.query.page) || 1,
      Number(req.query.w) || 820
    );
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    res.setHeader('X-Page-Number', String(page));
    if (totalPages > 0) res.setHeader('X-Total-Pages', String(totalPages));
    return res.status(200).send(buffer);
  } catch (e) {
    if (e && e.status === 501) return res.status(501).json({ unavailable: true, error: e.message });
    return res.status(500).json({ error: e.message || 'Could not render PDF page.' });
  }
};
