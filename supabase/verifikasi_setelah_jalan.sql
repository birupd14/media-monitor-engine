-- Jalankan di SQL Editor SETELAH skrip tabel awal. Hanya MEMBACA (aman).
-- Hasil yang benar: kolom "hasil" semuanya 'LULUS'.

select 'RLS menyala di semua tabel' as pemeriksaan,
       case when count(*) = 0 then 'LULUS' else 'GAGAL: ' || string_agg(tablename, ', ') end as hasil
from pg_tables where schemaname = 'public' and not rowsecurity
  and tablename in ('figures','search_queries','filter_terms','channels','videos','video_figures',
                    'video_analyses','human_reviews','processing_queue','quota_usage','collector_runs')
union all
select 'anon tidak punya hak apa pun di tabel',
       case when count(*) = 0 then 'LULUS' else 'GAGAL: ' || string_agg(table_name, ', ') end
from information_schema.role_table_grants
where grantee = 'anon' and table_schema = 'public'
union all
select 'ke-11 tabel ada',
       case when count(*) = 11 then 'LULUS' else 'GAGAL: hanya ' || count(*) end
from pg_tables where schemaname = 'public'
  and tablename in ('figures','search_queries','filter_terms','channels','videos','video_figures',
                    'video_analyses','human_reviews','processing_queue','quota_usage','collector_runs')
union all
select 'kolom title_hash dan ocr_hash terpisah',
       case when count(*) = 2 then 'LULUS' else 'GAGAL' end
from information_schema.columns
where table_schema = 'public' and table_name = 'videos' and column_name in ('title_hash','ocr_hash')
union all
select 'akun admin awal sudah bertanda admin',
       case when count(*) >= 1 then 'LULUS' else 'BELUM: jalankan langkah penanda admin' end
from auth.users where raw_app_meta_data ->> 'role' = 'admin';
