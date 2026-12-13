// api/borrow-request.js — creates a borrow request in data.json → loans[]
const GH = { owner: 'davisct101', repo: 'dfc', branch: 'main', path: 'data.json' };
const API = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/`;
const b64e = s => Buffer.from(s, 'utf8').toString('base64');
const b64d = s => Buffer.from(s, 'base64').toString('utf8');

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    const token = process.env.GH_TOKEN;
    if (!token) return res.status(500).json({ error: 'GH_TOKEN not set' });
    const { bookId, name, email, phone, userId } = req.body || {};
    if (!bookId || !name || !email || !phone) return res.status(400).json({ error: 'Missing fields' });
    const hdr = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
    try {
        const g = await fetch(API + GH.path + '?ref=' + GH.branch + '&t=' + Date.now(), { headers: hdr });
        const j = await g.json();
        if (!g.ok) return res.status(502).json({ error: 'Cannot read data.json' });
        const data = JSON.parse(b64d(j.content));
        data.library = data.library || {};
        data.library.loans = data.library.loans || [];
        const loan = {
            id: 'ln' + Date.now(),
            bookId,
            borrower: userId || email,
            borrowerName: name,
            email,
            phone,
            out: new Date().toISOString().slice(0, 10),
            due: null,
            returned: null,
            status: 'pending'
        };
        data.library.loans.push(loan);
        const body = { message: 'Library: borrow request from ' + name, content: b64e(JSON.stringify(data, null, 2)), branch: GH.branch, sha: j.sha };
        const p = await fetch(API + GH.path, { method: 'PUT', headers: hdr, body: JSON.stringify(body) });
        if (!p.ok) return res.status(502).json({ error: 'Could not save request' });
        const wa = data.library.waOwner || '';
        return res.status(200).json({ ok: true, loan, whatsapp: wa ? `https://wa.me/${wa}?text=${encodeURIComponent('Borrow request: ' + bookId + ' from ' + name + ' (' + phone + ')')}` : '' });
    } catch (e) {
        return res.status(502).json({ error: 'Server error: ' + e.message });
    }
};
