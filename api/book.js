// Consolidated book API entry point. The implementations live outside /api so Vercel
// deploys them as bundled code rather than separate Serverless Functions.
const handlers = {
  'book-download': require('../lib/api/book-download'),
  'book-page': require('../lib/api/book-page'),
  'book-reader': require('../lib/api/book-reader'),
  'book-text': require('../lib/api/book-text')
};

module.exports = async (req, res) => {
  const action = String((req.query && req.query.action) || '');
  const handler = handlers[action];
  if (!handler) return res.status(404).json({ error: 'Unknown book API action.' });
  return handler(req, res);
};
