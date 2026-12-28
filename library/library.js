/* library.js — DFC Static CMS Library
 * Zero-redirect reader + HD Neural Audio, server-side page rendering, local downloads.
 *
 * Reading flow: the reader asks the server for a rendered image of the page first (instant visual),
 * then the synchronised text arrives and replaces it — page turns stay fast because page text and
 * page images are cached on the server and prefetched on the client.
 */
DFC.ready.then(() => {
  const $ = s => document.querySelector(s), esc = DFC.esc;
  const getBase = () => (typeof API_BASE !== 'undefined' ? API_BASE : '');
  const LIB = DFC.get('library', { ebooks: [], market: [], borrow: [], loans: [] });
  const E = LIB.ebooks || [], M = LIB.market || [], B = LIB.borrow || [];

  /* ---------- auth state ---------- */
  const user = Auth.current();
  const uid = user ? user.id : 'guest';
  const authNavBtn = $('#authNavBtn');
  if (authNavBtn) {
    if (user) {
      authNavBtn.textContent = user.name ? `Hi, ${user.name.split(' ')[0]}` : 'Signed in';
      authNavBtn.href = '#';
      authNavBtn.onclick = e => {
        e.preventDefault();
        if (confirm('Sign out of DFC Library?')) { Auth.logout(); location.reload(); }
      };
    }
  }
  const needLogin = () => { if (!user) { location.href = 'login.html?next=library.html'; return true } return false };

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function toast(msg, sticky) {
    const el = $('#libToast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    // sticky toasts stay until the follow-up message replaces them ("Preparing…" -> "Saved …")
    if (!sticky) toast.t = setTimeout(() => { el.hidden = true }, 3200);
  }

  /* ==================== local storage: progress + bookmarks ==================== */
  const KEY_READ = `dfc_read_${uid}`;
  const KEY_BM = `dfc_bm_${uid}`;
  const KEY_BMX = `dfc_bmx_${uid}`;

  const readJson = (k, fb) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || fb } catch { return fb } };

  function loadProgress() {
    const map = readJson(KEY_READ, {});
    // migrate the old per-book keys (dfc_prog_<bookId>_<uid> -> page only)
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('dfc_prog_')) continue;
      const rest = k.slice(9);
      const us = rest.lastIndexOf('_');
      const id = us > 0 ? rest.slice(0, us) : rest;
      const page = +(localStorage.getItem(k) || 0);
      if (id && page > 0 && !map[id]) map[id] = { page, totalPages: 0, pct: 0 };
    }
    return map;
  }
  const progressMap = loadProgress();

  let bookmarksLocal = readJson(KEY_BM, []);
  let bookmarksExt = readJson(KEY_BMX, []);
  const saveBm = () => {
    localStorage.setItem(KEY_BM, JSON.stringify(bookmarksLocal));
    localStorage.setItem(KEY_BMX, JSON.stringify(bookmarksExt));
  };
  const isBookmarked = id => bookmarksLocal.includes(id) || bookmarksExt.some(b => b.id === id);
  const progressOf = id => progressMap[id] || null;

  function toggleBookmark(id, externalBook) {
    if (externalBook) {
      const i = bookmarksExt.findIndex(b => b.id === id);
      if (i >= 0) { bookmarksExt.splice(i, 1); toast('Removed from My Shelf.'); }
      else { bookmarksExt.push(externalBook); toast('Saved to My Shelf.'); }
    } else {
      const i = bookmarksLocal.indexOf(id);
      if (i >= 0) { bookmarksLocal.splice(i, 1); toast('Removed from My Shelf.'); }
      else { bookmarksLocal.push(id); toast('Saved to My Shelf.'); }
    }
    saveBm();
    renderAll();
    if (extResults.length) renderWebBooks();
  }

  /* ==================== covers ==================== */
  function onlineCoverUrl(book) {
    return `${getBase()}/api/book-cover?t=${encodeURIComponent(book.t)}&a=${encodeURIComponent(book.a || '')}`;
  }

  /* Ebook covers are pictures, not PDF iframes (phones can't draw a PDF inside a page).
     Order: admin's cover image -> server render of page 1 -> pdf.js render -> title card. */
  const thumbs = new Map();   // pdf path -> picture URL, so re-renders are instant
  let thumbQueue = Promise.resolve();

  function coverHtml(src, title, pdf) {
    return `<span class="cover-fallback">${esc(title)}</span>
          <img class="cover-img"${src ? ` src="${esc(src)}"` : ''}${pdf ? ` data-pdf="${esc(pdf)}"` : ''} alt="" loading="lazy">`;
  }

  function ebookCover(b) {
    if (b.cover) return coverHtml(DFC.url(b.cover), b.t, b.pdf);
    if (thumbs.has(b.pdf)) return coverHtml(thumbs.get(b.pdf), b.t);
    return coverHtml('', b.t, b.pdf);
  }

  async function drawFirstPage(path) {
    const lib = await ensurePdfJs();
    // download only what page 1 needs, not the whole book
    const task = lib.getDocument({ url: DFC.url(path), disableAutoFetch: true, disableStream: true });
    try {
      const page = await (await task.promise).getPage(1);
      const vp = page.getViewport({ scale: 420 / page.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      return c.toDataURL('image/jpeg', 0.82);
    } finally {
      task.destroy();
    }
  }

  function renderThumb(img) {
    const path = img.dataset.pdf;
    delete img.dataset.pdf;
    thumbQueue = thumbQueue.then(async () => {   // one at a time: kinder to phone memory
      try {
        if (!thumbs.has(path)) thumbs.set(path, await drawFirstPage(path));
        img.hidden = false;
        img.src = thumbs.get(path);
      } catch {
        img.hidden = true;                       // the title card underneath stays
      }
    });
  }

  function loadThumb(img) {
    const path = img.dataset.pdf;
    if (!path) return;
    if (thumbs.has(path)) { delete img.dataset.pdf; img.src = thumbs.get(path); return; }
    img.onerror = () => { img.onerror = () => { img.hidden = true; }; img.dataset.pdf = path; renderThumb(img); };
    img.src = `${getBase()}/api/book?action=book-page&pdf=${encodeURIComponent(path)}&page=1&w=420`;
  }

  const thumbWatcher = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    thumbWatcher.unobserve(e.target);
    loadThumb(e.target);
  }), { rootMargin: '300px' });

  function watchCovers() {
    document.querySelectorAll('.cover-img').forEach(img => {
      if (img.dataset.pdf && !img.getAttribute('src')) thumbWatcher.observe(img);
      else if (!img.dataset.pdf) img.onerror = () => { img.hidden = true; };
      else img.onerror = () => { img.onerror = () => { img.hidden = true; }; renderThumb(img); }; // broken admin cover
    });
  }

  /* ==================== search, tag filter & tabs ==================== */
  let q = '', activeTag = 'all';
  let extResults = [];
  const extRegistry = new Map();
  let extSeq = 0;
  const tokenFor = b => {
    if (!b) return '';
    if (!b.__tok) { extSeq += 1; b.__tok = 'x' + extSeq; extRegistry.set(b.__tok, b); }
    return b.__tok;
  };

  $('#libSearch').oninput = e => { q = e.target.value.toLowerCase(); renderAll(); };
  const hit = o => !q || `${o.t} ${o.a} ${(o.tags || []).join(' ')}`.toLowerCase().includes(q);
  const tagHit = b => activeTag === 'all' || (b.tags || []).some(t => String(t).toLowerCase() === activeTag);

  $('#libTabs').onclick = e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    $('#libTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    const map = { ebooks: 'libEbooks', discover: 'libDiscover', market: 'libMarket', borrow: 'libBorrow', shelf: 'libShelf' };
    Object.entries(map).forEach(([k, id]) => { const el = document.getElementById(id); if (el) el.hidden = k !== b.dataset.t });
    if (b.dataset.t === 'discover' && !extResults.length) runWebSearch();
    if (b.dataset.t === 'shelf') renderShelf();
  };

  /* ==================== card templates ==================== */
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON_AUDIO = svg('<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><path d="M4 14h3v6H6a2 2 0 0 1-2-2zM20 14h-3v6h1a2 2 0 0 0 2-2z"/>');
  const ICON_DL = svg('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>');

  const stroke = d => svg(d);
  const ICON = {
    back: stroke('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
    theme: stroke('<circle cx="12" cy="12" r="8"/><path d="M12 4v16M12 8h6M12 12h8M12 16h6"/>'),
    download: stroke('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
    play: stroke('<path class="solid" d="M8 5l11 7-11 7z"/>'),
    pause: stroke('<path d="M9 5v14M15 5v14"/>'),
    stop: stroke('<rect class="solid" x="7" y="7" width="10" height="10" rx="2"/>'),
    prev: stroke('<path d="M6 5v14M18 6l-8 6 8 6z"/>'),
    next: stroke('<path d="M18 5v14M6 6l8 6-8 6z"/>'),
    voice: stroke('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'),
    left: stroke('<path d="M15 6l-6 6 6 6"/>'),
    right: stroke('<path d="M9 6l6 6-6 6"/>')
  };

  function progBarHtml(id) {
    const p = progressOf(id);
    if (!p || !p.pct) return '';
    return `
      <div class="prog" title="Reading progress">
        <div class="prog-track"><i class="prog-fill" style="width:${p.pct}%"></i></div>
        <span>${p.pct}%</span>
      </div>`;
  }

  function ebookCard(b) {
    const saved = isBookmarked(b.id);
    const p = progressOf(b.id);
    const label = p && p.pct ? 'Continue' : 'Read';
    return `
      <article class="book-card">
        <div class="book-cover pdf-cover" data-read="${esc(b.id)}" data-mode="pdf" title="Open the full PDF">
          ${b.pdf ? ebookCover(b) : `<span class="pdf-missing">No PDF file</span>`}
          <span class="tag ${b.price ? 'price' : 'free'}">${b.price ? `KSh ${b.price}` : 'Free'}</span>
          <button class="bm-btn ${saved ? 'on' : ''}" data-bm="${esc(b.id)}" title="${saved ? 'Remove from My Shelf' : 'Save to My Shelf'}" aria-pressed="${saved}">${saved ? '★' : '☆'}</button>
        </div>
        <div class="book-body">
          <h3 title="${esc(b.t)}">${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a || 'Unknown')}</p>
          <p class="desc">${esc(b.desc || '')}</p>
          ${(b.tags || []).length ? `<p class="topics">${b.tags.map(esc).join(' · ')}</p>` : ''}
          ${progBarHtml(b.id)}
          <div class="book-actions">
            <button class="btn sm" data-read="${esc(b.id)}" data-mode="pdf">${label}</button>
            <button class="btn sm ghost" data-read="${esc(b.id)}" data-mode="audio" title="Listen" aria-label="Listen">${ICON_AUDIO}</button>
            <button class="btn sm ghost" data-dl="${esc(b.id)}" title="Download PDF" aria-label="Download PDF">${ICON_DL}</button>
          </div>
        </div>
      </article>`;
  }

  function extCard(b) {
    const tok = tokenFor(b);
    const saved = isBookmarked(b.id);
    return `
      <article class="book-card">
        <div class="book-cover" data-info="${esc(tok)}" title="Book details">
          ${coverHtml(b.cover || '', b.title)}
          <span class="tag ${b.hasFullText ? 'free' : ''}">${esc(b.hasFullText ? 'Full Book + Audio' : b.sourceLabel)}</span>
          <button class="bm-btn ${saved ? 'on' : ''}" data-bm-ext="${esc(tok)}" title="${saved ? 'Remove from My Shelf' : 'Save to My Shelf'}" aria-pressed="${saved}">${saved ? '★' : '☆'}</button>
        </div>
        <div class="book-body">
          <h3 data-info="${esc(tok)}" title="${esc(b.title)}">${esc(b.title)}</h3>
          <p class="by">${esc(b.author || 'Unknown')}</p>
          <p class="desc">${esc(b.description || b.license || '')}</p>
          <div class="book-actions">
            <button class="btn sm" data-ext="${esc(tok)}" data-mode="read">${b.hasFullText ? 'Read' : 'Preview'}</button>
            <button class="btn sm ghost" data-ext="${esc(tok)}" data-mode="audio" title="Listen" aria-label="Listen">${ICON_AUDIO}</button>
            ${b.canDownload ? `<button class="btn sm ghost" data-ext-dl="${esc(tok)}" title="Download" aria-label="Download">${ICON_DL}</button>` : ''}
          </div>
        </div>
      </article>`;
  }

  /* ==================== tag chips ==================== */
  function renderTagChips() {
    const tags = [...new Set(E.flatMap(b => (b.tags || []).map(t => String(t).toLowerCase())))].sort();
    const box = $('#ebTags');
    const all = ['all', ...tags];
    if (!all.includes(activeTag)) activeTag = 'all';
    box.innerHTML = all.map(t => `
      <button class="chip-btn ${activeTag === t ? 'on' : ''}" data-tag="${esc(t)}">${t === 'all' ? 'All books' : esc(t)}</button>`).join('');
  }
  $('#ebTags').onclick = e => {
    const b = e.target.closest('[data-tag]'); if (!b) return;
    activeTag = b.dataset.tag;
    renderTagChips();
    renderEbooks();
  };

  /* ==================== render grids ==================== */
  function renderEbooks() {
    const eb = E.filter(b => hit(b) && tagHit(b));
    $('#ebGrid').innerHTML = eb.length ? eb.map(ebookCard).join('') : '<div class="empty">No ebooks match.</div>';
    watchCovers();
  }

  function renderMarket() {
    const mk = M.filter(hit);
    $('#mkGrid').innerHTML = mk.length ? mk.map(b => {
      const cov = b.cover ? DFC.url(b.cover) : onlineCoverUrl(b);
      return `
      <article class="book-card market">
        <div class="book-cover">
          ${coverHtml(cov, b.t)}
          <span class="tag price">${b.price ? `KSh ${b.price}` : 'Free'}</span>
        </div>
        <div class="book-body">
          <h3>${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a || 'Unknown')}</p>
          <p class="desc">${esc(b.desc || '')}</p>
          <a class="btn sm wa" href="https://wa.me/${esc(b.wa || LIB.waOwner || '')}?text=${encodeURIComponent('Hi, I want to order "' + b.t + '" from the DFC library.')}" target="_blank" rel="noopener">Order on WhatsApp</a>
        </div>
      </article>`;
    }).join('') : '<div class="empty">No books for sale yet.</div>';
  }

  function renderBorrow() {
    const br = B.filter(hit);
    $('#brGrid').innerHTML = br.length ? br.map(b => {
      const cov = b.cover ? DFC.url(b.cover) : onlineCoverUrl(b);
      return `
      <article class="book-card">
        <div class="book-cover">
          ${coverHtml(cov, b.t)}
          <span class="tag">${b.available} of ${b.copies} available</span>
        </div>
        <div class="book-body">
          <h3>${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a || 'Unknown')}</p>
          <p class="avail">${esc(b.location || 'DFC Office Shelf')}</p>
          <button class="btn sm" data-borrow="${esc(b.id)}" ${b.available <= 0 ? 'disabled' : ''}>${b.available > 0 ? 'Borrow' : 'All out'}</button>
        </div>
      </article>`;
    }).join('') : '<div class="empty">No physical books yet.</div>';
  }

  function renderShelf() {
    const local = bookmarksLocal.map(id => E.find(b => b.id === id)).filter(Boolean);
    const reading = Object.entries(progressMap).filter(([, p]) => p && p.pct > 0);
    const avg = reading.length ? Math.round(reading.reduce((s, [, p]) => s + (p.pct || 0), 0) / reading.length) : 0;
    $('#shelfHead').innerHTML = `
      <div class="shelf-stat"><b>${local.length + bookmarksExt.length}</b><span>Saved books</span></div>
      <div class="shelf-stat"><b>${reading.length}</b><span>Books in progress</span></div>
      <div class="shelf-stat"><b>${avg}%</b><span>Average progress</span></div>`;
    const cards = local.map(ebookCard).join('') + bookmarksExt.map(extCard).join('');
    $('#shelfGrid').innerHTML = cards || '<div class="empty">Nothing saved yet. Tap the ☆ on any book card to add it to My Shelf.</div>';
    watchCovers();
  }

  function renderAll() {
    renderTagChips();
    renderEbooks();
    renderMarket();
    renderBorrow();
    renderShelf();
    watchCovers();
  }

  /* ==================== discover: topic presets + search ==================== */
  const TOPIC_PRESETS = ['Christian Missions', 'Prayer & Revival', 'Leadership', 'C.S. Lewis', 'Charles Spurgeon', 'Worship & Arts', 'Study Habits'];

  $('#webTopics').innerHTML = TOPIC_PRESETS.map(t => `<button type="button" class="chip-btn" data-topic="${esc(t)}">${esc(t)}</button>`).join('');
  $('#webTopics').onclick = e => {
    const b = e.target.closest('[data-topic]'); if (!b) return;
    $('#webQ').value = b.dataset.topic;
    runWebSearch();
  };

  function renderWebBooks() {
    const onlyFull = $('#webFullOnly')?.checked;
    const list = onlyFull ? extResults.filter(b => b.hasFullText || b.canDownload) : extResults;
    const box = $('#webResults');
    if (!list.length) {
      box.innerHTML = '<div class="empty">No matching books found. Try another keyword or uncheck "Full Books Only".</div>';
      return;
    }
    box.innerHTML = list.map(extCard).join('');
    box._list = list;
    watchCovers();
    $('#webTopics').querySelectorAll('[data-topic]').forEach(c => {
      c.classList.toggle('on', c.dataset.topic.toLowerCase() === ($('#webQ').value || '').trim().toLowerCase());
    });
  }

  /* Reads a response as JSON without throwing when the server answered with an HTML page
     (that happens when a preview server has no /api routes). */
  const jsonOf = async r => { try { return JSON.parse(await r.text()); } catch { return null } };
  const noApi = 'The book search service did not answer on this page. Start the local server with "npm start", or open the live site (dfcdancers.vercel.app).';

  async function runWebSearch() {
    const qVal = ($('#webQ').value || '').trim() || 'Christian Leadership';
    const src = $('#webSrc').value || 'all';
    const box = $('#webResults');
    box.innerHTML = '<div class="empty">Searching Internet Archive, Open Library, Gutenberg &amp; Google Books…</div>';
    try {
      const r = await fetch(`${getBase()}/api/book-search?q=${encodeURIComponent(qVal)}&source=${encodeURIComponent(src)}`);
      const j = await jsonOf(r);
      if (!j) throw new Error(noApi);
      if (!r.ok) throw new Error(j.error || 'Search failed');
      extResults = j.results || [];
      renderWebBooks();
    } catch (e) {
      box.innerHTML = `<div class="empty">Search failed: ${esc(e.message)}</div>`;
    }
  }

  $('#webForm').onsubmit = e => { e.preventDefault(); runWebSearch(); };
  $('#webSrc').onchange = runWebSearch;
  $('#webFullOnly').onchange = renderWebBooks;

  /* ==================== book info modal ==================== */
  let infoBook = null;
  function openInfo(b) {
    infoBook = b;
    $('#infoSource').textContent = b.sourceLabel || 'Book';
    $('#infoTitle').textContent = b.title || 'Untitled';
    $('#infoAuthor').textContent = 'by ' + ((b.authors && b.authors.join(', ')) || b.author || 'Unknown');
    const bits = [];
    if (b.publishYear) bits.push(`Published ${b.publishYear}`);
    if (b.pageCount) bits.push(`${b.pageCount} pages`);
    if (b.license) bits.push(b.license);
    $('#infoMeta').textContent = bits.join(' · ');
    $('#infoDesc').textContent = b.description || 'No description available.';
    const subs = Array.isArray(b.subjects) ? b.subjects.slice(0, 10) : [];
    $('#infoSubjects').innerHTML = subs.length
      ? subs.map(s => `<span class="chip-btn">${esc(s)}</span>`).join('')
      : '<span class="chip-btn">No subject tags</span>';
    $('#infoDl').hidden = !b.canDownload;
    $('#infoModal').hidden = false;
  }
  $('#infoClose').onclick = () => { $('#infoModal').hidden = true; };
  $('#infoModal').onclick = e => { if (e.target.id === 'infoModal') $('#infoModal').hidden = true; };
  $('#infoRead').onclick = () => { $('#infoModal').hidden = true; if (infoBook) openBookReader({ kind: 'external', data: infoBook }, 'read'); };
  $('#infoListen').onclick = () => { $('#infoModal').hidden = true; if (infoBook) openBookReader({ kind: 'external', data: infoBook }, 'audio'); };
  $('#infoDl').onclick = () => { if (infoBook) downloadExternalBook(infoBook); };

  /* ==================== downloads ==================== */
  async function downloadBlobFromUrl(url, fallbackName, fetchOpts) {
    toast('Preparing local download…', true);
    const r = await fetch(url, fetchOpts);
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || `Download failed (${r.status})`);
    }
    const hdrName = r.headers.get('X-Download-Filename');
    const disp = r.headers.get('Content-Disposition') || '';
    const star = disp.match(/filename\*=UTF-8''([^;]+)/i);
    const plain = disp.match(/filename="?([^";]+)"?/i);
    let filename = hdrName || fallbackName;
    try { if (star) filename = decodeURIComponent(star[1]); else if (plain) filename = plain[1]; } catch { /* keep */ }
    const blob = await r.blob();
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 3000);
    toast(`Saved "${filename}" locally.`);
  }

  function downloadExternalBook(b) {
    downloadBlobFromUrl(`${getBase()}/api/book?action=book-download`, `${b.title}.pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: b, format: 'auto' })
    }).catch(err => toast(err.message));
  }

  document.addEventListener('click', e => {
    const bm = e.target.closest('[data-bm]');
    if (bm) { toggleBookmark(bm.dataset.bm); return; }

    const bmExt = e.target.closest('[data-bm-ext]');
    if (bmExt) {
      const b = extRegistry.get(bmExt.dataset.bmExt) || bookmarksExt.find(x => x.__tok === bmExt.dataset.bmExt);
      if (b) toggleBookmark(b.id, b);
      return;
    }

    const info = e.target.closest('[data-info]');
    if (info) {
      const b = extRegistry.get(info.dataset.info) || bookmarksExt.find(x => x.__tok === info.dataset.info);
      if (b) openInfo(b);
      return;
    }

    const dl = e.target.closest('[data-dl]');
    if (dl) {
      const b = E.find(x => x.id === dl.dataset.dl);
      if (b) downloadBlobFromUrl(DFC.url(b.pdf), `${b.t}.pdf`).catch(err => toast(err.message));
      return;
    }
    const rd = e.target.closest('[data-read]');
    if (rd) {
      const b = E.find(x => x.id === rd.dataset.read);
      if (b) openBookReader({ kind: 'local', data: b }, rd.dataset.mode || 'read');
      return;
    }
    const extRd = e.target.closest('[data-ext]');
    if (extRd) {
      const b = extRegistry.get(extRd.dataset.ext);
      if (b) openBookReader({ kind: 'external', data: b }, extRd.dataset.mode || 'read');
      return;
    }
    const extDl = e.target.closest('[data-ext-dl]');
    if (extDl) {
      const b = extRegistry.get(extDl.dataset.extDl);
      if (b) downloadExternalBook(b);
      return;
    }
    const bo = e.target.closest('[data-borrow]');
    if (bo) openBorrow(B.find(x => x.id === bo.dataset.borrow));
  });

  /* ==================== reader ==================== */
  const THEMES = ['dark', 'sepia', 'light'];
  const SKELETON = '<div class="rd-skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>';
  let themeIdx = 0, fontSize = 16;
  /* PDF View zoom. 1 = the whole page fits the screen; A+ / A- changes it (--pdf-zoom on #rdPages). */
  let pdfZoom = 1;
  const PDF_ZOOM_MIN = 0.5, PDF_ZOOM_MAX = 4;
  const applyPdfZoom = () => $('#rdPages').style.setProperty('--pdf-zoom', pdfZoom);
  let activeBook = null, pageNum = 1, totalPages = 0, progKey = '';
  let currentMode = 'read', currentParas = [], speechChunks = [], activeChunkIdx = -1;
  let audioEl = null, audioRunId = 0, audioStatus = 'idle';
  const audioUrlCache = new Map();

  // page turn bookkeeping
  let renderSeq = 0;
  const textCache = new Map();
  const imgCache = new Map();
  const MAX_TEXT_CACHE = 160, MAX_IMG_CACHE = 40;
  let serverTextOk = true, serverImgOk = true;

  // Page image shows first, readable text swaps in right after — but never long enough to feel slow.
  const IMG_OPEN_BUDGET = 700; // opening a book: give the real page time to render
  const IMG_TURN_BUDGET = 200; // turning pages: only wait if the image is already nearly ready
  const IMG_ABS_CAP = 1400;    // hard ceiling measured from the page request
  const IMG_MIN_HOLD = 240;    // once the page image is on screen it stays at least this long

  // client-side pdf.js fallback (only loaded if the server renderer is unavailable)
  let pdfjsLoading = null, clientDoc = null, clientDocPath = '';

  function cacheSet(map, key, val, max, revoke = false) {
    if (map.has(key)) {
      const old = map.get(key);
      if (revoke && typeof old === 'string' && old.startsWith('blob:')) URL.revokeObjectURL(old);
      map.delete(key);
    }
    map.set(key, val);
    while (map.size > max) {
      const oldest = map.keys().next().value;
      const v = map.get(oldest);
      if (revoke && typeof v === 'string' && v.startsWith('blob:')) URL.revokeObjectURL(v);
      map.delete(oldest);
    }
  }

  function ensurePdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsLoading) return pdfjsLoading;
    pdfjsLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = () => {
        if (window.pdfjsLib?.GlobalWorkerOptions) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
        resolve(window.pdfjsLib);
      };
      s.onerror = () => reject(new Error('Could not load the PDF engine.'));
      document.head.appendChild(s);
    });
    return pdfjsLoading;
  }

  async function getClientDoc(bookObj) {
    const lib = await ensurePdfJs();
    const path = bookObj.data.pdf;
    if (clientDoc && clientDocPath === path) return clientDoc;
    clientDoc = await lib.getDocument(DFC.url(path)).promise;
    clientDocPath = path;
    return clientDoc;
  }

  async function clientPageText(bookObj, page) {
    const doc = await getClientDoc(bookObj);
    const p = await doc.getPage(Math.min(page, doc.numPages));
    const tc = await p.getTextContent();
    const raw = tc.items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('');
    const paras = raw.split(/\n{2,}/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return {
      page: p.pageNumber,
      totalPages: doc.numPages,
      paragraphs: paras.length ? paras : (raw.trim() ? [raw.replace(/\s+/g, ' ').trim()] : []),
      isScanned: !paras.length,
      documentHasText: true
    };
  }

  async function clientPageCanvas(bookObj, page) {
    const doc = await getClientDoc(bookObj);
    const p = await doc.getPage(Math.min(page, doc.numPages));
    const vp = p.getViewport({ scale: 1.45 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c;
  }

  /* ---------- server-side page text ---------- */
  async function fetchLocalText(bookObj, page) {
    const key = `l:${bookObj.data.id}:${page}`;
    if (textCache.has(key)) return textCache.get(key);

    let data;
    if (serverTextOk) {
      const r = await fetch(`${getBase()}/api/book?action=book-text&pdf=${encodeURIComponent(bookObj.data.pdf)}&page=${page}`);
      if (r.status === 501 || r.status === 400 || r.status === 404) {
        serverTextOk = false;   // the server cannot open this file — read it in the browser instead
        data = await clientPageText(bookObj, page);
      } else if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || 'Could not read this page.');
      } else {
        const j = await r.json();
        data = {
          page: j.page, totalPages: j.totalPages,
          paragraphs: j.paragraphs || [],
          isScanned: !!j.isScanned, documentHasText: !!j.documentHasText
        };
      }
    } else {
      data = await clientPageText(bookObj, page);
    }
    cacheSet(textCache, key, data, MAX_TEXT_CACHE);
    return data;
  }

  async function fetchExternalText(bookObj, page) {
    const key = `x:${bookObj.data.id}:${page}`;
    if (textCache.has(key)) return textCache.get(key);
    const r = await fetch(`${getBase()}/api/book?action=book-reader`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: bookObj.data, page })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Failed to load book');
    const data = {
      page: j.page, totalPages: j.totalPages,
      paragraphs: j.paragraphs || [],
      notice: j.notice || '',
      availableFormats: j.availableFormats || []
    };
    cacheSet(textCache, key, data, MAX_TEXT_CACHE);
    return data;
  }

  /* ---------- server-side page image ---------- */
  const pageImageUrl = (bookObj, page, w) =>
    `${getBase()}/api/book?action=book-page&pdf=${encodeURIComponent(bookObj.data.pdf)}&page=${page}&w=${w}`;

  async function ensurePageImage(bookObj, page, w) {
    const key = `i:${bookObj.data.id}:${page}:${w}`;
    if (imgCache.has(key)) return imgCache.get(key);
    if (!serverImgOk) return null;
    try {
      const r = await fetch(pageImageUrl(bookObj, page, w));
      const ct = r.headers.get('content-type') || '';
      if (r.status === 501 || r.status === 400 || r.status === 404) { serverImgOk = false; return null; }
      if (!r.ok || !ct.includes('image')) return null;
      const u = URL.createObjectURL(await r.blob());
      cacheSet(imgCache, key, u, MAX_IMG_CACHE, true);
      return u;
    } catch {
      return null;
    }
  }

  function revealPageImage(src) {
    const box = $('#rdPageImg');
    box.querySelector('img').src = src;
    box.hidden = false;
  }

  function hidePageImage() {
    $('#rdPageImg').hidden = true;
  }

  /** Resolve with `null` when `p` has not settled within `ms`. */
  function within(p, ms) {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (!done) { done = true; resolve(v); } };
      Promise.resolve(p).then(finish, () => finish(null));
      setTimeout(() => finish(null), ms);
    });
  }

  /* ---------- chrome (progress bar, counters, jump box) ---------- */
  function paintChrome() {
    const pct = totalPages > 0 ? Math.round((pageNum / totalPages) * 100) : 0;
    $('#rdSub').textContent = totalPages > 0 ? `Page ${pageNum} of ${totalPages} (${pct}%)` : `Page ${pageNum}`;
    $('#rdNum').textContent = totalPages > 0 ? `${pageNum} / ${totalPages}` : `${pageNum}`;
    $('#rdBar').style.width = `${pct}%`;
    const jump = $('#rdJump');
    jump.max = totalPages || 1;
    if (document.activeElement !== jump) jump.value = pageNum;
  }

  function saveProgress() {
    if (!activeBook) return;
    const id = activeBook.data.id;
    progressMap[id] = {
      page: pageNum,
      totalPages,
      pct: totalPages > 0 ? Math.round((pageNum / totalPages) * 100) : 0,
      ts: Date.now()
    };
    localStorage.setItem(KEY_READ, JSON.stringify(progressMap));
  }

  function prefetchNeighbors() {
    if (!activeBook || !totalPages) return;
    const next = pageNum + 1;
    if (next > totalPages) return;
    if (activeBook.kind === 'local') {
      fetchLocalText(activeBook, next).catch(() => { });
      ensurePageImage(activeBook, next, 820).catch(() => { });
    } else {
      fetchExternalText(activeBook, next).catch(() => { });
    }
  }

  /* ---------- main page turn ---------- */
  async function showReaderPage(n, { keepAudio = false, opening = false } = {}) {
    if (!activeBook) return;
    if (!keepAudio) stopAudio();

    const isLocal = activeBook.kind === 'local';
    pageNum = totalPages > 0 ? Math.min(Math.max(1, n), totalPages) : Math.max(1, n);
    const seq = ++renderSeq;
    const t0 = Date.now();

    // instant feedback: chrome + loading skeleton, page image and text fetched side by side
    paintChrome();
    $('#rdSheet').innerHTML = SKELETON;
    hidePageImage();

    const textP = isLocal
      ? fetchLocalText(activeBook, pageNum)
      : fetchExternalText(activeBook, pageNum);
    const imgP = isLocal ? ensurePageImage(activeBook, pageNum, 820) : null;

    let data;
    try {
      data = await textP;
    } catch (err) {
      if (seq !== renderSeq) return;
      hidePageImage();
      $('#rdSheet').innerHTML = `<div class="rd-notice">${esc(err.message || 'Could not load this page.')}</div>`;
      return;
    }
    if (seq !== renderSeq) return;

    if (data.totalPages) totalPages = data.totalPages;
    pageNum = data.page || pageNum;
    currentParas = data.paragraphs || [];
    prefetchNeighbors();

    // Give the rendered page image a short window to appear before the text takes over.
    let src = null;
    if (imgP) {
      const elapsed = Date.now() - t0;
      const budgetMax = opening ? IMG_OPEN_BUDGET : IMG_TURN_BUDGET;
      const budget = Math.max(0, Math.min(budgetMax, IMG_ABS_CAP - elapsed));
      src = await within(imgP, budget);
      // scanned pages have no text — the page image IS the content, so wait as long as it needs
      if (!src && data.isScanned) src = await imgP;
      if (seq !== renderSeq) return;
    }

    if (src) revealPageImage(src);

    if (src && !data.isScanned) {
      await sleep(IMG_MIN_HOLD);
      if (seq !== renderSeq) return;
      hidePageImage();
    }

    renderReaderText(data.notice || '', !!data.isScanned);
    if (Array.isArray(data.availableFormats)) applyFormats(data.availableFormats);
    if (currentMode === 'pdf') renderPdfPageView(pageNum);

    paintChrome();
    saveProgress();
  }

  function renderReaderText(notice, isScanned) {
    speechChunks = splitChunks(currentParas);
    let html = notice ? `<div class="rd-notice">${esc(notice)}</div>` : '';
    if (currentParas.length) {
      html += currentParas.map((p, i) => `<p class="rd-para" data-pidx="${i}">${esc(p)}</p>`).join('');
    } else if (isScanned) {
      html += '<div class="rd-notice">This page is a scanned image, so there is no selectable text. The page image above shows the original layout — use PDF View or download the file to read it offline.</div>';
    } else {
      html += '<div class="rd-notice">No selectable text on this page. Try PDF View for scanned pages.</div>';
    }
    $('#rdSheet').innerHTML = html;
    $('#rdSheet').querySelectorAll('.rd-para').forEach(el => {
      el.onclick = () => {
        const idx = speechChunks.findIndex(c => c.paraIdx === +el.dataset.pidx);
        speakChunkAt(idx >= 0 ? idx : 0);
      };
    });
    updateAudioUI();
  }

  function applyFormats(formats) {
    if (!formats.length) return;
    const dlBox = $('#rdDlGroup');
    dlBox.innerHTML = formats.map(f => `<button class="rbtn" data-fmt-dl="${esc(f)}">Download ${esc(String(f).toUpperCase())}</button>`).join('');
    dlBox.querySelectorAll('[data-fmt-dl]').forEach(btn => {
      btn.onclick = () => downloadBlobFromUrl(`${getBase()}/api/book?action=book-download`, `${activeBook.data.title}.${btn.dataset.fmtDl}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book: activeBook.data, format: btn.dataset.fmtDl })
      }).catch(e => toast(e.message));
    });
  }

  /* ---------- PDF view: server-rendered page → client pdf.js → the real PDF file ---------- */
  async function renderPdfPageView(n) {
    const box = $('#rdPages');
    if (!activeBook || activeBook.kind !== 'local') { box.innerHTML = '<div class="rd-notice">PDF View is available for DFC vault books only.</div>'; return; }
    const url = DFC.url(activeBook.data.pdf);
    const showRealPdf = () => {
      if (pageNum !== n || currentMode !== 'pdf' || !activeBook) return;
      box.innerHTML = url
        ? `<iframe class="rd-pdf-frame" src="${esc(url)}#page=${esc(String(n))}" title="${esc(activeBook.data.t)}"></iframe>`
        : '<div class="rd-notice">This book has no PDF file attached.</div>';
    };
    box.innerHTML = SKELETON;
    const src = await ensurePageImage(activeBook, n, 1200);
    if (src) {
      if (pageNum !== n || currentMode !== 'pdf') return;
      box.innerHTML = '';
      const im = document.createElement('img');
      im.src = src;
      im.alt = `Page ${n}`;
      box.appendChild(im);
      return;
    }
    try {
      const c = await clientPageCanvas(activeBook, n);
      if (pageNum !== n || currentMode !== 'pdf') return;
      box.innerHTML = '';
      box.appendChild(c);
    } catch {
      showRealPdf();   // last resort: let the browser show the actual PDF file
    }
  }

  function setReaderMode(mode) {
    currentMode = mode;
    $('#rdModes').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    const showText = mode === 'read' || mode === 'audio';   // Audio keeps the full text on screen, exactly like Read
    $('#rdTextPane').hidden = !showText;
    $('#rdAudioPane').hidden = mode !== 'audio';
    $('#rdPages').hidden = mode !== 'pdf';
    $('#reader').classList.toggle('audio-on', mode === 'audio');
    closeAudioOptions();
    if (mode === 'pdf') renderPdfPageView(pageNum);
    if (mode === 'audio' && audioStatus === 'idle' && speechChunks.length) speakChunkAt(0);
  }

  async function openBookReader(bookObj, mode = 'read') {
    activeBook = bookObj;
    clientDoc = null; clientDocPath = '';
    stopAudio();
    $('#reader').hidden = false;
    document.body.style.overflow = 'hidden';
    pdfZoom = 1;          // every book starts fitted to the screen
    applyPdfZoom();

    const isLocal = bookObj.kind === 'local';
    if (isLocal && mode === 'read') mode = 'pdf';   // DFC vault books open in PDF view by default
    const title = isLocal ? bookObj.data.t : bookObj.data.title;
    $('#rdTitle').textContent = title;
    $('#rdPdfModeBtn').hidden = !isLocal;

    progKey = 'dfc_prog_' + bookObj.data.id + '_' + uid;
    const saved = Math.max(1, +(progressMap[bookObj.data.id]?.page || localStorage.getItem(progKey) || 1));
    totalPages = +(progressMap[bookObj.data.id]?.totalPages || 0);

    const dlBox = $('#rdDlGroup');
    if (isLocal) {
      dlBox.innerHTML = `<button class="rbtn" id="rdDlMain">Download PDF</button>`;
      $('#rdDlMain').onclick = () => downloadBlobFromUrl(DFC.url(bookObj.data.pdf), `${title}.pdf`).catch(e => toast(e.message));
    } else {
      dlBox.innerHTML = bookObj.data.canDownload ? `<button class="rbtn" id="rdDlMain">Download book</button>` : '';
      if ($('#rdDlMain')) $('#rdDlMain').onclick = () => downloadExternalBook(bookObj.data);
    }

    setReaderMode(mode);
    $('#rdSheet').innerHTML = SKELETON;
    paintChrome();

    try {
      await showReaderPage(saved, { opening: true });
      if (mode === 'audio' && speechChunks.length) speakChunkAt(0);
    } catch (err) {
      $('#rdSheet').innerHTML = `<div class="rd-notice">Could not load book (${esc(err.message)}).</div>`;
    }
  }

  /* ---------- audio engine (unchanged behaviour) ---------- */
  fetch(`${getBase()}/api/tts`).then(r => r.json()).then(j => {
    if (j.voices?.length) {
      $('#auVoice').innerHTML = j.voices.map(v => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('');
    }
  }).catch(() => {
    $('#auVoice').innerHTML = '<option value="en-US-AvaNeural">Ava — Warm &amp; Natural (US)</option>';
  });

  function stopAudio() {
    audioRunId += 1;
    if (audioEl) { audioEl.pause(); audioEl.onended = null; audioEl.removeAttribute('src'); }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    audioStatus = 'idle';
    activeChunkIdx = -1;
    updateAudioUI();
  }

  function splitChunks(paras) {
    const out = [];
    (paras || []).forEach((p, paraIdx) => {
      const clean = String(p || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      if (clean.length <= 420) { out.push({ paraIdx, text: clean }); return; }
      const sents = clean.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [clean];
      let buf = '';
      for (const s of sents) {
        if ((buf + s).length > 420 && buf.trim()) { out.push({ paraIdx, text: buf.trim() }); buf = s; }
        else buf += s;
      }
      if (buf.trim()) out.push({ paraIdx, text: buf.trim() });
    });
    return out;
  }

  async function fetchNeuralUrl(text, voice, rate) {
    const k = `${voice}:${rate}:${text}`;
    if (audioUrlCache.has(k)) return audioUrlCache.get(k);
    const r = await fetch(`${getBase()}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, rate })
    });
    if (!r.ok) throw new Error('TTS failed');
    const url = URL.createObjectURL(await r.blob());
    audioUrlCache.set(k, url);
    return url;
  }

  function updateAudioUI() {
    const activePara = activeChunkIdx >= 0 ? (speechChunks[activeChunkIdx]?.paraIdx ?? -1) : -1;
    document.querySelectorAll('#rdSheet .rd-para').forEach((el, i) => el.classList.toggle('speaking', i === activePara));
    const [icon, word] = audioStatus === 'loading' ? [ICON.play, 'Loading…'] : audioStatus === 'playing' ? [ICON.pause, 'Pause'] : audioStatus === 'paused' ? [ICON.play, 'Resume'] : [ICON.play, 'Listen'];
    $('#auPlayBtn').innerHTML = `${icon}<span>${word}</span>`;
    $('#auStopBtn').hidden = audioStatus === 'idle';
    $('#auStatus').textContent = audioStatus === 'loading' ? 'Synthesizing HD Audio…' : audioStatus === 'playing' ? 'Now Reading · HD Neural Voice' : audioStatus === 'paused' ? 'Paused' : 'Ready · HD Neural Voice';
  }

  async function speakChunkAt(idx) {
    if (idx < 0 || idx >= speechChunks.length) {
      if ($('#auAutoNext').checked && pageNum < totalPages) {
        await showReaderPage(pageNum + 1, { keepAudio: true });
        if (speechChunks.length) speakChunkAt(0);
      } else {
        stopAudio();
      }
      return;
    }
    const runId = ++audioRunId;
    if (audioEl) audioEl.pause();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    activeChunkIdx = idx;
    audioStatus = 'loading';
    updateAudioUI();

    const voice = $('#auVoice').value || 'en-US-AvaNeural';
    const rate = Number($('#auRate').value) || 1;
    const chunk = speechChunks[idx];

    try {
      const url = await fetchNeuralUrl(chunk.text, voice, rate);
      if (runId !== audioRunId) return;
      if (!audioEl) audioEl = new Audio();
      audioEl.src = url;
      audioEl.onended = () => { if (runId === audioRunId) speakChunkAt(idx + 1); };
      await audioEl.play();
      if (runId !== audioRunId) return;
      audioStatus = 'playing';
      updateAudioUI();
      if (idx + 1 < speechChunks.length) fetchNeuralUrl(speechChunks[idx + 1].text, voice, rate).catch(() => { });
    } catch {
      if (runId !== audioRunId || !('speechSynthesis' in window)) { stopAudio(); return; }
      audioStatus = 'playing';
      updateAudioUI();
      const u = new SpeechSynthesisUtterance(chunk.text);
      u.rate = rate;
      u.onend = () => { if (runId === audioRunId) speakChunkAt(idx + 1); };
      window.speechSynthesis.speak(u);
    }
  }

  /* ---------- reader chrome: icons + one download menu ---------- */
  function dressReader() {
    const set = (id, icon, label) => { const el = $(id); el.innerHTML = icon; el.title = label; el.setAttribute('aria-label', label); };
    set('#rdBack', ICON.back, 'Close book');
    set('#rdThemeBtn', ICON.theme, 'Change page colour');
    set('#auPrevPara', ICON.prev, 'Previous passage');
    set('#auNextPara', ICON.next, 'Next passage');
    set('#auStopBtn', ICON.stop, 'Stop');
    set('#auGear', ICON.voice, 'Voice and speed');
    $('#rdPrev').innerHTML = `${ICON.left}<span>Prev</span>`;
    $('#rdNext').innerHTML = `<span>Next</span>${ICON.right}`;
    $('#rdPdfModeBtn').textContent = 'PDF';

    const group = $('#rdDlGroup');
    group.removeAttribute('style');
    const wrap = document.createElement('div');
    wrap.className = 'rd-dl';
    wrap.innerHTML = `<button type="button" class="rbtn" title="Download" aria-label="Download" aria-expanded="false">${ICON.download}</button>`;
    group.before(wrap);
    wrap.append(group);
    const toggle = wrap.firstElementChild;
    document.addEventListener('click', e => {
      const open = toggle.contains(e.target) && !wrap.classList.contains('open');
      wrap.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
    updateAudioUI();
  }

  /* ---------- reader controls ---------- */
  $('#rdModes').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) setReaderMode(b.dataset.mode); };
  $('#rdThemeBtn').onclick = () => {
    themeIdx = (themeIdx + 1) % THEMES.length;
    $('#rdTextPane').className = `reader-pages theme-${THEMES[themeIdx]}`;
  };
  /* A- / A+ resize the reading text — and zoom the page in PDF View, where there is no text to resize. */
  const setReaderScale = dir => {
    if (currentMode === 'pdf') {
      pdfZoom = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Math.round(pdfZoom * (dir > 0 ? 1.2 : 1 / 1.2) * 100) / 100));
      applyPdfZoom();
      toast(`PDF zoom ${Math.round(pdfZoom * 100)}%`);
      return;
    }
    fontSize = Math.min(24, Math.max(14, fontSize + dir));
    $('#rdSheet').style.fontSize = fontSize + 'px';
  };
  $('#rdFontDec').onclick = () => setReaderScale(-1);
  $('#rdFontInc').onclick = () => setReaderScale(1);
  $('#rdPrev').onclick = () => showReaderPage(pageNum - 1);
  $('#rdNext').onclick = () => showReaderPage(pageNum + 1);
  $('#rdBack').onclick = () => {
    stopAudio();
    $('#reader').hidden = true;
    document.body.style.overflow = '';
    clientDoc = null; clientDocPath = '';
    renderAll();
  };

  const jumpTo = () => {
    const v = parseInt($('#rdJump').value, 10);
    if (!Number.isFinite(v)) { paintChrome(); return; }
    if (v !== pageNum) showReaderPage(v);
    else paintChrome();
  };
  $('#rdJump').addEventListener('change', jumpTo);
  $('#rdJump').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); jumpTo(); } });

  $('#auPlayBtn').onclick = () => {
    if (audioStatus === 'playing') { if (audioEl && !audioEl.paused) audioEl.pause(); else if ('speechSynthesis' in window) window.speechSynthesis.pause(); audioStatus = 'paused'; updateAudioUI(); }
    else if (audioStatus === 'paused') { if (audioEl && audioEl.paused) audioEl.play().catch(() => { }); else if ('speechSynthesis' in window) window.speechSynthesis.resume(); audioStatus = 'playing'; updateAudioUI(); }
    else if (audioStatus === 'idle' && speechChunks.length) speakChunkAt(activeChunkIdx >= 0 ? activeChunkIdx : 0);
  };
  $('#auStopBtn').onclick = stopAudio;

  /* Voice options live behind the gear in the transport bar, so the text keeps the whole screen. */
  function closeAudioOptions() {
    const p = $('#auOptions');
    if (p && !p.hidden) { p.hidden = true; $('#auGear').setAttribute('aria-expanded', 'false'); }
  }
  $('#auGear').onclick = e => {
    e.stopPropagation();
    const p = $('#auOptions');
    p.hidden = !p.hidden;
    $('#auGear').setAttribute('aria-expanded', String(!p.hidden));
  };
  document.addEventListener('click', e => {
    const p = $('#auOptions');
    if (p && !p.hidden && e.target && !e.target.closest('.audio-opts')) closeAudioOptions();
  });

  /* Passage hopping crosses pages — the page nav is hidden in Audio mode, so Prev/Next Passage
     step into the neighbouring page when the current one runs out. */
  async function speakPassageOnPage(page, where) {
    if (page < 1 || (totalPages > 0 && page > totalPages)) return;
    await showReaderPage(page, { keepAudio: true });
    if (!speechChunks.length) return;
    if (where === 'first') { speakChunkAt(0); return; }
    const lastPara = Math.max(0, currentParas.length - 1);
    const f = speechChunks.findIndex(c => c.paraIdx === lastPara);
    speakChunkAt(f >= 0 ? f : speechChunks.length - 1);
  }
  $('#auPrevPara').onclick = () => {
    const cur = speechChunks[activeChunkIdx]?.paraIdx ?? 0;
    if (cur <= 0) { speakPassageOnPage(pageNum - 1, 'last'); return; }
    const f = speechChunks.findIndex(c => c.paraIdx === cur - 1);
    if (f >= 0) speakChunkAt(f);
  };
  $('#auNextPara').onclick = () => {
    const cur = speechChunks[activeChunkIdx]?.paraIdx ?? 0;
    if (cur >= Math.max(0, currentParas.length - 1)) { speakPassageOnPage(pageNum + 1, 'first'); return; }
    const f = speechChunks.findIndex(c => c.paraIdx === cur + 1);
    if (f >= 0) speakChunkAt(f);
  };
  $('#auRate').onchange = () => { if (audioStatus === 'playing' && activeChunkIdx >= 0) speakChunkAt(activeChunkIdx); };
  $('#auVoice').onchange = () => { if (audioStatus === 'playing' && activeChunkIdx >= 0) speakChunkAt(activeChunkIdx); };

  addEventListener('keydown', e => {
    if ($('#reader').hidden) return;
    if (e.target && e.target.id === 'rdJump') return;
    if (e.key === 'ArrowRight') showReaderPage(pageNum + 1);
    else if (e.key === 'ArrowLeft') showReaderPage(pageNum - 1);
    else if (e.key === 'Escape') $('#rdBack').click();
  });

  /* ---------- borrow request ---------- */
  let borrowBook = null;
  function openBorrow(b) {
    if (!b || needLogin()) return;
    borrowBook = b;
    $('#bmBook').textContent = b.t + ' by ' + b.a;
    $('#bmName').value = user.name || ''; $('#bmEmail').value = user.email || ''; $('#bmPhone').value = user.phone || '';
    $('#bmMsg').textContent = ''; $('#borrowModal').hidden = false;
  }
  $('#bmCancel').onclick = () => $('#borrowModal').hidden = true;
  $('#bmSubmit').onclick = async () => {
    const name = $('#bmName').value.trim(), email = $('#bmEmail').value.trim(), phone = $('#bmPhone').value.trim();
    if (!name || !email || !phone) { $('#bmMsg').textContent = 'Fill all fields.'; return }
    $('#bmMsg').textContent = 'Sending request…';
    try {
      const r = await fetch(`${getBase()}/api/borrow-requests`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId: borrowBook.id, name, email, phone, userId: user.id })
      });
      const j = await jsonOf(r);
      if (!j) throw new Error('The borrow service did not answer on this page. Try again on the live site.');
      if (!r.ok) throw new Error(j.error || 'Request failed');
      $('#bmMsg').textContent = '✅ Request sent. Admin will confirm and set a return date.';
      setTimeout(() => $('#borrowModal').hidden = true, 1800);
    } catch (e) { $('#bmMsg').textContent = '❌ ' + e.message }
  };

  dressReader();
  renderAll();
});
