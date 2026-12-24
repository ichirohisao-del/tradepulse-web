// Lightweight zero-dependency Supabase PostgREST client for TradePulse
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

export async function sbFetch(tablePath, options = {}) {
  if (!isSupabaseConfigured()) {
    throw new Error('SUPABASE_URL / SUPABASE_ANON_KEY belum dikonfigurasi.');
  }
  const url = `${SUPABASE_URL}/rest/v1/${tablePath}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {})
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.error)) || `Supabase error ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    username: row.username,
    handle: row.handle,
    display_name: row.display_name,
    initials: row.initials,
    avatar_color: row.avatar_color,
    bio: row.bio || '',
    role: row.role,
    wallet_balance: Number(row.wallet_balance || 0),
    vip_price: Number(row.vip_price || 25),
    auto_post_mt5: Boolean(row.auto_post_mt5),
    auto_post_visibility: row.auto_post_visibility || 'public',
    is_banned: Boolean(row.is_banned),
    mt5_verified: Boolean(row.mt5_verified),
    created_by: row.created_by || null,
    created_at: row.created_at
  };
}
