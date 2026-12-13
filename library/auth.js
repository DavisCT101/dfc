// auth.js — simple client-side auth backed by localStorage (upgrade to Firebase/Clerk later)
const Auth = {
    users: JSON.parse(localStorage.getItem('dfc_users') || '[]'),
    current() { try { return JSON.parse(localStorage.getItem('dfc_current') || 'null') } catch { return null } },
    signup(email, pass, name, phone) {
        if (this.users.find(u => u.email === email)) throw new Error('Email already registered');
        const u = { id: 'u' + Date.now(), email, pass, name, phone };
        this.users.push(u); localStorage.setItem('dfc_users', JSON.stringify(this.users));
        localStorage.setItem('dfc_current', JSON.stringify(u)); return u;
    },
    login(email, pass) {
        const u = this.users.find(x => x.email === email && x.pass === pass);
        if (!u) throw new Error('Wrong email or password');
        localStorage.setItem('dfc_current', JSON.stringify(u)); return u;
    },
    logout() { localStorage.removeItem('dfc_current') }
};
window.Auth = Auth;
