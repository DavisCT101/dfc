/* albums.js: the albums section. Load it AFTER data.js (and after script.js).
   - a 3-picture collage (newest albums first); tap a frame to open it
   - search by name or date
   - albums open INSIDE the website with a photo viewer, plus direct Google Photos links */
DFC.ready.then(() => {

    const $ = s => document.querySelector(s), esc = DFC.esc, safe = DFC.safe;
    const BASE = typeof API_BASE !== 'undefined' ? API_BASE : '';
    const albums = DFC.get('a', []);
    const deck = $('#deck');
    if (!deck) return;
    const NEED = ['albumsOpen', 'av', 'avList', 'avAlbum', 'avSearch', 'avCount', 'avClose', 'avBack', 'avAT', 'avAD', 'avN', 'avExt', 'avPhotos', 'lb', 'lbImg', 'lbN', 'lbClose', 'lbPrev', 'lbNext'];
    const missing = NEED.filter(id => !document.getElementById(id));
    if (missing.length) { console.error('albums.js: index.html is missing these ids: ' + missing.join(', ') + '. Paste the full albums block (albums-section.html).'); deck.innerHTML = '<div class="empty">Albums block is incomplete. Missing ids: ' + esc(missing.join(', ')) + '</div>'; return }

    const av = $('#av'), list = $('#avList'), albumView = $('#avAlbum'), grid = $('#avPhotos'), search = $('#avSearch'), lb = $('#lb'), lbImg = $('#lbImg');
    const cache = {};
    let photos = [], li = 0, current = null;

    /* ---------- helpers ---------- */
    const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const cover = (a, w) => safe(a.i) || (safe(a.g) ? `${BASE}/api/album-cover?img=1&w=${w}&url=${encodeURIComponent(a.g)}` : '');
    const bgStyle = u => (u ? `style="background-image:url('${esc(u)}')"` : '');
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

    /* ---------- the 3-picture collage ---------- */
    function renderDeck() {
        const open = $('#albumsOpen');
        const pool = albums.filter(a => safe(a.g));
        const picks = pool.slice(0, 3);
        if (!picks.length) { deck.innerHTML = '<div class="empty">No albums yet.</div>'; open.hidden = true; return }
        open.hidden = false; open.textContent = `See all ${albums.length} album${albums.length === 1 ? '' : 's'}`;
        deck.className = 'collage';
        /* each frame is ONE link: click anywhere on the picture and Google Photos opens */
        deck.innerHTML = picks.map((a, i) => `
          <a class="frame f${i + 1}" href="${esc(safe(a.g))}" target="_blank" rel="noopener" aria-label="Open album on Google Photos: ${esc(a.t)}">
            <span class="im" ${bgStyle(cover(a, 600))}></span>
            <span class="cap"><strong>${esc(a.t)}</strong><em>${esc(showDate(a.d))}</em><span class="gp">Google Photos ↗</span></span>
          </a>`).join('');
    }
    $('#albumsOpen').onclick = () => openViewer();

    /* ---------- the viewer: all albums + search ---------- */
    function openViewer() {
        av.hidden = false; document.body.style.overflow = 'hidden';
        history.pushState({ dfcAv: 1 }, '');
        showList(); setTimeout(() => search.focus({ preventScroll: true }), 60);
    }
    function closeViewer(fromPop) {
        av.hidden = true; lb.hidden = true; document.body.style.overflow = '';
        if (!fromPop && history.state && history.state.dfcAv) history.back();
    }
    addEventListener('popstate', () => { if (!av.hidden) closeViewer(true) });
    $('#avClose').onclick = () => closeViewer();

    function showList() { albumView.hidden = true; list.hidden = false; $('.av-bar').classList.remove('sub'); renderList() }
    function renderList() {
        const items = matches();
        $('#avCount').textContent = `${items.length} of ${albums.length}`;
        list.innerHTML = items.length
            ? items.map(a => {
                const g = safe(a.g);
                const inner = `<span class="av-cover" ${bgStyle(cover(a, 600))}></span><span class="av-t">${esc(a.t)}</span><span class="av-d">${esc(showDate(a.d))}</span>${g ? '<span class="av-gp">Google Photos ↗</span>' : ''}`;
                return `<div class="av-card">${g
                    ? `<a class="av-open" href="${esc(g)}" target="_blank" rel="noopener">${inner}</a>`
                    : `<button type="button" class="av-open" data-g="${albums.indexOf(a)}">${inner}</button>`}</div>`
            }).join('')
            : `<div class="empty">No album matches “${esc(search.value)}”. Try a name, a month or a year.</div>`;
    }
    search.oninput = renderList;
    list.onclick = e => { const c = e.target.closest('[data-g]'); if (c) openAlbum(+c.dataset.g) };
    $('#avBack').onclick = showList;

    /* ---------- one album, shown inside the website ---------- */
    async function openAlbum(i) {
        const a = albums[i]; if (!a) return; current = a;
        list.hidden = true; albumView.hidden = false; av.scrollTop = 0;
        $('#avAT').textContent = a.t; $('#avAD').textContent = showDate(a.d); $('#avN').textContent = '';
        const gp = safe(a.g);
        $('#avExt').href = gp || '#'; $('#avExt').style.display = gp ? '' : 'none';
        grid.innerHTML = Array.from({ length: 12 }, () => '<span class="ph sk"></span>').join('');
        if (!gp) {
            photos = safe(a.i) ? [safe(a.i)] : [];
            $('#avN').textContent = photos.length ? `· 1 photo` : '';
            grid.innerHTML = photos.length
                ? `<button type="button" class="ph" data-k="0" aria-label="Open photo"><img src="${esc(photos[0])}" alt="${esc(a.t)}" referrerpolicy="no-referrer"></button>`
                : '<div class="empty">No photos in this album yet.</div>';
            return;
        }
        try {
            const r = cache[a.g] || (cache[a.g] = await fetchPhotos(a.g));
            if (current !== a) return;
            photos = r.photos; $('#avN').textContent = `· ${photos.length} photo${photos.length === 1 ? '' : 's'}`;
            if (!a.d && r.date) $('#avAD').textContent = r.date;
            grid.innerHTML = photos.map((u, k) => `<button type="button" class="ph" data-k="${k}" aria-label="Open photo ${k + 1}"><img src="${esc(u)}=w480-h480-c" alt="${esc(a.t)}, photo ${k + 1}" loading="lazy" referrerpolicy="no-referrer"></button>`).join('')
                + `<a class="ph more" href="${esc(gp)}" target="_blank" rel="noopener">Looking for more? See the full album on Google Photos ↗</a>`;
        } catch (e) {
            delete cache[a.g];
            if (current === a) grid.innerHTML = `<div class="empty">The photos could not be loaded here (${esc(e.message)}).<br><a href="${esc(gp)}" target="_blank" rel="noopener">Open the album on Google Photos ↗</a></div>`;
        }
    }
    async function fetchPhotos(g) {
        const r = await fetch(`${BASE}/api/album-photos?url=${encodeURIComponent(g)}`), j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'error ' + r.status);
        if (!j.photos || !j.photos.length) throw new Error('no photos found');
        return j;
    }

    /* ---------- full-size photo viewer ---------- */
    const full = u => /googleusercontent\.com/.test(u) ? u + '=w1600' : u;
    function showPhoto(k) {
        if (!photos.length) return;
        li = (k + photos.length) % photos.length;
        lbImg.src = full(photos[li]); lbImg.alt = `${current ? current.t : 'Photo'} ${li + 1}`; $('#lbN').textContent = `${li + 1} / ${photos.length}`;
        [li + 1, li - 1].forEach(n => { const p = photos[(n + photos.length) % photos.length]; if (p) new Image().src = full(p) });
    }
    grid.onclick = e => { const b = e.target.closest('[data-k]'); if (b) { lb.hidden = false; showPhoto(+b.dataset.k) } };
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

    try { renderDeck(); console.info('albums.js: ' + albums.length + ' album(s) loaded'); }
    catch (e) { console.error('albums.js failed:', e); deck.innerHTML = '<div class="empty">Albums could not load: ' + esc(e.message) + '</div>'; }
    addEventListener('resize', () => { clearTimeout(renderDeck.t); renderDeck.t = setTimeout(renderDeck, 150) });
});
