import crypto from 'node:crypto';
import { sbFetch, isSupabaseConfigured, sanitizeUser } from '../db/supabase.js';

const WD_FEE_RATE = 0.20;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function encryptText(plain) {
  const secret = process.env.APP_SECRET || 'tradepulse-secret-change-in-production';
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function normalizeUsername(raw) {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

function makeInitials(nameOrUsername) {
  const clean = String(nameOrUsername || 'TP').replace(/^@+/, '').replace(/[_.-]+/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || 'TP';
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Format JSON tidak valid')); }
    });
    req.on('error', reject);
  });
}

async function getAuthUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies.tp_session || '';
  const auth = req.headers.authorization || '';
  if (!token && auth.startsWith('Bearer ')) token = auth.slice(7).trim();
  if (!token) return null;

  const th = hashToken(token);
  const rows = await sbFetch(`sessions?token_hash=eq.${encodeURIComponent(th)}&select=token_hash,expires_at,user_id`);
  const sess = rows && rows[0];
  if (!sess) return null;
  if (new Date(sess.expires_at).getTime() < Date.now()) {
    await sbFetch(`sessions?token_hash=eq.${encodeURIComponent(th)}`, { method: 'DELETE' });
    return null;
  }
  const users = await sbFetch(`users?id=eq.${sess.user_id}&select=*`);
  const user = users && users[0];
  if (!user || user.is_banned) return null;
  return { user, tokenHash: th };
}

async function requireAuth(req, res) {
  const ctx = await getAuthUser(req);
  if (!ctx) {
    sendJson(res, 401, { error: 'Silakan login terlebih dahulu.' });
    return null;
  }
  return ctx;
}

async function requireOwner(req, res) {
  const ctx = await requireAuth(req, res);
  if (!ctx) return null;
  if (ctx.user.role !== 'owner') {
    sendJson(res, 403, { error: 'Akses ditolak. Hanya Owner yang dapat mengakses fitur ini.' });
    return null;
  }
  return ctx;
}

async function addFundFlowLog(type, fromHandle, toHandle, amount, note) {
  await sbFetch('fund_flow_logs', {
    method: 'POST',
    body: { type, from_handle: fromHandle, to_handle: toHandle, amount: Number(amount), note: String(note || '') }
  });
}

async function ensureDefaultMt5(userId) {
  const rows = await sbFetch(`mt5_accounts?user_id=eq.${userId}&select=*`);
  if (rows && rows[0]) return rows[0];
  const created = await sbFetch('mt5_accounts', {
    method: 'POST',
    body: { user_id: userId, broker_server: 'Belum Terhubung', login_id: '-', investor_password_enc: '' }
  });
  return created[0];
}

async function buildSignalList(viewerId, tab) {
  const [signals, users, likes, bookmarks, follows, comments] = await Promise.all([
    sbFetch('signals?select=*&order=created_at.desc'),
    sbFetch('users?select=id,handle,display_name,initials,avatar_color,role,vip_price'),
    sbFetch('signal_likes?select=signal_id,user_id'),
    sbFetch('signal_bookmarks?select=signal_id,user_id'),
    sbFetch(`follows?follower_id=eq.${viewerId}&select=following_id`),
    sbFetch('signal_comments?select=*&order=created_at.asc')
  ]);

  const userMap = Object.fromEntries(users.map((u) => [u.id, u]));
  const followSet = new Set(follows.map((f) => f.following_id));
  const savedSet = new Set(bookmarks.filter((b) => b.user_id === viewerId).map((b) => b.signal_id));

  let filtered = signals;
  if (tab === 'following') filtered = signals.filter((s) => followSet.has(s.user_id));
  else if (tab === 'saved') filtered = signals.filter((s) => savedSet.has(s.id));
  else if (tab === 'mine') filtered = signals.filter((s) => s.user_id === viewerId);

  return filtered.map((s) => {
    const owner = userMap[s.user_id] || {};
    const sigLikes = likes.filter((l) => l.signal_id === s.id);
    const sigComments = comments.filter((c) => c.signal_id === s.id);
    const top = [];
    const replies = {};
    for (const c of sigComments) {
      const author = (userMap[c.user_id] || {}).handle || '@user';
      if (c.parent_id) {
        if (!replies[c.parent_id]) replies[c.parent_id] = [];
        replies[c.parent_id].push({ id: c.id, user: author, text: c.text, created_at: c.created_at });
      } else {
        top.push({ id: c.id, user: author, text: c.text, created_at: c.created_at, replies: [] });
      }
    }
    for (const c of top) c.replies = replies[c.id] || [];

    return {
      id: s.id,
      user_id: s.user_id,
      handle: owner.handle || '@user',
      display_name: owner.display_name || 'Trader',
      initials: owner.initials || 'TP',
      avatar_color: owner.avatar_color || 'bg-indigo-600',
      role: owner.role || 'member',
      vip_price: Number(owner.vip_price || 25),
      pair: s.pair,
      timeframe: s.timeframe,
      side: s.side,
      entry_price: s.entry_price,
      sl_price: s.sl_price,
      tp_price: s.tp_price,
      caption: s.caption,
      status_label: s.status_label,
      visibility: s.visibility,
      created_at: s.created_at,
      likes_count: sigLikes.length,
      liked_by_me: sigLikes.some((l) => l.user_id === viewerId),
      saved_by_me: savedSet.has(s.id),
      is_following: followSet.has(s.user_id),
      comments_count: sigComments.length,
      comments: top
    };
  });
}

export default async function handler(req, res) {
  try {
    if (!isSupabaseConfigured()) {
      return sendJson(res, 500, { error: 'Konfigurasi Supabase belum diset di environment variables.' });
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    // HEALTH
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'tradepulse-web', db: 'supabase-postgres' });
    }

    // AUTH
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      if (!username || !password) return sendJson(res, 400, { error: 'Username dan password wajib diisi.' });

      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(username)}&select=*`);
      const user = rows && rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Username atau password salah.' });
      }
      if (user.is_banned) return sendJson(res, 403, { error: 'Akun Anda sedang diblokir oleh Owner.' });

      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await sbFetch('sessions', {
        method: 'POST',
        body: { token_hash: hashToken(rawToken), user_id: user.id, expires_at: expiresAt }
      });

      const cookieVal = `tp_session=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${7 * 24 * 60 * 60}`;
      return sendJson(res, 200, { user: sanitizeUser(user), token: rawToken }, { 'Set-Cookie': cookieVal });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const ctx = await getAuthUser(req);
      if (ctx) await sbFetch(`sessions?token_hash=eq.${encodeURIComponent(ctx.tokenHash)}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'tp_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0' });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      return sendJson(res, 200, { user: sanitizeUser(ctx.user) });
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      if (!verifyPassword(String(body.old_password || ''), ctx.user.password_hash)) {
        return sendJson(res, 400, { error: 'Password lama tidak sesuai.' });
      }
      const newPw = String(body.new_password || '');
      if (newPw.length < 6) return sendJson(res, 400, { error: 'Password baru minimal 6 karakter.' });
      await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: { password_hash: hashPassword(newPw) } });
      return sendJson(res, 200, { ok: true, message: 'Password berhasil diperbarui.' });
    }

    if (pathname === '/api/auth/register' || pathname === '/api/auth/signup') {
      return sendJson(res, 403, { error: 'Registrasi publik dinonaktifkan. Pembuatan akun hanya dapat dilakukan oleh Owner.' });
    }

    // SIGNALS
    if (method === 'GET' && pathname === '/api/signals') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const tab = urlObj.searchParams.get('tab') || 'foryou';
      const signals = await buildSignalList(ctx.user.id, tab);
      return sendJson(res, 200, { signals });
    }

    if (method === 'POST' && pathname === '/api/signals') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const pair = String(body.pair || '').trim().toUpperCase();
      const entry = String(body.entry_price || '').trim();
      const sl = String(body.sl_price || '').trim();
      const tp = String(body.tp_price || '').trim();
      if (!pair || !entry || !sl || !tp) return sendJson(res, 400, { error: 'Pair, Entry, SL, dan TP wajib diisi.' });

      const id = `sig-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await sbFetch('signals', {
        method: 'POST',
        body: {
          id,
          user_id: ctx.user.id,
          pair,
          timeframe: String(body.timeframe || 'H1').trim().toUpperCase(),
          side: String(body.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
          entry_price: entry,
          sl_price: sl,
          tp_price: tp,
          caption: String(body.caption || '').trim(),
          status_label: 'Active',
          visibility: 'public'
        }
      });
      return sendJson(res, 201, { ok: true, id });
    }

    let match;
    if (method === 'DELETE' && (match = pathname.match(/^\/api\/signals\/([^/]+)$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const rows = await sbFetch(`signals?id=eq.${encodeURIComponent(id)}&select=*`);
      const sig = rows && rows[0];
      if (!sig) return sendJson(res, 404, { error: 'Sinyal tidak ditemukan.' });
      if (sig.user_id !== ctx.user.id && ctx.user.role !== 'owner') return sendJson(res, 403, { error: 'Tidak punya izin menghapus sinyal ini.' });
      await sbFetch(`signals?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/like$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const existing = await sbFetch(`signal_likes?signal_id=eq.${encodeURIComponent(id)}&user_id=eq.${ctx.user.id}&select=signal_id`);
      if (existing.length) {
        await sbFetch(`signal_likes?signal_id=eq.${encodeURIComponent(id)}&user_id=eq.${ctx.user.id}`, { method: 'DELETE' });
      } else {
        await sbFetch('signal_likes', { method: 'POST', body: { signal_id: id, user_id: ctx.user.id } });
      }
      const all = await sbFetch(`signal_likes?signal_id=eq.${encodeURIComponent(id)}&select=signal_id`);
      return sendJson(res, 200, { liked: !existing.length, likes_count: all.length });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/save$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const existing = await sbFetch(`signal_bookmarks?signal_id=eq.${encodeURIComponent(id)}&user_id=eq.${ctx.user.id}&select=signal_id`);
      if (existing.length) {
        await sbFetch(`signal_bookmarks?signal_id=eq.${encodeURIComponent(id)}&user_id=eq.${ctx.user.id}`, { method: 'DELETE' });
      } else {
        await sbFetch('signal_bookmarks', { method: 'POST', body: { signal_id: id, user_id: ctx.user.id } });
      }
      return sendJson(res, 200, { saved: !existing.length });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/comments$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const signalId = decodeURIComponent(match[1]);
      const body = await readJson(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'Komentar tidak boleh kosong.' });
      await sbFetch('signal_comments', {
        method: 'POST',
        body: {
          id: `c-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          signal_id: signalId,
          user_id: ctx.user.id,
          parent_id: body.parent_id ? String(body.parent_id) : null,
          text
        }
      });
      return sendJson(res, 201, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/users\/([^/]+)\/follow$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const targetUsername = normalizeUsername(decodeURIComponent(match[1]));
      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(targetUsername)}&select=id,handle`);
      const target = rows && rows[0];
      if (!target) return sendJson(res, 404, { error: 'Pengguna tidak ditemukan.' });
      if (target.id === ctx.user.id) return sendJson(res, 400, { error: 'Tidak bisa mengikuti akun sendiri.' });
      const existing = await sbFetch(`follows?follower_id=eq.${ctx.user.id}&following_id=eq.${target.id}&select=follower_id`);
      if (existing.length) {
        await sbFetch(`follows?follower_id=eq.${ctx.user.id}&following_id=eq.${target.id}`, { method: 'DELETE' });
      } else {
        await sbFetch('follows', { method: 'POST', body: { follower_id: ctx.user.id, following_id: target.id } });
      }
      return sendJson(res, 200, { following: !existing.length });
    }

    // JOURNAL & MT5
    if (method === 'GET' && pathname === '/api/journal') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const [mt5, positions, manual] = await Promise.all([
        ensureDefaultMt5(ctx.user.id),
        sbFetch(`mt5_positions?user_id=eq.${ctx.user.id}&is_open=eq.true&order=id.desc`),
        sbFetch(`manual_journals?user_id=eq.${ctx.user.id}&order=trade_date.desc,id.desc`)
      ]);
      return sendJson(res, 200, {
        mt5: {
          ...mt5,
          initial_balance: Number(mt5.initial_balance),
          balance: Number(mt5.balance),
          equity: Number(mt5.equity),
          static_drawdown: Number(mt5.static_drawdown),
          max_drawdown_limit: Number(mt5.max_drawdown_limit),
          daily_target: Number(mt5.daily_target),
          weekly_target: Number(mt5.weekly_target),
          monthly_target: Number(mt5.monthly_target),
          daily_profit: Number(mt5.daily_profit),
          weekly_profit: Number(mt5.weekly_profit),
          monthly_profit: Number(mt5.monthly_profit),
          winrate: Number(mt5.winrate),
          trades_count: Number(mt5.trades_count)
        },
        positions: positions.map((p) => ({ ...p, floating_pnl: Number(p.floating_pnl), lot: Number(p.lot) })),
        manual_journals: manual.map((m) => ({ ...m, pnl: Number(m.pnl) }))
      });
    }

    if (method === 'POST' && pathname === '/api/journal/mt5') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      if (!body.broker_server || !body.login_id || !body.investor_password) {
        return sendJson(res, 400, { error: 'Server Broker, Login ID, dan Investor Password wajib diisi.' });
      }
      await ensureDefaultMt5(ctx.user.id);
      await sbFetch(`mt5_accounts?user_id=eq.${ctx.user.id}`, {
        method: 'PATCH',
        body: {
          broker_server: String(body.broker_server).trim(),
          login_id: String(body.login_id).trim(),
          investor_password_enc: encryptText(body.investor_password),
          last_synced_at: new Date().toISOString()
        }
      });
      await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: { mt5_verified: true } });
      return sendJson(res, 200, { ok: true, message: 'Koneksi MT5 Investor disimpan & terverifikasi!' });
    }

    if (method === 'POST' && pathname === '/api/journal/manual') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const pnl = Number(body.pnl);
      if (!body.trade_date || !body.symbol || Number.isNaN(pnl)) {
        return sendJson(res, 400, { error: 'Tanggal, Pair, dan PnL wajib diisi.' });
      }
      const created = await sbFetch('manual_journals', {
        method: 'POST',
        body: {
          user_id: ctx.user.id,
          trade_date: String(body.trade_date).trim(),
          symbol: String(body.symbol).trim().toUpperCase(),
          side: String(body.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
          lot: String(body.lot || '0.10').trim(),
          pnl,
          tag: String(body.tag || '').trim(),
          note: String(body.note || '').trim()
        }
      });
      return sendJson(res, 201, { item: created[0] });
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/journal\/manual\/(\d+)$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      await sbFetch(`manual_journals?id=eq.${match[1]}&user_id=eq.${ctx.user.id}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true });
    }

    // PNL GRID
    if (method === 'GET' && pathname === '/api/pnl') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const month = urlObj.searchParams.get('month') || '2026-12';
      if (!/^\d{4}-\d{2}$/.test(month)) return sendJson(res, 400, { error: 'Format bulan harus YYYY-MM.' });
      const [y, m] = month.split('-').map(Number);
      const start = `${month}-01`;
      const endDate = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      const trades = await sbFetch(`pnl_trades?user_id=eq.${ctx.user.id}&trade_date=gte.${start}&trade_date=lte.${endDate}&order=trade_date.asc,id.asc`);
      const days = {};
      const dayTrades = {};
      for (const t of trades) {
        const dayNum = Number(String(t.trade_date).split('-')[2]);
        const pnl = Number(t.pnl);
        days[dayNum] = Number(((days[dayNum] || 0) + pnl).toFixed(2));
        if (!dayTrades[dayNum]) dayTrades[dayNum] = [];
        dayTrades[dayNum].push({ ...t, pnl });
      }
      return sendJson(res, 200, { month, days, day_trades: dayTrades });
    }

    // INBOX
    if (method === 'GET' && pathname === '/api/inbox') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const threads = await sbFetch(`inbox_threads?user_id=eq.${ctx.user.id}&order=updated_at.desc`);
      const ids = threads.map((t) => t.id);
      let msgs = [];
      if (ids.length) {
        msgs = await sbFetch(`inbox_messages?thread_id=in.(${ids.map((i) => `"${i}"`).join(',')})&order=id.asc`);
      }
      const items = threads.map((t) => ({
        ...t,
        is_unread: Boolean(t.is_unread),
        messages: msgs
          .filter((m) => m.thread_id === t.id)
          .map((m) => ({
            id: m.id,
            from: m.sender_handle === ctx.user.handle ? 'me' : 'them',
            sender_handle: m.sender_handle,
            text: m.text,
            created_at: m.created_at
          }))
      }));
      return sendJson(res, 200, { items });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/inbox\/([^/]+)\/read$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      await sbFetch(`inbox_threads?id=eq.${encodeURIComponent(decodeURIComponent(match[1]))}&user_id=eq.${ctx.user.id}`, {
        method: 'PATCH',
        body: { is_unread: false }
      });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/inbox/read-all') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      await sbFetch(`inbox_threads?user_id=eq.${ctx.user.id}`, { method: 'PATCH', body: { is_unread: false } });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/inbox\/([^/]+)\/messages$/))) {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const threadId = decodeURIComponent(match[1]);
      const body = await readJson(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'Pesan tidak boleh kosong.' });
      await sbFetch('inbox_messages', { method: 'POST', body: { thread_id: threadId, sender_handle: ctx.user.handle, text } });
      await sbFetch(`inbox_threads?id=eq.${encodeURIComponent(threadId)}&user_id=eq.${ctx.user.id}`, {
        method: 'PATCH',
        body: { preview: text, updated_at: new Date().toISOString() }
      });
      return sendJson(res, 201, { ok: true });
    }

    // PROFILE
    if (method === 'GET' && pathname === '/api/profile') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const [followers, following, mt5] = await Promise.all([
        sbFetch(`follows?following_id=eq.${ctx.user.id}&select=follower_id`),
        sbFetch(`follows?follower_id=eq.${ctx.user.id}&select=following_id`),
        ensureDefaultMt5(ctx.user.id)
      ]);
      return sendJson(res, 200, {
        user: sanitizeUser(ctx.user),
        stats: { followers: followers.length, following: following.length, winrate: Number(mt5.winrate || 0) }
      });
    }

    if (method === 'PATCH' && pathname === '/api/profile') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const patch = {};
      if (body.display_name !== undefined) patch.display_name = String(body.display_name).trim() || ctx.user.display_name;
      if (body.bio !== undefined) patch.bio = String(body.bio).trim();
      if (body.vip_price !== undefined) patch.vip_price = Math.max(1, Number(body.vip_price) || 25);
      const updated = await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: patch });
      return sendJson(res, 200, { user: sanitizeUser(updated[0]) });
    }

    // WALLET
    if (method === 'POST' && pathname === '/api/wallet/vip') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const targetU = normalizeUsername(body.creator);
      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(targetU)}&select=*`);
      const creator = rows && rows[0];
      if (!creator) return sendJson(res, 404, { error: 'Creator tidak ditemukan.' });
      if (creator.id === ctx.user.id) return sendJson(res, 400, { error: 'Tidak perlu berlangganan VIP ke akun sendiri.' });
      const price = Number(creator.vip_price || 25);
      if (Number(ctx.user.wallet_balance) < price) return sendJson(res, 400, { error: `Saldo tidak cukup ($${Number(ctx.user.wallet_balance).toFixed(2)}).` });

      await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: { wallet_balance: Number(ctx.user.wallet_balance) - price } });
      await sbFetch(`users?id=eq.${creator.id}`, { method: 'PATCH', body: { wallet_balance: Number(creator.wallet_balance) + price } });
      await addFundFlowLog('VIP', ctx.user.handle, creator.handle, price, 'Langganan VIP 1 bulan');
      const fresh = await sbFetch(`users?id=eq.${ctx.user.id}&select=*`);
      return sendJson(res, 200, { ok: true, user: sanitizeUser(fresh[0]), message: `Berhasil berlangganan VIP ${creator.handle}!` });
    }

    if (method === 'POST' && pathname === '/api/wallet/donate') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const targetU = normalizeUsername(body.creator);
      const amount = Number(body.amount);
      if (!targetU || Number.isNaN(amount) || amount < 1) return sendJson(res, 400, { error: 'Nominal donasi minimal $1.' });
      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(targetU)}&select=*`);
      const target = rows && rows[0];
      if (!target) return sendJson(res, 404, { error: 'Creator tujuan tidak ditemukan.' });
      if (Number(ctx.user.wallet_balance) < amount) return sendJson(res, 400, { error: 'Saldo tidak mencukupi.' });

      await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: { wallet_balance: Number(ctx.user.wallet_balance) - amount } });
      await sbFetch(`users?id=eq.${target.id}`, { method: 'PATCH', body: { wallet_balance: Number(target.wallet_balance) + amount } });
      await addFundFlowLog('Donasi', ctx.user.handle, target.handle, amount, body.note || 'Donasi dukungan creator');
      const fresh = await sbFetch(`users?id=eq.${ctx.user.id}&select=*`);
      return sendJson(res, 200, { ok: true, user: sanitizeUser(fresh[0]), message: `Donasi $${amount.toFixed(2)} berhasil dikirim ke ${target.handle}!` });
    }

    if (method === 'POST' && pathname === '/api/wallet/withdraw') {
      const ctx = await requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const channel = body.channel === 'usdt_bep20' ? 'usdt_bep20' : 'bank';
      const channelLabel = channel === 'usdt_bep20' ? 'USDT (BEP20)' : 'Bank/E-Wallet';
      const amount = Number(body.amount);
      const destination = String(body.destination || '').trim();
      if (Number.isNaN(amount) || amount < 10) return sendJson(res, 400, { error: 'Minimal withdraw adalah $10.00.' });
      if (!destination) return sendJson(res, 400, { error: 'Tujuan withdraw wajib diisi.' });
      if (Number(ctx.user.wallet_balance) < amount) return sendJson(res, 400, { error: 'Saldo tidak mencukupi.' });

      const fee = Number((amount * WD_FEE_RATE).toFixed(2));
      const net = Number((amount - fee).toFixed(2));
      await sbFetch(`users?id=eq.${ctx.user.id}`, { method: 'PATCH', body: { wallet_balance: Number(ctx.user.wallet_balance) - amount } });
      await sbFetch('withdraw_requests', {
        method: 'POST',
        body: { user_id: ctx.user.id, channel, channel_label: channelLabel, amount, fee, net_amount: net, destination, status: 'pending' }
      });
      await addFundFlowLog('Withdraw', ctx.user.handle, '@platform_escrow', amount, `Pengajuan WD ${channelLabel} (pending)`);
      const fresh = await sbFetch(`users?id=eq.${ctx.user.id}&select=*`);
      return sendJson(res, 201, { ok: true, user: sanitizeUser(fresh[0]), message: `Pengajuan WD $${amount.toFixed(2)} (Net $${net.toFixed(2)}) berhasil dikirim!` });
    }

    // OWNER PANEL (STRICT RBAC)
    if (method === 'GET' && pathname === '/api/owner/overview') {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const [usersRaw, wdsRaw, logs, broadcasts] = await Promise.all([
        sbFetch('users?select=*&order=id.asc'),
        sbFetch('withdraw_requests?select=*&order=id.desc'),
        sbFetch('fund_flow_logs?select=*&order=id.desc&limit=100'),
        sbFetch('broadcasts?select=*&order=id.desc&limit=50')
      ]);
      const users = usersRaw.map(sanitizeUser);
      const handleMap = Object.fromEntries(users.map((u) => [u.id, u.handle]));
      const withdraws = wdsRaw.map((w) => ({ ...w, user_handle: handleMap[w.user_id] || '@user', amount: Number(w.amount), fee: Number(w.fee), net_amount: Number(w.net_amount) }));
      return sendJson(res, 200, {
        stats: {
          total_members: users.length,
          active_creators: users.filter((u) => u.role === 'creator' && !u.is_banned).length,
          banned_count: users.filter((u) => u.is_banned).length
        },
        users,
        withdraws,
        logs: logs.map((l) => ({ ...l, amount: Number(l.amount) })),
        broadcasts
      });
    }

    if (method === 'POST' && pathname === '/api/owner/users') {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      const role = ['owner', 'creator', 'member'].includes(body.role) ? body.role : 'member';
      const initialBalance = Math.max(0, Number(body.wallet_balance || 0));
      if (!username || username.length < 3) return sendJson(res, 400, { error: 'Username minimal 3 karakter.' });
      if (password.length < 6) return sendJson(res, 400, { error: 'Password minimal 6 karakter.' });

      const existing = await sbFetch(`users?username=eq.${encodeURIComponent(username)}&select=id`);
      if (existing.length) return sendJson(res, 409, { error: `Username @${username} sudah terdaftar.` });

      const handle = `@${username}`;
      const displayName = String(body.display_name || username).trim() || handle;
      const created = await sbFetch('users', {
        method: 'POST',
        body: {
          username,
          handle,
          display_name: displayName,
          initials: makeInitials(displayName),
          avatar_color: 'bg-indigo-600',
          bio: 'Member baru TradePulse.',
          password_hash: hashPassword(password),
          role,
          wallet_balance: initialBalance,
          vip_price: 25.0,
          created_by: ctx.user.handle
        }
      });
      if (initialBalance > 0) await addFundFlowLog('Top-Up', ctx.user.handle, handle, initialBalance, 'Saldo awal pembuatan akun oleh Owner');
      return sendJson(res, 201, { ok: true, user: sanitizeUser(created[0]), message: `Akun ${handle} (${role}) berhasil dibuat!` });
    }

    if (method === 'POST' && pathname === '/api/owner/users/ban') {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(username)}&select=*`);
      const target = rows && rows[0];
      if (!target) return sendJson(res, 404, { error: `Akun @${username} tidak ditemukan.` });
      if (target.role === 'owner') return sendJson(res, 400, { error: 'Tidak dapat mem-ban akun Owner.' });
      const newState = !target.is_banned;
      await sbFetch(`users?id=eq.${target.id}`, { method: 'PATCH', body: { is_banned: newState } });
      if (newState) await sbFetch(`sessions?user_id=eq.${target.id}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true, is_banned: newState, handle: target.handle });
    }

    if (method === 'POST' && pathname === '/api/owner/transfer') {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const action = body.type === 'debit' ? 'debit' : 'credit';
      const amount = Number(body.amount);
      if (!username || Number.isNaN(amount) || amount < 1) return sendJson(res, 400, { error: 'Username tujuan dan nominal minimal $1 wajib diisi.' });
      const rows = await sbFetch(`users?username=eq.${encodeURIComponent(username)}&select=*`);
      const target = rows && rows[0];
      if (!target) return sendJson(res, 404, { error: `Akun @${username} tidak ditemukan.` });
      if (action === 'debit' && Number(target.wallet_balance) < amount) return sendJson(res, 400, { error: 'Saldo tidak cukup untuk dipotong.' });

      const nextBal = action === 'credit' ? Number(target.wallet_balance) + amount : Number(target.wallet_balance) - amount;
      await sbFetch(`users?id=eq.${target.id}`, { method: 'PATCH', body: { wallet_balance: nextBal } });
      await addFundFlowLog(
        action === 'credit' ? 'Top-Up' : 'Debit',
        action === 'credit' ? ctx.user.handle : target.handle,
        action === 'credit' ? target.handle : ctx.user.handle,
        amount,
        body.note || (action === 'credit' ? 'Top-up manual oleh Owner' : 'Penyesuaian saldo oleh Owner')
      );
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/owner\/withdraws\/(\d+)\/(approve|reject)$/))) {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const id = Number(match[1]);
      const action = match[2];
      const rows = await sbFetch(`withdraw_requests?id=eq.${id}&select=*`);
      const wd = rows && rows[0];
      if (!wd) return sendJson(res, 404, { error: 'Pengajuan WD tidak ditemukan.' });
      if (wd.status !== 'pending') return sendJson(res, 400, { error: 'Pengajuan WD sudah diproses sebelumnya.' });
      const uRows = await sbFetch(`users?id=eq.${wd.user_id}&select=*`);
      const u = uRows && uRows[0];

      if (action === 'approve') {
        await sbFetch(`withdraw_requests?id=eq.${id}`, { method: 'PATCH', body: { status: 'approved', processed_by: ctx.user.handle, processed_at: new Date().toISOString() } });
        await addFundFlowLog('Withdraw', '@platform_escrow', u.handle, Number(wd.net_amount), `WD #${id} di-ACC (${wd.channel_label})`);
        if (Number(wd.fee) > 0) await addFundFlowLog('Fee WD', u.handle, '@platform_fee', Number(wd.fee), `Fee 20% WD #${id}`);
      } else {
        await sbFetch(`withdraw_requests?id=eq.${id}`, { method: 'PATCH', body: { status: 'rejected', processed_by: ctx.user.handle, processed_at: new Date().toISOString() } });
        await sbFetch(`users?id=eq.${wd.user_id}`, { method: 'PATCH', body: { wallet_balance: Number(u.wallet_balance) + Number(wd.amount) } });
        await addFundFlowLog('Top-Up', '@platform_escrow', u.handle, Number(wd.amount), `Refund WD #${id} ditolak`);
      }
      return sendJson(res, 200, { ok: true, status: action === 'approve' ? 'approved' : 'rejected' });
    }

    if (method === 'POST' && pathname === '/api/owner/broadcasts') {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const title = String(body.title || '').trim();
      const target = String(body.target || 'Semua Member').trim();
      const message = String(body.message || '').trim();
      if (!title || !message) return sendJson(res, 400, { error: 'Judul dan isi pengumuman wajib diisi.' });
      const created = await sbFetch('broadcasts', {
        method: 'POST',
        body: { title, target, message, created_by: ctx.user.handle }
      });
      const bcId = created[0].id;
      const users = target === 'Signal Creator'
        ? await sbFetch('users?role=in.(creator,owner)&select=id')
        : await sbFetch('users?select=id');
      if (users.length) {
        await sbFetch('inbox_threads', {
          method: 'POST',
          body: users.map((u) => ({
            id: `bc-${bcId}-${u.id}`,
            user_id: u.id,
            type: 'notif',
            sender_handle: `Broadcast: ${title}`,
            initials: '🔔',
            color_class: 'bg-amber-500/20 text-amber-400',
            preview: message,
            is_unread: true
          }))
        });
      }
      return sendJson(res, 201, { ok: true, id: bcId });
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/owner\/broadcasts\/(\d+)$/))) {
      const ctx = await requireOwner(req, res);
      if (!ctx) return;
      await sbFetch(`broadcasts?id=eq.${match[1]}`, { method: 'DELETE' });
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
  } catch (err) {
    console.error('[TradePulse Supabase API Error]', err);
    return sendJson(res, 500, { error: err.message || 'Terjadi kesalahan pada server.' });
  }
}
