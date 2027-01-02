-- =====================================================================
-- MIGRASI TAMBAH-SAJA: SENTIMEN, SKOR RISIKO, KOMENTAR, & PENANDA LONJAKAN
-- Proyek : Pemantauan Intelijen Media YouTube (yt-monitor-prod)
-- Asas   : TAMBAH-SAJA (tidak menghapus tabel/kolom lama) & aman diulang.
-- Netral : Tanpa nama tokoh, kueri, kanal, atau kunci rahasia.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tambah jumlah komentar & penanda lonjakan aktivitas di tabel videos
--    (has_activity_spike & spike_detected_at menjadi kerangka untuk
--     Modul Kedua: pantauan lonjakan video lama hingga 1 tahun)
-- ---------------------------------------------------------------------
alter table public.videos
  add column if not exists comment_count bigint,
  add column if not exists has_activity_spike boolean not null default false,
  add column if not exists spike_detected_at timestamptz;

create index if not exists videos_spike_idx
  on public.videos (has_activity_spike, published_at desc)
  where has_activity_spike = true;

-- ---------------------------------------------------------------------
-- 2. Tambah sentimen (NEGATIF / NETRAL / POSITIF) & skor risiko (0-100)
--    di tabel hasil mesin video_analyses (terpisah total dari human_reviews)
-- ---------------------------------------------------------------------
alter table public.video_analyses
  add column if not exists sentiment text,
  add column if not exists risk_score smallint;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'video_analyses_sentiment_check'
      and conrelid = 'public.video_analyses'::regclass
  ) then
    alter table public.video_analyses
      add constraint video_analyses_sentiment_check
      check (sentiment is null or sentiment in ('NEGATIF', 'NETRAL', 'POSITIF'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'video_analyses_risk_score_check'
      and conrelid = 'public.video_analyses'::regclass
  ) then
    alter table public.video_analyses
      add constraint video_analyses_risk_score_check
      check (risk_score is null or (risk_score >= 0 and risk_score <= 100));
  end if;
end $$;

create index if not exists video_analyses_risk_idx
  on public.video_analyses (risk_score desc, created_at desc)
  where risk_score is not null;
