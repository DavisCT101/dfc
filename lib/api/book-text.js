// Extracts readable text for one page of a DFC vault PDF ebook (server-side).
const { resolvePdfFile, getPageText } = require('../pdfBook.js');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const absPath = await resolvePdfFile(req.query.pdf, req);
  if (!absPath) return res.status(400).json({ error: 'Unknown book file.' });

  try {
    const data = await getPageText(absPath, Number(req.query.page) || 1);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).json({
      ok: true,
      page: data.page,
      totalPages: data.totalPages,
      paragraphs: data.paragraphs,
      text: data.text,
      isScanned: data.isScanned,
      documentHasText: data.documentHasText
    });
  } catch (e) {
    if (e && e.status === 501) return res.status(501).json({ unavailable: true, error: e.message });
    return res.status(500).json({ error: e.message || 'Could not read PDF text.' });
  }
};
