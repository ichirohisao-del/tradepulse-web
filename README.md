# TradePulse — Trading Journal & Social Signal (Web + Database)

Aplikasi web full-stack hasil konversi & peningkatan dari `teks.txt` dengan **database persisten SQLite**, **login hanya Username & Password**, dan **pembuatan akun khusus Owner** (tanpa registrasi publik).

## Fitur Utama
- **Autentikasi Ketat**: Login hanya dengan `username` & `password`. Endpoint registrasi publik (`/api/auth/register`, `/api/auth/signup`) diblokir (`403`). Password di-hash dengan `scrypt` + salt acak, sesi disimpan di database (`HttpOnly` cookie).
- **Pembuatan Akun Khusus Owner**: Di **Owner Panel → Akun**, Owner dapat membuat akun baru (`member`, `creator`, atau `owner`) lengkap dengan saldo awal.
- **Feed & Sinyal**: Post sinyal (pair, TF, BUY/SELL, Entry/SL/TP, caption), Like, Simpan (Bookmark), Follow/Unfollow, Komentar & Balasan berjenjang.
- **Journal MT5 & Manual**: Koneksi MT5 Investor (password dienkripsi AES-256-GCM), ringkasan balance/equity/drawdown/winrate, progress target harian/mingguan/bulanan, posisi aktif, serta CRUD Jurnal Manual.
- **PnL Grid**: Kalender bulanan interaktif & detail transaksi harian per tanggal.
- **Inbox**: Pesan langsung (DM) & notifikasi broadcast dari Owner.
- **Profil & Dompet**: Edit harga VIP Creator, langganan VIP, donasi ke creator, pengajuan Withdraw (fee 20%), ganti password.
- **Owner Panel**: Buat akun baru, ban/unban user (memutus sesi aktif secara instan), transfer saldo internal (credit/debit), ACC/tolak antrean Withdraw (refund otomatis jika ditolak), broadcast ke inbox member, dan log aliran dana.

## Akun Awal (Seed Database)
| Username | Password | Role | Saldo |
|---|---|---|---|
| `owner_tradepulse` | `Owner123!` | `owner` | `$500.00` |
| `arif_fx` | `Arif123!` | `owner` | `$150.00` |
| `dimas_gold` | `Member123!` | `creator` | `$80.00` |
| `sari_smc` | `Member123!` | `creator` | `$65.00` |
| `budi_scalp` | `Member123!` | `member` | `$50.00` |

> **Penting:** Segera ganti password akun default setelah deploy (via tombol **🔑 Ganti Password** di menu Profil) atau atur melalui environment variables: `OWNER_INITIAL_PASSWORD`, `ARIF_INITIAL_PASSWORD`, `DEMO_INITIAL_PASSWORD`, `APP_SECRET`.

## Skema Database
- `db/schema.sql` — Skema **SQLite** (aktif otomatis saat server dijalankan, zero-setup di `data/tradepulse.db`).
- `db/schema_postgres.sql` — Skema **PostgreSQL / Supabase** jika suatu saat ingin migrasi ke database cloud.

## Menjalankan Secara Lokal / VPS
Membutuhkan **Node.js v22.5+** (tanpa perlu `npm install` karena 100% zero-dependency):
```bash
npm start
# Berjalan di http://localhost:3000
```

## Deploy ke Cloud (Gratis / Cepat)
- **Render**: Hubungkan repo ini → Render otomatis membaca `render.yaml`.
- **Railway / Fly.io / VPS Docker**: Gunakan `Dockerfile` yang sudah tersedia.
