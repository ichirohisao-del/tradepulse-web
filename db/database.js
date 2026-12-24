import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/tradepulse-data' : path.join(__dirname, '..', 'data'));
const DB_PATH = path.join(DATA_DIR, 'tradepulse.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function encryptText(plain) {
  const secret = process.env.APP_SECRET || 'tradepulse-local-secret-change-in-production';
  const key = crypto.createHash('sha256').update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function normalizeUsername(raw) {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

export function makeInitials(nameOrUsername) {
  const clean = String(nameOrUsername || 'TP').replace(/^@+/, '').replace(/[_.-]+/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || 'TP';
}

export function initDatabase() {
  const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schema);

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get();
  if (countRow && countRow.cnt > 0) return;

  const ownerPassword = process.env.OWNER_INITIAL_PASSWORD || 'Owner123!';
  const arifPassword = process.env.ARIF_INITIAL_PASSWORD || 'Arif123!';
  const demoPassword = process.env.DEMO_INITIAL_PASSWORD || 'Member123!';

  const insertUser = db.prepare(`
    INSERT INTO users (username, handle, display_name, initials, avatar_color, bio, password_hash, role, wallet_balance, vip_price, auto_post_mt5, mt5_verified, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertUser.run('owner_tradepulse', '@owner_tradepulse', 'Owner TradePulse', 'OT', 'bg-gradient-to-br from-amber-500 to-orange-600', 'Pemilik & Administrator Platform TradePulse.', hashPassword(ownerPassword), 'owner', 500.00, 30.00, 0, 1, 'system');
  insertUser.run('arif_fx', '@arif_fx', 'Arif FX', 'AR', 'bg-indigo-600', 'Swing & Intraday Trader • Fokus XAUUSD & EURUSD • Disiplin risk 1% per entry.', hashPassword(arifPassword), 'owner', 150.00, 25.00, 0, 1, 'system');
  insertUser.run('dimas_gold', '@dimas_gold', 'Dimas Gold', 'DM', 'bg-gradient-to-br from-emerald-500 to-teal-600', 'Spesialis XAUUSD H1/M15 Supply & Demand.', hashPassword(demoPassword), 'creator', 80.00, 25.00, 1, 1, '@owner_tradepulse');
  insertUser.run('sari_smc', '@sari_smc', 'Sari SMC', 'SR', 'bg-gradient-to-br from-violet-500 to-fuchsia-600', 'Smart Money Concept • EURUSD & GBPUSD.', hashPassword(demoPassword), 'creator', 65.00, 20.00, 0, 1, '@owner_tradepulse');
  insertUser.run('budi_scalp', '@budi_scalp', 'Budi Scalp', 'BD', 'bg-slate-600', 'Member aktif TradePulse.', hashPassword(demoPassword), 'member', 50.00, 15.00, 0, 0, '@owner_tradepulse');

  const getUserId = (u) => db.prepare('SELECT id FROM users WHERE username = ?').get(u).id;
  const arifId = getUserId('arif_fx');
  const dimasId = getUserId('dimas_gold');
  const sariId = getUserId('sari_smc');
  const budiId = getUserId('budi_scalp');

  // Seed follows
  const insertFollow = db.prepare('INSERT OR IGNORE INTO follows (follower_id, following_id) VALUES (?, ?)');
  insertFollow.run(arifId, dimasId);
  insertFollow.run(budiId, arifId);
  insertFollow.run(budiId, dimasId);

  // Seed signals
  const insertSignal = db.prepare(`
    INSERT INTO signals (id, user_id, pair, timeframe, side, entry_price, sl_price, tp_price, caption, status_label, visibility, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertSignal.run('sig-1', dimasId, 'XAUUSD', 'H1', 'BUY', '2642.50', '2634.00', '2658.00', 'Breakout area demand H1 dengan konfirmasi volume naik. Jaga risiko maksimal 1% per posisi.', 'Active', 'public', "2026-12-23 18:10:00");
  insertSignal.run('sig-2', sariId, 'EURUSD', 'M15', 'SELL', '1.08420', '1.08600', '1.07980', 'Rejection rapi di supply zone M15 setelah liquidity sweep.', 'Running +14 pips', 'public', "2026-12-23 17:20:00");
  insertSignal.run('psig-1', arifId, 'XAUUSD', 'H1', 'BUY', '2639.20', '2631.00', '2655.00', 'Retest demand H1 valid, target TP1 2647 dan TP2 2655.', 'Hit TP +160 pts', 'public', "2026-12-23 15:00:00");

  // Seed likes
  const insertLike = db.prepare('INSERT OR IGNORE INTO signal_likes (signal_id, user_id) VALUES (?, ?)');
  insertLike.run('sig-1', arifId);
  insertLike.run('sig-1', sariId);
  insertLike.run('sig-1', budiId);
  insertLike.run('sig-2', arifId);
  insertLike.run('psig-1', dimasId);

  // Seed comments
  const insertComment = db.prepare(`
    INSERT INTO signal_comments (id, signal_id, user_id, parent_id, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertComment.run('c-101', 'sig-1', arifId, null, 'Setup mantap, sudah ikut entry di 2642.80.', '2026-12-23 18:14:00');
  insertComment.run('c-101-r1', 'sig-1', dimasId, 'c-101', 'Mantap bro, jaga risk ya!', '2026-12-23 18:16:00');
  insertComment.run('c-102', 'sig-1', sariId, null, 'Setuju, area demand H1 masih fresh.', '2026-12-23 18:17:00');
  insertComment.run('c-201', 'sig-2', dimasId, null, 'Mantap running profit, jangan lupa geser BE.', '2026-12-23 17:50:00');
  insertComment.run('c-301', 'psig-1', dimasId, null, 'Selamat hit TP bro!', '2026-12-23 16:10:00');

  // Seed MT5 Account for Arif
  db.prepare(`
    INSERT INTO mt5_accounts (user_id, broker_server, login_id, investor_password_enc, initial_balance, balance, equity, static_drawdown, max_drawdown_limit, daily_target, weekly_target, monthly_target, daily_profit, weekly_profit, monthly_profit, winrate, trades_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(arifId, 'Exness-MT5Real14', '41208891', encryptText('InvestorReadOnly'), 10000.0, 10420.5, 10505.2, 2.4, 10.0, 200.0, 800.0, 2500.0, 148.5, 510.0, 1420.5, 64.2, 45);

  // Seed MT5 Open Positions
  const insertPos = db.prepare(`
    INSERT INTO mt5_positions (user_id, symbol, side, lot, entry_price, sl_price, tp_price, floating_pnl, is_open)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  insertPos.run(arifId, 'XAUUSD', 'BUY', 0.20, '2639.20', '2631.00', '2655.00', 64.00);
  insertPos.run(arifId, 'EURUSD', 'SELL', 0.50, '1.08460', '1.08650', '1.08000', 20.70);

  // Seed Manual Journals
  const insertMj = db.prepare(`
    INSERT INTO manual_journals (user_id, trade_date, symbol, side, lot, pnl, tag, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertMj.run(arifId, '2026-12-22', 'XAUUSD', 'BUY', '0.15', 95.0, 'Breakout / Tenang', 'Entry setelah retest demand H1, close di dekat resistance.');
  insertMj.run(arifId, '2026-12-21', 'EURUSD', 'SELL', '0.20', -30.0, 'Counter Trend / Terburu-buru', 'Masuk terlalu cepat sebelum konfirmasi candle close M15.');

  // Seed PnL Trades (Dec, Nov, Oct 2026)
  const insertPnl = db.prepare(`
    INSERT INTO pnl_trades (user_id, trade_date, symbol, side, lot, entry_price, exit_price, pnl, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const pnlSeed = [
    ['2026-12-01', 'XAUUSD', 'BUY', '0.20', '2628.40', '2634.40', 120, 'Retest area demand H1 dengan konfirmasi bullish engulfing saat sesi London.'],
    ['2026-12-02', 'EURUSD', 'SELL', '0.30', '1.08120', '1.08270', -45, 'Entry agak terburu-buru sebelum candle M15 close di bawah support.'],
    ['2026-12-03', 'XAUUSD', 'BUY', '0.25', '2631.00', '2639.40', 210, 'Breakout struktur M15 searah trend H4, volume naik signifikan.'],
    ['2026-12-04', 'GBPUSD', 'BUY', '0.20', '1.26400', '1.26825', 85, 'Pullback ke EMA50 H1 searah tren naik.'],
    ['2026-12-07', 'XAUUSD', 'BUY', '0.20', '2635.00', '2643.00', 160, 'Order block H1 valid sesi London.'],
    ['2026-12-08', 'EURUSD', 'SELL', '0.20', '1.08300', '1.08450', -30, 'Kena stop loss tipis sebelum harga turun.'],
    ['2026-12-09', 'XAUUSD', 'SELL', '0.15', '2650.00', '2643.60', 95, 'Rejection resistance harian.'],
    ['2026-12-10', 'XAUUSD', 'BUY', '0.20', '2639.20', '2647.20', 160, 'Bounce dari order block H1 + konfirmasi BOS di M5 saat pembukaan NY.'],
    ['2026-12-10', 'GBPUSD', 'SELL', '0.40', '1.26850', '1.26650', 80, 'Rejection kuat di area supply harian setelah rilis data ekonomi.'],
    ['2026-12-11', 'USDJPY', 'BUY', '0.20', '153.800', '154.100', 60, 'Breakout range Asia.'],
    ['2026-12-14', 'USDJPY', 'BUY', '0.30', '154.200', '153.970', -70, 'Terkena spike volatilitas berita US; stop loss bekerja sesuai rencana.'],
    ['2026-12-15', 'XAUUSD', 'SELL', '0.20', '2658.00', '2648.75', 185, 'Liquidity sweep di high kemarin diikuti konfirmasi CHOCH bearish M15.'],
    ['2026-12-16', 'EURUSD', 'BUY', '0.25', '1.08100', '1.08540', 110, 'Konfirmasi engulfing H1.'],
    ['2026-12-17', 'XAUUSD', 'BUY', '0.15', '2641.00', '2647.00', 90, 'Follow trend sesi NY.'],
    ['2026-12-18', 'GBPUSD', 'SELL', '0.30', '1.27100', '1.26620', 145, 'Supply zone H4 kuat.'],
    ['2026-12-21', 'XAUUSD', 'BUY', '0.10', '2645.00', '2651.55', 65.5, 'Scalping sesi London.'],
    ['2026-11-02', 'XAUUSD', 'BUY', '0.15', '2600.00', '2606.00', 90, 'Retest demand.'],
    ['2026-11-03', 'EURUSD', 'SELL', '0.20', '1.09000', '1.09200', -40, 'Cut loss sesuai plan.'],
    ['2026-11-09', 'XAUUSD', 'BUY', '0.25', '2612.00', '2619.20', 180, 'Momentum breakout NFP.'],
    ['2026-11-16', 'XAUUSD', 'SELL', '0.30', '2630.00', '2622.66', 220, 'CHOCH M15 di resistance.'],
    ['2026-10-01', 'XAUUSD', 'BUY', '0.20', '2580.00', '2585.50', 110, 'Trend continuation.'],
    ['2026-10-12', 'XAUUSD', 'BUY', '0.25', '2595.00', '2603.20', 205, 'Breakout H4 bersih.']
  ];
  for (const row of pnlSeed) {
    insertPnl.run(arifId, ...row);
  }

  // Seed Withdraw Requests
  const insertWd = db.prepare(`
    INSERT INTO withdraw_requests (user_id, channel, channel_label, amount, fee, net_amount, destination, status, processed_by, processed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertWd.run(dimasId, 'usdt_bep20', 'USDT (BEP20)', 50.00, 10.00, 40.00, '0x71C7656EC7ab88b098defB751B7401B5f6d8976F', 'pending', null, null, '2026-12-23 09:02:00');
  insertWd.run(sariId, 'bank', 'Bank/E-Wallet', 25.00, 5.00, 20.00, 'BCA 8820192831 a/n Sari', 'approved', '@owner_tradepulse', '2026-12-23 08:50:00', '2026-12-23 08:40:00');

  // Seed Fund Flow Logs
  const insertLog = db.prepare(`
    INSERT INTO fund_flow_logs (type, from_handle, to_handle, amount, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertLog.run('Top-Up', '@owner_tradepulse', '@arif_fx', 150.00, 'Saldo awal akun', '2026-12-23 08:15:00');
  insertLog.run('VIP', '@budi_scalp', '@dimas_gold', 25.00, 'Langganan VIP 1 bulan', '2026-12-23 08:30:00');

  // Seed Inbox Threads & Messages for Arif
  const insertThread = db.prepare(`
    INSERT INTO inbox_threads (id, user_id, type, sender_handle, initials, color_class, preview, is_unread, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMsg = db.prepare(`
    INSERT INTO inbox_messages (thread_id, sender_handle, text, created_at)
    VALUES (?, ?, ?, ?)
  `);

  insertThread.run('dm-dimas', arifId, 'dm', '@dimas_gold', 'DM', 'bg-emerald-600 text-white', 'Sinyal XAUUSD sudah running +40 pips, jangan lupa BE ya!', 1, '2026-12-23 18:20:00');
  insertMsg.run('dm-dimas', '@dimas_gold', 'Halo bro, sudah masuk sinyal XAUUSD tadi?', '2026-12-23 10:12:00');
  insertMsg.run('dm-dimas', '@arif_fx', 'Sudah masuk @dimas_gold, risk 1% sesuai plan.', '2026-12-23 10:14:00');
  insertMsg.run('dm-dimas', '@dimas_gold', 'Sinyal XAUUSD sudah running +40 pips, jangan lupa BE ya!', '2026-12-23 10:25:00');

  insertThread.run('notif-owner', arifId, 'notif', 'Broadcast Owner', '🔔', 'bg-amber-500/20 text-amber-400', 'Koneksi MT5 multi-broker sudah diperbarui & lebih cepat.', 1, '2026-12-23 17:10:00');

  insertThread.run('dm-sari', arifId, 'dm', '@sari_smc', 'SR', 'bg-violet-600 text-white', 'Siap, nanti malam saya share analisis EURUSD di feed.', 0, '2026-12-22 19:15:00');
  insertMsg.run('dm-sari', '@arif_fx', 'Kak, ada rencana update analisis EURUSD malam ini?', '2026-12-22 19:04:00');
  insertMsg.run('dm-sari', '@sari_smc', 'Siap, nanti malam saya share analisis EURUSD di feed.', '2026-12-22 19:15:00');

  insertThread.run('notif-mt5', arifId, 'notif', 'Sistem MT5 Investor', '📊', 'bg-indigo-500/20 text-indigo-400', 'Target harian Anda tercapai 74% ($148.50 / $200.00).', 0, '2026-12-21 15:00:00');

  // Seed Broadcasts
  db.prepare(`
    INSERT INTO broadcasts (title, target, message, created_by, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run('Pembaruan Koneksi MT5', 'Semua Member', 'Koneksi MT5 multi-broker sudah diperbarui & lebih cepat.', '@owner_tradepulse', '2026-12-23 17:10:00');
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    handle: row.handle,
    display_name: row.display_name,
    initials: row.initials,
    avatar_color: row.avatar_color,
    bio: row.bio,
    role: row.role,
    wallet_balance: Number(row.wallet_balance || 0),
    vip_price: Number(row.vip_price || 25),
    auto_post_mt5: Boolean(row.auto_post_mt5),
    auto_post_visibility: row.auto_post_visibility || 'public',
    is_banned: Boolean(row.is_banned),
    mt5_verified: Boolean(row.mt5_verified),
    created_by: row.created_by,
    created_at: row.created_at
  };
}
