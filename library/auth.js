// auth.js — client-side auth backed by localStorage (including Face Finder profile)
const Auth = {
  users: JSON.parse(localStorage.getItem('dfc_users') || '[]'),
  current() {
    try { return JSON.parse(localStorage.getItem('dfc_current') || 'null'); } catch { return null; }
  },
  signup(email, pass, name, phone, faceData) {
    if (this.users.find(u => u.email.toLowerCase() === email.toLowerCase())) {
      throw new Error('Email already registered');
    }
    const u = {
      id: 'u' + Date.now(),
      email,
      pass,
      name,
      phone,
      avatarUrl: faceData?.avatarUrl || '',
      faceDescriptor: Array.isArray(faceData?.descriptor) ? faceData.descriptor : []
    };
    this.users.push(u);
    localStorage.setItem('dfc_users', JSON.stringify(this.users));
    localStorage.setItem('dfc_current', JSON.stringify(u));
    return u;
  },
  login(email, pass) {
    const u = this.users.find(x => x.email.toLowerCase() === email.toLowerCase() && x.pass === pass);
    if (!u) throw new Error('Wrong email or password');
    localStorage.setItem('dfc_current', JSON.stringify(u));
    return u;
  },
  saveFace(faceData) {
    const cur = this.current();
    const updated = {
      ...(cur || { id: 'guest', name: 'Guest' }),
      avatarUrl: faceData?.avatarUrl || '',
      faceDescriptor: Array.isArray(faceData?.descriptor) ? faceData.descriptor : []
    };
    if (cur) {
      this.users = this.users.map(u => (u.id === cur.id ? updated : u));
      localStorage.setItem('dfc_users', JSON.stringify(this.users));
    }
    localStorage.setItem('dfc_current', JSON.stringify(updated));
    return updated;
  },
  logout() {
    localStorage.removeItem('dfc_current');
  }
};
window.Auth = Auth;
