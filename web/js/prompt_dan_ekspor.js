/* =====================================================================
   MODUL PROMPT ANALISA GEMINI, FORMAT LAPORAN, EKSPOR, & BANTUAN TEKS
   100% netral-tokoh: nama target tokoh selalu diambil dari Supabase
   (tabel figures) saat runtime, tidak pernah ditulis di kode sumber.
   ===================================================================== */

window.MejaUtilitas = (function () {
  function escapeHtml(teks) {
    return String(teks == null ? '' : teks)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMenitDetik(totalDetik) {
    const s = Math.max(0, Math.floor(Number(totalDetik || 0)));
    const jam = Math.floor(s / 3600);
    const menit = Math.floor((s % 3600) / 60);
    const detik = s % 60;
    if (jam > 0) {
      return String(jam) + ':' + String(menit).padStart(2, '0') + ':' + String(detik).padStart(2, '0');
    }
    return String(menit).padStart(2, '0') + ':' + String(detik).padStart(2, '0');
  }

  function formatAngkaViews(jumlah) {
    if (jumlah == null || isNaN(Number(jumlah))) return 'Tayangan tidak tersedia';
    return Number(jumlah).toLocaleString('id-ID') + ' tayangan';
  }

  function formatTanggalIndonesia(isoString) {
    if (!isoString) return 'Tanggal belum tercatat';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'Tanggal belum tercatat';
    return d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  function formatWaktuRelatif(isoString) {
    if (!isoString) return '-';
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '-';
    const selisihMenit = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
    if (selisihMenit < 1) return 'baru saja';
    if (selisihMenit < 60) return selisihMenit + ' mnt lalu';
    const jam = Math.floor(selisihMenit / 60);
    if (jam < 24) return jam + ' jam lalu';
    const hari = Math.floor(jam / 24);
    return hari + ' hari lalu';
  }

  function ekstrakIdYoutube(tautan) {
    const teks = String(tautan || '').trim();
    if (!teks) return '';

    // Mendukung ID langsung 11 karakter
    if (/^[a-zA-Z0-9_-]{11}$/.test(teks)) return teks;

    try {
      const u = new URL(teks.indexOf('://') === -1 ? 'https://' + teks : teks);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      let kandidat = '';

      if (host === 'youtu.be') {
        kandidat = (u.pathname.split('/')[1] || '').trim();
      } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
        if (u.pathname === '/watch') {
          kandidat = u.searchParams.get('v') || '';
        } else {
          const bagian = u.pathname.split('/').filter(Boolean);
          if (bagian.length >= 2 && (bagian[0] === 'shorts' || bagian[0] === 'live' || bagian[0] === 'embed' || bagian[0] === 'v')) {
            kandidat = bagian[1];
          }
        }
      }

      if (/^[a-zA-Z0-9_-]{11}$/.test(kandidat)) return kandidat;
    } catch (e) {
      return '';
    }
    return '';
  }

  function labelKontenRamah(kode) {
    switch (kode) {
      case 'HOAKS': return 'Hoaks';
      case 'FRAMING_INSINUATIF': return 'Framing Insinuatif';
      case 'KONTEN_AMAN': return 'Konten Aman';
      case 'TIDAK_RELEVAN': return 'Tidak Relevan';
      default: return 'Belum Dinilai';
    }
  }

  function labelPembedaAmanRamah(kode) {
    switch (kode) {
      case 'BERITA_FAKTUAL': return 'Berita Faktual';
      case 'OPINI_KRITIK_SAH': return 'Opini & Kritik Sah';
      case 'KANAL_RESMI': return 'Kanal Resmi';
      default: return '';
    }
  }

  function labelVerifikasiRamah(kode) {
    switch (kode) {
      case 'DISETUJUI_VALID': return 'Disetujui / Valid';
      case 'DITOLAK_TIDAK_VALID': return 'Ditolak / Tidak Valid';
      case 'MENUNGGU_VERIFIKASI': return 'Menunggu Verifikasi';
      default: return 'Tidak Memerlukan Verifikasi';
    }
  }

  // Template baku final 2 Januari 2027 untuk laci "Prompt Analisa Gemini"
  function buatTeksPromptGemini(video, daftarNamaTokoh) {
    const tautan = 'https://www.youtube.com/watch?v=' + video.youtubeVideoId;
    const targetTokoh =
      Array.isArray(daftarNamaTokoh) && daftarNamaTokoh.length > 0
        ? daftarNamaTokoh.join(', ')
        : '(Belum diatur pada tabel figures Supabase)';

    const penanda = Array.isArray(video.penandaMenit) ? video.penandaMenit : [];
    const barisMenit =
      penanda.length > 0
        ? penanda
            .map(function (p) {
              const catatan = p.catatan ? ' - ' + p.catatan : '';
              return formatMenitDetik(p.detik) + catatan;
            })
            .join('; ')
        : '';

    return [
      'Berperanlah sebagai asisten pemeriksa awal konten video untuk tim riset internal. Hasil Anda hanyalah bahan bantu baca dan BUKAN keputusan akhir.',
      '',
      'DATA VIDEO:',
      '- Tautan YouTube: ' + tautan,
      '- Target tokoh: ' + targetTokoh,
      '- Menit yang ditandai tim: ' + barisMenit,
      '',
      'ATURAN KETAT:',
      '- Baca judul, nama kanal, dan isi video secara otomatis langsung dari tautan YouTube di atas.',
      '- Dilarang mengarang isi, kutipan, judul, atau tampilan yang tidak benar-benar dapat Anda akses dari video. Jika audio, takarir, atau gambar sampul tidak dapat dibaca, nyatakan jujur di bagian paling awal.',
      '- Kritik politik yang keras namun sah BUKAN hoaks dan BUKAN fitnah. Pisahkan secara tegas dari klaim keliru, rekayasa, atau pemotongan konteks.',
      '',
      'TUGAS ANALISIS (jawab singkat, padat, dan ikuti urutan nomor ini):',
      '0. Identitas Video (Otomatis): judul video, nama kanal, perkiraan tanggal tayang.',
      '1. Keselarasan Judul, Gambar Sampul, dan Isi (Identifikasi Awal): NYAMBUNG / SEBAGIAN NYAMBUNG / TIDAK NYAMBUNG; nilai sampul bila terlihat (atau jujur bila tidak diperiksa); cek peristiwa baru vs potongan arsip lama.',
      '2. Ringkasan Inti & Kutipan Kunci Ber-Cap Waktu: maksimal 5 poin singkat + kutipan krusial ber-cap waktu termasuk bagian penutup/menit akhir.',
      '3. Keterkaitan dengan Target Tokoh & Cek Salah Konteks: bahas tuntas apakah benar membahas target tokoh atau salah sasaran/homonim.',
      '4. Bedah Menit yang Ditandai Tim: jika baris menit terisi, bedah satu per satu konteks sebelum/sesudahnya; jika kosong, soroti maksimal 3 menit paling krusial.',
      '5. Pemilahan Fakta, Opini, dan Indikasi Awal: pisahkan tegas Fakta yang dapat dibuktikan, Opini/kritik sah, Tuduhan belum terverifikasi (bahan kolom Fakta Sebenarnya), dan Indikasi awal (HOAKS / FRAMING_INSINUATIF / KONTEN_AMAN / TIDAK_RELEVAN beserta 1 kalimat alasan berbasis bukti).',
    ].join('\n');
  }

  function buatFormatLaporan(video, drafForm) {
    const rev = video.reviewAktif || null;
    const labelKode = (drafForm && drafForm.label) || (rev && rev.content_label) || '';
    const subKode = (drafForm && drafForm.safeSubtype) || (rev && rev.safe_subtype) || '';
    const bukti = (drafForm && drafForm.evidenceQuote) || (rev && rev.evidence_quote) || '';
    const fakta = (drafForm && drafForm.actualFact) || (rev && rev.actual_fact) || '';
    const statusVerif = rev && rev.verification_status ? labelVerifikasiRamah(rev.verification_status) : '-';
    const penanda = Array.isArray(video.penandaMenit) ? video.penandaMenit : [];
    const teksPenanda =
      penanda.length > 0
        ? penanda.map(function (p) { return '[' + formatMenitDetik(p.detik) + '] ' + (p.catatan || 'Titik penting'); }).join('; ')
        : '-';

    const labelGabung = labelKontenRamah(labelKode) + (subKode ? ' (' + labelPembedaAmanRamah(subKode) + ')' : '');

    return [
      'LAPORAN PANTAUAN MEDIA INTERNAL',
      'Judul: ' + video.judul,
      'Kanal: ' + video.kanal + ' · ' + formatAngkaViews(video.viewCount) + ' · ' + formatTanggalIndonesia(video.publishedAt),
      'Tautan: https://www.youtube.com/watch?v=' + video.youtubeVideoId,
      'Label Penilaian: ' + labelGabung,
      'Status Verifikasi: ' + statusVerif,
      'Penanda Menit: ' + teksPenanda,
      bukti ? 'Kutipan Bukti: ' + bukti : null,
      fakta ? 'Fakta Sebenarnya: ' + fakta : null,
      rev && rev.verification_note ? 'Catatan Verifikator: ' + rev.verification_note : null,
    ].filter(Boolean).join('\n');
  }

  function buatRekapSemua(daftarValid) {
    const baris = daftarValid.map(function (v, idx) {
      const rev = v.reviewAktif || {};
      const label = labelKontenRamah(rev.content_label);
      const penanda = (v.penandaMenit || []).map(function (p) {
        return formatMenitDetik(p.detik) + (p.catatan ? ' (' + p.catatan + ')' : '');
      }).join('; ');

      return [
        (idx + 1) + '. [' + label + ' · Valid] ' + v.judul,
        '   Kanal: ' + v.kanal + ' | Tayangan: ' + formatAngkaViews(v.viewCount),
        '   Tautan: https://www.youtube.com/watch?v=' + v.youtubeVideoId,
        penanda ? '   Penanda Menit: ' + penanda : null,
        '   Kutipan Bukti: ' + (rev.evidence_quote || '-'),
        '   Fakta Sebenarnya: ' + (rev.actual_fact || '-'),
        rev.verification_note ? '   Catatan Verifikator: ' + rev.verification_note : null,
      ].filter(Boolean).join('\n');
    });

    return 'REKAPITULASI VIDEO VALID BERMASALAH\nTanggal Ekspor: ' +
      new Date().toLocaleString('id-ID') +
      '\nTotal: ' + daftarValid.length + ' video\n\n' +
      baris.join('\n\n');
  }

  function csvAman(nilai) {
    const teks = String(nilai == null ? '' : nilai).replace(/\r?\n/g, ' ');
    return '"' + teks.replace(/"/g, '""') + '"';
  }

  function unduhBerkas(isi, tipeMime, namaBerkas) {
    const blob = new Blob([isi], { type: tipeMime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = namaBerkas;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function eksporCadangan(daftarBaris, format, namaDasar) {
    const capTanggal = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      const muatan = JSON.stringify({
        exported_at: new Date().toISOString(),
        total: daftarBaris.length,
        items: daftarBaris,
      }, null, 2);
      unduhBerkas(muatan, 'application/json;charset=utf-8', namaDasar + '_' + capTanggal + '.json');
      return;
    }

    const kepala = [
      'video_id',
      'youtube_video_id',
      'tautan',
      'judul',
      'kanal',
      'jumlah_tayangan',
      'tanggal_tayang',
      'label_penilaian',
      'pembeda_aman',
      'status_verifikasi',
      'penanda_menit',
      'kutipan_bukti',
      'fakta_sebenarnya',
      'catatan_verifikator',
      'diperbarui_pada',
    ];

    const isiBaris = daftarBaris.map(function (item) {
      const penandaTeks = Array.isArray(item.penanda_menit)
        ? item.penanda_menit.map(function (p) {
            return formatMenitDetik(p.detik) + (p.catatan ? ' - ' + p.catatan : '');
          }).join(' | ')
        : '';

      return [
        item.video_id,
        item.youtube_video_id,
        item.tautan,
        item.judul,
        item.kanal,
        item.jumlah_tayangan,
        item.tanggal_tayang,
        item.label_penilaian,
        item.pembeda_aman,
        item.status_verifikasi,
        penandaTeks,
        item.kutipan_bukti,
        item.fakta_sebenarnya,
        item.catatan_verifikator,
        item.diperbarui_pada,
      ].map(csvAman).join(',');
    });

    // Tambah UTF-8 BOM agar terbuka rapi di Excel maupun Google Sheets
    const csvLengkap = '\uFEFF' + kepala.join(',') + '\n' + isiBaris.join('\n');
    unduhBerkas(csvLengkap, 'text/csv;charset=utf-8', namaDasar + '_' + capTanggal + '.csv');
  }

  async function salinTeks(teks) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(teks);
        return true;
      } catch (e) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = teks;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  return {
    escapeHtml: escapeHtml,
    formatMenitDetik: formatMenitDetik,
    formatAngkaViews: formatAngkaViews,
    formatTanggalIndonesia: formatTanggalIndonesia,
    formatWaktuRelatif: formatWaktuRelatif,
    ekstrakIdYoutube: ekstrakIdYoutube,
    labelKontenRamah: labelKontenRamah,
    labelPembedaAmanRamah: labelPembedaAmanRamah,
    labelVerifikasiRamah: labelVerifikasiRamah,
    buatTeksPromptGemini: buatTeksPromptGemini,
    buatFormatLaporan: buatFormatLaporan,
    buatRekapSemua: buatRekapSemua,
    eksporCadangan: eksporCadangan,
    salinTeks: salinTeks,
  };
})();
