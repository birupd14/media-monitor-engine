-- =====================================================================
-- MIGRASI TAMBAH-SAJA: KUNCI VIDEO ANTI SALING TINDIH & PENANDA MENIT
-- Proyek : Pemantauan Intelijen Media YouTube (yt-monitor-prod)
-- Asas   : TAMBAH-SAJA (tidak menghapus tabel/kolom lama) & aman diulang.
-- Netral : Tanpa nama tokoh, kueri, kanal, atau kunci rahasia.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tambah 4 kolom kunci anti saling tindih di tabel public.videos
-- ---------------------------------------------------------------------
alter table public.videos
  add column if not exists locked_by uuid,
  add column if not exists locked_by_label text,
  add column if not exists locked_at timestamptz,
  add column if not exists lock_expires_at timestamptz;

create index if not exists videos_locked_by_idx
  on public.videos (locked_by)
  where locked_by is not null;

create index if not exists videos_lock_expires_idx
  on public.videos (lock_expires_at)
  where locked_by is not null;

-- ---------------------------------------------------------------------
-- 2. Tambah kolom marked_timestamps (JSONB, default []) di human_reviews
--    Isi berupa daftar (array) titik waktu yang ditandai Anggota Tim,
--    sehingga langsung terbaca Verifikator dari perangkat berbeda.
-- ---------------------------------------------------------------------
alter table public.human_reviews
  add column if not exists marked_timestamps jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'human_reviews_marked_timestamps_array'
      and conrelid = 'public.human_reviews'::regclass
  ) then
    alter table public.human_reviews
      add constraint human_reviews_marked_timestamps_array
      check (jsonb_typeof(marked_timestamps) = 'array');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Perbarui pemicu pengaman human_reviews_guard() agar penanda menit
--    (marked_timestamps) ikut terlindungi seperti usulan awal penulis
--    dan tidak tertimpa saat Verifikator menyimpan keputusan verifikasi.
-- ---------------------------------------------------------------------
create or replace function public.human_reviews_guard()
returns trigger
language plpgsql
as $$
begin
  if new.marked_timestamps is null then
    new.marked_timestamps := '[]'::jsonb;
  end if;

  if tg_op = 'INSERT' then
    if new.content_label in ('HOAKS','FRAMING_INSINUATIF') then
      new.verification_status := 'MENUNGGU_VERIFIKASI';
    else
      new.verification_status := null;
    end if;
    new.verified_by := null;
    new.verified_at := null;
    new.verification_note := null;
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
      or new.marked_timestamps is distinct from old.marked_timestamps
      or new.video_id is distinct from old.video_id
      or new.reviewer_id is distinct from old.reviewer_id) then
    if old.reviewer_id is distinct from auth.uid() and not public.is_admin() then
      raise exception 'Usulan awal dan penanda menit hanya boleh diubah penulisnya';
    end if;
    -- Jika usulan awal diubah, status verifikasi diulang untuk label berisiko
    if new.content_label in ('HOAKS','FRAMING_INSINUATIF') then
      new.verification_status := 'MENUNGGU_VERIFIKASI';
    else
      new.verification_status := null;
    end if;
    new.verified_by := null;
    new.verified_at := null;
    new.verification_note := null;
  end if;

  new.updated_at := now();
  return new;
end $$;

revoke all on function public.human_reviews_guard() from anon;

-- ---------------------------------------------------------------------
-- 4. Fungsi aman (RPC) untuk kunci video 5 menit di tabel public.videos
--    Memakai SECURITY DEFINER agar Anggota Tim hanya bisa menyentuh
--    4 kolom kunci tanpa membuka izin ubah judul/status video.
-- ---------------------------------------------------------------------

create or replace function public.claim_video_lock(
  p_video_id uuid,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_expires timestamptz;
  v_label text;
  v_row record;
begin
  if v_uid is null or not public.can_review() then
    raise exception 'Akses ditolak: hanya anggota tim yang login yang boleh mengunci video';
  end if;

  v_expires := v_now + interval '5 minutes';

  v_label := nullif(btrim(coalesce(p_label, '')), '');
  if v_label is null then
    v_label := coalesce(
      nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'full_name'), ''),
      nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
      nullif(split_part(coalesce(auth.jwt() ->> 'email', ''), '@', 1), ''),
      'Anggota Tim'
    );
  end if;
  v_label := left(v_label, 80);

  update public.videos as v
  set locked_by = v_uid,
      locked_by_label = v_label,
      locked_at = v_now,
      lock_expires_at = v_expires
  where v.id = p_video_id
    and (public.is_admin()
         or (v.filter_status <> 'REJECTED'
             and v.is_hidden = false
             and v.youtube_status = 'AVAILABLE'))
    and (v.locked_by is null
         or v.locked_by = v_uid
         or v.lock_expires_at is null
         or v.lock_expires_at <= v_now)
  returning v.locked_by, v.locked_by_label, v.locked_at, v.lock_expires_at
  into v_row;

  if found then
    update public.videos as v
    set locked_by = null,
        locked_by_label = null,
        locked_at = null,
        lock_expires_at = null
    where v.locked_by = v_uid
      and v.id <> p_video_id;

    return jsonb_build_object(
      'ok', true,
      'status', 'BERHASIL_DIKUNCI',
      'locked_by', v_row.locked_by,
      'locked_by_label', v_row.locked_by_label,
      'locked_at', v_row.locked_at,
      'lock_expires_at', v_row.lock_expires_at
    );
  end if;

  select v.locked_by, v.locked_by_label, v.locked_at, v.lock_expires_at
  into v_row
  from public.videos as v
  where v.id = p_video_id
    and (public.is_admin()
         or (v.filter_status <> 'REJECTED'
             and v.is_hidden = false
             and v.youtube_status = 'AVAILABLE'));

  if found then
    return jsonb_build_object(
      'ok', false,
      'status', 'DIKUNCI_ORANG_LAIN',
      'locked_by', v_row.locked_by,
      'locked_by_label', v_row.locked_by_label,
      'locked_at', v_row.locked_at,
      'lock_expires_at', v_row.lock_expires_at
    );
  end if;

  return jsonb_build_object(
    'ok', false,
    'status', 'VIDEO_TIDAK_DITEMUKAN'
  );
end $$;

create or replace function public.extend_video_lock(p_video_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_expires timestamptz;
  v_row record;
begin
  if v_uid is null or not public.can_review() then
    raise exception 'Akses ditolak: hanya anggota tim yang login yang boleh memperpanjang kunci';
  end if;

  v_expires := v_now + interval '5 minutes';

  update public.videos as v
  set lock_expires_at = v_expires
  where v.id = p_video_id
    and v.locked_by = v_uid
    and (v.lock_expires_at is null or v.lock_expires_at > v_now)
  returning v.locked_by, v.locked_by_label, v.locked_at, v.lock_expires_at
  into v_row;

  if found then
    return jsonb_build_object(
      'ok', true,
      'status', 'DIPERPANJANG',
      'locked_by', v_row.locked_by,
      'locked_by_label', v_row.locked_by_label,
      'locked_at', v_row.locked_at,
      'lock_expires_at', v_row.lock_expires_at
    );
  end if;

  return jsonb_build_object(
    'ok', false,
    'status', 'KUNCI_SUDAH_LEPAS'
  );
end $$;

create or replace function public.release_video_lock(p_video_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_pemegang uuid;
  v_kedaluwarsa timestamptz;
begin
  if v_uid is null or not public.can_review() then
    raise exception 'Akses ditolak: hanya anggota tim yang login yang boleh melepas kunci';
  end if;

  select v.locked_by, v.lock_expires_at
  into v_pemegang, v_kedaluwarsa
  from public.videos as v
  where v.id = p_video_id;

  if not found then
    return jsonb_build_object('ok', false, 'status', 'VIDEO_TIDAK_DITEMUKAN');
  end if;

  if v_pemegang is null then
    return jsonb_build_object('ok', true, 'status', 'SUDAH_BEBAS');
  end if;

  if v_pemegang = v_uid
     or public.can_final_check()
     or v_kedaluwarsa is null
     or v_kedaluwarsa <= v_now then
    update public.videos as v
    set locked_by = null,
        locked_by_label = null,
        locked_at = null,
        lock_expires_at = null
    where v.id = p_video_id;

    return jsonb_build_object('ok', true, 'status', 'DILEPAS');
  end if;

  return jsonb_build_object('ok', false, 'status', 'TIDAK_BERHAK');
end $$;

-- ---------------------------------------------------------------------
-- 5. Atur hak eksekusi fungsi: anon & publik dilarang, login diizinkan
-- ---------------------------------------------------------------------
revoke all on function public.claim_video_lock(uuid, text) from public, anon;
revoke all on function public.extend_video_lock(uuid) from public, anon;
revoke all on function public.release_video_lock(uuid) from public, anon;

grant execute on function public.claim_video_lock(uuid, text) to authenticated;
grant execute on function public.extend_video_lock(uuid) to authenticated;
grant execute on function public.release_video_lock(uuid) to authenticated;
