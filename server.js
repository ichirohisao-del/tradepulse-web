import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  db,
  initDatabase,
  hashPassword,
  verifyPassword,
  hashToken,
  encryptText,
  normalizeUsername,
  makeInitials,
  sanitizeUser
} from './db/database.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const WD_FEE_RATE = 0.20;

initDatabase();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1024 * 1024) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies.tp_session || '';
  const auth = req.headers.authorization || '';
  if (!token && auth.startsWith('Bearer ')) {
    token = auth.slice(7).trim();
  }
  if (!token) return null;

  const th = hashToken(token);
  const row = db.prepare(`
    SELECT u.*, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(th);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(th);
    return null;
  }
  if (row.is_banned) return null;
  return { user: row, tokenHash: th };
}

function requireAuth(req, res) {
  const ctx = getAuthUser(req);
  if (!ctx) {
    sendJson(res, 401, { error: 'Silakan login terlebih dahulu.' });
    return null;
  }
  return ctx;
}

function requireOwner(req, res) {
  const ctx = requireAuth(req, res);
  if (!ctx) return null;
  if (ctx.user.role !== 'owner') {
    sendJson(res, 403, { error: 'Akses ditolak. Hanya Owner yang dapat mengakses fitur ini.' });
    return null;
  }
  return ctx;
}

function formatSignal(row, viewerId) {
  const likesCount = db.prepare('SELECT COUNT(*) AS c FROM signal_likes WHERE signal_id = ?').get(row.id).c;
  const likedByMe = Boolean(db.prepare('SELECT 1 FROM signal_likes WHERE signal_id = ? AND user_id = ?').get(row.id, viewerId));
  const savedByMe = Boolean(db.prepare('SELECT 1 FROM signal_bookmarks WHERE signal_id = ? AND user_id = ?').get(row.id, viewerId));
  const following = Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(viewerId, row.user_id));

  const rawComments = db.prepare(`
    SELECT c.id, c.parent_id, c.text, c.created_at, u.handle
    FROM signal_comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.signal_id = ?
    ORDER BY c.created_at ASC
  `).all(row.id);

  const topComments = [];
  const repliesByParent = {};
  for (const c of rawComments) {
    if (c.parent_id) {
      if (!repliesByParent[c.parent_id]) repliesByParent[c.parent_id] = [];
      repliesByParent[c.parent_id].push({
        id: c.id,
        user: c.handle,
        text: c.text,
        created_at: c.created_at
      });
    } else {
      topComments.push({
        id: c.id,
        user: c.handle,
        text: c.text,
        created_at: c.created_at,
        replies: []
      });
    }
  }
  for (const c of topComments) {
    c.replies = repliesByParent[c.id] || [];
  }

  return {
    id: row.id,
    user_id: row.user_id,
    handle: row.handle,
    display_name: row.display_name,
    initials: row.initials,
    avatar_color: row.avatar_color,
    role: row.role,
    vip_price: Number(row.vip_price || 25),
    pair: row.pair,
    timeframe: row.timeframe,
    side: row.side,
    entry_price: row.entry_price,
    sl_price: row.sl_price,
    tp_price: row.tp_price,
    caption: row.caption,
    status_label: row.status_label,
    visibility: row.visibility,
    created_at: row.created_at,
    likes_count: likesCount,
    liked_by_me: likedByMe,
    saved_by_me: savedByMe,
    is_following: following,
    comments_count: rawComments.length,
    comments: topComments
  };
}

function addFundFlowLog(type, fromHandle, toHandle, amount, note) {
  db.prepare(`
    INSERT INTO fund_flow_logs (type, from_handle, to_handle, amount, note)
    VALUES (?, ?, ?, ?, ?)
  `).run(type, fromHandle, toHandle, Number(amount), String(note || ''));
}

function ensureDefaultMt5(userId) {
  let acc = db.prepare('SELECT * FROM mt5_accounts WHERE user_id = ?').get(userId);
  if (!acc) {
    db.prepare(`
      INSERT INTO mt5_accounts (user_id, broker_server, login_id, investor_password_enc, initial_balance, balance, equity, static_drawdown, max_drawdown_limit, daily_target, weekly_target, monthly_target, daily_profit, weekly_profit, monthly_profit, winrate, trades_count)
      VALUES (?, 'Belum Terhubung', '-', '', 10000.0, 10000.0, 10000.0, 0.0, 10.0, 200.0, 800.0, 2500.0, 0.0, 0.0, 0.0, 0.0, 0)
    `).run(userId);
    acc = db.prepare('SELECT * FROM mt5_accounts WHERE user_id = ?').get(userId);
  }
  return acc;
}

export async function handleRequest(req, res) {
  try {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    // ---------------- HEALTH ----------------
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'tradepulse-web', db: 'sqlite' });
    }

    // ---------------- AUTH ----------------
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');

      if (!username || !password) {
        return sendJson(res, 400, { error: 'Username dan password wajib diisi.' });
      }

      const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Username atau password salah.' });
      }
      if (user.is_banned) {
        return sendJson(res, 403, { error: 'Akun Anda sedang diblokir oleh Owner.' });
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
        hashToken(rawToken),
        user.id,
        expiresAt
      );

      const cookieVal = `tp_session=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`;
      return sendJson(res, 200, { user: sanitizeUser(user), token: rawToken }, { 'Set-Cookie': cookieVal });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const ctx = getAuthUser(req);
      if (ctx) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ctx.tokenHash);
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'tp_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      return sendJson(res, 200, { user: sanitizeUser(ctx.user) });
    }

    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const oldPw = String(body.old_password || '');
      const newPw = String(body.new_password || '');
      if (!verifyPassword(oldPw, ctx.user.password_hash)) {
        return sendJson(res, 400, { error: 'Password lama tidak sesuai.' });
      }
      if (newPw.length < 6) {
        return sendJson(res, 400, { error: 'Password baru minimal 6 karakter.' });
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPw), ctx.user.id);
      return sendJson(res, 200, { ok: true, message: 'Password berhasil diperbarui.' });
    }

    // Explicitly block public registration
    if (pathname === '/api/auth/register' || pathname === '/api/auth/signup') {
      return sendJson(res, 403, { error: 'Registrasi publik dinonaktifkan. Pembuatan akun hanya dapat dilakukan oleh Owner.' });
    }

    // ---------------- FEED & SIGNALS ----------------
    if (method === 'GET' && pathname === '/api/signals') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const tab = urlObj.searchParams.get('tab') || 'foryou';
      let rows;
      if (tab === 'following') {
        rows = db.prepare(`
          SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
          FROM signals s
          JOIN users u ON u.id = s.user_id
          JOIN follows f ON f.following_id = s.user_id AND f.follower_id = ?
          ORDER BY s.created_at DESC
        `).all(ctx.user.id);
      } else if (tab === 'saved') {
        rows = db.prepare(`
          SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
          FROM signals s
          JOIN users u ON u.id = s.user_id
          JOIN signal_bookmarks b ON b.signal_id = s.id AND b.user_id = ?
          ORDER BY s.created_at DESC
        `).all(ctx.user.id);
      } else if (tab === 'mine') {
        rows = db.prepare(`
          SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
          FROM signals s
          JOIN users u ON u.id = s.user_id
          WHERE s.user_id = ?
          ORDER BY s.created_at DESC
        `).all(ctx.user.id);
      } else {
        rows = db.prepare(`
          SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
          FROM signals s
          JOIN users u ON u.id = s.user_id
          ORDER BY s.created_at DESC
        `).all();
      }
      return sendJson(res, 200, { signals: rows.map((r) => formatSignal(r, ctx.user.id)) });
    }

    if (method === 'POST' && pathname === '/api/signals') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const pair = String(body.pair || '').trim().toUpperCase();
      const timeframe = String(body.timeframe || 'H1').trim().toUpperCase();
      const side = String(body.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
      const entry = String(body.entry_price || '').trim();
      const sl = String(body.sl_price || '').trim();
      const tp = String(body.tp_price || '').trim();
      const caption = String(body.caption || '').trim();
      const visibility = ['public', 'followers', 'vip'].includes(body.visibility) ? body.visibility : 'public';

      if (!pair || !entry || !sl || !tp) {
        return sendJson(res, 400, { error: 'Pair, Entry, SL, dan TP wajib diisi.' });
      }
      const id = `sig-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      db.prepare(`
        INSERT INTO signals (id, user_id, pair, timeframe, side, entry_price, sl_price, tp_price, caption, status_label, visibility)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)
      `).run(id, ctx.user.id, pair, timeframe, side, entry, sl, tp, caption, visibility);

      const row = db.prepare(`
        SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
        FROM signals s JOIN users u ON u.id = s.user_id WHERE s.id = ?
      `).get(id);
      return sendJson(res, 201, { signal: formatSignal(row, ctx.user.id) });
    }

    let match;
    if (method === 'DELETE' && (match = pathname.match(/^\/api\/signals\/([^/]+)$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const sig = db.prepare('SELECT * FROM signals WHERE id = ?').get(id);
      if (!sig) return sendJson(res, 404, { error: 'Sinyal tidak ditemukan.' });
      if (sig.user_id !== ctx.user.id && ctx.user.role !== 'owner') {
        return sendJson(res, 403, { error: 'Tidak punya izin menghapus sinyal ini.' });
      }
      db.prepare('DELETE FROM signals WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/like$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const exists = db.prepare('SELECT 1 FROM signal_likes WHERE signal_id = ? AND user_id = ?').get(id, ctx.user.id);
      if (exists) {
        db.prepare('DELETE FROM signal_likes WHERE signal_id = ? AND user_id = ?').run(id, ctx.user.id);
      } else {
        db.prepare('INSERT INTO signal_likes (signal_id, user_id) VALUES (?, ?)').run(id, ctx.user.id);
      }
      const count = db.prepare('SELECT COUNT(*) AS c FROM signal_likes WHERE signal_id = ?').get(id).c;
      return sendJson(res, 200, { liked: !exists, likes_count: count });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/save$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      const exists = db.prepare('SELECT 1 FROM signal_bookmarks WHERE signal_id = ? AND user_id = ?').get(id, ctx.user.id);
      if (exists) {
        db.prepare('DELETE FROM signal_bookmarks WHERE signal_id = ? AND user_id = ?').run(id, ctx.user.id);
      } else {
        db.prepare('INSERT INTO signal_bookmarks (signal_id, user_id) VALUES (?, ?)').run(id, ctx.user.id);
      }
      return sendJson(res, 200, { saved: !exists });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/signals\/([^/]+)\/comments$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const signalId = decodeURIComponent(match[1]);
      const body = await readJson(req);
      const text = String(body.text || '').trim();
      const parentId = body.parent_id ? String(body.parent_id) : null;
      if (!text) return sendJson(res, 400, { error: 'Komentar tidak boleh kosong.' });
      const cid = `c-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      db.prepare('INSERT INTO signal_comments (id, signal_id, user_id, parent_id, text) VALUES (?, ?, ?, ?, ?)').run(
        cid, signalId, ctx.user.id, parentId, text
      );
      const row = db.prepare(`
        SELECT s.*, u.handle, u.display_name, u.initials, u.avatar_color, u.role, u.vip_price
        FROM signals s JOIN users u ON u.id = s.user_id WHERE s.id = ?
      `).get(signalId);
      return sendJson(res, 201, { signal: formatSignal(row, ctx.user.id) });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/users\/([^/]+)\/follow$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const targetUsername = normalizeUsername(decodeURIComponent(match[1]));
      const target = db.prepare('SELECT id, handle FROM users WHERE username = ?').get(targetUsername);
      if (!target) return sendJson(res, 404, { error: 'Pengguna tidak ditemukan.' });
      if (target.id === ctx.user.id) return sendJson(res, 400, { error: 'Tidak bisa mengikuti akun sendiri.' });
      const exists = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(ctx.user.id, target.id);
      if (exists) {
        db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(ctx.user.id, target.id);
      } else {
        db.prepare('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)').run(ctx.user.id, target.id);
      }
      const followersCount = db.prepare('SELECT COUNT(*) AS c FROM follows WHERE following_id = ?').get(target.id).c;
      return sendJson(res, 200, { following: !exists, followers_count: followersCount });
    }

    // ---------------- JOURNAL & MT5 ----------------
    if (method === 'GET' && pathname === '/api/journal') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const mt5 = ensureDefaultMt5(ctx.user.id);
      const positions = db.prepare('SELECT * FROM mt5_positions WHERE user_id = ? AND is_open = 1 ORDER BY id DESC').all(ctx.user.id);
      const manual = db.prepare('SELECT * FROM manual_journals WHERE user_id = ? ORDER BY trade_date DESC, id DESC').all(ctx.user.id);
      return sendJson(res, 200, {
        mt5: {
          broker_server: mt5.broker_server,
          login_id: mt5.login_id,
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
          trades_count: Number(mt5.trades_count),
          last_synced_at: mt5.last_synced_at
        },
        positions,
        manual_journals: manual
      });
    }

    if (method === 'POST' && pathname === '/api/journal/mt5') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const serverName = String(body.broker_server || '').trim();
      const loginId = String(body.login_id || '').trim();
      const investorPw = String(body.investor_password || '');
      if (!serverName || !loginId || !investorPw) {
        return sendJson(res, 400, { error: 'Server Broker, Login ID, dan Investor Password wajib diisi.' });
      }
      ensureDefaultMt5(ctx.user.id);
      db.prepare(`
        UPDATE mt5_accounts
        SET broker_server = ?, login_id = ?, investor_password_enc = ?, last_synced_at = datetime('now')
        WHERE user_id = ?
      `).run(serverName, loginId, encryptText(investorPw), ctx.user.id);
      db.prepare('UPDATE users SET mt5_verified = 1 WHERE id = ?').run(ctx.user.id);
      return sendJson(res, 200, { ok: true, message: 'Koneksi MT5 Investor disimpan & terverifikasi!' });
    }

    if (method === 'POST' && pathname === '/api/journal/manual') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const tradeDate = String(body.trade_date || '').trim();
      const symbol = String(body.symbol || '').trim().toUpperCase();
      const side = String(body.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
      const lot = String(body.lot || '0.10').trim();
      const pnl = Number(body.pnl);
      const tag = String(body.tag || '').trim();
      const note = String(body.note || '').trim();

      if (!tradeDate || !symbol || Number.isNaN(pnl)) {
        return sendJson(res, 400, { error: 'Tanggal, Pair, dan PnL wajib diisi.' });
      }
      const info = db.prepare(`
        INSERT INTO manual_journals (user_id, trade_date, symbol, side, lot, pnl, tag, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(ctx.user.id, tradeDate, symbol, side, lot, pnl, tag, note);
      const item = db.prepare('SELECT * FROM manual_journals WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, { item });
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/journal\/manual\/(\d+)$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const id = Number(match[1]);
      db.prepare('DELETE FROM manual_journals WHERE id = ? AND user_id = ?').run(id, ctx.user.id);
      return sendJson(res, 200, { ok: true });
    }

    // ---------------- PNL GRID ----------------
    if (method === 'GET' && pathname === '/api/pnl') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const month = urlObj.searchParams.get('month') || '2026-12';
      if (!/^\d{4}-\d{2}$/.test(month)) {
        return sendJson(res, 400, { error: 'Format bulan harus YYYY-MM.' });
      }
      const trades = db.prepare(`
        SELECT * FROM pnl_trades
        WHERE user_id = ? AND substr(trade_date, 1, 7) = ?
        ORDER BY trade_date ASC, id ASC
      `).all(ctx.user.id, month);

      const days = {};
      const dayTrades = {};
      for (const t of trades) {
        const dayNum = Number(t.trade_date.split('-')[2]);
        days[dayNum] = Number(((days[dayNum] || 0) + Number(t.pnl)).toFixed(2));
        if (!dayTrades[dayNum]) dayTrades[dayNum] = [];
        dayTrades[dayNum].push(t);
      }
      return sendJson(res, 200, { month, days, day_trades: dayTrades });
    }

    // ---------------- INBOX ----------------
    if (method === 'GET' && pathname === '/api/inbox') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const threads = db.prepare(`
        SELECT * FROM inbox_threads
        WHERE user_id = ?
        ORDER BY updated_at DESC
      `).all(ctx.user.id);

      const result = threads.map((t) => {
        const msgs = db.prepare('SELECT id, sender_handle, text, created_at FROM inbox_messages WHERE thread_id = ? ORDER BY id ASC').all(t.id);
        return {
          ...t,
          is_unread: Boolean(t.is_unread),
          messages: msgs.map((m) => ({
            id: m.id,
            from: m.sender_handle === ctx.user.handle ? 'me' : 'them',
            sender_handle: m.sender_handle,
            text: m.text,
            created_at: m.created_at
          }))
        };
      });
      return sendJson(res, 200, { items: result });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/inbox\/([^/]+)\/read$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const id = decodeURIComponent(match[1]);
      db.prepare('UPDATE inbox_threads SET is_unread = 0 WHERE id = ? AND user_id = ?').run(id, ctx.user.id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/inbox/read-all') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      db.prepare('UPDATE inbox_threads SET is_unread = 0 WHERE user_id = ?').run(ctx.user.id);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/inbox\/([^/]+)\/messages$/))) {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const threadId = decodeURIComponent(match[1]);
      const thread = db.prepare('SELECT * FROM inbox_threads WHERE id = ? AND user_id = ?').get(threadId, ctx.user.id);
      if (!thread) return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      const body = await readJson(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: 'Pesan tidak boleh kosong.' });
      db.prepare('INSERT INTO inbox_messages (thread_id, sender_handle, text) VALUES (?, ?, ?)').run(threadId, ctx.user.handle, text);
      db.prepare("UPDATE inbox_threads SET preview = ?, updated_at = datetime('now') WHERE id = ?").run(text, threadId);
      return sendJson(res, 201, { ok: true });
    }

    // ---------------- PROFILE ----------------
    if (method === 'GET' && pathname === '/api/profile') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const followersCount = db.prepare('SELECT COUNT(*) AS c FROM follows WHERE following_id = ?').get(ctx.user.id).c;
      const followingCount = db.prepare('SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?').get(ctx.user.id).c;
      const mt5 = ensureDefaultMt5(ctx.user.id);
      const vipSubs = db.prepare(`
        SELECT v.*, u.handle AS creator_handle
        FROM vip_subscriptions v
        JOIN users u ON u.id = v.creator_id
        WHERE v.subscriber_id = ? AND v.status = 'active'
      `).all(ctx.user.id);
      const creators = db.prepare('SELECT handle, display_name, vip_price FROM users WHERE role IN (?, ?) ORDER BY handle ASC').all('creator', 'owner');

      return sendJson(res, 200, {
        user: sanitizeUser(ctx.user),
        stats: {
          followers: followersCount,
          following: followingCount,
          winrate: Number(mt5.winrate)
        },
        vip_subscriptions: vipSubs,
        creators
      });
    }

    if (method === 'PATCH' && pathname === '/api/profile') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const displayName = body.display_name !== undefined ? String(body.display_name).trim() : ctx.user.display_name;
      const bio = body.bio !== undefined ? String(body.bio).trim() : ctx.user.bio;
      const vipPrice = body.vip_price !== undefined ? Math.max(1, Number(body.vip_price) || 25) : ctx.user.vip_price;
      const autoPost = body.auto_post_mt5 !== undefined ? (body.auto_post_mt5 ? 1 : 0) : ctx.user.auto_post_mt5;
      const visibility = ['public', 'followers', 'vip'].includes(body.auto_post_visibility)
        ? body.auto_post_visibility
        : ctx.user.auto_post_visibility;

      db.prepare(`
        UPDATE users
        SET display_name = ?, bio = ?, vip_price = ?, auto_post_mt5 = ?, auto_post_visibility = ?
        WHERE id = ?
      `).run(displayName || ctx.user.display_name, bio, vipPrice, autoPost, visibility, ctx.user.id);

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
      return sendJson(res, 200, { user: sanitizeUser(updated) });
    }

    // ---------------- WALLET & MONETIZATION ----------------
    if (method === 'POST' && pathname === '/api/wallet/vip') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const creatorUsername = normalizeUsername(body.creator);
      const creator = db.prepare('SELECT * FROM users WHERE username = ?').get(creatorUsername);
      if (!creator) return sendJson(res, 404, { error: 'Creator tidak ditemukan.' });
      if (creator.id === ctx.user.id) return sendJson(res, 400, { error: 'Tidak perlu berlangganan VIP ke akun sendiri.' });

      const price = Number(creator.vip_price || 25);
      if (Number(ctx.user.wallet_balance) < price) {
        return sendJson(res, 400, { error: `Saldo tidak cukup ($${Number(ctx.user.wallet_balance).toFixed(2)}). Butuh $${price.toFixed(2)}.` });
      }

      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(price, ctx.user.id);
        db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(price, creator.id);
        db.prepare(`
          INSERT INTO vip_subscriptions (subscriber_id, creator_id, price_paid, status, expires_at)
          VALUES (?, ?, ?, 'active', ?)
          ON CONFLICT(subscriber_id, creator_id) DO UPDATE SET price_paid = excluded.price_paid, status = 'active', expires_at = excluded.expires_at
        `).run(ctx.user.id, creator.id, price, expiresAt);
        addFundFlowLog('VIP', ctx.user.handle, creator.handle, price, 'Langganan VIP 1 bulan');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
      return sendJson(res, 200, { ok: true, user: sanitizeUser(updated), message: `Berhasil berlangganan VIP ${creator.handle}!` });
    }

    if (method === 'POST' && pathname === '/api/wallet/donate') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const targetUsername = normalizeUsername(body.creator);
      const amount = Number(body.amount);
      const note = String(body.note || '').trim();
      if (!targetUsername || Number.isNaN(amount) || amount < 1) {
        return sendJson(res, 400, { error: 'Nominal donasi minimal $1.' });
      }
      const target = db.prepare('SELECT * FROM users WHERE username = ?').get(targetUsername);
      if (!target) return sendJson(res, 404, { error: 'Creator tujuan tidak ditemukan.' });
      if (Number(ctx.user.wallet_balance) < amount) {
        return sendJson(res, 400, { error: 'Saldo tidak mencukupi untuk donasi.' });
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(amount, ctx.user.id);
        db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(amount, target.id);
        addFundFlowLog('Donasi', ctx.user.handle, target.handle, amount, note || 'Donasi dukungan creator');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
      return sendJson(res, 200, { ok: true, user: sanitizeUser(updated), message: `Donasi $${amount.toFixed(2)} berhasil dikirim ke ${target.handle}!` });
    }

    if (method === 'POST' && pathname === '/api/wallet/withdraw') {
      const ctx = requireAuth(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const channel = body.channel === 'usdt_bep20' ? 'usdt_bep20' : 'bank';
      const channelLabel = channel === 'usdt_bep20' ? 'USDT (BEP20)' : 'Bank/E-Wallet';
      const amount = Number(body.amount);
      const destination = String(body.destination || '').trim();

      if (Number.isNaN(amount) || amount < 10) {
        return sendJson(res, 400, { error: 'Minimal withdraw adalah $10.00.' });
      }
      if (!destination) {
        return sendJson(res, 400, { error: 'Tujuan withdraw wajib diisi.' });
      }
      if (Number(ctx.user.wallet_balance) < amount) {
        return sendJson(res, 400, { error: 'Saldo tidak mencukupi untuk withdraw.' });
      }

      const fee = Number((amount * WD_FEE_RATE).toFixed(2));
      const net = Number((amount - fee).toFixed(2));

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(amount, ctx.user.id);
        db.prepare(`
          INSERT INTO withdraw_requests (user_id, channel, channel_label, amount, fee, net_amount, destination, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
        `).run(ctx.user.id, channel, channelLabel, amount, fee, net, destination);
        addFundFlowLog('Withdraw', ctx.user.handle, '@platform_escrow', amount, `Pengajuan WD ${channelLabel} (pending)`);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
      return sendJson(res, 201, { ok: true, user: sanitizeUser(updated), message: `Pengajuan WD $${amount.toFixed(2)} (Net $${net.toFixed(2)}) berhasil dikirim!` });
    }

    // ---------------- OWNER PANEL (STRICT RBAC) ----------------
    if (method === 'GET' && pathname === '/api/owner/overview') {
      const ctx = requireOwner(req, res);
      if (!ctx) return;

      const users = db.prepare('SELECT * FROM users ORDER BY CASE role WHEN \'owner\' THEN 0 WHEN \'creator\' THEN 1 ELSE 2 END, id ASC').all().map(sanitizeUser);
      const withdraws = db.prepare(`
        SELECT w.*, u.handle AS user_handle
        FROM withdraw_requests w
        JOIN users u ON u.id = w.user_id
        ORDER BY w.id DESC
      `).all();
      const logs = db.prepare('SELECT * FROM fund_flow_logs ORDER BY id DESC LIMIT 100').all();
      const broadcasts = db.prepare('SELECT * FROM broadcasts ORDER BY id DESC LIMIT 50').all();

      return sendJson(res, 200, {
        stats: {
          total_members: users.length,
          active_creators: users.filter((u) => u.role === 'creator' && !u.is_banned).length,
          banned_count: users.filter((u) => u.is_banned).length
        },
        users,
        withdraws,
        logs,
        broadcasts
      });
    }

    // OWNER-ONLY ACCOUNT CREATION
    if (method === 'POST' && pathname === '/api/owner/users') {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      const displayName = String(body.display_name || username).trim();
      const role = ['owner', 'creator', 'member'].includes(body.role) ? body.role : 'member';
      const initialBalance = Math.max(0, Number(body.wallet_balance || 0));

      if (!username || username.length < 3) {
        return sendJson(res, 400, { error: 'Username minimal 3 karakter (huruf, angka, _, ., -).' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: 'Password minimal 6 karakter.' });
      }
      const exists = db.prepare('SELECT 1 FROM users WHERE username = ?').get(username);
      if (exists) {
        return sendJson(res, 409, { error: `Username @${username} sudah terdaftar.` });
      }

      const handle = `@${username}`;
      const initials = makeInitials(displayName || username);
      const colors = ['bg-indigo-600', 'bg-emerald-600', 'bg-violet-600', 'bg-sky-600', 'bg-amber-600'];
      const avatarColor = colors[Math.floor(Math.random() * colors.length)];

      const info = db.prepare(`
        INSERT INTO users (username, handle, display_name, initials, avatar_color, bio, password_hash, role, wallet_balance, vip_price, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 25.0, ?)
      `).run(username, handle, displayName || handle, initials, avatarColor, 'Member baru TradePulse.', hashPassword(password), role, initialBalance, ctx.user.handle);

      if (initialBalance > 0) {
        addFundFlowLog('Top-Up', ctx.user.handle, handle, initialBalance, 'Saldo awal pembuatan akun oleh Owner');
      }

      const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, { ok: true, user: sanitizeUser(newUser), message: `Akun ${handle} (${role}) berhasil dibuat!` });
    }

    if (method === 'POST' && pathname === '/api/owner/users/ban') {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const target = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!target) return sendJson(res, 404, { error: `Akun @${username} tidak ditemukan.` });
      if (target.role === 'owner') return sendJson(res, 400, { error: 'Tidak dapat mem-ban akun Owner.' });
      const newState = target.is_banned ? 0 : 1;
      db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(newState, target.id);
      if (newState === 1) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      }
      return sendJson(res, 200, { ok: true, is_banned: Boolean(newState), handle: target.handle });
    }

    if (method === 'POST' && pathname === '/api/owner/transfer') {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const username = normalizeUsername(body.username);
      const action = body.type === 'debit' ? 'debit' : 'credit';
      const amount = Number(body.amount);
      const note = String(body.note || '').trim();
      if (!username || Number.isNaN(amount) || amount < 1) {
        return sendJson(res, 400, { error: 'Username tujuan dan nominal minimal $1 wajib diisi.' });
      }
      const target = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!target) return sendJson(res, 404, { error: `Akun @${username} tidak ditemukan.` });
      if (action === 'debit' && Number(target.wallet_balance) < amount) {
        return sendJson(res, 400, { error: `Saldo ${target.handle} tidak cukup untuk dipotong.` });
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        if (action === 'credit') {
          db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(amount, target.id);
          addFundFlowLog('Top-Up', ctx.user.handle, target.handle, amount, note || 'Top-up manual oleh Owner');
        } else {
          db.prepare('UPDATE users SET wallet_balance = wallet_balance - ? WHERE id = ?').run(amount, target.id);
          addFundFlowLog('Debit', target.handle, ctx.user.handle, amount, note || 'Penyesuaian saldo oleh Owner');
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      const updatedTarget = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
      return sendJson(res, 200, { ok: true, user: sanitizeUser(updatedTarget) });
    }

    if (method === 'POST' && (match = pathname.match(/^\/api\/owner\/withdraws\/(\d+)\/(approve|reject)$/))) {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      const id = Number(match[1]);
      const action = match[2];
      const wd = db.prepare(`
        SELECT w.*, u.handle AS user_handle
        FROM withdraw_requests w JOIN users u ON u.id = w.user_id
        WHERE w.id = ?
      `).get(id);
      if (!wd) return sendJson(res, 404, { error: 'Pengajuan WD tidak ditemukan.' });
      if (wd.status !== 'pending') return sendJson(res, 400, { error: 'Pengajuan WD sudah diproses sebelumnya.' });

      db.exec('BEGIN IMMEDIATE');
      try {
        if (action === 'approve') {
          db.prepare("UPDATE withdraw_requests SET status = 'approved', processed_by = ?, processed_at = datetime('now') WHERE id = ?").run(ctx.user.handle, id);
          addFundFlowLog('Withdraw', '@platform_escrow', wd.user_handle, wd.net_amount, `WD #${id} di-ACC (${wd.channel_label})`);
          if (wd.fee > 0) {
            addFundFlowLog('Fee WD', wd.user_handle, '@platform_fee', wd.fee, `Fee 20% WD #${id}`);
          }
        } else {
          db.prepare("UPDATE withdraw_requests SET status = 'rejected', processed_by = ?, processed_at = datetime('now') WHERE id = ?").run(ctx.user.handle, id);
          db.prepare('UPDATE users SET wallet_balance = wallet_balance + ? WHERE id = ?').run(wd.amount, wd.user_id);
          addFundFlowLog('Top-Up', '@platform_escrow', wd.user_handle, wd.amount, `Refund WD #${id} ditolak`);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return sendJson(res, 200, { ok: true, status: action === 'approve' ? 'approved' : 'rejected' });
    }

    if (method === 'POST' && pathname === '/api/owner/broadcasts') {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      const body = await readJson(req);
      const title = String(body.title || '').trim();
      const target = String(body.target || 'Semua Member').trim();
      const message = String(body.message || '').trim();
      if (!title || !message) {
        return sendJson(res, 400, { error: 'Judul dan isi pengumuman wajib diisi.' });
      }
      const info = db.prepare('INSERT INTO broadcasts (title, target, message, created_by) VALUES (?, ?, ?, ?)').run(
        title, target, message, ctx.user.handle
      );
      // Fan-out notification into target users' inbox
      let recipients = [];
      if (target === 'Signal Creator') {
        recipients = db.prepare("SELECT id FROM users WHERE role IN ('creator', 'owner')").all();
      } else {
        recipients = db.prepare('SELECT id FROM users').all();
      }
      const insNotif = db.prepare(`
        INSERT INTO inbox_threads (id, user_id, type, sender_handle, initials, color_class, preview, is_unread)
        VALUES (?, ?, 'notif', ?, '🔔', 'bg-amber-500/20 text-amber-400', ?, 1)
      `);
      for (const r of recipients) {
        insNotif.run(`bc-${info.lastInsertRowid}-${r.id}`, r.id, `Broadcast: ${title}`, message);
      }
      return sendJson(res, 201, { ok: true, id: Number(info.lastInsertRowid) });
    }

    if (method === 'DELETE' && (match = pathname.match(/^\/api\/owner\/broadcasts\/(\d+)$/))) {
      const ctx = requireOwner(req, res);
      if (!ctx) return;
      db.prepare('DELETE FROM broadcasts WHERE id = ?').run(Number(match[1]));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
    }

    // ---------------- STATIC FILES ----------------
    let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error('[TradePulse Error]', err);
    sendJson(res, 500, { error: err.message || 'Terjadi kesalahan pada server.' });
  }
}

if (!process.env.VERCEL) {
  const server = http.createServer(handleRequest);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TradePulse Web running on http://localhost:${PORT}`);
  });
}

export default handleRequest;
