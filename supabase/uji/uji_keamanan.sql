-- Uji perilaku RLS. Berhenti dengan galat bila ada yang salah. Memakai data fiktif.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\o /dev/null

create schema if not exists uji;
-- Siapkan data sebagai pemilik (melewati RLS)
insert into auth.users (id, email, raw_app_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','admin@contoh.test','{"role":"admin"}'),
 ('00000000-0000-0000-0000-0000000000b1','tim@contoh.test','{"role":"reviewer"}'),
 ('00000000-0000-0000-0000-0000000000c1','akhir@contoh.test','{"role":"final_checker"}'),
 ('00000000-0000-0000-0000-0000000000d1','baca@contoh.test','{}');
insert into figures (id, slug, display_name, is_active) values
 ('10000000-0000-0000-0000-000000000001','tokoh-fiktif-alfa','Tokoh Fiktif Alfa', true);
insert into search_queries (figure_id,name,query_text) values ('10000000-0000-0000-0000-000000000001','kueri-uji','teks uji');
insert into filter_terms (figure_id,term,term_type) values (null,'kata-uji','REJECT_WORD');
insert into channels (youtube_channel_id,name) values ('KANAL_FIKTIF_1','Kanal Kota Contoh');
insert into videos (id,youtube_video_id,title,filter_status) values
 ('20000000-0000-0000-0000-000000000001','vid_lolos','Video lolos tanpa analisis','PASSED_RULES'),
 ('20000000-0000-0000-0000-000000000002','vid_tolak','Video ditolak','REJECTED'),
 ('20000000-0000-0000-0000-000000000003','vid_sembunyi','Video disembunyikan','PASSED_RULES');
update videos set is_hidden = true where youtube_video_id='vid_sembunyi';
insert into processing_queue (job_type) values ('uji');

create or replace function uji.sbg(uid text, peran text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated',
                      'app_metadata', json_build_object('role', peran))::text, false);
end $$;

create or replace function uji.harus_gagal(perintah text) returns void language plpgsql as $$
begin
  begin
    execute perintah;
  exception when others then
    return;
  end;
  raise exception 'SEHARUSNYA DITOLAK tetapi berhasil: %', perintah;
end $$;

create or replace function uji.harus_jumlah(perintah text, harapan int) returns void language plpgsql as $$
declare n int;
begin
  execute 'select count(*) from (' || perintah || ') t' into n;
  if n <> harapan then raise exception 'Jumlah % (harapan %): %', n, harapan, perintah; end if;
end $$;

grant usage on schema uji to public;
grant execute on all functions in schema uji to public;

-- ===== 1. anon: tertutup total =====
set role anon;
select uji.harus_gagal('select * from videos');
select uji.harus_gagal('select * from human_reviews');
select uji.harus_gagal('select * from search_queries');
select uji.harus_gagal('select * from filter_terms');
select uji.harus_gagal('select * from channels');
select uji.harus_gagal('select * from figures');
select uji.harus_gagal('select * from processing_queue');
select uji.harus_gagal($q$insert into videos (youtube_video_id,title) values ('x','x')$q$);
reset role;

-- ===== 2. pembaca login biasa =====
set role authenticated;
select uji.sbg('00000000-0000-0000-0000-0000000000d1','');
select uji.harus_jumlah('select 1 from videos', 1);           -- hanya video lolos, tanpa status ANALYZED
select uji.harus_jumlah('select 1 from search_queries', 0);   -- dikunci
select uji.harus_jumlah('select 1 from filter_terms', 0);
select uji.harus_jumlah('select 1 from channels', 0);
select uji.harus_jumlah('select 1 from processing_queue', 0);
select uji.harus_gagal($q$insert into search_queries (figure_id,name,query_text) values ('10000000-0000-0000-0000-000000000001','y','y')$q$);
select uji.harus_gagal($q$insert into human_reviews (video_id,content_label) values ('20000000-0000-0000-0000-000000000001','TIDAK_RELEVAN')$q$);
select uji.harus_gagal($q$insert into video_analyses (video_id,analyzer,indication) values ('20000000-0000-0000-0000-000000000001','m','AMAN')$q$);
reset role;

-- ===== 3. anggota tim (reviewer) =====
set role authenticated;
select uji.sbg('00000000-0000-0000-0000-0000000000b1','reviewer');
-- label aman wajib pembeda ringan
select uji.harus_gagal($q$insert into human_reviews (video_id,content_label) values ('20000000-0000-0000-0000-000000000001','KONTEN_AMAN')$q$);
insert into human_reviews (video_id,content_label,safe_subtype)
  values ('20000000-0000-0000-0000-000000000001','KONTEN_AMAN','BERITA_FAKTUAL');
-- hoaks wajib kutipan bukti + fakta sebenarnya
select uji.harus_gagal($q$insert into human_reviews (video_id,content_label) values ('20000000-0000-0000-0000-000000000001','HOAKS')$q$);
insert into human_reviews (id,video_id,content_label,evidence_quote,actual_fact)
  values ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','HOAKS','kutipan uji','fakta uji');
select uji.harus_jumlah($q$select 1 from human_reviews where id='30000000-0000-0000-0000-000000000001' and verification_status='MENUNGGU_VERIFIKASI'$q$, 1);
-- status verifikasi tidak boleh diatur sendiri
select uji.harus_gagal($q$update human_reviews set verification_status='DISETUJUI_VALID' where id='30000000-0000-0000-0000-000000000001'$q$);
-- tambah tautan manual
insert into videos (youtube_video_id,title,source,filter_status,added_by)
  values ('vid_manual','Tautan manual','MANUAL','MANUAL_ADDED','00000000-0000-0000-0000-0000000000b1');
select uji.harus_gagal($q$insert into videos (youtube_video_id,title,source,filter_status) values ('vid_palsu','x','SEARCH','PASSED_RULES')$q$);
reset role;

-- ===== 4. Pemeriksa Akhir: ubah status, usulan awal tetap utuh =====
set role authenticated;
select uji.sbg('00000000-0000-0000-0000-0000000000c1','final_checker');
update human_reviews set verification_status='DISETUJUI_VALID', verification_note='uji'
  where id='30000000-0000-0000-0000-000000000001';
select uji.harus_gagal($q$update human_reviews set content_label='TIDAK_RELEVAN', evidence_quote=null, actual_fact=null where id='30000000-0000-0000-0000-000000000001'$q$);
select uji.harus_jumlah($q$select 1 from human_reviews where id='30000000-0000-0000-0000-000000000001' and content_label='HOAKS' and verification_status='DISETUJUI_VALID' and verified_by is not null$q$, 1);
reset role;

-- label aman tidak boleh punya status verifikasi (langsung selesai)
select uji.harus_jumlah($q$select 1 from human_reviews where content_label='KONTEN_AMAN' and verification_status is null$q$, 1);

-- ===== 5. admin =====
set role authenticated;
select uji.sbg('00000000-0000-0000-0000-0000000000a1','admin');
select uji.harus_jumlah('select 1 from search_queries', 1);
select uji.harus_jumlah('select 1 from filter_terms', 1);
select uji.harus_jumlah('select 1 from channels', 1);
select uji.harus_jumlah('select 1 from processing_queue', 1);
select uji.harus_jumlah('select 1 from videos', 4);           -- admin melihat semua (termasuk ditolak dan disembunyikan)
reset role;

-- ===== 6. service_role (robot) =====
set role service_role;
insert into video_analyses (video_id,analyzer,indication,confidence)
  values ('20000000-0000-0000-0000-000000000001','mesin-uji','PERLU_VERIFIKASI',0.5);
select uji.harus_jumlah('select 1 from search_queries', 1);
select uji.harus_jumlah($q$select 1 from human_reviews where content_label='HOAKS' and verification_status='DISETUJUI_VALID'$q$, 1); -- analisis mesin tidak menimpa catatan manusia
reset role;

-- ===== 7. struktur: title_hash dan ocr_hash terpisah, anon tanpa hak =====
select uji.harus_jumlah($q$select 1 from information_schema.columns where table_name='videos' and column_name in ('title_hash','ocr_hash')$q$, 2);
select uji.harus_jumlah($q$select 1 from information_schema.role_table_grants where grantee='anon' and table_schema='public'$q$, 0);
-- video yang sudah punya human_reviews / video_analyses dilarang ikut terhapus
select uji.harus_gagal($q$delete from videos where id='20000000-0000-0000-0000-000000000001'$q$);

\o
\echo SEMUA UJI KEAMANAN LULUS
