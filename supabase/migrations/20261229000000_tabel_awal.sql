-- =====================================================================
-- TABEL AWAL PEMANTAUAN MEDIA (Supabase PostgreSQL)
-- Asas TAMBAH-SAJA: skrip ini hanya menambah. Tidak ada DROP TABLE,
-- tidak ada DROP COLUMN. Aman dijalankan ulang (idempoten): memakai
-- "IF NOT EXISTS" dan "DROP POLICY IF EXISTS" lalu membuat ulang aturan.
-- Netral-tokoh: tidak ada nama tokoh, kueri, atau kanal di dalam file ini.
--
-- Istilah singkat:
--   RLS (Row Level Security) = gembok per baris: tiap baris punya aturan siapa boleh lihat/ubah.
--   anon         = pengunjung belum login.
--   authenticated= pengguna sudah login.
--   service_role = peran pekerja sistem (robot); kunci rahasianya TIDAK untuk browser.
--   JWT          = "tiket" digital berisi identitas dan peran setelah login.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 0. Fungsi bantu: membaca peran dari "tiket" login (app_metadata.role).
--    Peran: admin | final_checker (Pemeriksa Akhir) | reviewer (anggota tim).
--    app_metadata hanya bisa diubah admin/SQL, TIDAK bisa diubah pengguna sendiri.
-- ---------------------------------------------------------------------
create or replace function public.app_role()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')
$$;

create or replace function public.is_admin()
returns boolean language sql stable as $$ select public.app_role() = 'admin' $$;

create or replace function public.can_review()
returns boolean language sql stable as $$
  select public.app_role() in ('admin', 'reviewer', 'final_checker')
$$;

create or replace function public.can_final_check()
returns boolean language sql stable as $$
  select public.app_role() in ('admin', 'final_checker')
$$;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 1. Tokoh (banyak tokoh sejak awal; yang aktif diatur lewat is_active)
-- ---------------------------------------------------------------------
create table if not exists public.figures (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique,
  display_name  text not null,
  is_active     boolean not null default false,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Konfigurasi rahasia internal: kueri, kamus penyaring, kanal (hanya admin/robot)
-- ---------------------------------------------------------------------
create table if not exists public.search_queries (
  id           uuid primary key default gen_random_uuid(),
  figure_id    uuid not null references public.figures(id),
  name         text not null,
  query_text   text not null,
  runs_per_day int  not null default 4 check (runs_per_day between 1 and 24),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (figure_id, name)
);

create table if not exists public.filter_terms (
  id          uuid primary key default gen_random_uuid(),
  figure_id   uuid references public.figures(id),   -- kosong = berlaku untuk semua tokoh
  term        text not null,
  term_type   text not null check (term_type in
              ('STRONG_ALIAS','WEAK_ALIAS','REJECT_WORD','RESCUE_WORD','API_NEGATIVE')),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists filter_terms_unik
  on public.filter_terms (coalesce(figure_id, '00000000-0000-0000-0000-000000000000'::uuid),
                          term_type, lower(term));

create table if not exists public.channels (
  id                  uuid primary key default gen_random_uuid(),
  youtube_channel_id  text not null unique,
  name                text not null,
  category            text,
  is_watched          boolean not null default true,
  created_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. Video yang lolos saringan (data publik YouTube; wajib disegarkan hari ke-25)
--    title_hash = sidik jari judul bersih + durasi, AKTIF sejak Tahap Pertama.
--    ocr_hash   = sidik jari teks gambar sampul, OPSIONAL (Tahap Ketiga), boleh kosong.
-- ---------------------------------------------------------------------
create table if not exists public.videos (
  id                   uuid primary key default gen_random_uuid(),
  youtube_video_id     text not null unique,
  youtube_channel_id   text,
  channel_id           uuid references public.channels(id),
  title                text not null,
  description          text,
  thumbnail_url        text,
  published_at         timestamptz,
  duration_seconds     int,
  view_count           bigint,
  like_count           bigint,
  title_hash           text,
  ocr_hash             text,
  source               text not null default 'SEARCH'
                       check (source in ('SEARCH','RSS','MANUAL')),
  filter_status        text not null default 'PASSED_RULES'
                       check (filter_status in
                       ('PASSED_STRONG_ALIAS','PASSED_RULES','PASSED_AI_GUARD','MANUAL_ADDED','REJECTED')),
  youtube_status       text not null default 'AVAILABLE'
                       check (youtube_status in ('AVAILABLE','DELETED','PRIVATE')),
  is_hidden            boolean not null default false,
  added_by             uuid,
  first_fetched_at     timestamptz not null default now(),
  metadata_refreshed_at timestamptz not null default now(),
  refresh_due_at       timestamptz not null default (now() + interval '25 days'),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists videos_title_hash_idx on public.videos (title_hash) where title_hash is not null;
create index if not exists videos_ocr_hash_idx   on public.videos (ocr_hash)   where ocr_hash is not null;
create index if not exists videos_refresh_due_idx on public.videos (refresh_due_at);
create index if not exists videos_published_idx   on public.videos (published_at desc);
drop trigger if exists videos_set_updated_at on public.videos;
create trigger videos_set_updated_at before update on public.videos
  for each row execute function public.set_updated_at();

-- Satu video bisa menyebut banyak tokoh.
create table if not exists public.video_figures (
  video_id    uuid not null references public.videos(id) on delete cascade,
  figure_id   uuid not null references public.figures(id),
  match_type  text not null default 'STRONG_ALIAS'
              check (match_type in ('STRONG_ALIAS','AI_GUARD','MANUAL')),
  created_at  timestamptz not null default now(),
  primary key (video_id, figure_id)
);

-- ---------------------------------------------------------------------
-- 4. HASIL MESIN (video_analyses): hanya ditulis robot, tidak pernah menimpa catatan manusia
-- ---------------------------------------------------------------------
create table if not exists public.video_analyses (
  id              uuid primary key default gen_random_uuid(),
  video_id        uuid not null references public.videos(id) on delete restrict,
  analyzer        text not null,                      -- nama komponen/model pembuat analisis
  indication      text not null check (indication in
                  ('INDIKASI_AWAL','PERLU_VERIFIKASI','AMAN','TIDAK_RELEVAN')),
  evidence_quote  text,
  confidence      numeric(4,3) check (confidence between 0 and 1),
  raw_result      jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists video_analyses_video_idx on public.video_analyses (video_id, created_at desc);

-- ---------------------------------------------------------------------
-- 5. CATATAN MANUSIA (human_reviews): terpisah total dari video_analyses
-- ---------------------------------------------------------------------
create table if not exists public.human_reviews (
  id              uuid primary key default gen_random_uuid(),
  video_id        uuid not null references public.videos(id) on delete restrict,
  reviewer_id     uuid not null default auth.uid(),

  -- Usulan awal anggota tim: empat label penilaian isi
  content_label   text not null check (content_label in
                  ('HOAKS','FRAMING_INSINUATIF','KONTEN_AMAN','TIDAK_RELEVAN')),
  safe_subtype    text check (safe_subtype in
                  ('BERITA_FAKTUAL','OPINI_KRITIK_SAH','KANAL_RESMI')),
  evidence_quote  text,                 -- kutipan bukti
  actual_fact     text,                 -- "Fakta Sebenarnya" (tabungan Bank Klarifikasi)

  -- Verifikasi akhir: HANYA diisi Pemeriksa Akhir, tidak menimpa usulan awal di atas
  verification_status text check (verification_status in
                  ('MENUNGGU_VERIFIKASI','DISETUJUI_VALID','DITOLAK_TIDAK_VALID')),
  verified_by     uuid,
  verified_at     timestamptz,
  verification_note text,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- Pembeda ringan wajib hanya untuk KONTEN_AMAN, dan dilarang untuk label lain
  constraint review_pembeda_ringan check (
    (content_label = 'KONTEN_AMAN' and safe_subtype is not null)
    or (content_label <> 'KONTEN_AMAN' and safe_subtype is null)),
  -- Kutipan bukti + Fakta Sebenarnya wajib untuk HOAKS / FRAMING_INSINUATIF
  constraint review_bukti_wajib check (
    content_label not in ('HOAKS','FRAMING_INSINUATIF')
    or (length(btrim(coalesce(evidence_quote,''))) > 0
        and length(btrim(coalesce(actual_fact,''))) > 0)),
  -- Verifikasi hanya berlaku untuk dua label berisiko; label lain langsung selesai
  constraint review_status_sesuai_label check (
    (content_label in ('HOAKS','FRAMING_INSINUATIF') and verification_status is not null)
    or (content_label not in ('HOAKS','FRAMING_INSINUATIF') and verification_status is null))
);
create index if not exists human_reviews_video_idx on public.human_reviews (video_id);
create index if not exists human_reviews_status_idx on public.human_reviews (verification_status);

-- Pengaman: isi status awal otomatis, dan pisahkan hak ubah.
create or replace function public.human_reviews_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.content_label in ('HOAKS','FRAMING_INSINUATIF') then
      new.verification_status := 'MENUNGGU_VERIFIKASI';
    else
      new.verification_status := null;
    end if;
    new.verified_by := null; new.verified_at := null; new.verification_note := null;
    return new;
  end if;

  -- UPDATE
  if auth.role() = 'service_role' or current_user in ('postgres','supabase_admin') then
    return new;
  end if;
  if (new.verification_status is distinct from old.verification_status
      or new.verified_by is distinct from old.verified_by
      or new.verified_at is distinct from old.verified_at
      or new.verification_note is distinct from old.verification_note) then
    if not public.can_final_check() then
      raise exception 'Hanya Pemeriksa Akhir yang boleh mengubah status verifikasi';
    end if;
    new.verified_by := auth.uid();
    new.verified_at := now();
  end if;
  if (new.content_label is distinct from old.content_label
      or new.safe_subtype is distinct from old.safe_subtype
      or new.evidence_quote is distinct from old.evidence_quote
      or new.actual_fact is distinct from old.actual_fact
      or new.video_id is distinct from old.video_id
      or new.reviewer_id is distinct from old.reviewer_id) then
    if old.reviewer_id is distinct from auth.uid() and not public.is_admin() then
      raise exception 'Usulan awal hanya boleh diubah penulisnya';
    end if;
    -- usulan diubah => kembali menunggu verifikasi (bila berisiko)
    if new.content_label in ('HOAKS','FRAMING_INSINUATIF') then
      new.verification_status := 'MENUNGGU_VERIFIKASI';
    else
      new.verification_status := null;
    end if;
    new.verified_by := null; new.verified_at := null; new.verification_note := null;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists human_reviews_guard_trg on public.human_reviews;
create trigger human_reviews_guard_trg before insert or update on public.human_reviews
  for each row execute function public.human_reviews_guard();

-- ---------------------------------------------------------------------
-- 6. Antrean kerja dan tugas gagal (bisa dicoba ulang tanpa memblokir dashboard)
-- ---------------------------------------------------------------------
create table if not exists public.processing_queue (
  id            uuid primary key default gen_random_uuid(),
  job_type      text not null,
  video_id      uuid references public.videos(id) on delete cascade,
  payload       jsonb not null default '{}'::jsonb,
  status        text not null default 'PENDING'
                check (status in ('PENDING','RUNNING','DONE','FAILED','DEAD')),
  attempts      int not null default 0,
  max_attempts  int not null default 5,
  run_after     timestamptz not null default now(),
  locked_at     timestamptz,
  last_error    text,            -- isi hanya jenis galat, JANGAN URL/kata kunci
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists processing_queue_ambil_idx
  on public.processing_queue (status, run_after);
drop trigger if exists processing_queue_set_updated_at on public.processing_queue;
create trigger processing_queue_set_updated_at before update on public.processing_queue
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 7. Rem kuota YouTube & riwayat tarikan (angka saja; untuk lampu "Tarikan Terakhir")
-- ---------------------------------------------------------------------
create table if not exists public.quota_usage (
  usage_date  date not null,
  bucket      text not null check (bucket in ('SEARCH_LIST','OTHER_UNITS')),
  used        int  not null default 0,
  primary key (usage_date, bucket)
);

create table if not exists public.collector_runs (
  id            uuid primary key default gen_random_uuid(),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'RUNNING'
                check (status in ('RUNNING','SUCCESS','PARTIAL','FAILED')),
  search_calls  int not null default 0,
  new_videos    int not null default 0,
  failed_jobs   int not null default 0
);
create index if not exists collector_runs_started_idx on public.collector_runs (started_at desc);

-- =====================================================================
-- KEAMANAN: ROW LEVEL SECURITY
-- =====================================================================

-- A. Nyalakan RLS di semua tabel
alter table public.figures          enable row level security;
alter table public.search_queries   enable row level security;
alter table public.filter_terms     enable row level security;
alter table public.channels         enable row level security;
alter table public.videos           enable row level security;
alter table public.video_figures    enable row level security;
alter table public.video_analyses   enable row level security;
alter table public.human_reviews    enable row level security;
alter table public.processing_queue enable row level security;
alter table public.quota_usage      enable row level security;
alter table public.collector_runs   enable row level security;

-- B. Tutup total akses pengunjung belum login (anon), termasuk tabel yang dibuat nanti
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables    from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;

-- C. Hak dasar untuk pengguna login (aturan baris di bawah tetap membatasi)
revoke all on all tables in schema public from authenticated;
grant select on public.figures, public.videos, public.video_figures,
                public.video_analyses, public.human_reviews, public.collector_runs
  to authenticated;
grant insert, update on public.human_reviews to authenticated;
grant insert, update, delete on public.search_queries, public.filter_terms, public.channels
  to authenticated;                                    -- dibatasi aturan: hanya admin
grant select, update on public.processing_queue to authenticated;  -- dibatasi: admin
grant select on public.search_queries, public.filter_terms, public.channels,
                public.quota_usage to authenticated;   -- dibatasi: admin
grant insert, update on public.videos, public.video_figures to authenticated; -- tombol tautan manual
grant execute on function public.app_role(), public.is_admin(), public.can_review(),
                          public.can_final_check() to authenticated;

-- D. service_role (pekerja sistem) melewati RLS, tetap diberi hak eksplisit
grant all on all tables in schema public to service_role;

-- E. Aturan per tabel (dibuat ulang agar idempoten)

-- Tokoh: pembaca login boleh lihat; hanya admin boleh ubah
drop policy if exists figures_baca on public.figures;
create policy figures_baca on public.figures for select to authenticated using (true);
drop policy if exists figures_admin_tulis on public.figures;
create policy figures_admin_tulis on public.figures for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant insert, update, delete on public.figures to authenticated;

-- Video: pembaca login melihat video lolos saringan sejak Tahap Pertama
-- (TIDAK dikunci syarat status ANALYZED), tidak tampil bila disembunyikan/ditolak/dihapus.
drop policy if exists videos_baca_login on public.videos;
create policy videos_baca_login on public.videos for select to authenticated
  using (filter_status <> 'REJECTED' and is_hidden = false
         and youtube_status = 'AVAILABLE');
drop policy if exists videos_admin_lihat_semua on public.videos;
create policy videos_admin_lihat_semua on public.videos for select to authenticated
  using (public.is_admin());
drop policy if exists videos_tambah_manual on public.videos;
create policy videos_tambah_manual on public.videos for insert to authenticated
  with check (public.can_review() and source = 'MANUAL'
              and filter_status = 'MANUAL_ADDED' and added_by = auth.uid());
drop policy if exists videos_admin_ubah on public.videos;
create policy videos_admin_ubah on public.videos for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists video_figures_baca on public.video_figures;
create policy video_figures_baca on public.video_figures for select to authenticated
  using (exists (select 1 from public.videos v where v.id = video_id));
drop policy if exists video_figures_tambah_manual on public.video_figures;
create policy video_figures_tambah_manual on public.video_figures for insert to authenticated
  with check (public.can_review() and match_type = 'MANUAL');
drop policy if exists video_figures_admin_ubah on public.video_figures;
create policy video_figures_admin_ubah on public.video_figures for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Hasil mesin: pembaca login hanya baca; tulis hanya service_role
drop policy if exists analyses_baca on public.video_analyses;
create policy analyses_baca on public.video_analyses for select to authenticated
  using (exists (select 1 from public.videos v where v.id = video_id));

-- Catatan manusia
drop policy if exists reviews_baca on public.human_reviews;
create policy reviews_baca on public.human_reviews for select to authenticated using (true);
drop policy if exists reviews_tambah on public.human_reviews;
create policy reviews_tambah on public.human_reviews for insert to authenticated
  with check (public.can_review() and reviewer_id = auth.uid());
drop policy if exists reviews_ubah on public.human_reviews;
create policy reviews_ubah on public.human_reviews for update to authenticated
  using (public.can_final_check() or reviewer_id = auth.uid())
  with check (public.can_final_check() or reviewer_id = auth.uid());

-- Kueri, kamus penyaring, kanal: hanya admin (dan service_role yang melewati RLS)
drop policy if exists queries_admin on public.search_queries;
create policy queries_admin on public.search_queries for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists terms_admin on public.filter_terms;
create policy terms_admin on public.filter_terms for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists channels_admin on public.channels;
create policy channels_admin on public.channels for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Antrean dan kuota: admin saja
drop policy if exists queue_admin on public.processing_queue;
create policy queue_admin on public.processing_queue for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists quota_admin on public.quota_usage;
create policy quota_admin on public.quota_usage for select to authenticated
  using (public.is_admin());

-- Riwayat tarikan: semua pembaca login (untuk lampu "Tarikan Terakhir")
drop policy if exists runs_baca on public.collector_runs;
create policy runs_baca on public.collector_runs for select to authenticated using (true);
