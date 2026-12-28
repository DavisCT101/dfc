// local-server.js — Run the old CMS website locally with all Vercel API routes working
let express;
try {
  express = require('express');                 // npm install
} catch (e) {
  express = require('../server/node_modules/express'); // older layout
}
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// Mount all Vercel serverless handlers under /api/*
for (const name of [
  'album-cover',
  'album-photos',
  'book-cover',
  'book-search',
  'borrow-requests',
  'photo-download',
  'photo-proxy',
  'send-reminders',
  'song-lookup',
  'tts',
  'yt-search'
]) {
  const handler = require(path.join(__dirname, 'api', `${name}.js`));
  app.all(`/api/${name}`, (req, res) => handler(req, res));
}

const bookApi = require(path.join(__dirname, 'api', 'book.js'));
const bookHandlers = {
  'book-download': require(path.join(__dirname, 'lib', 'api', 'book-download.js')),
  'book-page': require(path.join(__dirname, 'lib', 'api', 'book-page.js')),
  'book-reader': require(path.join(__dirname, 'lib', 'api', 'book-reader.js')),
  'book-text': require(path.join(__dirname, 'lib', 'api', 'book-text.js'))
};
app.all('/api/book', (req, res) => bookApi(req, res));
for (const [name, handler] of Object.entries(bookHandlers)) {
  app.all(`/api/${name}`, (req, res) => handler(req, res));
}

app.use(express.static(__dirname));

app.listen(PORT, () => {
  console.log(`DFC Legacy CMS running locally at http://localhost:${PORT}`);
});
