/* albums.js: albums collage + in-website viewer + local downloads + Face Finder categorization */
DFC.ready.then(() => {

  const $ = s => document.querySelector(s), esc = DFC.esc, safe = DFC.safe;
  const getBase = () => (typeof API_BASE !== 'undefined' ? API_BASE : '');
  const albums = DFC.get('a', []);
  const deck = $('#deck');
  if (!deck) return;
  const NEED = ['albumsOpen', 'av', 'avList', 'avAlbum', 'avSearch', 'avCount', 'avClose', 'avBack', 'avAT', 'avAD', 'avN', 'avExt', 'avPhotos', 'lb', 'lbImg', 'lbN', 'lbClose', 'lbPrev', 'lbNext'];
  if (NEED.some(id => !document.getElementById(id))) return;

  const av = $('#av'), list = $('#avList'), albumView = $('#avAlbum'), grid = $('#avPhotos'), search = $('#avSearch'), lb = $('#lb'), lbImg = $('#lbImg');
  const cache = {};
  const FACE_THRESHOLD = 0.54;
  let allPhotos = [], shownPhotos = [], li = 0, current = null;
  let faceEntries = {}, activeFilter = 'all', scanAborted = false, scanning = false, clusters = [];

  /* ---------- helpers ---------- */
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const cover = (a, w) => safe(a.i) || (safe(a.g) ? `${getBase()}/api/album-cover?img=1&w=${w}&url=${encodeURIComponent(a.g)}` : '');
  const bgStyle = u => (u ? `style="background-image:url('${esc(u)}')"` : '');

  function toast(msg, sticky) {
    const el = $('#dfcToast');
    if (!el) { if (!sticky) alert(msg); return; }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    // a sticky toast stays until the follow-up message replaces it (e.g. "Preparing…")
    if (!sticky) toast.t = setTimeout(() => { el.hidden = true }, 3200);
  }
  function showDate(d) {
    d = String(d || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { const x = new Date(d + 'T00:00:00'); if (!isNaN(x)) return x.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }
    return d;
  }
  function haystack(a) {
    const d = String(a.d || '').toLowerCase(); let extra = '';
    MONTHS.forEach(m => { if (new RegExp('\\b' + m.slice(0, 3) + '[a-z]*\\b').test(d)) extra += ' ' + m + ' ' + m.slice(0, 3) });
    const iso = d.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) { const m = MONTHS[+iso[2] - 1] || ''; extra += ` ${m} ${m.slice(0, 3)} ${iso[1]} ${+iso[3]}` }
    return `${a.t || ''} ${a.d || ''} ${extra}`.toLowerCase();
  }
  function matches() {
    const terms = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    return albums.filter(a => { const h = haystack(a); return terms.every(t => h.includes(t)) });
  }

  /* ---------- 3-picture collage ---------- */
  function renderDeck() {
    const open = $('#albumsOpen');
    const pool = albums.filter(a => safe(a.g));
    const picks = pool.slice(0, 3);
    if (!picks.length) { deck.innerHTML = '<div class="empty">No albums yet.</div>'; open.hidden = true; return }
    open.hidden = false; open.textContent = `See all ${albums.length} album${albums.length === 1 ? '' : 's'}`;
    deck.className = 'collage';
    deck.innerHTML = picks.map((a, i) => `
      <button type="button" class="frame f${i + 1}" data-open-idx="${albums.indexOf(a)}" aria-label="Open album: ${esc(a.t)}">
        <span class="im" ${bgStyle(cover(a, 600))}></span>
        <span class="cap"><strong>${esc(a.t)}</strong><em>${esc(showDate(a.d))}</em><span class="gp">Open Gallery ↗</span></span>
      </button>`).join('');
  }
  deck.onclick = e => {
    const btn = e.target.closest('[data-open-idx]');
    if (!btn) return;
    openViewer();
    openAlbum(+btn.dataset.openIdx);
  };
  $('#albumsOpen').onclick = () => openViewer();

  /* ---------- viewer ---------- */
  function openViewer() {
    av.hidden = false; document.body.style.overflow = 'hidden';
    history.pushState({ dfcAv: 1 }, '');
    showList(); setTimeout(() => search.focus({ preventScroll: true }), 60);
  }
  function closeViewer(fromPop) {
    scanAborted = true;
    av.hidden = true; lb.hidden = true; document.body.style.overflow = '';
    if (!fromPop && history.state && history.state.dfcAv) history.back();
  }
  addEventListener('popstate', () => { if (!av.hidden) closeViewer(true) });
  $('#avClose').onclick = () => closeViewer();

  function showList() {
    scanAborted = true;
    albumView.hidden = true; list.hidden = false;
    renderList();
  }
  function renderList() {
    const items = matches();
    $('#avCount').textContent = `${items.length} of ${albums.length}`;
    list.innerHTML = items.length
      ? items.map(a => `
        <div class="av-card">
          <button type="button" class="av-open" data-g="${albums.indexOf(a)}">
            <span class="av-cover" ${bgStyle(cover(a, 600))}></span>
            <span class="av-t">${esc(a.t)}</span>
            <span class="av-d">${esc(showDate(a.d))}</span>
            <span class="av-gp">Open album →</span>
          </button>
        </div>`).join('')
      : `<div class="empty">No album matches “${esc(search.value)}”.</div>`;
  }
  search.oninput = renderList;
  list.onclick = e => { const c = e.target.closest('[data-g]'); if (c) openAlbum(+c.dataset.g) };
  $('#avBack').onclick = showList;

  /* ---------- Face Categorization & Find My Photos ---------- */
  function getUserFace() {
    const u = window.Auth && window.Auth.current();
    if (u && Array.isArray(u.faceDescriptor) && u.faceDescriptor.length === 128) {
      return { name: u.name || 'Me', avatarUrl: u.avatarUrl || '', descriptor: u.faceDescriptor };
    }
    return null;
  }

  function faceCacheKey(albumUrl) {
    return 'dfc_faces_' + btoa(unescape(encodeURIComponent(albumUrl))).slice(0, 48);
  }
  function loadFaceCache(albumUrl) {
    try { return JSON.parse(localStorage.getItem(faceCacheKey(albumUrl)) || '{}') || {}; } catch { return {}; }
  }
  function saveFaceCache(albumUrl, entries) {
    try {
      // Save descriptors without large thumbnails to keep localStorage lightweight
      const compact = {};
      for (const [u, arr] of Object.entries(entries)) {
        compact[u] = (arr || []).map(f => ({ descriptor: f.descriptor }));
      }
      localStorage.setItem(faceCacheKey(albumUrl), JSON.stringify(compact));
    } catch { /* ignore quota */ }
  }

  function buildClusters() {
    const me = getUserFace();
    const out = [];
    for (const [photoUrl, faces] of Object.entries(faceEntries)) {
      for (const f of faces || []) {
        if (!Array.isArray(f.descriptor) || f.descriptor.length !== 128) continue;
        let best = -1, bestDist = FACE_THRESHOLD;
        for (let i = 0; i < out.length; i++) {
          const dist = window.DFCFace ? DFCFace.euclideanDistance(f.descriptor, out[i].centroid) : 99;
          if (dist < bestDist) { bestDist = dist; best = i; }
        }
        if (best >= 0) {
          const cl = out[best];
          cl.urls.add(photoUrl);
          if (!cl.thumb && f.thumb) cl.thumb = f.thumb;
          for (let d = 0; d < 128; d++) cl.centroid[d] = (cl.centroid[d] * cl.count + f.descriptor[d]) / (cl.count + 1);
          cl.count += 1;
        } else {
          out.push({ id: 'p-' + (out.length + 1), centroid: [...f.descriptor], thumb: f.thumb || '', urls: new Set([photoUrl]), count: 1 });
        }
      }
    }
    out.sort((a, b) => b.urls.size - a.urls.size);
    let idx = 1;
    clusters = out.map(cl => {
      const isMe = me && window.DFCFace && DFCFace.euclideanDistance(cl.centroid, me.descriptor) < FACE_THRESHOLD;
      return {
        id: cl.id,
        label: isMe ? `You (${me.name.split(' ')[0]})` : `Person ${idx++}`,
        thumb: cl.thumb || (isMe ? me.avatarUrl : ''),
        photos: Array.from(cl.urls)
      };
    });
  }

  function updateFacePanel() {
    const panel = $('#avFacePanel');
    if (!panel) return;
    panel.hidden = !allPhotos.length;
    const me = getUserFace();
    const myMatches = new Set();
    if (me && window.DFCFace) {
      for (const [u, faces] of Object.entries(faceEntries)) {
        if ((faces || []).some(f => DFCFace.euclideanDistance(f.descriptor, me.descriptor) < FACE_THRESHOLD)) myMatches.add(u);
      }
    }

    const myImg = $('#avMyFaceImg');
    if (me && me.avatarUrl) { myImg.src = me.avatarUrl; myImg.hidden = false; } else { myImg.hidden = true; }
    const findBtn = $('#avFindMeBtn');
    const addLbl = $('#avAddFaceLbl');
    if (me) {
      findBtn.hidden = false;
      findBtn.textContent = `Find My Photos (${myMatches.size})`;
      findBtn.classList.toggle('on', activeFilter === 'mine');
      addLbl.style.display = 'none';
    } else {
      findBtn.hidden = true;
      addLbl.style.display = '';
    }

    buildClusters();
    const scanned = Object.keys(faceEntries).length;
    $('#avFaceInfo').textContent = scanning
      ? `Scanning faces (${scanned}/${allPhotos.length})…`
      : scanned > 0
        ? `Categorized ${clusters.length} people across ${scanned} scanned photos`
        : 'Group photos by faces so you can find your pictures fast';

    const scanBtn = $('#avScanBtn');
    scanBtn.hidden = scanned >= allPhotos.length;
    scanBtn.textContent = scanning ? `Scanning ${scanned}/${allPhotos.length}` : scanned > 0 ? 'Finish Scanning Faces' : 'Categorize by Faces';
    $('#avStopScanBtn').hidden = !scanning;

    const people = $('#avPeople');
    if (!clusters.length) { people.innerHTML = ''; return; }
    people.innerHTML = `
      <button type="button" class="av-person ${activeFilter === 'all' ? 'on' : ''}" data-pf="all">
        <span class="av-person-ic">👥</span><strong>All Photos</strong><em>${allPhotos.length}</em>
      </button>` +
      clusters.map(c => `
        <button type="button" class="av-person ${activeFilter === c.id ? 'on' : ''}" data-pf="${esc(c.id)}">
          ${c.thumb ? `<img src="${esc(c.thumb)}" alt="${esc(c.label)}">` : `<span class="av-person-ic">🙂</span>`}
          <strong>${esc(c.label)}</strong><em>${c.photos.length}</em>
        </button>`).join('');
  }

  function applyFilterAndRenderGrid() {
    const me = getUserFace();
    if (activeFilter === 'all') shownPhotos = [...allPhotos];
    else if (activeFilter === 'mine' && me && window.DFCFace) {
      shownPhotos = allPhotos.filter(u => (faceEntries[u] || []).some(f => DFCFace.euclideanDistance(f.descriptor, me.descriptor) < FACE_THRESHOLD));
    } else {
      const cl = clusters.find(c => c.id === activeFilter);
      const set = cl ? new Set(cl.photos) : null;
      shownPhotos = set ? allPhotos.filter(u => set.has(u)) : [...allPhotos];
    }

    $('#avN').textContent = allPhotos.length ? `· ${shownPhotos.length} of ${allPhotos.length} photos` : '';
    if (!shownPhotos.length) {
      grid.innerHTML = `<div class="empty">${scanning ? 'Scanning album for matching faces…' : 'No matching photos found in scanned images.'}<br><button type="button" class="av-pill" id="avShowAllBtn" style="margin-top:10px">Show All Photos</button></div>`;
      const b = $('#avShowAllBtn');
      if (b) b.onclick = () => { activeFilter = 'all'; updateFacePanel(); applyFilterAndRenderGrid(); };
      return;
    }

    grid.innerHTML = shownPhotos.map((u, k) => `
      <div class="ph-wrap">
        <button type="button" class="ph" data-k="${k}" aria-label="Open photo ${k + 1}">
          <img src="${esc(u)}=w480-h480-c" alt="${esc(current ? current.t : 'Photo')} ${k + 1}" loading="lazy" referrerpolicy="no-referrer">
        </button>
        <button type="button" class="ph-dl" data-dl-k="${k}" title="Download full photo" aria-label="Download photo">⬇</button>
      </div>`).join('');
  }

  async function runFaceScan(autoSelectMine) {
    if (!current || !allPhotos.length || scanning || !window.DFCFace) return;
    scanning = true;
    scanAborted = false;
    const progWrap = $('#avFaceProg'), progBar = $('#avFaceBar');
    progWrap.hidden = false;

    const uncached = allPhotos.filter(u => !faceEntries[u]);
    let done = allPhotos.length - uncached.length;
    progBar.style.width = `${Math.round((done / allPhotos.length) * 100)}%`;
    updateFacePanel();

    for (const u of uncached) {
      if (scanAborted) break;
      try {
        faceEntries[u] = await DFCFace.detectFacesInProxiedPhoto(u, getBase());
      } catch {
        faceEntries[u] = [];
      }
      done += 1;
      progBar.style.width = `${Math.round((done / allPhotos.length) * 100)}%`;
      updateFacePanel();
      if (activeFilter !== 'all') applyFilterAndRenderGrid();
      if (done % 6 === 0 && current.g) saveFaceCache(current.g, faceEntries);
    }

    if (current.g) saveFaceCache(current.g, faceEntries);
    scanning = false;
    progWrap.hidden = true;
    if (!scanAborted && autoSelectMine) activeFilter = 'mine';
    updateFacePanel();
    applyFilterAndRenderGrid();
  }

  if ($('#avScanBtn')) $('#avScanBtn').onclick = () => runFaceScan(false);
  if ($('#avStopScanBtn')) $('#avStopScanBtn').onclick = () => { scanAborted = true; };
  if ($('#avFindMeBtn')) {
    $('#avFindMeBtn').onclick = () => {
      if (activeFilter === 'mine') activeFilter = 'all';
      else if (Object.keys(faceEntries).length < allPhotos.length && !scanning) { activeFilter = 'mine'; runFaceScan(true); }
      else activeFilter = 'mine';
      updateFacePanel();
      applyFilterAndRenderGrid();
    };
  }
  if ($('#avPeople')) {
    $('#avPeople').onclick = e => {
      const b = e.target.closest('[data-pf]');
      if (!b) return;
      activeFilter = b.dataset.pf;
      updateFacePanel();
      applyFilterAndRenderGrid();
    };
  }
  if ($('#avAddFaceInp')) {
    $('#avAddFaceInp').onchange = async e => {
      const f = e.target.files && e.target.files[0];
      if (!f || !window.DFCFace) return;
      try {
        const res = await DFCFace.extractFaceFromFile(f);
        if (window.Auth) Auth.saveFace(res);
        activeFilter = 'mine';
        updateFacePanel();
        if (Object.keys(faceEntries).length < allPhotos.length) runFaceScan(true);
        else applyFilterAndRenderGrid();
      } catch (err) {
        alert(err.message);
      }
    };
  }

  /* ---------- open one album inside website ---------- */
  async function openAlbum(i) {
    const a = albums[i]; if (!a) return;
    current = a; scanAborted = true; scanning = false; activeFilter = 'all'; faceEntries = {}; clusters = [];
    list.hidden = true; albumView.hidden = false; av.scrollTop = 0;
    $('#avAT').textContent = a.t; $('#avAD').textContent = showDate(a.d); $('#avN').textContent = '';
    const gp = safe(a.g);
    $('#avExt').href = gp || '#'; $('#avExt').style.display = gp ? '' : 'none';
    $('#avFacePanel').hidden = true;
    grid.innerHTML = Array.from({ length: 12 }, () => '<span class="ph sk" style="aspect-ratio:1;border-radius:10px"></span>').join('');

    if (!gp) {
      allPhotos = safe(a.i) ? [safe(a.i)] : [];
      shownPhotos = [...allPhotos];
      applyFilterAndRenderGrid();
      return;
    }
    try {
      const r = cache[a.g] || (cache[a.g] = await fetchPhotos(a.g));
      if (current !== a) return;
      allPhotos = r.photos || [];
      if (!a.d && r.date) $('#avAD').textContent = r.date;
      faceEntries = loadFaceCache(a.g);
      updateFacePanel();
      applyFilterAndRenderGrid();
    } catch (e) {
      delete cache[a.g];
      if (current === a) grid.innerHTML = `<div class="empty">The photos could not be loaded here (${esc(e.message)}).<br><a href="${esc(gp)}" target="_blank" rel="noopener">Open the album on Google Photos ↗</a></div>`;
    }
  }
  async function fetchPhotos(g) {
    const r = await fetch(`${getBase()}/api/album-photos?url=${encodeURIComponent(g)}`), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'error ' + r.status);
    if (!j.photos || !j.photos.length) throw new Error('no photos found');
    return j;
  }

  /* ---------- local photo download + full-size lightbox ---------- */
  async function downloadPhotoAt(idx) {
    const u = shownPhotos[idx];
    if (!u) return;
    const rawSlug = String(current?.t || 'dfc-photo');
    // header + download attribute must stay latin1-safe (album titles contain emoji)
    const slug = (rawSlug.replace(/[^\x20-\x7E]/g, '').replace(/[\\/:*?"<>|\x00-\x1F]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').trim() || 'dfc-photo').slice(0, 45);
    const baseName = `${slug}-${idx + 1}`;
    toast('Preparing full-size photo…', true);
    try {
      const url = `${getBase()}/api/photo-download?url=${encodeURIComponent(u)}&name=${encodeURIComponent(baseName)}`;
      const r = await fetch(url);
      if (!r.ok) {
        let msg = `Could not download photo (${r.status}).`;
        try { const j = await r.json(); if (j.error) msg = `Could not download photo: ${j.error}`; } catch { /* not json */ }
        throw new Error(msg);
      }
      const blobUrl = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = blobUrl; a.download = `${baseName}.jpg`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 3000);
      toast(`Saved "${baseName}.jpg" to your device.`);
    } catch (e) {
      toast(e.message || 'Download failed. Try again.');
    }
  }

  const full = u => /googleusercontent\.com/.test(u) ? u + '=w1600' : u;
  function showPhoto(k) {
    if (!shownPhotos.length) return;
    li = (k + shownPhotos.length) % shownPhotos.length;
    lbImg.src = full(shownPhotos[li]); lbImg.alt = `${current ? current.t : 'Photo'} ${li + 1}`;
    $('#lbN').textContent = `${li + 1} / ${shownPhotos.length}`;
    [li + 1, li - 1].forEach(n => { const p = shownPhotos[(n + shownPhotos.length) % shownPhotos.length]; if (p) new Image().src = full(p) });
  }
  grid.onclick = e => {
    const dl = e.target.closest('[data-dl-k]');
    if (dl) { e.stopPropagation(); downloadPhotoAt(+dl.dataset.dlK); return; }
    const b = e.target.closest('[data-k]');
    if (b) { lb.hidden = false; showPhoto(+b.dataset.k); }
  };
  if ($('#lbDl')) $('#lbDl').onclick = () => downloadPhotoAt(li);
  $('#lbClose').onclick = () => { lb.hidden = true };
  $('#lbPrev').onclick = () => showPhoto(li - 1);
  $('#lbNext').onclick = () => showPhoto(li + 1);
  lb.onclick = e => { if (e.target === lb) lb.hidden = true };
  let sx = null;
  lb.addEventListener('pointerdown', e => { sx = e.clientX });
  lb.addEventListener('pointerup', e => { if (sx !== null && Math.abs(e.clientX - sx) > 50) showPhoto(li + (e.clientX < sx ? 1 : -1)); sx = null });
  addEventListener('keydown', e => {
    if (av.hidden) return;
    if (!lb.hidden) { if (e.key === 'Escape') lb.hidden = true; else if (e.key === 'ArrowRight') showPhoto(li + 1); else if (e.key === 'ArrowLeft') showPhoto(li - 1); return }
    if (e.key === 'Escape') { if (!albumView.hidden) showList(); else closeViewer() }
  });

  try { renderDeck(); }
  catch (e) { deck.innerHTML = '<div class="empty">Albums could not load: ' + esc(e.message) + '</div>'; }
  addEventListener('resize', () => { clearTimeout(renderDeck.t); renderDeck.t = setTimeout(renderDeck, 150) });
});
