-- TradePulse PostgreSQL / Supabase Migration Schema
-- Siap diimpor langsung ke Supabase SQL Editor atau PostgreSQL 15+

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT 'bg-indigo-600',
  bio TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'creator', 'member')),
  wallet_balance NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  vip_price NUMERIC(14,2) NOT NULL DEFAULT 25.00,
  auto_post_mt5 BOOLEAN NOT NULL DEFAULT FALSE,
  auto_post_visibility TEXT NOT NULL DEFAULT 'public' CHECK (auto_post_visibility IN ('public', 'followers', 'vip')),
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  mt5_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS follows (
  follower_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pair TEXT NOT NULL,
  timeframe TEXT NOT NULL DEFAULT 'H1',
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  entry_price TEXT NOT NULL,
  sl_price TEXT NOT NULL,
  tp_price TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  status_label TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'followers', 'vip')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS signal_likes (
  signal_id TEXT NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (signal_id, user_id)
);

CREATE TABLE IF NOT EXISTS signal_bookmarks (
  signal_id TEXT NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (signal_id, user_id)
);

CREATE TABLE IF NOT EXISTS signal_comments (
  id TEXT PRIMARY KEY,
  signal_id TEXT NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES signal_comments(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mt5_accounts (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  broker_server TEXT NOT NULL,
  login_id TEXT NOT NULL,
  investor_password_enc TEXT NOT NULL,
  initial_balance NUMERIC(14,2) NOT NULL DEFAULT 10000.00,
  balance NUMERIC(14,2) NOT NULL DEFAULT 10420.50,
  equity NUMERIC(14,2) NOT NULL DEFAULT 10505.20,
  static_drawdown NUMERIC(6,2) NOT NULL DEFAULT 2.40,
  max_drawdown_limit NUMERIC(6,2) NOT NULL DEFAULT 10.00,
  daily_target NUMERIC(14,2) NOT NULL DEFAULT 200.00,
  weekly_target NUMERIC(14,2) NOT NULL DEFAULT 800.00,
  monthly_target NUMERIC(14,2) NOT NULL DEFAULT 2500.00,
  daily_profit NUMERIC(14,2) NOT NULL DEFAULT 148.50,
  weekly_profit NUMERIC(14,2) NOT NULL DEFAULT 510.00,
  monthly_profit NUMERIC(14,2) NOT NULL DEFAULT 1420.50,
  winrate NUMERIC(5,2) NOT NULL DEFAULT 64.20,
  trades_count INTEGER NOT NULL DEFAULT 45,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mt5_positions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot NUMERIC(10,2) NOT NULL,
  entry_price TEXT NOT NULL,
  sl_price TEXT NOT NULL,
  tp_price TEXT NOT NULL,
  floating_pnl NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS manual_journals (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trade_date DATE NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot TEXT NOT NULL,
  pnl NUMERIC(14,2) NOT NULL,
  tag TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pnl_trades (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trade_date DATE NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  lot TEXT NOT NULL,
  entry_price TEXT NOT NULL,
  exit_price TEXT NOT NULL,
  pnl NUMERIC(14,2) NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vip_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  subscriber_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  creator_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  price_paid NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (subscriber_id, creator_id)
);

CREATE TABLE IF NOT EXISTS withdraw_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('bank', 'usdt_bep20')),
  channel_label TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  fee NUMERIC(14,2) NOT NULL,
  net_amount NUMERIC(14,2) NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  processed_by TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fund_flow_logs (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  from_handle TEXT NOT NULL,
  to_handle TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inbox_threads (
  id TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('dm', 'notif')),
  sender_handle TEXT NOT NULL,
  initials TEXT NOT NULL,
  color_class TEXT NOT NULL DEFAULT 'bg-emerald-600 text-white',
  preview TEXT NOT NULL DEFAULT '',
  is_unread BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inbox_messages (
  id BIGSERIAL PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES inbox_threads(id) ON DELETE CASCADE,
  sender_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS broadcasts (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  target TEXT NOT NULL,
  message TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
