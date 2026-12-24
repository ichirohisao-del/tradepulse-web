const navItems = [
  { id: 'feed', label: 'Feed', icon: '🏠', title: 'Feed', subtitle: 'Postingan komunitas & sinyal terverifikasi' },
  { id: 'journal', label: 'Journal', icon: '📊', title: 'Journal MT5', subtitle: 'Ringkasan akun read-only, target & static drawdown' },
  { id: 'pnl', label: 'PnL Grid', icon: '📅', title: 'PnL Bulanan', subtitle: 'Kalender performa & detail transaksi harian' },
  { id: 'inbox', label: 'Inbox', icon: '💬', title: 'Inbox', subtitle: 'Pesan langsung (DM) & notifikasi sistem' },
  { id: 'profile', label: 'Profil', icon: '👤', title: 'Profil', subtitle: 'Akun kreator, sinyal & saldo dompet' }
];

const monthNamesId = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
let state = {
  user: null,
  currentView: 'feed',
  appViewMode: 'owner',
  feedTab: 'foryou',
  signals: [],
  journal: null,
  pnlYear: 2026,
  pnlMonth: 11,
  pnlData: { days: {}, day_trades: {} },
  selectedPnlDay: 10,
  inboxTab: 'all',
  inboxItems: [],
  activeThreadId: null,
  profile: null,
  profileTab: 'signals',
  ownerOverview: null
};

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.includes('/api/auth/login')) {
    showLogin();
    throw new Error(data.error || 'Sesi berakhir');
  }
  if (!res.ok) throw new Error(data.error || 'Permintaan gagal');
  return data;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function showLogin() {
  state.user = null;
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
}

function showApp(user) {
  state.user = user;
  state.appViewMode = user.role === 'owner' ? 'owner' : 'regular';
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  syncUserUI();
  navigate(user.role === 'owner' ? 'owner' : 'feed');
}

function syncUserUI() {
  const u = state.user;
  if (!u) return;
  document.getElementById('sidebar-username').textContent = u.handle;
  document.getElementById('sidebar-avatar').textContent = u.initials;
  document.getElementById('sidebar-role-badge').textContent =
    u.role === 'owner' ? '👑 Owner • Verified' : u.role === 'creator' ? '📡 Signal Creator' : '👤 Member';
  document.getElementById('header-wallet-balance').textContent = `$${Number(u.wallet_balance).toFixed(2)}`;
  applyOwnerVisibility();
}

function applyOwnerVisibility() {
  const isOwner = state.user && state.user.role === 'owner';
  const showOwner = isOwner && state.appViewMode === 'owner';
  document.getElementById('sidebar-owner-btn').classList.toggle('hidden', !showOwner);
  document.getElementById('header-owner-btn').classList.toggle('hidden', !showOwner);
  document.getElementById('mode-switch-btn').classList.toggle('hidden', !isOwner);
  if (isOwner) {
    document.getElementById('mode-switch-icon').textContent = showOwner ? '👑' : '👤';
    document.getElementById('mode-switch-label').textContent = showOwner ? 'Mode Owner' : 'Tampilan Biasa';
  }
}

function setAppMode(mode) {
  if (!state.user || state.user.role !== 'owner') return;
  state.appViewMode = mode;
  applyOwnerVisibility();
  if (mode === 'regular' && state.currentView === 'owner') navigate('feed');
  else if (mode === 'owner') navigate('owner');
  showToast(mode === 'owner' ? 'Mode Owner aktif' : 'Mode Tampilan Biasa aktif');
}

function toggleOwnerMode() {
  setAppMode(state.appViewMode === 'owner' ? 'regular' : 'owner');
}

// ---------------- AUTH ----------------
async function handleLogin(e) {
  e.preventDefault();
  const errEl = document.getElementById('login-error');
  const btn = document.getElementById('login-submit-btn');
  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Memverifikasi...';
  try {
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    document.getElementById('login-password').value = '';
    showApp(data.user);
    showToast(`Selamat datang, ${data.user.handle}!`);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Masuk ke TradePulse';
  }
}

async function handleLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  showLogin();
  showToast('Anda telah keluar.');
}

async function submitChangePassword(e) {
  e.preventDefault();
  try {
    const old_password = document.getElementById('pw-old').value;
    const new_password = document.getElementById('pw-new').value;
    const data = await api('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password })
    });
    closeModal('password-modal');
    e.target.reset();
    showToast(data.message);
  } catch (err) {
    showToast(err.message);
  }
}

// ---------------- NAVIGATION ----------------
function renderNavs() {
  const unread = state.inboxItems.some((i) => i.is_unread);
  const desktop = document.getElementById('desktop-nav');
  const mobile = document.getElementById('mobile-nav');
  desktop.innerHTML = navItems.map(item => `
    <button onclick="navigate('${item.id}')" class="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition ${state.currentView === item.id ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' : 'text-slate-300 hover:bg-slate-800/80'}">
      <span class="flex items-center gap-3"><span>${item.icon}</span><span>${item.label}</span></span>
      ${item.id === 'inbox' && unread ? '<span class="w-2 h-2 rounded-full bg-rose-500"></span>' : ''}
    </button>
  `).join('');

  mobile.innerHTML = navItems.map(item => `
    <button onclick="navigate('${item.id}')" class="relative flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl ${state.currentView === item.id ? 'text-indigo-400 font-semibold' : 'text-slate-400'}">
      <span class="text-lg leading-none">${item.icon}</span>
      <span class="text-[10px]">${item.label}</span>
      ${item.id === 'inbox' && unread ? '<span class="absolute top-0.5 right-2 w-2 h-2 rounded-full bg-rose-500"></span>' : ''}
    </button>
  `).join('');
}

async function navigate(viewId) {
  if (viewId === 'owner' && (!state.user || state.user.role !== 'owner')) {
    showToast('Akses ditolak: khusus Owner');
    viewId = 'feed';
  }
  state.currentView = viewId;
  ['feed', 'journal', 'pnl', 'inbox', 'profile', 'owner'].forEach(v => {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== viewId);
  });
  const meta = viewId === 'owner'
    ? { title: 'Owner Panel', subtitle: 'Manajemen akun, saldo, WD & broadcast' }
    : navItems.find(n => n.id === viewId) || navItems[0];
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;

  const isOwnerView = viewId === 'owner';
  document.getElementById('owner-bottom-nav').classList.toggle('hidden', !isOwnerView);
  document.getElementById('mobile-nav').classList.toggle('hidden', isOwnerView);

  renderNavs();
  if (viewId === 'feed') await loadSignals();
  if (viewId === 'journal') await loadJournal();
  if (viewId === 'pnl') await loadPnl();
  if (viewId === 'inbox') await loadInbox();
  if (viewId === 'profile') await loadProfile();
  if (viewId === 'owner') await loadOwnerOverview();
}

// ---------------- FEED ----------------
function switchFeedTab(tab) {
  state.feedTab = tab;
  document.querySelectorAll('.feed-tab').forEach(btn => {
    const active = btn.dataset.feedTab === tab;
    btn.className = `feed-tab px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition ${active ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`;
  });
  loadSignals();
}

async function loadSignals() {
  const data = await api(`/api/signals?tab=${encodeURIComponent(state.feedTab === 'signals' ? 'foryou' : state.feedTab)}`);
  state.signals = data.signals;
  renderSignals('feed-signals-box', state.signals);
}

function renderSignals(containerId, list) {
  const box = document.getElementById(containerId);
  if (!list.length) {
    box.innerHTML = `<div class="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-400">Belum ada sinyal pada kategori ini.</div>`;
    return;
  }
  box.innerHTML = list.map(s => {
    const isBuy = s.side === 'BUY';
    const canDel = state.user && (s.user_id === state.user.id || state.user.role === 'owner');
    const isMine = state.user && s.user_id === state.user.id;
    return `
      <article class="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-10 h-10 rounded-full ${esc(s.avatar_color)} flex items-center justify-center font-bold text-sm text-white shrink-0">${esc(s.initials)}</div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-sm font-semibold">${esc(s.handle)}</span>
                <span class="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-medium">${s.role === 'owner' ? 'Owner' : s.role === 'creator' ? 'Signal Creator' : 'Member'}</span>
              </div>
              <p class="text-[11px] text-slate-400">${esc(s.pair)} ${esc(s.timeframe)} • ${esc(s.status_label || 'Active')}</p>
            </div>
          </div>
          <span class="px-2.5 py-1 rounded-full ${isBuy ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'} text-xs font-bold">${esc(s.side)}</span>
        </div>
        <div class="grid grid-cols-3 gap-2 text-center bg-slate-950/60 p-3 rounded-xl border border-slate-800/80">
          <div><p class="text-[10px] text-slate-400 uppercase">Entry</p><p class="text-sm font-bold text-white">${esc(s.entry_price)}</p></div>
          <div><p class="text-[10px] text-slate-400 uppercase">Stop Loss</p><p class="text-sm font-bold text-rose-400">${esc(s.sl_price)}</p></div>
          <div><p class="text-[10px] text-slate-400 uppercase">Take Profit</p><p class="text-sm font-bold text-emerald-400">${esc(s.tp_price)}</p></div>
        </div>
        ${s.caption ? `<p class="text-xs text-slate-300 leading-relaxed">${esc(s.caption)}</p>` : ''}
        <div class="flex items-center justify-between pt-2 border-t border-slate-800/80 text-xs text-slate-400 flex-wrap gap-2">
          <div class="flex items-center gap-3.5">
            <button onclick="toggleLike('${s.id}')" class="hover:text-rose-400 ${s.liked_by_me ? 'text-rose-400 font-semibold' : ''}">❤️ ${s.likes_count}</button>
            <button onclick="toggleComments('${s.id}')" class="hover:text-indigo-400">💬 ${s.comments_count}</button>
            <button onclick="toggleSave('${s.id}')" class="hover:text-amber-300 ${s.saved_by_me ? 'text-amber-300 font-semibold' : ''}">🔖 ${s.saved_by_me ? 'Tersimpan' : 'Simpan'}</button>
            ${canDel ? `<button onclick="deleteSignal('${s.id}')" class="hover:text-rose-400">🗑</button>` : ''}
          </div>
          ${!isMine ? `
          <div class="flex items-center gap-2">
            <button onclick="subscribeVip('${esc(s.handle)}', ${Number(s.vip_price || 25)})" class="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">👑 VIP $${Number(s.vip_price || 25).toFixed(0)}</button>
            <button onclick="toggleFollow('${esc(s.handle)}')" class="${s.is_following ? 'text-slate-400' : 'text-indigo-400'} font-semibold">${s.is_following ? 'Mengikuti' : '+ Follow'}</button>
          </div>` : ''}
        </div>
        <div id="comments-${s.id}" class="hidden pt-3 border-t border-slate-800/80 space-y-2.5">
          ${(s.comments || []).map(c => `
            <div class="bg-slate-950/60 rounded-xl p-2.5 space-y-1.5 text-xs">
              <div class="flex items-center justify-between"><span class="font-semibold text-indigo-300">${esc(c.user)}</span><span class="text-[10px] text-slate-500">${esc(c.created_at.slice(11,16))}</span></div>
              <p class="text-slate-300">${esc(c.text)}</p>
              ${(c.replies || []).map(r => `<div class="ml-3 pl-2.5 border-l border-slate-700 text-[11px] text-slate-300"><span class="font-semibold text-emerald-400">${esc(r.user)}</span> ${esc(r.text)}</div>`).join('')}
              <form onsubmit="addComment(event, '${s.id}', '${c.id}')" class="flex gap-1.5 pt-1">
                <input type="text" placeholder="Balas komentar..." class="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px]" required />
                <button type="submit" class="px-2.5 py-1.5 rounded-lg bg-slate-800 text-[11px]">Balas</button>
              </form>
            </div>
          `).join('')}
          <form onsubmit="addComment(event, '${s.id}', null)" class="flex gap-2">
            <input type="text" placeholder="Tulis komentar..." class="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs" required />
            <button type="submit" class="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold">Kirim</button>
          </form>
        </div>
      </article>
    `;
  }).join('');
}

function toggleComments(id) { document.getElementById(`comments-${id}`)?.classList.toggle('hidden'); }

async function publishFeedSignal(e) {
  e.preventDefault();
  try {
    await api('/api/signals', {
      method: 'POST',
      body: JSON.stringify({
        pair: document.getElementById('post-pair').value,
        timeframe: document.getElementById('post-tf').value,
        side: document.getElementById('post-side').value,
        entry_price: document.getElementById('post-entry').value,
        sl_price: document.getElementById('post-sl').value,
        tp_price: document.getElementById('post-tp').value,
        caption: document.getElementById('post-caption').value
      })
    });
    closeModal('post-modal');
    e.target.reset();
    showToast('Sinyal berhasil dipublikasikan!');
    loadSignals();
  } catch (err) { showToast(err.message); }
}

async function deleteSignal(id) {
  try {
    await api(`/api/signals/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast('Sinyal dihapus');
    state.currentView === 'profile' ? loadProfile() : loadSignals();
  } catch (err) { showToast(err.message); }
}

async function toggleLike(id) {
  await api(`/api/signals/${encodeURIComponent(id)}/like`, { method: 'POST' });
  state.currentView === 'profile' ? loadProfile() : loadSignals();
}

async function toggleSave(id) {
  const res = await api(`/api/signals/${encodeURIComponent(id)}/save`, { method: 'POST' });
  showToast(res.saved ? 'Sinyal disimpan' : 'Dihapus dari tersimpan');
  state.currentView === 'profile' ? loadProfile() : loadSignals();
}

async function toggleFollow(handle) {
  const res = await api(`/api/users/${encodeURIComponent(handle)}/follow`, { method: 'POST' });
  showToast(res.following ? `Mengikuti ${handle}` : `Berhenti mengikuti ${handle}`);
  loadSignals();
}

async function addComment(e, signalId, parentId) {
  e.preventDefault();
  const input = e.target.querySelector('input');
  const text = input.value.trim();
  if (!text) return;
  await api(`/api/signals/${encodeURIComponent(signalId)}/comments`, {
    method: 'POST',
    body: JSON.stringify({ text, parent_id: parentId })
  });
  await loadSignals();
  document.getElementById(`comments-${signalId}`)?.classList.remove('hidden');
}

async function subscribeVip(handle, price) {
  if (!confirm(`Berlangganan VIP ${handle} seharga $${price.toFixed(2)} / bulan?`)) return;
  try {
    const res = await api('/api/wallet/vip', { method: 'POST', body: JSON.stringify({ creator: handle }) });
    state.user = res.user;
    syncUserUI();
    showToast(res.message);
  } catch (err) { showToast(err.message); }
}

// ---------------- JOURNAL ----------------
function switchJournalTab(tab) {
  document.querySelectorAll('.j-tab').forEach(btn => {
    const active = btn.dataset.jTab === tab;
    btn.className = `j-tab px-3 py-2.5 rounded-xl text-xs font-semibold text-center transition ${active ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`;
  });
  document.getElementById('j-summary-cards').classList.toggle('hidden', tab !== 'overview');
  document.getElementById('j-panel-targets').classList.toggle('hidden', tab !== 'overview');
  document.getElementById('j-panel-positions').classList.toggle('hidden', !(tab === 'overview' || tab === 'positions'));
  document.getElementById('j-panel-manual').classList.toggle('hidden', tab !== 'manual');
  document.getElementById('j-panel-connect').classList.toggle('hidden', tab !== 'connect');
}

async function loadJournal() {
  const data = await api('/api/journal');
  state.journal = data;
  const m = data.mt5;
  const floating = data.positions.reduce((s, p) => s + Number(p.floating_pnl), 0);
  document.getElementById('j-summary-cards').innerHTML = `
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-3.5"><p class="text-[11px] text-slate-400">Balance</p><p class="text-lg font-bold mt-1">$${m.balance.toFixed(2)}</p><p class="text-[10px] text-emerald-400 mt-1">Initial: $${m.initial_balance.toFixed(2)}</p></div>
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-3.5"><p class="text-[11px] text-slate-400">Equity</p><p class="text-lg font-bold mt-1">$${m.equity.toFixed(2)}</p><p class="text-[10px] text-emerald-400 mt-1">Floating ${floating >= 0 ? '+' : ''}$${floating.toFixed(2)}</p></div>
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-3.5"><p class="text-[11px] text-slate-400">Static Drawdown</p><p class="text-lg font-bold text-amber-400 mt-1">${m.static_drawdown.toFixed(2)}%</p><p class="text-[10px] text-slate-400 mt-1">Limit Max: ${m.max_drawdown_limit.toFixed(2)}%</p></div>
    <div class="bg-slate-900 border border-slate-800 rounded-2xl p-3.5"><p class="text-[11px] text-slate-400">Winrate</p><p class="text-lg font-bold text-indigo-400 mt-1">${m.winrate.toFixed(1)}%</p><p class="text-[10px] text-slate-400 mt-1">${m.trades_count} Trades</p></div>
  `;
  const pct = (v, t) => Math.min(100, Math.round((v / (t || 1)) * 100));
  document.getElementById('j-panel-targets').innerHTML = `
    <h3 class="text-sm font-bold">Target Profit &amp; Static Drawdown</h3>
    ${[['Target Harian', m.daily_profit, m.daily_target, 'bg-emerald-500'], ['Target Mingguan', m.weekly_profit, m.weekly_target, 'bg-indigo-500'], ['Target Bulanan', m.monthly_profit, m.monthly_target, 'bg-emerald-500']].map(([lbl, cur, tgt, col]) => `
      <div>
        <div class="flex justify-between text-xs mb-1"><span>${lbl} ($${tgt})</span><span class="font-semibold text-emerald-400">$${cur.toFixed(2)} (${pct(cur, tgt)}%)</span></div>
        <div class="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden"><div class="h-full ${col} rounded-full" style="width:${pct(cur, tgt)}%"></div></div>
      </div>
    `).join('')}
  `;
  document.getElementById('j-panel-positions').innerHTML = `
    <div class="flex items-center justify-between"><h3 class="text-sm font-bold">Posisi Aktif (${data.positions.length})</h3><span class="text-[11px] text-emerald-400 font-semibold">Floating ${floating >= 0 ? '+' : ''}$${floating.toFixed(2)}</span></div>
    ${data.positions.length ? data.positions.map(p => `
      <div class="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800">
        <div><div class="flex items-center gap-2"><span class="px-2 py-0.5 rounded-md ${p.side === 'BUY' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'} text-[10px] font-bold">${p.side}</span><span class="text-xs font-bold">${esc(p.symbol)}</span><span class="text-[11px] text-slate-400">${p.lot} lot</span></div><p class="text-[10px] text-slate-400 mt-1">Entry ${esc(p.entry_price)} • SL ${esc(p.sl_price)} • TP ${esc(p.tp_price)}</p></div>
        <span class="text-xs font-bold ${p.floating_pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${p.floating_pnl >= 0 ? '+' : ''}$${Number(p.floating_pnl).toFixed(2)}</span>
      </div>
    `).join('') : `<p class="text-xs text-slate-500">Belum ada posisi aktif.</p>`}
  `;
  document.getElementById('mt5-current-status').textContent = `Status saat ini: ${m.broker_server} (Login ID: ${m.login_id})`;
  document.getElementById('mj-count').textContent = `${data.manual_journals.length} Catatan`;
  document.getElementById('manual-journal-list').innerHTML = data.manual_journals.length
    ? data.manual_journals.map(j => `
      <div class="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex items-start justify-between gap-2 text-xs">
        <div>
          <div class="flex items-center gap-2 flex-wrap"><span class="font-bold">${esc(j.symbol)}</span><span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${j.side === 'BUY' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'}">${j.side}</span><span class="text-slate-400">${esc(j.trade_date)} • ${esc(j.lot)} lot</span></div>
          ${j.tag ? `<p class="text-[10px] text-indigo-300 mt-1">${esc(j.tag)}</p>` : ''}
          ${j.note ? `<p class="text-[11px] text-slate-300 mt-0.5">${esc(j.note)}</p>` : ''}
        </div>
        <div class="text-right shrink-0 space-y-1">
          <p class="font-bold ${j.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${j.pnl >= 0 ? '+' : ''}$${Number(j.pnl).toFixed(2)}</p>
          <button onclick="deleteManualJournal(${j.id})" class="text-[10px] text-slate-500 hover:text-rose-400">Hapus</button>
        </div>
      </div>
    `).join('')
    : `<p class="text-xs text-slate-500">Belum ada catatan jurnal manual.</p>`;
  if (!document.getElementById('mj-date').value) document.getElementById('mj-date').value = '2026-12-23';
}

async function addManualJournal(e) {
  e.preventDefault();
  try {
    await api('/api/journal/manual', {
      method: 'POST',
      body: JSON.stringify({
        trade_date: document.getElementById('mj-date').value,
        symbol: document.getElementById('mj-symbol').value,
        side: document.getElementById('mj-side').value,
        lot: document.getElementById('mj-lot').value,
        pnl: Number(document.getElementById('mj-pnl').value),
        tag: document.getElementById('mj-tag').value,
        note: document.getElementById('mj-note').value
      })
    });
    e.target.reset();
    document.getElementById('mj-date').value = '2026-12-23';
    showToast('Catatan jurnal manual tersimpan!');
    loadJournal();
  } catch (err) { showToast(err.message); }
}

async function deleteManualJournal(id) {
  await api(`/api/journal/manual/${id}`, { method: 'DELETE' });
  showToast('Catatan dihapus');
  loadJournal();
}

async function saveMt5Connection(e) {
  e.preventDefault();
  try {
    const res = await api('/api/journal/mt5', {
      method: 'POST',
      body: JSON.stringify({
        broker_server: document.getElementById('mt5-server').value,
        login_id: document.getElementById('mt5-login').value,
        investor_password: document.getElementById('mt5-password').value
      })
    });
    e.target.reset();
    showToast(res.message);
    loadJournal();
  } catch (err) { showToast(err.message); }
}

// ---------------- PNL GRID ----------------
function changePnlMonth(delta) {
  state.pnlMonth += delta;
  if (state.pnlMonth < 0) { state.pnlMonth = 11; state.pnlYear--; }
  if (state.pnlMonth > 11) { state.pnlMonth = 0; state.pnlYear++; }
  loadPnl();
}

async function loadPnl() {
  const mKey = `${state.pnlYear}-${String(state.pnlMonth + 1).padStart(2, '0')}`;
  const data = await api(`/api/pnl?month=${mKey}`);
  state.pnlData = data;
  document.getElementById('pnl-month-label').textContent = `${monthNamesId[state.pnlMonth]} ${state.pnlYear}`;
  document.getElementById('pnl-month-heading').textContent = `Total PnL ${monthNamesId[state.pnlMonth]} ${state.pnlYear}`;

  const vals = Object.values(data.days);
  const total = vals.reduce((a, b) => a + b, 0);
  const wins = vals.filter(v => v > 0).length;
  const losses = vals.filter(v => v < 0).length;
  const best = vals.length ? Math.max(...vals) : 0;
  document.getElementById('pnl-month-total').textContent = `${total >= 0 ? '+' : ''}$${total.toFixed(2)}`;
  document.getElementById('pnl-month-total').className = `text-2xl font-bold ${total >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
  document.getElementById('pnl-month-winrate').textContent = `Winrate ${vals.length ? Math.round((wins / vals.length) * 100) : 0}%`;
  document.getElementById('pnl-stat-win').textContent = `${wins} Hari`;
  document.getElementById('pnl-stat-loss').textContent = `${losses} Hari`;
  document.getElementById('pnl-stat-best').textContent = `+$${Math.max(0, best).toFixed(2)}`;

  const firstDay = new Date(state.pnlYear, state.pnlMonth, 1).getDay();
  const offset = (firstDay + 6) % 7;
  const daysInMonth = new Date(state.pnlYear, state.pnlMonth + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(`<div></div>`);
  for (let d = 1; d <= daysInMonth; d++) {
    const val = data.days[d];
    const has = val !== undefined;
    const active = state.selectedPnlDay === d;
    const cls = !has
      ? 'bg-slate-950/40 border-slate-800/60 text-slate-500'
      : val >= 0
        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
        : 'bg-rose-500/15 border-rose-500/30 text-rose-400';
    cells.push(`
      <button onclick="selectPnlDay(${d})" class="p-1.5 sm:p-2 rounded-xl border text-center min-h-[52px] sm:min-h-[60px] flex flex-col justify-between transition ${cls} ${active ? 'ring-2 ring-indigo-500' : ''}">
        <span class="text-[10px] font-semibold">${d}</span>
        <span class="text-[9px] sm:text-[10px] font-bold truncate">${has ? (val >= 0 ? '+' : '') + val.toFixed(0) : '–'}</span>
      </button>
    `);
  }
  document.getElementById('pnl-calendar-grid').innerHTML = cells.join('');
  renderPnlDetail(state.selectedPnlDay);
}

function selectPnlDay(d) {
  state.selectedPnlDay = d;
  loadPnl();
}

function renderPnlDetail(day) {
  const trades = state.pnlData.day_trades[day] || [];
  const total = trades.reduce((s, t) => s + Number(t.pnl), 0);
  document.getElementById('pnl-day-detail').innerHTML = `
    <div class="p-4 border-b border-slate-800 flex items-center justify-between">
      <div><h4 class="text-sm font-bold">Detail Transaksi — ${day} ${monthNamesId[state.pnlMonth]} ${state.pnlYear}</h4><p class="text-[11px] text-slate-400">${trades.length} transaksi</p></div>
      <span class="px-3 py-1 rounded-full ${total >= 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'} text-xs font-bold">${total >= 0 ? '+' : ''}$${total.toFixed(2)}</span>
    </div>
    <div class="p-4 space-y-2.5 text-xs">
      ${trades.length ? trades.map(t => `
        <div class="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-start justify-between gap-3">
          <div><p class="font-bold">${esc(t.symbol)} <span class="${t.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}">${t.side}</span> • ${esc(t.lot)} lot</p><p class="text-[11px] text-slate-400 mt-0.5">${esc(t.entry_price)} → ${esc(t.exit_price)}</p><p class="text-[11px] text-slate-300 mt-1">${esc(t.reason)}</p></div>
          <span class="font-bold ${t.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'} shrink-0">${t.pnl >= 0 ? '+' : ''}$${Number(t.pnl).toFixed(2)}</span>
        </div>
      `).join('') : `<p class="text-slate-500">Tidak ada transaksi pada tanggal ini.</p>`}
    </div>
  `;
}

// ---------------- INBOX ----------------
function switchInboxTab(tab) {
  state.inboxTab = tab;
  document.querySelectorAll('.inbox-tab').forEach(btn => {
    const active = btn.dataset.inboxTab === tab;
    btn.className = `inbox-tab px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition ${active ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-300 border border-slate-800'}`;
  });
  renderInboxList();
}

async function loadInbox() {
  const data = await api('/api/inbox');
  state.inboxItems = data.items;
  renderNavs();
  renderInboxList();
}

function renderInboxList() {
  const filtered = state.inboxItems.filter(i => state.inboxTab === 'all' || i.type === state.inboxTab);
  const el = document.getElementById('inbox-list');
  el.innerHTML = filtered.length ? filtered.map(i => `
    <button onclick="openInboxItem('${i.id}')" class="w-full p-3.5 flex items-center gap-3 hover:bg-slate-800/50 text-left transition">
      <div class="w-10 h-10 rounded-full ${esc(i.color_class)} flex items-center justify-center font-bold text-xs shrink-0">${esc(i.initials)}</div>
      <div class="flex-1 min-w-0">
        <div class="flex items-center justify-between"><span class="text-xs font-semibold truncate">${esc(i.sender_handle)}</span><span class="text-[10px] text-slate-500">${esc(i.updated_at.slice(11,16))}</span></div>
        <p class="text-[11px] text-slate-400 truncate mt-0.5">${esc(i.preview)}</p>
      </div>
      ${i.is_unread ? '<span class="w-2 h-2 rounded-full bg-indigo-500 shrink-0"></span>' : ''}
    </button>
  `).join('') : `<p class="p-6 text-center text-xs text-slate-500">Inbox kosong.</p>`;
}

async function openInboxItem(id) {
  const item = state.inboxItems.find(i => i.id === id);
  if (!item) return;
  await api(`/api/inbox/${encodeURIComponent(id)}/read`, { method: 'POST' });
  item.is_unread = false;
  renderNavs();
  if (item.type === 'notif') {
    showToast(item.preview);
    renderInboxList();
    return;
  }
  state.activeThreadId = id;
  document.getElementById('inbox-list').classList.add('hidden');
  document.getElementById('inbox-chat-box').classList.remove('hidden');
  document.getElementById('chat-username').textContent = item.sender_handle;
  document.getElementById('chat-avatar').textContent = item.initials;
  document.getElementById('chat-messages').innerHTML = (item.messages || []).map(m => `
    <div class="flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}">
      <div class="max-w-[78%] px-3.5 py-2 rounded-2xl text-xs ${m.from === 'me' ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-100'}">${esc(m.text)}</div>
    </div>
  `).join('');
}

function closeInboxChat() {
  state.activeThreadId = null;
  document.getElementById('inbox-chat-box').classList.add('hidden');
  document.getElementById('inbox-list').classList.remove('hidden');
  loadInbox();
}

async function sendInboxReply(e) {
  e.preventDefault();
  const text = document.getElementById('chat-input').value.trim();
  if (!text || !state.activeThreadId) return;
  await api(`/api/inbox/${encodeURIComponent(state.activeThreadId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text })
  });
  document.getElementById('chat-input').value = '';
  await loadInbox();
  openInboxItem(state.activeThreadId);
}

async function markAllInboxRead() {
  await api('/api/inbox/read-all', { method: 'POST' });
  showToast('Semua pesan ditandai sudah dibaca');
  loadInbox();
}

// ---------------- PROFILE & WALLET ----------------
async function loadProfile() {
  const data = await api('/api/profile');
  state.profile = data;
  state.user = data.user;
  syncUserUI();
  const u = data.user;
  document.getElementById('profile-header-card').innerHTML = `
    <div class="h-24 bg-gradient-to-r from-indigo-600 via-violet-600 to-emerald-500"></div>
    <div class="px-5 pb-5 -mt-10 space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div class="flex items-end gap-3">
          <div class="w-20 h-20 rounded-full ${esc(u.avatar_color)} border-4 border-slate-900 flex items-center justify-center text-2xl font-bold text-white">${esc(u.initials)}</div>
          <div class="pb-1">
            <h3 class="text-lg font-bold">${esc(u.handle)}</h3>
            <p class="text-xs text-slate-400">${esc(u.display_name)} • ${u.role.toUpperCase()}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <button onclick="openModal('wd-modal')" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold">↗ Withdraw</button>
          <button onclick="openModal('donation-modal')" class="px-3.5 py-2 rounded-xl bg-rose-500/15 text-rose-300 border border-rose-500/30 text-xs font-semibold">❤️ Donasi</button>
        </div>
      </div>
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800"><p class="text-sm font-bold">${data.stats.followers}</p><p class="text-[10px] text-slate-400">Pengikut</p></div>
        <div class="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800"><p class="text-sm font-bold">${data.stats.following}</p><p class="text-[10px] text-slate-400">Mengikuti</p></div>
        <div class="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800"><p class="text-sm font-bold text-emerald-400">${data.stats.winrate.toFixed(1)}%</p><p class="text-[10px] text-slate-400">Winrate</p></div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div class="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25">
          <p class="text-[10px] text-amber-200/80 uppercase font-semibold">Saldo Dompet</p>
          <p class="text-xl font-bold mt-1">$${u.wallet_balance.toFixed(2)}</p>
        </div>
        <form onsubmit="saveVipPrice(event)" class="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center gap-2">
          <div class="flex-1"><label class="block text-[10px] text-amber-300 mb-1">Harga VIP Creator ($/bln)</label><input id="profile-vip-price" type="number" step="0.01" min="1" value="${u.vip_price.toFixed(2)}" class="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700" required /></div>
          <button type="submit" class="mt-4 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold">Simpan</button>
        </form>
      </div>
    </div>
  `;
  const sigData = await api(`/api/signals?tab=${state.profileTab === 'saved' ? 'saved' : 'mine'}`);
  renderSignals('profile-signals-box', sigData.signals);
}

function switchProfileTab(tab) {
  state.profileTab = tab;
  document.querySelectorAll('.profile-tab').forEach(btn => {
    const active = btn.dataset.profileTab === tab;
    btn.className = `profile-tab px-5 py-2.5 text-xs font-semibold border-b-2 transition ${active ? 'text-white border-indigo-500' : 'text-slate-400 border-transparent'}`;
  });
  loadProfile();
}

async function saveVipPrice(e) {
  e.preventDefault();
  const res = await api('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify({ vip_price: Number(document.getElementById('profile-vip-price').value) })
  });
  state.user = res.user;
  showToast('Harga VIP diperbarui!');
}

function updateWdPreview() {
  const amt = Number(document.getElementById('wd-amount').value || 0);
  const fee = amt * 0.2;
  document.getElementById('wd-preview').textContent = `Fee 20%: $${fee.toFixed(2)} • Net diterima: $${(amt - fee).toFixed(2)}`;
}

async function submitWithdrawRequest(e) {
  e.preventDefault();
  try {
    const res = await api('/api/wallet/withdraw', {
      method: 'POST',
      body: JSON.stringify({
        channel: document.getElementById('wd-channel').value,
        amount: Number(document.getElementById('wd-amount').value),
        destination: document.getElementById('wd-dest').value
      })
    });
    state.user = res.user;
    closeModal('wd-modal');
    e.target.reset();
    showToast(res.message);
    loadProfile();
  } catch (err) { showToast(err.message); }
}

async function submitDonation(e) {
  e.preventDefault();
  try {
    const res = await api('/api/wallet/donate', {
      method: 'POST',
      body: JSON.stringify({
        creator: document.getElementById('don-creator').value,
        amount: Number(document.getElementById('don-amount').value),
        note: document.getElementById('don-note').value
      })
    });
    state.user = res.user;
    closeModal('donation-modal');
    e.target.reset();
    showToast(res.message);
    loadProfile();
  } catch (err) { showToast(err.message); }
}

// ---------------- OWNER PANEL ----------------
function switchOwnerPanelTab(panelId, btnEl) {
  document.querySelectorAll('.owner-tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== panelId));
  document.querySelectorAll('.owner-bnav-btn').forEach(b => {
    b.className = 'owner-bnav-btn flex-1 min-w-[60px] flex flex-col items-center gap-1 py-1.5 px-2 rounded-xl text-slate-400 border border-transparent text-[10px]';
  });
  if (btnEl) {
    btnEl.className = 'owner-bnav-btn flex-1 min-w-[60px] flex flex-col items-center gap-1 py-1.5 px-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 font-semibold text-[10px]';
  }
}

async function loadOwnerOverview() {
  const data = await api('/api/owner/overview');
  state.ownerOverview = data;
  document.getElementById('owner-stats-bar').innerHTML = `
    <span class="px-3 py-1.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 text-xs font-semibold whitespace-nowrap">👑 Owner Verified</span>
    <span class="px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs whitespace-nowrap">Total Akun: ${data.stats.total_members}</span>
    <span class="px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs text-emerald-400 whitespace-nowrap">Creator Aktif: ${data.stats.active_creators}</span>
    <span class="px-3 py-1.5 rounded-full bg-slate-900 border border-slate-800 text-xs text-rose-400 whitespace-nowrap">Banned: ${data.stats.banned_count}</span>
  `;
  document.getElementById('owner-banned-count').textContent = `${data.stats.banned_count} Banned`;
  document.getElementById('owner-members-list').innerHTML = data.users.map(u => `
    <div class="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="font-semibold truncate">${esc(u.handle)} <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">${esc(u.role)}</span> ${u.is_banned ? '<span class="text-[10px] text-rose-400 font-bold">BANNED</span>' : ''}</p>
        <p class="text-[10px] text-slate-400">${esc(u.display_name)} • Saldo $${Number(u.wallet_balance).toFixed(2)}</p>
      </div>
      ${u.role !== 'owner' ? `<button onclick="toggleBan('${esc(u.username)}')" class="px-2.5 py-1.5 rounded-lg ${u.is_banned ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-300'} text-[11px] font-semibold shrink-0">${u.is_banned ? 'Unban' : 'Ban'}</button>` : '<span class="text-[10px] text-amber-400">Protected</span>'}
    </div>
  `).join('');

  const pendingWd = data.withdraws.filter(w => w.status === 'pending').length;
  document.getElementById('owner-wd-count').textContent = `${pendingWd} Pending`;
  document.getElementById('owner-wd-list').innerHTML = data.withdraws.length ? data.withdraws.map(w => `
    <div class="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <p class="font-semibold">${esc(w.user_handle)} • ${esc(w.channel_label)} <span class="uppercase text-[10px] ${w.status === 'approved' ? 'text-emerald-400' : w.status === 'rejected' ? 'text-rose-400' : 'text-amber-300'}">[${w.status}]</span></p>
        <p class="text-[11px] text-slate-400">Gross $${Number(w.amount).toFixed(2)} • Fee $${Number(w.fee).toFixed(2)} • Net $${Number(w.net_amount).toFixed(2)}</p>
        <p class="text-[11px] text-slate-300 font-mono">${esc(w.destination)}</p>
      </div>
      ${w.status === 'pending' ? `
        <div class="flex gap-2 shrink-0">
          <button onclick="processWd(${w.id}, 'approve')" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">ACC</button>
          <button onclick="processWd(${w.id}, 'reject')" class="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 font-semibold">Tolak</button>
        </div>` : ''}
    </div>
  `).join('') : `<p class="text-slate-500">Belum ada pengajuan WD.</p>`;

  document.getElementById('owner-broadcast-history').innerHTML = data.broadcasts.map(b => `
    <div class="p-3 rounded-xl bg-slate-950/60 border border-slate-800 flex items-start justify-between gap-2 text-xs">
      <div><p class="font-semibold">${esc(b.title)} <span class="text-[10px] text-indigo-300">(${esc(b.target)})</span></p><p class="text-slate-400 mt-0.5">${esc(b.message)}</p></div>
      <button onclick="deleteBroadcast(${b.id})" class="text-[10px] text-rose-400">Hapus</button>
    </div>
  `).join('');

  document.getElementById('owner-log-count').textContent = `${data.logs.length} Transaksi`;
  document.getElementById('owner-fund-log-tbody').innerHTML = data.logs.map(l => `
    <tr class="hover:bg-slate-800/40">
      <td class="py-2.5 px-4 text-slate-400 font-mono text-[11px] whitespace-nowrap">${esc(l.created_at.slice(5,16))}</td>
      <td class="py-2.5 px-3"><span class="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 text-[10px] font-semibold">${esc(l.type)}</span></td>
      <td class="py-2.5 px-3">${esc(l.from_handle)}</td>
      <td class="py-2.5 px-3">${esc(l.to_handle)}</td>
      <td class="py-2.5 px-3 text-right font-bold text-emerald-400">$${Number(l.amount).toFixed(2)}</td>
      <td class="py-2.5 px-4 text-slate-400">${esc(l.note)}</td>
    </tr>
  `).join('');
}

async function ownerCreateUser(e) {
  e.preventDefault();
  try {
    const res = await api('/api/owner/users', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('new-user-username').value,
        password: document.getElementById('new-user-password').value,
        role: document.getElementById('new-user-role').value,
        wallet_balance: Number(document.getElementById('new-user-balance').value || 0),
        display_name: document.getElementById('new-user-display').value
      })
    });
    e.target.reset();
    showToast(res.message);
    loadOwnerOverview();
  } catch (err) { showToast(err.message); }
}

async function toggleBan(username) {
  try {
    const res = await api('/api/owner/users/ban', { method: 'POST', body: JSON.stringify({ username }) });
    showToast(res.is_banned ? `${res.handle} di-ban` : `${res.handle} dibuka kembali`);
    loadOwnerOverview();
  } catch (err) { showToast(err.message); }
}

async function ownerBanByUsername(e) {
  e.preventDefault();
  await toggleBan(document.getElementById('owner-ban-user').value);
  e.target.reset();
}

async function ownerManualTopUp(e) {
  e.preventDefault();
  try {
    await api('/api/owner/transfer', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('owner-topup-user').value,
        type: document.getElementById('owner-topup-type').value,
        amount: Number(document.getElementById('owner-topup-amount').value),
        note: document.getElementById('owner-topup-note').value
      })
    });
    e.target.reset();
    showToast('Transfer saldo berhasil!');
    const me = await api('/api/auth/me');
    state.user = me.user;
    syncUserUI();
    loadOwnerOverview();
  } catch (err) { showToast(err.message); }
}

async function processWd(id, action) {
  try {
    await api(`/api/owner/withdraws/${id}/${action}`, { method: 'POST' });
    showToast(action === 'approve' ? 'WD disetujui!' : 'WD ditolak & saldo dikembalikan');
    loadOwnerOverview();
  } catch (err) { showToast(err.message); }
}

async function sendOwnerBroadcast(e) {
  e.preventDefault();
  try {
    await api('/api/owner/broadcasts', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('owner-broadcast-title').value,
        target: document.getElementById('owner-broadcast-target').value,
        message: document.getElementById('owner-broadcast-message').value
      })
    });
    e.target.reset();
    showToast('Broadcast terkirim ke inbox member!');
    loadOwnerOverview();
  } catch (err) { showToast(err.message); }
}

async function deleteBroadcast(id) {
  await api(`/api/owner/broadcasts/${id}`, { method: 'DELETE' });
  loadOwnerOverview();
}

// ---------------- THEME & BOOT ----------------
function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.getElementById('theme-icon').textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('tp_theme', theme);
}
function toggleTheme() {
  applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
}

(async function init() {
  applyTheme(localStorage.getItem('tp_theme') || 'dark');
  try {
    const data = await api('/api/auth/me');
    showApp(data.user);
  } catch {
    showLogin();
  }
})();
