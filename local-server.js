// local-server.js — Run the old CMS website locally with all Vercel API routes working
const express = require('../server/node_modules/express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

// Mount all Vercel serverless handlers under /api/*
for (const name of [
  'album-cover',
  'album-photos',
  'book-cover',
  'book-download',
  'book-page',
  'book-reader',
  'book-search',
  'book-text',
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

app.use(express.static(__dirname));

app.listen(PORT, () => {
  console.log(`DFC Legacy CMS running locally at http://localhost:${PORT}`);
});
