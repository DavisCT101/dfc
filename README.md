# DFC — Dancers for Christ Website

A static site with a small serverless API layer: a public ministry site (updates, songs, albums, photos, contact), an in-browser **Library** (ebooks, global book search, borrow requests) with a full **reader**, and an **Admin panel** that publishes content to GitHub so Vercel redeploys automatically.

- **Live site:** https://dfcdancers.vercel.app
- **Repository:** https://github.com/davisct101/dfc (branch `main`)

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Publishing content](#publishing-content)
- [The Library & reader](#the-library--reader)
- [API reference](#api-reference)
- [Scripts](#scripts)
- [Deployment](#deployment)
- [Notes & limitations](#notes--limitations)

---

## Features

### Public site (`index.html`)
Hero slideshow, ministry updates carousel, **Songs of the week** (play, lyrics, waveform now-playing bar), albums collage, photo galleries, contact/join section, dark/light theme toggle, mobile burger nav.

### Library (`library/library.html`)
Tabs: **DFC Ebooks**, **Discover Global Books**, **Marketplace**, **Borrow Physical**, **My Shelf**.

- **DFC Ebooks** — every PDF in `assets/books/` shown as a card with the real PDF embedded (lazy `<iframe>`), tags, bookmark, and Read / Audio buttons.
- **Discover Global Books** — searches Internet Archive, Open Library, Gutenberg and Google Books through `/api/book-search`, with no external redirects (results open inside the site reader).
- **Borrow Physical** — members send borrow requests that land in the admin.
- Sign-in at `library/login.html` (accounts and Face Finder profiles are stored in the browser's `localStorage`).

### Reader
Three modes in one modal:

| Mode | What you get |
| --- | --- |
| **Read** | Full-page text, sans-serif baseline (Outfit / system-ui, 16px, line-height 1.55), dark / sepia / light themes, `A-` / `A+` sizing, click a paragraph to start narration there. |
| **Audio** | Same full-screen text with the spoken passage highlighted; a music-app transport bar is pinned to the bottom — **⏮ Prev Passage · ▶ Play/Pause · Next Passage ⏭**, status pill on the left, **⚙** on the right for Speed / Narrator Voice / Auto-continue. |
| **PDF View** | Server-rendered page image → client `pdf.js` canvas → the real PDF file as fallback. This is the default for DFC vault books. |

Page turning, jump-to-page, bookmarks, reading progress (saved per user), and download buttons are shared across modes.

### Admin (`admin/admin.html`)
Dashboard, Updates, Hero photos, Songs, Albums, Photos, **Library** (ebooks / marketplace / borrow / loans), and settings. The Library section lists every ebook with edit, delete, and **Publish**.

---

## Tech stack

- **Front end:** plain HTML / CSS / JavaScript — no build step, no framework.
- **Serverless API:** Vercel functions in `api/` and `lib/api/` (Node).
- **Local dev server:** Express (`local-server.js`) that mounts the same handlers and serves the static files.
- **PDF handling:** `pdfjs-dist` (text + page rendering), `@napi-rs/canvas` for server-side page images.
- **Text-to-speech:** `msedge-tts` (HD neural voices) behind `/api/tts`.
- **Storage:** `data.json` in the repo is the database; the admin commits it through the GitHub API.

---

## Getting started

```bash
npm install
npm start          # http://localhost:3000
```

`npm run dev` restarts on file changes (`node --watch`).

Then open:

| URL | Page |
| --- | --- |
| http://localhost:3000/ | Public site |
| http://localhost:3000/library/library.html | Library + reader |
| http://localhost:3000/admin/admin.html | Admin panel |

The local server exposes the same `/api/*` routes as production, so search, TTS, book text/pages and downloads all work offline from the internet (except external book search, which queries third-party APIs).

---

## Project structure

```
dfc/
├── index.html              # public site
├── style.css               # site styles ([hidden] helpers, layout)
├── songs-section.css       # songs block styles (kept separate, merged by sync-css.js)
├── script.js               # public site logic
├── songs.js                # songs of the week player + lyrics
├── Albums.js / Albums.css  # album collage & galleries
├── data.js                 # shared data layer: DFC.load/get/set, GitHub publishing, API base
├── data.json               # published content (updates, hero, songs, library)
├── local-server.js         # Express dev server with all /api routes
├── vercel.json             # cron + /api/book* rewrites
│
├── admin/                  # admin panel (admin.html / admin.js / admin.css)
├── library/                # library page, reader, auth (library.* , auth.js, login.html)
├── api/                    # serverless endpoints (tts, book-search, covers, …)
├── lib/
│   ├── pdfBook.js          # PDF resolution, page rendering, text extraction
│   └── api/                # book-page / book-text / book-reader / book-download
├── scripts/                # add-ebooks.cjs, generate-covers.js
├── sync-css.js             # rebuilds the songs rules inside style.css
└── assets/
    ├── books/              # ebook PDFs (+ book-covers/)
    ├── covers/  images/  updates/  uploads/
```

---

## Configuration

All of this lives in `data.js`:

| Setting | Line | Meaning |
| --- | --- | --- |
| `GH` | `owner`, `repo`, `branch`, `path` | Which repo/branch `data.json` is published to (defaults to `davisct101/dfc`, `main`). |
| `API_BASE` | `var API_BASE = ''` | Leave `''` on the live site (same origin). Set it to your address if you open the admin in Live Preview without running the local server. |
| `LIVE_API` | `'https://dfcdancers.vercel.app'` | Used automatically when the page runs on `localhost` / `file://` and no local API answers, so search, TTS and the reader still work. |
| `SYNC` | `['u','a','hero','songs','library']` | The keys that are written into `data.json` by **Publish**. Everything else (members, messages) stays in the browser. |

**Admin sign-in** — default username `admin`, password `dfc2026`. Change it in Admin → Profile; it is stored in `localStorage` (`dfc_admin` session flag in `sessionStorage`).

**GitHub token** — Admin → GitHub publishing → paste a fine-grained token with *Contents: Read and write* for this repo. It is kept only in the browser (`dfc_gh_token`) and is never committed to the site files.

---

## Publishing content

1. Sign in to the admin and edit content (updates, hero, songs, library…).
2. Press **Publish**. The admin reads `data.json` from GitHub, applies your draft, base64-encodes it and commits it back with the token.
3. Vercel notices the commit and redeploys the site automatically.

Without a token, the admin works against the deployed `data.json` (read-only publish) so you can still browse and test.

---

## The Library & reader

- **Ebooks** are the PDFs in `assets/books/`. Add new ones with `node scripts/add-ebooks.cjs` (see [Scripts](#scripts)), or add/edit/remove them in Admin → Library.
- `data.json → library.ebooks` must have exactly one entry per PDF (`pdf: "assets/books/<file>.pdf"`); the reader loads the file directly from static hosting.
- **Audio mode** uses `/api/tts` to synthesize each passage with an Edge neural voice; passages are cached per voice/rate/text. At the end of a page it continues to the next one when *Auto-continue* is on.
- Reading progress, bookmarks and shelf items are stored per signed-in user in `localStorage`.

---

## API reference

| Endpoint | Purpose |
| --- | --- |
| `GET /api/tts` | List neural voices. |
| `POST /api/tts` | Synthesize a passage → audio blob (`{ text, voice, rate }`). |
| `GET /api/book-search` | Global book search (`q`, `source=all\|archive\|openlibrary\|gutendex\|googlebooks`). |
| `GET /api/book?action=book-text` | Text of one page (`pdf`, `page`) → `{ paragraphs, totalPages, … }`. |
| `GET /api/book?action=book-page` | Rendered JPEG of a page (`pdf`, `page`, `w`). |
| `GET /api/book?action=book-reader` | Reader bootstrap for a book. |
| `POST /api/book?action=book-download` | Download a book in another format (`{ book, format }`). |
| `GET /api/book-cover` | Cover image for a title/author. |
| `GET /api/album-cover`, `/api/album-photos`, `/api/photo-proxy`, `/api/photo-download` | Album/photo helpers. |
| `GET /api/song-lookup`, `/api/yt-search` | Song metadata / video search. |
| `GET/POST /api/borrow-requests` | Borrow requests from the library. |
| `GET /api/send-reminders` | Cron job (daily 09:00 UTC via `vercel.json`). |

`vercel.json` rewrites `/api/book-page`, `/api/book-text`, `/api/book-reader` and `/api/book-download` onto `/api/book?action=…`.

---

## Scripts

```bash
npm start                       # local server on :3000
npm run dev                     # same, auto-restart on change

node scripts/add-ebooks.cjs                 # list PDFs in assets/books not yet in data.json
node scripts/add-ebooks.cjs "Some Book.pdf" # add those PDFs to library.ebooks

node scripts/generate-covers.js             # one-off: render page 1 of each PDF into assets/books/book-covers/
node sync-css.js                            # rebuild the songs rules inside style.css
```

`add-ebooks.cjs` also strips characters the site rejects from file names (`,`, `!`, `'`, …) and tells you when a file needs renaming.

---

## Deployment

Push to `main` on GitHub → Vercel builds and deploys. There is no build step; serverless functions are picked up from `api/` and `lib/api/`, and `vercel.json` supplies the cron and rewrites.

---

## Notes & limitations

- **Auth is client-side.** Accounts, profiles and the admin password live in `localStorage` — fine for a community site, not a security boundary. Do not put secrets in `data.js` / `data.json`.
- **The GitHub token is browser-side only.** Use a fine-grained token scoped to this repo, and rotate it if a machine is shared.
- **`data.json` is the source of truth** for published content; deleting it or changing `SYNC` changes what visitors see after the next publish.
- **Serverless functions cannot read `assets/books/*.pdf` directly.** `lib/pdfBook.js` falls back to downloading its own static file when needed, so book text/pages still work on Vercel.
