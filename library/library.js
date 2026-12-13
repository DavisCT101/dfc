/* library.js — public library page (load after data.js + auth.js) */
DFC.ready.then(() => {
    const $ = s => document.querySelector(s), esc = DFC.esc, safe = DFC.safe;
    const BASE = typeof API_BASE !== 'undefined' ? API_BASE : '';
    const LIB = DFC.get('library', { ebooks: [], market: [], borrow: [], loans: [] });
    const E = LIB.ebooks || [], M = LIB.market || [], B = LIB.borrow || [];

    /* ---------- auth gate (borrow needs login) ---------- */
    const user = Auth.current();
    const needLogin = () => { if (!user) { location.href = 'login.html?next=library.html'; return true } return false };

    /* ---------- search ---------- */
    let q = '';
    $('#libSearch').oninput = e => { q = e.target.value.toLowerCase(); renderAll() };
    const hit = o => !q || `${o.t} ${o.a} ${(o.tags || []).join(' ')}`.toLowerCase().includes(q);

    /* ---------- tabs ---------- */
    $('#libTabs').onclick = e => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        $('#libTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        ['ebooks', 'market', 'borrow'].forEach(t => $('#lib' + t[0].toUpperCase() + t.slice(1)).hidden = t !== b.dataset.t);
    };

    /* ---------- render ---------- */
    const bg = u => u ? `style="background-image:url('${esc(DFC.url(u))}')"` : '';
    const money = n => n ? `KSh ${n}` : 'Free';

    function renderAll() {
        // EBOOKS
        const eb = E.filter(hit);
        $('#ebGrid').innerHTML = eb.length ? eb.map(b => `
      <article class="book-card">
        <div class="book-cover" ${bg(b.cover)}>
          ${b.price ? `<span class="tag price">${money(b.price)}</span>` : '<span class="tag free">Free</span>'}
        </div>
        <div class="book-body">
          <h3>${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a)}</p>
          <p class="desc">${esc(b.desc || '')}</p>
          <div class="book-actions">
            <button class="btn sm" data-read="${b.id}">Read</button>
            <button class="btn sm ghost" data-dl="${b.id}">Download</button>
          </div>
        </div>
      </article>`).join('') : '<div class="empty">No ebooks match.</div>';

        // MARKET
        const mk = M.filter(hit);
        $('#mkGrid').innerHTML = mk.length ? mk.map(b => `
      <article class="book-card market">
        <div class="book-cover" ${bg(b.cover)}>
          <span class="tag price">${money(b.price)}</span>
        </div>
        <div class="book-body">
          <h3>${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a)}</p>
          <p class="desc">${esc(b.desc || '')}</p>
          <a class="btn sm wa" href="https://wa.me/${esc(b.wa)}?text=${encodeURIComponent('Hi, I want to order "' + b.t + '" from the DFC library.')}" target="_blank" rel="noopener">Order on WhatsApp</a>
        </div>
      </article>`).join('') : '<div class="empty">No books for sale yet.</div>';

        // BORROW
        const br = B.filter(hit);
        $('#brGrid').innerHTML = br.length ? br.map(b => `
      <article class="book-card">
        <div class="book-cover" ${bg(b.cover)}></div>
        <div class="book-body">
          <h3>${esc(b.t)}</h3>
          <p class="by">by ${esc(b.a)}</p>
          <p class="avail">${b.available} of ${b.copies} available</p>
          <button class="btn sm" data-borrow="${b.id}" ${b.available <= 0 ? 'disabled' : ''}>${b.available > 0 ? 'Borrow' : 'All out'}</button>
        </div>
      </article>`).join('') : '<div class="empty">No physical books yet.</div>';
    }

    /* ---------- download ---------- */
    document.addEventListener('click', e => {
        const dl = e.target.closest('[data-dl]');
        if (dl) { const b = E.find(x => x.id === dl.dataset.dl); if (b) { const a = document.createElement('a'); a.href = DFC.url(b.pdf); a.download = b.t + '.pdf'; a.click() } return }
        const rd = e.target.closest('[data-read]');
        if (rd) openReader(E.find(x => x.id === rd.dataset.read));
        const bo = e.target.closest('[data-borrow]');
        if (bo) openBorrow(B.find(x => x.id === bo.dataset.borrow));
    });

    /* ---------- in-page PDF reader with progress ---------- */
    let pdfDoc = null, pageNum = 1, progKey = null;
    const rd = $('#reader'), pages = $('#rdPages');

    async function openReader(b) {
        if (!b) return;
        rd.hidden = false; document.body.style.overflow = 'hidden';
        $('#rdTitle').textContent = b.t; $('#rdDl').onclick = () => { const a = document.createElement('a'); a.href = DFC.url(b.pdf); a.download = b.t + '.pdf'; a.click() };
        progKey = 'dfc_prog_' + b.id + '_' + (user ? user.id : 'guest');
        const saved = +(localStorage.getItem(progKey) || 1);
        pages.innerHTML = '<div class="empty">Loading PDF…</div>';
        try {
            pdfDoc = await pdfjsLib.getDocument(DFC.url(b.pdf)).promise;
            await showPage(saved);
        } catch (err) {
            pages.innerHTML = `<div class="empty">Could not load PDF (${esc(err.message)}). <a href="${esc(DFC.url(b.pdf))}" download>Download instead</a></div>`;
        }
    }

    async function showPage(n) {
        if (!pdfDoc) return;
        pageNum = Math.min(Math.max(1, n), pdfDoc.numPages);
        const page = await pdfDoc.getPage(pageNum);
        const vp = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        pages.innerHTML = ''; pages.appendChild(canvas);
        $('#rdNum').textContent = `${pageNum} / ${pdfDoc.numPages}`;
        const pct = Math.round(pageNum / pdfDoc.numPages * 100);
        $('#rdPct').textContent = pct + '%'; $('#rdBar').style.width = pct + '%';
        if (progKey) localStorage.setItem(progKey, pageNum);
    }
    $('#rdPrev').onclick = () => showPage(pageNum - 1);
    $('#rdNext').onclick = () => showPage(pageNum + 1);
    $('#rdBack').onclick = () => { rd.hidden = true; document.body.style.overflow = ''; pdfDoc = null };
    addEventListener('keydown', e => { if (!rd.hidden) { if (e.key === 'ArrowRight') showPage(pageNum + 1); if (e.key === 'ArrowLeft') showPage(pageNum - 1); if (e.key === 'Escape') $('#rdBack').click() } });

    /* ---------- borrow request ---------- */
    let borrowBook = null;
    function openBorrow(b) {
        if (!b) return; if (needLogin()) return;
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
            const r = await fetch(`${BASE}/api/borrow-request`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bookId: borrowBook.id, name, email, phone, userId: user.id })
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Request failed');
            $('#bmMsg').textContent = '✅ Request sent. Admin will confirm and set a return date. You will get a WhatsApp reminder.';
            setTimeout(() => $('#borrowModal').hidden = true, 1800);
        } catch (e) { $('#bmMsg').textContent = '❌ ' + e.message }
    };

    renderAll();
});
