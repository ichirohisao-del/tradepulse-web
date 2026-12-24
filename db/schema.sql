-- TradePulse SQLite Schema
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE, -- normalized without '@'
  handle TEXT NOT NULL UNIQUE,                  -- display handle with '@'
  display_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT 'bg-indigo-600',
  bio TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'creator', 'member')),
  wallet_balance REAL NOT NULL DEFAULT 0.0,
  vip_price REAL NOT NULL DEFAULT 25.0,
  auto_post_mt5 INTEGER NOT NULL DEFAULT 0,
  auto_post_visibility TEXT NOT NULL DEFAULT 'public' CHECK (auto_post_visibility IN ('public', 'followers', 'vip')),
  is_banned INTEGER NOT NULL DEFAULT 0,
  mt5_verified INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL,
  following_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, following_id),
  FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  pair TEXT NOT NULL,
  timeframe TEXT NOT NULL DEFAULT 'H1',
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  entry_price TEXT NOT NULL,
  sl_price TEXT NOT NULL,
  tp_price TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  status_label TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'followers', 'vip')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS signal_likes (
  signal_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (signal_id, user_id),
  FOREIGN KEY (signal_id) REFERENCES signals(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS signal_bookmarks (
  signal_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (signal_id, user_id),
  FOREIGN KEY (signal_id) REFERENCES signals(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS signal_comments (
  id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  parent_id TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (signal_id) REFERENCES signals(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES signal_comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mt5_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE,
  broker_server TEXT NOT NULL,
  login_id TEXT NOT NULL,
  investor_password_enc TEXT NOT NULL,
  initial_balance REAL NOT NULL DEFAULT 10000.0,
  balance REAL NOT NULL DEFAULT 10420.5,
  equity REAL NOT NULL DEFAULT 10505.2,
  static_drawdown REAL NOT NULL DEFAULT 2.4,
  max_drawdown_limit REAL NOT NULL DEFAULT 10.0,
  daily_target REAL NOT NULL DEFAULT 200.0,
  weekly_target REAL NOT NULL DEFAULT 800.0,
  monthly_target REAL NOT NULL DEFAULT 2500.0,
  daily_profit REAL NOT NULL DEFAULT 148.5,
  weekly_profit REAL NOT NULL DEFAULT 510.0,
  monthly_profit REAL NOT NULL DEFAULT 1420.5,
  winrate REAL NOT NULL DEFAULT 64.2,
  trades_count INTEGER NOT NULL DEFAULT 45,
  last_synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mt5_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot REAL NOT NULL,
  entry_price TEXT NOT NULL,
  sl_price TEXT NOT NULL,
  tp_price TEXT NOT NULL,
  floating_pnl REAL NOT NULL DEFAULT 0.0,
  is_open INTEGER NOT NULL DEFAULT 1,
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS manual_journals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  trade_date TEXT NOT NULL, -- YYYY-MM-DD
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot TEXT NOT NULL,
  pnl REAL NOT NULL,
  tag TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pnl_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  trade_date TEXT NOT NULL, -- YYYY-MM-DD
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot TEXT NOT NULL,
  entry_price TEXT NOT NULL,
  exit_price TEXT NOT NULL,
  pnl REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS vip_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL,
  creator_id INTEGER NOT NULL,
  price_paid REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  UNIQUE (subscriber_id, creator_id),
  FOREIGN KEY (subscriber_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS withdraw_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('bank', 'usdt_bep20')),
  channel_label TEXT NOT NULL,
  amount REAL NOT NULL,
  fee REAL NOT NULL,
  net_amount REAL NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  processed_by TEXT,
  processed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fund_flow_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL, -- Top-Up | Debit | VIP | Donasi | Withdraw | Fee WD
  from_handle TEXT NOT NULL,
  to_handle TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inbox_threads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('dm', 'notif')),
  sender_handle TEXT NOT NULL,
  initials TEXT NOT NULL,
  color_class TEXT NOT NULL DEFAULT 'bg-emerald-600 text-white',
  preview TEXT NOT NULL DEFAULT '',
  is_unread INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS inbox_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL,
  sender_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (thread_id) REFERENCES inbox_threads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  target TEXT NOT NULL,
  message TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_signals_created ON signals(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_signal ON signal_comments(signal_id);
CREATE INDEX IF NOT EXISTS idx_manual_journals_user_date ON manual_journals(user_id, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_pnl_trades_user_date ON pnl_trades(user_id, trade_date);
CREATE INDEX IF NOT EXISTS idx_withdraw_status ON withdraw_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_threads(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_fund_logs_created ON fund_flow_logs(created_at DESC);
