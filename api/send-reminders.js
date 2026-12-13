// api/send-reminders.js — daily cron, generates WhatsApp reminder links for due loans
// (Vercel cron can't POST to WhatsApp directly; it returns links you can log, or you wire Twilio here.)
const GH = { owner: 'davisct101', repo: 'dfc', branch: 'main', path: 'data.json' };
const API = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/`;
const b64e = s => Buffer.from(s, 'utf8').toString('base64');
const b64d = s => Buffer.from(s, 'base64').toString('utf8');

module.exports = async (req, res) => {
    const token = process.env.GH_TOKEN;
    if (!token) return res.status(500).json({ error: 'GH_TOKEN not set' });
    const hdr = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
    try {
        const g = await fetch(API + GH.path + '?ref=' + GH.branch, { headers: hdr });
        const j = await g.json(); const data = JSON.parse(b64d(j.content));
        const lib = data.library || {}; const loans = lib.loans || [];
        const today = new Date().toISOString().slice(0, 10);
        const due = loans.filter(l => l.status === 'active' && l.due && !l.returned && l.due <= today && !l.reminded);
        const links = due.map(l => ({
            name: l.borrowerName, phone: l.phone, bookId: l.bookId, due: l.due,
            wa: `https://wa.me/${l.phone}?text=${encodeURIComponent('Hi ' + l.borrowerName + ', the book you borrowed from the DFC library is due ' + l.due + '. Please return it. — DFC Library')}`
        }));
        due.forEach(l => l.reminded = true);
        if (due.length) {
            const body = { message: 'Library: reminders sent for ' + due.length + ' loan(s)', content: b64e(JSON.stringify(data, null, 2)), branch: GH.branch, sha: j.sha };
            await fetch(API + GH.path, { method: 'PUT', headers: hdr, body: JSON.stringify(body) });
        }
        return res.status(200).json({ ok: true, count: links.length, links });
    } catch (e) { return res.status(500).json({ error: e.message }) }
};
