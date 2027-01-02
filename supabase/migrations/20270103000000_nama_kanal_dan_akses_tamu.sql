-- =====================================================================
-- MIGRASI TAMBAH-SAJA: NAMA KANAL + AKSES TAMU INTERNAL (TANPA EMAIL/SANDI)
-- Proyek : Pemantauan Intelijen Media YouTube (yt-monitor-prod)
-- Asas   : TAMBAH-SAJA (tidak menghapus tabel/kolom lama) & aman diulang.
-- Netral : Tanpa nama tokoh, kueri, kanal, atau kunci rahasia.
--
-- SEBELUM DIJALANKAN: di dasbor Supabase buka
--   Authentication > Sign In / Providers > nyalakan "Allow anonymous sign-ins".
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Nama kanal di tabel videos (pekerja mulai mengisinya; video lama
--    dilengkapi dari tabel channels bila namanya ada di sana)
-- ---------------------------------------------------------------------
alter table public.videos
  add column if not exists channel_title text;

update public.videos as v
set channel_title = c.name
from public.channels as c
where v.channel_title is null
  and (v.channel_id = c.id or v.youtube_channel_id = c.youtube_channel_id);

-- ---------------------------------------------------------------------
-- 2. Saklar akses tamu (hanya bisa diubah lewat SQL Editor oleh pemilik)
--    Tabel ini tertutup untuk semua pengunjung & pengguna aplikasi.
-- ---------------------------------------------------------------------
create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

insert into public.app_settings (key, value)
values ('akses_tamu', 'on')
on conflict (key) do nothing;

create or replace function public.akses_tamu_aktif()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select s.value from public.app_settings as s where s.key = 'akses_tamu'),
    'off'
  ) = 'on'
$$;

revoke all on function public.akses_tamu_aktif() from public, anon;
grant execute on function public.akses_tamu_aktif() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Peran untuk sesi tamu (anonymous sign-in Supabase).
--    Tamu = pengguna sungguhan (punya uid sendiri per peramban), jadi semua
--    aturan RLS, pemicu, dan fungsi kunci video yang ada tetap berlaku.
--    Tamu diberi peran Verifikator (final_checker), BUKAN admin:
--    tidak bisa membaca kueri, kamus penyaring, kanal pantauan, kuota.
--    Bila saklar 'akses_tamu' = off, tamu otomatis tidak punya peran.
--    Pengguna email/sandi lama tidak berubah sama sekali.
-- ---------------------------------------------------------------------
create or replace function public.app_role()
returns text
language sql
stable
as $$
  select case
    when coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'true'
      then case when public.akses_tamu_aktif() then 'final_checker' else '' end
    else coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')
  end
$$;

-- ---------------------------------------------------------------------
-- 4. Perketat 6 kebijakan baca (SELECT) agar mensyaratkan peran aktif
--    (can_review()). Akibatnya:
--    - Akun tim resmi (admin / final_checker / reviewer) tetap normal.
--    - Tamu hanya bisa membaca 6 tabel dashboard selama akses_tamu = 'on'.
--    - Saat saklar diubah ke 'off', sesi tamu lama langsung kehilangan
--      akses baca maupun tulis seketika.
--    - 5 tabel sensitif (channels, search_queries, filter_terms,
--      quota_usage, processing_queue) TETAP tertutup (khusus admin).
-- ---------------------------------------------------------------------
drop policy if exists figures_baca on public.figures;
create policy figures_baca on public.figures for select to authenticated
  using (public.can_review());

drop policy if exists videos_baca_login on public.videos;
create policy videos_baca_login on public.videos for select to authenticated
  using (public.can_review()
         and filter_status <> 'REJECTED'
         and is_hidden = false
         and youtube_status = 'AVAILABLE');

drop policy if exists video_figures_baca on public.video_figures;
create policy video_figures_baca on public.video_figures for select to authenticated
  using (public.can_review()
         and exists (select 1 from public.videos v where v.id = video_id));

drop policy if exists analyses_baca on public.video_analyses;
create policy analyses_baca on public.video_analyses for select to authenticated
  using (public.can_review()
         and exists (select 1 from public.videos v where v.id = video_id));

drop policy if exists reviews_baca on public.human_reviews;
create policy reviews_baca on public.human_reviews for select to authenticated
  using (public.can_review());

drop policy if exists runs_baca on public.collector_runs;
create policy runs_baca on public.collector_runs for select to authenticated
  using (public.can_review());

-- =====================================================================
-- CADANGAN DARURAT (jalankan manual bila perlu; JANGAN dijalankan sekarang)
--   1. Tutup akses tamu seketika (baca & tulis mati):
--      update public.app_settings set value = 'off', updated_at = now() where key = 'akses_tamu';
--   2. (Opsional) Matikan juga "Allow anonymous sign-ins" di Authentication > Sign In / Providers.
--   3. Buka lagi nanti:
--      update public.app_settings set value = 'on',  updated_at = now() where key = 'akses_tamu';
-- =====================================================================
