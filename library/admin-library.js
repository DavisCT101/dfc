/* admin-library.js — the Library section of the DFC admin.
   Load BEFORE admin.js. admin.js calls DFCLibrary.view / click / submit / reset.
   Books are stored in 'library' (published to data.json).
   Loans are stored in 'loans' (this browser only, so borrower details are not public). */
window.DFCLibrary = (() => {
    const E = s => DFC.esc(s);
    const TABS = { ebooks: 'Ebooks', market: 'For sale', borrow: 'Borrow (physical)', loans: 'Loans' };
    const NAMES = { ebooks: 'ebook', market: 'book for sale', borrow: 'physical book' };
    const MAX_PDF_MB = 25;
    let tab = 'ebooks', ed = null;

    const get = () => {
        const l = DFC.get('library', {}) || {};
        return { ...l, ebooks: [...(l.ebooks || [])], market: [...(l.market || [])], borrow: [...(l.borrow || [])], loans: [...(l.loans || [])], waOwner: l.waOwner || '' };
    };
    const put = lib => DFC.set('library', lib);
    const loans = () => [...DFC.get('loans', [])];
    const putLoans = v => DFC.set('loans', v);
    const toast = t => { const e = document.querySelector('#toast'); e.textContent = t; e.classList.add('on'); setTimeout(() => e.classList.remove('on'), 2600) };

    /* 0712... / 712... / +254712... -> 254712... */
    const phone = v => {
        const d = String(v || '').replace(/\D/g, '');
        if (d.startsWith('0')) return '254' + d.slice(1);
        if (d.length === 9 && /^[17]/.test(d)) return '254' + d;
        return d;
    };
    const day = offset => { const d = new Date(Date.now() + offset * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
    const field = (label, name, value, attrs = '') => `<label>${label}<input name="${name}" value="${E(value == null ? '' : value)}" ${attrs}></label>`;

    /* Covers: exactly the chain the public library cards use — admin's cover photo →
       the server's render of page 1 → pdf.js → the plain gradient placeholder. */
    const thumbs = new Map();      // pdf path -> picture URL, so re-renders are instant
    let thumbQueue = Promise.resolve();
    const base = () => (typeof API_BASE !== 'undefined' ? API_BASE : '');

    function coverHtml(b) {
        const src = b.cover ? DFC.url(b.cover) : (b.pdf && thumbs.has(b.pdf) ? thumbs.get(b.pdf) : '');
        return `<img class="cover-img"${src ? ` src="${E(src)}"` : ''}${b.pdf && !src ? ` data-pdf="${E(b.pdf)}"` : ''} alt="" loading="lazy">`;
    }

    function ensurePdfJs() {
        if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
        if (pdfjsLoading) return pdfjsLoading;
        pdfjsLoading = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
            s.onload = () => {
                if (window.pdfjsLib?.GlobalWorkerOptions)
                    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                resolve(window.pdfjsLib);
            };
            s.onerror = () => reject(new Error('pdf.js could not be loaded'));
            document.head.appendChild(s);
        });
        return pdfjsLoading;
    }
    let pdfjsLoading = null;

    async function drawFirstPage(path) {
        const lib = await ensurePdfJs();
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
        thumbQueue = thumbQueue.then(async () => {     // one at a time: kinder to memory
            try {
                if (!thumbs.has(path)) thumbs.set(path, await drawFirstPage(path));
                img.hidden = false;
                img.src = thumbs.get(path);
            } catch {
                img.hidden = true;                      // the gradient placeholder stays
            }
        });
    }

    function loadThumb(img) {
        const path = img.dataset.pdf;
        if (!path) return;
        if (thumbs.has(path)) { delete img.dataset.pdf; img.src = thumbs.get(path); return; }
        img.onerror = () => { img.onerror = () => { img.hidden = true; }; img.dataset.pdf = path; renderThumb(img); };
        img.src = `${base()}/api/book?action=book-page&pdf=${encodeURIComponent(path)}&page=1&w=420`;
    }

    function watchCovers() {
        const imgs = document.querySelectorAll('#view .cover-img');
        if (typeof IntersectionObserver === 'undefined') { imgs.forEach(loadThumb); return }
        const io = new IntersectionObserver(es => es.forEach(e => {
            if (!e.isIntersecting) return;
            io.unobserve(e.target);
            loadThumb(e.target);
        }), { rootMargin: '300px' });
        imgs.forEach(img => {
            if (img.dataset.pdf && !img.getAttribute('src')) io.observe(img);
            else if (!img.dataset.pdf) img.onerror = () => { img.hidden = true; };
            else img.onerror = () => { img.onerror = () => { img.hidden = true; }; renderThumb(img); };  // broken admin cover
        });
    }

    /* ---------- views ---------- */
    function form(lib) {
        const it = ed !== null ? lib[tab][ed] || {} : {};
        let extra = '';
        if (tab === 'ebooks') extra = `<div class="c2">${field('PDF file path or link', 'pdf', it.pdf, 'placeholder="assets/books/name.pdf"')}<label>…or upload a PDF (max ${MAX_PDF_MB} MB)<input name="pdffile" type="file" accept="application/pdf,.pdf"></label></div>
 <div class="c2">${field('Tags (separate with commas)', 'tags', (it.tags || []).join(', '), 'placeholder="Prayer, Leadership"')}${field('Price in KSh (label only, 0 = Free)', 'price', it.price || 0, 'type="number" min="0"')}</div>
 <p class="mute">A price on an ebook only changes its label. Anyone can still read and download it.</p>`;
        if (tab === 'market') extra = `<div class="c2">${field('Price in KSh', 'price', it.price, 'type="number" min="0" required')}${field('Seller WhatsApp (empty = owner number)', 'wa', it.wa, 'placeholder="0712 345 678"')}</div>`;
        if (tab === 'borrow') extra = `<div class="c2">${field('Number of copies', 'copies', it.copies || 1, 'type="number" min="0" step="1" required')}${field('Where it is kept', 'location', it.location, 'placeholder="DFC Office Shelf"')}</div>`;
        return `<form class="card fm" data-f="lib-book"><h3>${ed !== null ? 'Edit' : 'Add'} ${NAMES[tab]}</h3>
 <div class="c2">${field('Title', 't', it.t, 'required')}${field('Author', 'a', it.a)}</div>
 <label>Description<textarea name="desc" rows="3">${E(it.desc || '')}</textarea></label>${extra}
 <div class="c2">${field('Cover image link (optional)', 'cover', String(it.cover || '').startsWith('data:') ? '' : it.cover, 'placeholder="assets/images/cover.jpg or https://..."')}<label>…or upload a cover photo<input name="coverfile" type="file" accept="image/*"></label></div>
 <div class="acts"><button class="btn">${ed !== null ? 'Save changes' : 'Add book'}</button>${ed !== null ? '<button type="button" class="btn g" data-l="cancel">Cancel</button>' : ''}</div></form>`;
    }

    function list(lib) {
        const rows = lib[tab].map((b, i) => {
            const info = tab === 'ebooks' ? (b.price ? `KSh ${b.price}` : 'Free') + (b.pdf ? '' : ' · no PDF')
                : tab === 'market' ? `KSh ${b.price || 0}`
                    : `${b.available} of ${b.copies} available`;
            return `<div class="row"><div class="thumb bk">${coverHtml(b)}</div><div class="g1"><b>${E(b.t)}</b><p>${E(b.a || 'Unknown')} · ${E(info)}</p></div><div class="acts"><button class="btn s g" data-l="edit" data-i="${i}">Edit</button><button class="btn s d" data-l="del" data-i="${i}">Delete</button></div></div>`;
        }).join('');
        setTimeout(watchCovers, 0);   // admin.js writes this HTML into #view after view() returns
        return `<section class="card"><h3>${TABS[tab]} (${lib[tab].length})</h3>${rows || '<div class="empty">No books here yet.</div>'}</section>`;
    }

    function loansView(lib) {
        const free = lib.borrow.filter(b => b.available > 0);
        const title = l => l.title || (lib.borrow.find(b => b.id === l.bookId) || {}).t || 'Unknown book';
        const row = (l, i, src) => {
            const out = l.status === 'out' || l.status === 'approved', back = l.status === 'returned';
            const late = out && l.due && l.due < day(0);
            const label = back ? 'Returned' : late ? 'Overdue' : out ? 'Out' : 'Request';
            const action = back ? '' : out ? `<button class="btn s" data-l="return" data-src="${src}" data-i="${i}">Mark returned</button>` : `<button class="btn s" data-l="approve" data-i="${i}">Lend (14 days)</button>`;
            return `<div class="row"><div class="g1"><b>${E(title(l))}</b><p>${E(l.name)} · ${E(l.phone || l.email || '')}${l.due ? ' · due ' + E(l.due) : ''}</p></div><span class="tag ${back ? '' : 'p'}">${label}</span><div class="acts">${action}<button class="btn s d" data-l="delloan" data-src="${src}" data-i="${i}">Delete</button></div></div>`;
        };
        const rows = lib.loans.map((l, i) => row(l, i, 'site')).join('') + loans().map((l, i) => row(l, i, 'local')).join('');
        return `<form class="card fm" data-f="lib-loan"><h3>Record a loan</h3>
 <label>Book<select name="book" required>${free.map(b => `<option value="${E(b.id)}">${E(b.t)} (${b.available} left)</option>`).join('')}</select></label>
 <div class="c2">${field('Borrower name', 'name', '', 'required')}${field('Phone / WhatsApp', 'phone', '', 'required')}</div>
 <div class="c2">${field('Email (optional)', 'email', '', 'type="email"')}${field('Return by', 'due', day(14), 'type="date" required')}</div>
 <div class="acts"><button class="btn" ${free.length ? '' : 'disabled'}>${free.length ? 'Lend book' : 'No copies available to lend'}</button></div></form>
 <section class="card"><h3>Loans</h3><p class="mute">Loans you record here are saved in this browser only.</p>${rows || '<div class="empty">No loans yet.</div>'}</section>`;
    }

    function view() {
        const lib = get();
        const tabs = `<div class="acts">${Object.entries(TABS).map(([k, n]) => `<button class="btn s ${k === tab ? '' : 'g'}" data-l="tab" data-k="${k}">${n}</button>`).join('')}</div>`;
        if (tab === 'loans') return tabs + loansView(lib);
        const owner = tab === 'market' ? `<form class="card fm" data-f="lib-wa">${field('Owner WhatsApp (receives orders)', 'wa', lib.waOwner, 'placeholder="0712 345 678"')}<div class="acts"><button class="btn s">Save number</button></div></form>` : '';
        return tabs + owner + form(lib) + list(lib);
    }

    /* ---------- clicks ---------- */
    function click(el) {
        const a = el.dataset.l, i = +el.dataset.i, lib = get();
        if (a === 'tab') { tab = el.dataset.k; ed = null; return }
        if (a === 'edit') { ed = i; return scrollTo({ top: 0, behavior: 'smooth' }) }
        if (a === 'cancel') { ed = null; return }
        if (a === 'del') {
            const b = lib[tab][i];
            const open = tab === 'borrow' && b.copies > b.available;
            if (!confirm(`Delete "${b.t}"?` + (open ? ' Some copies are still out on loan.' : ''))) return;
            lib[tab].splice(i, 1); put(lib); ed = null; return toast('Deleted. Press Publish to update the website.');
        }

        const src = el.dataset.src, mine = loans();
        const loan = src === 'local' ? mine[i] : lib.loans[i];
        const book = loan && lib.borrow.find(b => b.id === loan.bookId);
        const copy = change => { if (book) { lib.borrow = lib.borrow.map(b => b === book ? { ...b, available: Math.max(0, Math.min(b.copies, b.available + change)) } : b) } };

        if (a === 'approve') {   // a request found in the published file: lend it, and move it to this browser
            if (!book || book.available < 1) return alert('No copy of this book is available.');
            copy(-1); lib.loans.splice(i, 1); put(lib);
            mine.unshift({ ...loan, title: book.t, status: 'out', due: day(14) }); putLoans(mine);
            return toast('Loan recorded');
        }
        if (a === 'return') {
            copy(1);
            if (src === 'local') { mine[i] = { ...loan, status: 'returned' }; putLoans(mine) } else lib.loans[i] = { ...loan, status: 'returned' };
            put(lib); return toast('Returned');
        }
        if (a === 'delloan') {
            const out = loan.status === 'out' || loan.status === 'approved';
            if (!confirm('Delete this loan record?' + (out ? ' The copy will be counted as back on the shelf.' : ''))) return;
            if (out) copy(1);
            if (src === 'local') { mine.splice(i, 1); putLoans(mine) } else lib.loans.splice(i, 1);
            if (out || src !== 'local') put(lib);
        }
    }

    /* ---------- saving ---------- */
    const readDataUrl = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Could not read the file.')); r.readAsDataURL(file) });

    /* PDFs are too big for the browser's draft storage, so they go to GitHub right away. */
    async function uploadPdf(file, title) {
        if (!DFC.token()) throw new Error('Add your GitHub token first (My profile > GitHub publishing), then upload the PDF.');
        if (!/\.pdf$/i.test(file.name)) throw new Error('Please choose a PDF file.');
        if (file.size > MAX_PDF_MB * 1024 * 1024) throw new Error(`This PDF is over ${MAX_PDF_MB} MB. Compress it first.`);
        const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'book';
        const name = `assets/books/${Date.now()}-${slug}.pdf`;
        const content = (await readDataUrl(file)).split(',')[1];
        const r = await fetch(API + name, { method: 'PUT', headers: DFC.hdr(), body: JSON.stringify({ message: 'Admin: upload PDF', content, branch: GH.branch }) });
        if (!r.ok) throw new Error('PDF upload failed. ' + why(r) + await detail(r));
        return name;
    }

    /* returns true when saved (admin.js then redraws the page) */
    async function submit(f) {
        const val = n => (f.elements[n] ? f.elements[n].value.trim() : '');
        const btn = f.querySelector('button.btn'), label = btn.textContent;
        if (f.dataset.f === 'lib-wa') { put({ ...get(), waOwner: phone(val('wa')) }); toast('Number saved. Press Publish to update the website.'); return true }

        if (f.dataset.f === 'lib-loan') {
            const lib = get(), book = lib.borrow.find(b => b.id === val('book'));
            if (!book || book.available < 1) { alert('No copy of this book is available.'); return false }
            lib.borrow = lib.borrow.map(b => b === book ? { ...b, available: b.available - 1 } : b); put(lib);
            const mine = loans();
            mine.unshift({ id: 'ln' + Date.now(), bookId: book.id, title: book.t, name: val('name'), phone: phone(val('phone')), email: val('email'), due: val('due'), status: 'out' });
            putLoans(mine); toast('Loan recorded. Press Publish to update availability.'); return true;
        }

        const kind = tab, index = ed;
        const old = index !== null ? get()[kind][index] || {} : {};
        const o = { ...old, id: old.id || kind.slice(0, 2) + Date.now(), t: val('t'), a: val('a'), desc: val('desc') };
        btn.disabled = true; btn.textContent = 'Saving…';
        try {
            const photo = f.elements['coverfile'].files[0];
            o.cover = photo ? await DFC.resize(photo, 600) : (val('cover') || (String(old.cover || '').startsWith('data:') ? old.cover : ''));
            if (kind === 'ebooks') {
                const pdf = f.elements['pdffile'].files[0];
                if (pdf) btn.textContent = 'Uploading PDF…';
                o.pdf = pdf ? await uploadPdf(pdf, o.t) : val('pdf');
                if (!o.pdf) throw new Error('Add a PDF: upload a file or paste its path.');
                o.tags = val('tags').split(',').map(s => s.trim()).filter(Boolean);
                o.price = +val('price') || 0;
            }
            if (kind === 'market') { o.price = +val('price') || 0; o.wa = phone(val('wa')) }
            if (kind === 'borrow') {
                const copies = Math.max(0, Math.floor(+val('copies') || 0));
                const out = Math.max(0, (old.copies || 0) - (old.available || 0));
                o.copies = copies; o.available = Math.max(0, copies - out); o.location = val('location');
            }
        } catch (x) {
            alert(x.message); btn.disabled = false; btn.textContent = label; return false;   // keep what was typed
        }
        const lib = get();   // read again: the list may have changed during the upload
        if (index !== null) lib[kind][index] = o; else lib[kind].unshift(o);
        put(lib); ed = null; toast('Saved. Press Publish to put it on the website.');
        return true;
    }

    return { view, click, submit, reset: () => { ed = null }, count: () => { const l = get(); return l.ebooks.length + l.market.length + l.borrow.length } };
})();