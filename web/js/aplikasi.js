/* =====================================================================
   PENGENDALI UTAMA DASHBOARD INTERNAL "MEJA DENGAR & VERIFIKASI"
   Menghubungkan Gerbang Login Supabase, 3 Menu Utama (Ruang Kerja,
   Verifikasi, Rekapitulasi), Pemutar Resmi YouTube, Kunci 5 Menit,
   Laci Akordeon, dan Panel Penilaian Opsional.
   ===================================================================== */

(function () {
  const SB = window.MejaSupabase;
  const YT = window.MejaPemutar;
  const U = window.MejaUtilitas;

  const KUNCI_DRAF_LOKAL = 'meja_dengar_draf_per_video_v1';
  const KUNCI_RISIKO_MANUAL = 'meja_dengar_risiko_manual_v1';

  const state = {
    sesi: null,
    menuAktif: 'ruang-kerja', // 'ruang-kerja' | 'verifikasi' | 'rekapitulasi'
    subTabRuangKerja: 'antrean', // 'antrean' | 'berisiko' | 'semua'
    laciTerbuka: 'prompt', // 'prompt' | 'penanda' | 'log' | null
    laciVerifikasiTerbuka: null, // 'prompt' | null
    pemutarMiniHp: false,
    sesiDijeda: false,
    deskripsiDiperluas: false,

    daftarVideo: [],
    semuaReview: [],
    daftarTokoh: [],
    tarikanTerakhir: null,
    kanalDariPemutar: {},

    videoAktifRuangKerja: null,
    videoAktifVerifikasi: null,
    youtubeIdTerpasang: '',
    waktuSekarang: 0,
    durasiSekarang: 0,
    kecepatanPutar: 1,

    // Draf penilaian form aktif (tidak menimpa basis data sampai tombol Kirim ditekan)
    formLabel: '',
    formPembedaAman: '',
    formKutipanBukti: '',
    formFaktaSebenarnya: '',

    // Form verifikasi
    formStatusVerifikasi: 'DISETUJUI_VALID',
    formCatatanVerifikasi: '',

    // Filter Rekapitulasi
    filterRekap: 'semua',
    cariRekap: '',

    // Catatan aktivitas sesi
    logSesi: [],
    aktivitasTerakhirMs: Date.now(),
    perpanjanganTerakhirMs: 0,
    sedangMenyimpan: false,
  };

  let timerCountdown = null;
  let timerPerpanjang = null;
  let timerSinkron = null;

  /* =====================================================================
     PENYIMPANAN DRAF LOKAL (PERAMBAN) & PENANDA RISIKO MANUAL
     ===================================================================== */
  function bacaPetaLokal(kunci) {
    try {
      const mentah = localStorage.getItem(kunci);
      const hasil = mentah ? JSON.parse(mentah) : {};
      return hasil && typeof hasil === 'object' ? hasil : {};
    } catch (e) {
      return {};
    }
  }

  function simpanPetaLokal(kunci, peta) {
    try {
      localStorage.setItem(kunci, JSON.stringify(peta));
    } catch (e) {}
  }

  function ambilDrafVideo(videoId) {
    const semua = bacaPetaLokal(KUNCI_DRAF_LOKAL);
    return semua[videoId] || null;
  }

  function simpanDrafVideoAktif() {
    const v = ambilVideoAktif();
    if (!v || state.menuAktif !== 'ruang-kerja') return;
    const semua = bacaPetaLokal(KUNCI_DRAF_LOKAL);
    semua[v.id] = {
      penandaMenit: v.penandaMenit || [],
      formLabel: state.formLabel,
      formPembedaAman: state.formPembedaAman,
      formKutipanBukti: state.formKutipanBukti,
      formFaktaSebenarnya: state.formFaktaSebenarnya,
      waktuJeda: state.waktuSekarang,
      diperbarui: Date.now(),
    };
    simpanPetaLokal(KUNCI_DRAF_LOKAL, semua);
  }

  function hapusDrafVideo(videoId) {
    const semua = bacaPetaLokal(KUNCI_DRAF_LOKAL);
    if (semua[videoId]) {
      delete semua[videoId];
      simpanPetaLokal(KUNCI_DRAF_LOKAL, semua);
    }
  }

  function tandaiRisikoManualLokal(youtubeVideoId) {
    const peta = bacaPetaLokal(KUNCI_RISIKO_MANUAL);
    peta[youtubeVideoId] = true;
    simpanPetaLokal(KUNCI_RISIKO_MANUAL, peta);
  }

  /* =====================================================================
     NOTIFIKASI & LOG SESI
     ===================================================================== */
  function tampilkanNotif(pesan, tipe) {
    const wadah = document.getElementById('wadahToast');
    if (!wadah) return;
    const warna =
      tipe === 'hijau' ? 'bg-hijauStatus text-white' :
      tipe === 'kuning' ? 'bg-kuningStatus text-white' :
      tipe === 'merah' ? 'bg-merahStatus text-white' :
      'bg-teksUtama text-white';

    const el = document.createElement('div');
    el.className = 'pointer-events-auto px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium shadow-lg transition-all duration-300 max-w-md text-center md:text-left ' + warna;
    el.textContent = pesan;
    wadah.appendChild(el);

    setTimeout(function () {
      el.classList.add('opacity-0', 'translate-y-2');
      setTimeout(function () { el.remove(); }, 300);
    }, 3000);
  }

  function tambahLog(teks) {
    const jam = new Date().toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    state.logSesi.unshift({ jam: jam, teks: teks });
    if (state.logSesi.length > 60) state.logSesi.pop();
    if (state.menuAktif === 'ruang-kerja' && state.laciTerbuka === 'log') {
      renderKontenBawah();
    }
  }

  /* =====================================================================
     BANTUAN STATUS KUNCI & VIDEO
     ===================================================================== */
  function sisaKunciDetik(v) {
    if (!v || !v.lockedBy || !v.lockExpiresAt) return 0;
    const akhir = new Date(v.lockExpiresAt).getTime();
    if (isNaN(akhir)) return 0;
    return Math.max(0, Math.floor((akhir - Date.now()) / 1000));
  }

  function sedangTerkunci(v) {
    return sisaKunciDetik(v) > 0;
  }

  function dikunciOlehSaya(v) {
    return Boolean(state.sesi && sedangTerkunci(v) && v.lockedBy === state.sesi.userId);
  }

  function dikunciOrangLain(v) {
    return Boolean(state.sesi && sedangTerkunci(v) && v.lockedBy !== state.sesi.userId);
  }

  function normalisasiPenanda(daftarMentah) {
    if (!Array.isArray(daftarMentah)) return [];
    return daftarMentah
      .map(function (item) {
        if (!item || typeof item !== 'object') return null;
        const detik = Math.max(0, Math.floor(Number(item.detik != null ? item.detik : item.seconds || 0)));
        const catatan = String(item.catatan != null ? item.catatan : item.note || '').trim();
        return { detik: detik, catatan: catatan };
      })
      .filter(Boolean)
      .sort(function (a, b) { return a.detik - b.detik; });
  }

  function ambilVideoAktif() {
    const id = state.menuAktif === 'verifikasi' ? state.videoAktifVerifikasi : state.videoAktifRuangKerja;
    return state.daftarVideo.find(function (v) { return v.id === id; }) || null;
  }

  /* --- Nama kanal cadangan: oEmbed resmi YouTube (tanpa kuota, tanpa kunci) ---
     Dipakai hanya untuk video yang belum punya nama kanal di basis data.
     Hasil disimpan di peramban agar tidak diminta ulang. */
  const KUNCI_CACHE_KANAL = 'meja_dengar_cache_kanal_v1';
  let sedangMelengkapiKanal = false;

  function bacaCacheKanal() {
    try {
      return JSON.parse(localStorage.getItem(KUNCI_CACHE_KANAL) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function simpanCacheKanal(peta) {
    try {
      localStorage.setItem(KUNCI_CACHE_KANAL, JSON.stringify(peta));
    } catch (e) {
      // Abaikan jika penyimpanan lokal penuh/dibatasi
    }
  }

  async function lengkapiNamaKanalOembed() {
    if (sedangMelengkapiKanal) return;
    const cache = bacaCacheKanal();
    const antre = state.daftarVideo
      .filter(function (item) {
        return !cache[item.youtubeVideoId] && /^Kanal /.test(item.kanal || '') && !item.kanalPasti;
      })
      .slice(0, 40);
    if (antre.length === 0) return;

    sedangMelengkapiKanal = true;
    let adaPerubahan = false;
    try {
      for (let i = 0; i < antre.length; i += 4) {
        const rombongan = antre.slice(i, i + 4);
        await Promise.all(rombongan.map(async function (item) {
          try {
            const alamat = 'https://www.youtube.com/oembed?format=json&url=' +
              encodeURIComponent('https://www.youtube.com/watch?v=' + item.youtubeVideoId);
            const resp = await fetch(alamat);
            if (!resp.ok) return;
            const data = await resp.json();
            const nama = String((data && data.author_name) || '').trim();
            if (!nama) return;
            cache[item.youtubeVideoId] = nama;
            item.kanal = nama;
            item.kanalPasti = true;
            adaPerubahan = true;
          } catch (e) {
            // Gagal sementara: biarkan memakai tampilan cadangan
          }
        }));
      }
    } finally {
      sedangMelengkapiKanal = false;
    }
    if (adaPerubahan) {
      simpanCacheKanal(cache);
      renderInfoVideo();
      renderDaftarAntreanSemuaWadah();
    }
  }

  function gabungkanDataSupabase(dataMentah) {
    const petaReview = {};
    (dataMentah.reviews || []).forEach(function (rev) {
      if (!petaReview[rev.video_id]) {
        petaReview[rev.video_id] = rev;
      }
    });

    const petaAnalisis = {};
    (dataMentah.analyses || []).forEach(function (an) {
      if (!petaAnalisis[an.video_id]) {
        petaAnalisis[an.video_id] = an;
      }
    });

    const petaTokoh = {};
    const tokohAktif = [];
    (dataMentah.figures || []).forEach(function (f) {
      petaTokoh[f.id] = f.display_name;
      if (f.is_active) tokohAktif.push(f.display_name);
    });

    const petaVideoTokoh = {};
    (dataMentah.videoFigures || []).forEach(function (vf) {
      const nama = petaTokoh[vf.figure_id];
      if (!nama) return;
      if (!petaVideoTokoh[vf.video_id]) petaVideoTokoh[vf.video_id] = [];
      if (petaVideoTokoh[vf.video_id].indexOf(nama) === -1) {
        petaVideoTokoh[vf.video_id].push(nama);
      }
    });

    const petaKanal = {};
    (dataMentah.channels || []).forEach(function (ch) {
      if (ch.id) petaKanal[ch.id] = ch.name;
      if (ch.youtube_channel_id) petaKanal[ch.youtube_channel_id] = ch.name;
    });

    const petaRisikoManual = bacaPetaLokal(KUNCI_RISIKO_MANUAL);
    const petaDraf = bacaPetaLokal(KUNCI_DRAF_LOKAL);

    state.daftarTokoh = dataMentah.figures || [];
    state.semuaReview = dataMentah.reviews || [];
    state.tarikanTerakhir = dataMentah.tarikanTerakhir || null;

    state.daftarVideo = (dataMentah.videos || []).map(function (v) {
      const rev = petaReview[v.id] || null;
      const an = petaAnalisis[v.id] || null;
      const draf = petaDraf[v.id] || null;

      let status = 'belum-dinilai';
      if (rev) {
        if (rev.content_label === 'HOAKS' || rev.content_label === 'FRAMING_INSINUATIF') {
          if (rev.verification_status === 'DISETUJUI_VALID') {
            status = 'valid-bermasalah';
          } else if (rev.verification_status === 'DITOLAK_TIDAK_VALID') {
            status = 'ditolak-verifikasi';
          } else {
            status = 'menunggu-verifikasi';
          }
        } else {
          status = 'selesai-aman';
        }
      }

      const sentimen = an && an.sentiment ? String(an.sentiment).toUpperCase() : '';
      const skorAnalisis = an && an.risk_score != null ? Number(an.risk_score) : null;
      const lonjakanAktivitas = Boolean(v.has_activity_spike);

      const berisiko = Boolean(
        (an && (an.indication === 'INDIKASI_AWAL' || an.indication === 'PERLU_VERIFIKASI')) ||
        sentimen === 'NEGATIF' ||
        (skorAnalisis !== null && skorAnalisis >= 50) ||
        (rev && (rev.content_label === 'HOAKS' || rev.content_label === 'FRAMING_INSINUATIF')) ||
        petaRisikoManual[v.youtube_video_id]
      );

      const skorRisiko = skorAnalisis !== null
        ? skorAnalisis
        : berisiko
        ? 60
        : 0;

      const tanggalTerbitIso = v.published_at || v.created_at;
      const waktuTerbitMs = tanggalTerbitIso ? new Date(tanggalTerbitIso).getTime() : NaN;
      const usiaHari = Number.isFinite(waktuTerbitMs)
        ? Math.max(0, (Date.now() - waktuTerbitMs) / 86400000)
        : 0;

      const positifAtauTidakRelevan = Boolean(
        (rev && (rev.content_label === 'TIDAK_RELEVAN' || rev.content_label === 'KONTEN_AMAN')) ||
        (an && an.indication === 'TIDAK_RELEVAN') ||
        (sentimen === 'POSITIF' && !berisiko)
      );

      // Aturan Antrean Utama:
      // - Tautan manual selalu masuk selama belum dinilai.
      // - Video baru <= 30 hari masuk kecuali terdeteksi positif/tidak relevan.
      // - Video lama 31-365 hari hanya masuk jika ada lonjakan aktivitas & bernada negatif/berisiko.
      // - Video > 365 hari (mis. 2017) tidak masuk antrean utama (pindah ke tab Data & Semua).
      const masukAntreanUtama = Boolean(
        (v.source === 'MANUAL' && !positifAtauTidakRelevan) ||
        (usiaHari <= 30 && !positifAtauTidakRelevan) ||
        (usiaHari > 30 && usiaHari <= 365 && lonjakanAktivitas && (berisiko || sentimen === 'NEGATIF'))
      );

      const penandaDariDb = rev ? normalisasiPenanda(rev.marked_timestamps) : [];
      const penandaDariDraf = draf ? normalisasiPenanda(draf.penandaMenit) : [];
      const penandaMenit = status === 'belum-dinilai' && penandaDariDraf.length > 0
        ? penandaDariDraf
        : penandaDariDb;

      const namaKanalPasti =
        (v.channel_title && String(v.channel_title).trim()) ||
        state.kanalDariPemutar[v.youtube_video_id] ||
        (v.channel_id && petaKanal[v.channel_id]) ||
        (v.youtube_channel_id && petaKanal[v.youtube_channel_id]) ||
        bacaCacheKanal()[v.youtube_video_id] ||
        '';
      const namaKanal = namaKanalPasti ||
        (v.youtube_channel_id ? 'Kanal ' + v.youtube_channel_id.slice(0, 12) : 'Kanal YouTube');

      const tokohVideo =
        petaVideoTokoh[v.id] && petaVideoTokoh[v.id].length > 0
          ? petaVideoTokoh[v.id]
          : tokohAktif;

      return {
        id: v.id,
        youtubeVideoId: v.youtube_video_id,
        judul: v.title || 'Tanpa Judul',
        deskripsi: v.description || 'Tidak ada deskripsi tambahan pada data video.',
        thumbnailUrl: v.thumbnail_url || ('https://i.ytimg.com/vi/' + v.youtube_video_id + '/hqdefault.jpg'),
        kanal: namaKanal,
        kanalPasti: Boolean(namaKanalPasti),
        viewCount: v.view_count,
        commentCount: v.comment_count,
        publishedAt: tanggalTerbitIso,
        usiaHari: usiaHari,
        durasi: Number(v.duration_seconds || 0),
        source: v.source,
        filterStatus: v.filter_status,
        lockedBy: v.locked_by || null,
        lockedByLabel: v.locked_by_label || null,
        lockedAt: v.locked_at || null,
        lockExpiresAt: v.lock_expires_at || null,
        status: status,
        berisiko: berisiko,
        sentimen: sentimen,
        skorRisiko: skorRisiko,
        lonjakanAktivitas: lonjakanAktivitas,
        positifAtauTidakRelevan: positifAtauTidakRelevan,
        masukAntreanUtama: masukAntreanUtama,
        reviewAktif: rev,
        analisisTerbaru: an,
        daftarTokoh: tokohVideo,
        penandaMenit: penandaMenit,
      };
    });
  }

  function urutkanPrioritasAntrean(daftar) {
    return daftar.slice().sort(function (a, b) {
      if (a.berisiko !== b.berisiko) return a.berisiko ? -1 : 1;
      if (a.skorRisiko !== b.skorRisiko) return b.skorRisiko - a.skorRisiko;
      const negA = a.sentimen === 'NEGATIF' ? 1 : 0;
      const negB = b.sentimen === 'NEGATIF' ? 1 : 0;
      if (negA !== negB) return negB - negA;
      const tA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tB - tA;
    });
  }

  function ambilAntreanUtama() {
    return urutkanPrioritasAntrean(
      state.daftarVideo.filter(function (v) {
        return v.status === 'belum-dinilai' && !dikunciOrangLain(v) && v.masukAntreanUtama;
      })
    );
  }

  /* =====================================================================
     INDIKATOR TARIKAN TERAKHIR (collector_runs)
     ===================================================================== */
  function renderIndikatorTarikan() {
    const titik = document.getElementById('titikTarikan');
    const teks = document.getElementById('teksTarikan');
    if (!titik || !teks) return;

    const r = state.tarikanTerakhir;
    if (!r) {
      titik.className = 'w-2.5 h-2.5 rounded-full bg-merahStatus shrink-0';
      teks.textContent = 'Tarikan: belum ada';
      return;
    }

    const acuanWaktu = r.finished_at || r.started_at;
    const umurJam = acuanWaktu ? (Date.now() - new Date(acuanWaktu).getTime()) / 3600000 : 999;
    const relatif = U.formatWaktuRelatif(acuanWaktu);

    if (r.status === 'SUCCESS' && umurJam < 12) {
      titik.className = 'w-2.5 h-2.5 rounded-full bg-hijauStatus shrink-0';
      teks.textContent = 'Tarikan: ' + relatif;
    } else if ((r.status === 'PARTIAL' || r.status === 'RUNNING') && umurJam < 12) {
      titik.className = 'w-2.5 h-2.5 rounded-full bg-kuningStatus shrink-0';
      teks.textContent = r.status === 'RUNNING' ? 'Tarikan: berjalan' : 'Tarikan: parsial (' + relatif + ')';
    } else {
      titik.className = 'w-2.5 h-2.5 rounded-full bg-merahStatus shrink-0';
      teks.textContent = r.status === 'FAILED' ? 'Tarikan: gagal' : 'Tarikan: >12 jam';
    }
  }

  async function segarkanTarikanTerakhir(tampilkanToast) {
    try {
      state.tarikanTerakhir = await SB.ambilTarikanTerakhir();
      renderIndikatorTarikan();
      if (tampilkanToast) {
        const r = state.tarikanTerakhir;
        if (!r) {
          tampilkanNotif('Belum ada catatan tarikan otomatis pada tabel collector_runs.', 'kuning');
        } else {
          const waktu = U.formatWaktuRelatif(r.finished_at || r.started_at);
          const tipe = r.status === 'SUCCESS' ? 'hijau' : r.status === 'PARTIAL' ? 'kuning' : 'merah';
          tampilkanNotif(
            'Tarikan Terakhir: ' + r.status + ' (' + waktu + ') · ' + (r.new_videos || 0) + ' video baru · ' + (r.failed_jobs || 0) + ' gagal.',
            tipe
          );
        }
      }
    } catch (e) {
      if (tampilkanToast) tampilkanNotif('Gagal memeriksa status tarikan: ' + e.message, 'merah');
    }
  }

  /* =====================================================================
     KUNCI VIDEO 5 MENIT (ANTI SALING TINDIH VIA RPC SUPABASE)
     ===================================================================== */
  function catatAktivitasPengguna(bolehPerpanjang) {
    state.aktivitasTerakhirMs = Date.now();
    if (!bolehPerpanjang || state.menuAktif !== 'ruang-kerja') return;

    const v = ambilVideoAktif();
    if (!v || !dikunciOlehSaya(v)) return;

    if (Date.now() - state.perpanjanganTerakhirMs > 45000) {
      perpanjangKunciAktifDiam();
    }
  }

  async function kunciVideoDiServer(videoId) {
    const v = state.daftarVideo.find(function (x) { return x.id === videoId; });
    if (!v || v.status !== 'belum-dinilai') return { ok: true };

    try {
      const hasil = await SB.kunciVideo(videoId, state.sesi ? state.sesi.namaTampil : null);
      if (hasil && hasil.ok) {
        // Bersihkan penanda kunci milik sendiri di video lain secara lokal
        state.daftarVideo.forEach(function (item) {
          if (item.id !== videoId && state.sesi && item.lockedBy === state.sesi.userId) {
            item.lockedBy = null;
            item.lockedByLabel = null;
            item.lockedAt = null;
            item.lockExpiresAt = null;
          }
        });
        v.lockedBy = hasil.locked_by;
        v.lockedByLabel = hasil.locked_by_label;
        v.lockedAt = hasil.locked_at;
        v.lockExpiresAt = hasil.lock_expires_at;
        state.perpanjanganTerakhirMs = Date.now();
        return hasil;
      }

      if (hasil && hasil.status === 'DIKUNCI_ORANG_LAIN') {
        v.lockedBy = hasil.locked_by;
        v.lockedByLabel = hasil.locked_by_label;
        v.lockedAt = hasil.locked_at;
        v.lockExpiresAt = hasil.lock_expires_at;
      }
      return hasil || { ok: false, status: 'GAGAL' };
    } catch (e) {
      tampilkanNotif('Tidak dapat mengunci video: ' + e.message, 'merah');
      return { ok: false, status: 'GALAT' };
    }
  }

  async function perpanjangKunciAktifDiam() {
    if (state.menuAktif !== 'ruang-kerja') return;
    const v = ambilVideoAktif();
    if (!v || !dikunciOlehSaya(v)) return;

    state.perpanjanganTerakhirMs = Date.now();
    try {
      const hasil = await SB.perpanjangKunciVideo(v.id);
      if (hasil && hasil.ok) {
        v.lockExpiresAt = hasil.lock_expires_at;
        perbaruiTampilanCountdownDOM();
      } else if (hasil && hasil.status === 'KUNCI_SUDAH_LEPAS') {
        v.lockedBy = null;
        v.lockedByLabel = null;
        v.lockedAt = null;
        v.lockExpiresAt = null;
        renderBarKunci();
        renderDaftarAntreanSemuaWadah();
        tampilkanNotif('Kunci pengerjaan Anda pada video ini telah dilepas.', 'kuning');
      }
    } catch (e) {}
  }

  async function lepasKunciManual(videoId, olehAdmin) {
    const v = state.daftarVideo.find(function (x) { return x.id === videoId; });
    if (!v) return;
    const pemegangLama = v.lockedByLabel || 'rekan tim';

    try {
      const hasil = await SB.lepasKunciVideo(videoId);
      if (hasil && hasil.ok) {
        v.lockedBy = null;
        v.lockedByLabel = null;
        v.lockedAt = null;
        v.lockExpiresAt = null;
        tambahLog('Melepas kunci pada "' + v.judul.slice(0, 36) + '…".');
        tampilkanNotif(
          olehAdmin
            ? 'Kunci milik ' + pemegangLama + ' berhasil dilepas.'
            : 'Kunci pengerjaan dilepas. Video kembali ke antrean bebas.',
          'hijau'
        );
        renderBarKunci();
        renderDaftarAntreanSemuaWadah();
        perbaruiLencanaNavigasi();
      } else {
        tampilkanNotif('Anda tidak memiliki izin melepas kunci milik anggota lain.', 'kuning');
      }
    } catch (e) {
      tampilkanNotif('Gagal melepas kunci: ' + e.message, 'merah');
    }
  }

  function mulaiTimerBerkala() {
    hentikanTimerBerkala();

    // Hitung mundur 1 detik di layar (tanpa membebani server)
    timerCountdown = setInterval(function () {
      let adaKedaluwarsa = false;
      state.daftarVideo.forEach(function (v) {
        if (v.lockedBy && v.lockExpiresAt && sisaKunciDetik(v) <= 0) {
          const punyaSaya = state.sesi && v.lockedBy === state.sesi.userId;
          v.lockedBy = null;
          v.lockedByLabel = null;
          v.lockedAt = null;
          v.lockExpiresAt = null;
          adaKedaluwarsa = true;
          if (punyaSaya) {
            tampilkanNotif('Kunci 5 menit habis otomatis karena tidak ada aktivitas.', 'kuning');
          }
        }
      });

      if (adaKedaluwarsa) {
        renderBarKunci();
        renderDaftarAntreanSemuaWadah();
        perbaruiLencanaNavigasi();
      } else {
        perbaruiTampilanCountdownDOM();
      }
    }, 1000);

    // Perpanjang kunci otomatis tiap 60 detik selama layar aktif atau video diputar
    timerPerpanjang = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      const masihAktif = Date.now() - state.aktivitasTerakhirMs < 180000 || YT.sedangMemutar();
      if (masihAktif) {
        perpanjangKunciAktifDiam();
      }
    }, 60000);

    // Sinkronisasi ringan status antrean & kunci rekan setiap 30 detik
    timerSinkron = setInterval(function () {
      if (document.visibilityState === 'visible' && state.sesi && !state.sedangMenyimpan) {
        muatUlangDataRingan();
      }
    }, 30000);
  }

  function hentikanTimerBerkala() {
    if (timerCountdown) clearInterval(timerCountdown);
    if (timerPerpanjang) clearInterval(timerPerpanjang);
    if (timerSinkron) clearInterval(timerSinkron);
    timerCountdown = null;
    timerPerpanjang = null;
    timerSinkron = null;
  }

  function perbaruiTampilanCountdownDOM() {
    document.querySelectorAll('[data-countdown-id]').forEach(function (el) {
      const id = el.getAttribute('data-countdown-id');
      const v = state.daftarVideo.find(function (item) { return item.id === id; });
      if (v && sedangTerkunci(v)) {
        el.textContent = U.formatMenitDetik(sisaKunciDetik(v));
      }
    });
  }

  /* =====================================================================
     PEMUATAN & PEMILIHAN VIDEO
     ===================================================================== */
  function muatFormDariVideo(v) {
    state.deskripsiDiperluas = false;
    state.sesiDijeda = false;

    if (!v) {
      state.formLabel = '';
      state.formPembedaAman = '';
      state.formKutipanBukti = '';
      state.formFaktaSebenarnya = '';
      return;
    }

    if (state.menuAktif === 'verifikasi') {
      const rev = v.reviewAktif;
      state.formStatusVerifikasi = (rev && rev.verification_status && rev.verification_status !== 'MENUNGGU_VERIFIKASI')
        ? rev.verification_status
        : 'DISETUJUI_VALID';
      state.formCatatanVerifikasi = (rev && rev.verification_note) || '';
      return;
    }

    const draf = ambilDrafVideo(v.id);
    if (v.status === 'belum-dinilai' && draf) {
      state.formLabel = draf.formLabel || '';
      state.formPembedaAman = draf.formPembedaAman || '';
      state.formKutipanBukti = draf.formKutipanBukti || '';
      state.formFaktaSebenarnya = draf.formFaktaSebenarnya || '';
      v.penandaMenit = normalisasiPenanda(draf.penandaMenit);
      return;
    }

    const rev = v.reviewAktif;
    if (rev) {
      state.formLabel = rev.content_label || '';
      state.formPembedaAman = rev.safe_subtype || '';
      state.formKutipanBukti = rev.evidence_quote || '';
      state.formFaktaSebenarnya = rev.actual_fact || '';
    } else {
      state.formLabel = '';
      state.formPembedaAman = '';
      state.formKutipanBukti = '';
      state.formFaktaSebenarnya = '';
    }
  }

  function sinkronkanPemutarDenganVideoAktif(paksaMuat, putarLangsung) {
    const v = ambilVideoAktif();
    const blokPemutar = document.getElementById('blokPemutarUtama');
    const overlayGalat = document.getElementById('overlayGalatYoutube');
    const barisTandai = document.getElementById('barisAksiTandai');
    const btnJedaDesktop = document.getElementById('tombolJedaSesiDesktop');

    if (!v || state.menuAktif === 'rekapitulasi') {
      if (blokPemutar) blokPemutar.classList.add('hidden');
      YT.jeda();
      return;
    }

    if (blokPemutar) blokPemutar.classList.remove('hidden');
    if (overlayGalat) overlayGalat.classList.add('hidden');

    const modeVerif = state.menuAktif === 'verifikasi';
    if (barisTandai) barisTandai.classList.toggle('hidden', modeVerif);
    if (btnJedaDesktop) btnJedaDesktop.classList.toggle('hidden', modeVerif);

    if (paksaMuat || state.youtubeIdTerpasang !== v.youtubeVideoId) {
      const draf = !modeVerif ? ambilDrafVideo(v.id) : null;
      const mulaiDetik = draf && draf.waktuJeda > 0 ? draf.waktuJeda : 0;
      state.youtubeIdTerpasang = v.youtubeVideoId;
      state.waktuSekarang = mulaiDetik;
      state.durasiSekarang = v.durasi || 0;
      YT.muatVideo(v.youtubeVideoId, mulaiDetik, Boolean(putarLangsung));
    }

    renderBarKunci();
    renderPinGarisWaktu();
    perbaruiProgresPemutarDOM();
    perbaruiTombolJedaSesiDOM();
  }

  async function pilihVideoDiRuangKerja(videoId, lewatiKunci) {
    const target = state.daftarVideo.find(function (x) { return x.id === videoId; });
    if (!target) return;

    if (dikunciOrangLain(target)) {
      tampilkanNotif(
        'Video ini sedang dikerjakan oleh ' + (target.lockedByLabel || 'rekan tim') + ' (' + U.formatMenitDetik(sisaKunciDetik(target)) + ').',
        'kuning'
      );
      return;
    }

    if (target.status === 'belum-dinilai' && !lewatiKunci) {
      const hasilKunci = await kunciVideoDiServer(target.id);
      if (!hasilKunci.ok) {
        if (hasilKunci.status === 'DIKUNCI_ORANG_LAIN') {
          tampilkanNotif(
            'Video baru saja dikunci oleh ' + (target.lockedByLabel || 'rekan tim') + '.',
            'kuning'
          );
          renderDaftarAntreanSemuaWadah();
        }
        return;
      }
      tambahLog('Membuka & mengunci video "' + target.judul.slice(0, 34) + '…" selama 5 menit.');
    } else {
      tambahLog('Membuka video "' + target.judul.slice(0, 34) + '…".');
    }

    state.videoAktifRuangKerja = target.id;
    muatFormDariVideo(target);
    tutupLaciAntrean();
    renderLayarKerja(true);
  }

  function pilihVideoDiVerifikasi(videoId) {
    const target = state.daftarVideo.find(function (x) { return x.id === videoId; });
    if (!target) return;
    state.videoAktifVerifikasi = target.id;
    muatFormDariVideo(target);
    tutupLaciAntrean();
    renderLayarKerja(true);
  }

  async function pilihVideoDefaultRuangKerja() {
    const aktif = state.daftarVideo.find(function (v) { return v.id === state.videoAktifRuangKerja; });
    if (aktif && !dikunciOrangLain(aktif)) {
      if (aktif.status === 'belum-dinilai' && !dikunciOlehSaya(aktif)) {
        await kunciVideoDiServer(aktif.id);
      }
      muatFormDariVideo(aktif);
      return;
    }

    // Prioritaskan video kosong yang sudah dikunci saya, lalu antrean utama terprioritas
    const antreanPrioritas = ambilAntreanUtama();
    const kandidat =
      state.daftarVideo.find(function (v) { return v.status === 'belum-dinilai' && dikunciOlehSaya(v); }) ||
      antreanPrioritas[0] ||
      state.daftarVideo.find(function (v) { return v.status === 'belum-dinilai' && !dikunciOrangLain(v); }) ||
      state.daftarVideo[0] ||
      null;

    if (!kandidat) {
      state.videoAktifRuangKerja = null;
      return;
    }

    if (kandidat.status === 'belum-dinilai') {
      const hasil = await kunciVideoDiServer(kandidat.id);
      if (!hasil.ok) {
        // Coba cari video bebas berikutnya jika sempat terkunci rekan
        const alternatif = state.daftarVideo.find(function (v) {
          return v.id !== kandidat.id && v.status === 'belum-dinilai' && !dikunciOrangLain(v);
        });
        if (alternatif) {
          await kunciVideoDiServer(alternatif.id);
          state.videoAktifRuangKerja = alternatif.id;
          muatFormDariVideo(alternatif);
          return;
        }
      } else {
        tambahLog('Mengunci otomatis antrean kosong pertama: "' + kandidat.judul.slice(0, 34) + '…".');
      }
    }

    state.videoAktifRuangKerja = kandidat.id;
    muatFormDariVideo(kandidat);
  }

  function pilihVideoDefaultVerifikasi() {
    const daftar = state.daftarVideo.filter(function (v) { return v.status === 'menunggu-verifikasi'; });
    const masihAda = daftar.find(function (v) { return v.id === state.videoAktifVerifikasi; });
    state.videoAktifVerifikasi = masihAda ? masihAda.id : (daftar.length > 0 ? daftar[0].id : null);
    muatFormDariVideo(ambilVideoAktif());
  }

  async function muatSemuaDataAwal() {
    const memuat = document.getElementById('layarMemuat');
    const seksiKerja = document.getElementById('seksiKerja');
    const seksiRekap = document.getElementById('seksiRekapitulasi');

    if (memuat) memuat.classList.remove('hidden');
    if (seksiKerja) seksiKerja.classList.add('hidden');
    if (seksiRekap) seksiRekap.classList.add('hidden');

    try {
      const dataMentah = await SB.ambilSemuaDataKerja();
      gabungkanDataSupabase(dataMentah);
      renderIndikatorTarikan();
      perbaruiLencanaNavigasi();
      lengkapiNamaKanalOembed();

      if (state.menuAktif === 'ruang-kerja') {
        await pilihVideoDefaultRuangKerja();
      } else if (state.menuAktif === 'verifikasi') {
        pilihVideoDefaultVerifikasi();
      }

      if (memuat) memuat.classList.add('hidden');
      renderSesuaiMenuAktif(true);
    } catch (e) {
      if (memuat) memuat.classList.add('hidden');
      if (e.kode === 'SESI_HABIS') {
        tampilkanLayarLogin('Sesi login telah berakhir. Silakan masuk kembali.');
        return;
      }
      tampilkanNotif('Gagal memuat data dari Supabase: ' + e.message, 'merah');
    }
  }

  async function muatUlangDataRingan() {
    try {
      const vAktifSebelum = ambilVideoAktif();
      const penandaLokalSebelum = vAktifSebelum && vAktifSebelum.status === 'belum-dinilai'
        ? vAktifSebelum.penandaMenit
        : null;

      const dataMentah = await SB.ambilSemuaDataKerja();
      gabungkanDataSupabase(dataMentah);
      lengkapiNamaKanalOembed();

      // Pertahankan penanda menit yang sedang disunting pada video aktif
      if (vAktifSebelum && penandaLokalSebelum) {
        const vBaru = state.daftarVideo.find(function (x) { return x.id === vAktifSebelum.id; });
        if (vBaru && vBaru.status === 'belum-dinilai') {
          vBaru.penandaMenit = penandaLokalSebelum;
        }
      }

      renderIndikatorTarikan();
      perbaruiLencanaNavigasi();

      if (state.menuAktif === 'rekapitulasi') {
        renderMenuRekapitulasi();
      } else {
        renderBarKunci();
        renderDaftarAntreanSemuaWadah();
      }
    } catch (e) {
      if (e.kode === 'SESI_HABIS') {
        tampilkanLayarLogin('Sesi login telah berakhir. Silakan masuk kembali.');
      }
    }
  }

  /* =====================================================================
     NAVIGASI 3 MENU UTAMA
     ===================================================================== */
  function perbaruiLencanaNavigasi() {
    const jmlAntrean = ambilAntreanUtama().length;
    const jmlVerif = state.daftarVideo.filter(function (v) { return v.status === 'menunggu-verifikasi'; }).length;
    const jmlRekap = state.daftarVideo.filter(function (v) { return v.status === 'valid-bermasalah'; }).length;

    const petaAngka = {
      lencanaDesktopRuangKerja: jmlAntrean,
      lencanaHpRuangKerja: jmlAntrean,
      lencanaDesktopVerifikasi: jmlVerif,
      lencanaHpVerifikasi: jmlVerif,
      lencanaDesktopRekapitulasi: jmlRekap,
      lencanaHpRekapitulasi: jmlRekap,
    };

    Object.keys(petaAngka).forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(petaAngka[id]);
    });

    // Gaya tab aktif Desktop
    [
      { id: 'navDesktopRuangKerja', menu: 'ruang-kerja' },
      { id: 'navDesktopVerifikasi', menu: 'verifikasi' },
      { id: 'navDesktopRekapitulasi', menu: 'rekapitulasi' },
    ].forEach(function (item) {
      const el = document.getElementById(item.id);
      if (!el) return;
      const aktif = state.menuAktif === item.menu;
      el.className = 'nav-utama-btn px-3.5 py-1.5 rounded-lg text-sm font-semibold transition flex items-center gap-2 ' +
        (aktif ? 'bg-white text-biruUtama shadow-sm' : 'text-teksSekunder hover:text-teksUtama');
    });

    // Gaya tab aktif HP
    [
      { id: 'navHpRuangKerja', menu: 'ruang-kerja' },
      { id: 'navHpVerifikasi', menu: 'verifikasi' },
      { id: 'navHpRekapitulasi', menu: 'rekapitulasi' },
    ].forEach(function (item) {
      const el = document.getElementById(item.id);
      if (!el) return;
      const aktif = state.menuAktif === item.menu;
      el.className = 'nav-hp-btn flex flex-col items-center justify-center gap-0.5 relative transition ' +
        (aktif ? 'text-biruUtama bg-biruMuda/50' : 'text-teksSekunder');
    });
  }

  async function pindahMenuUtama(menu) {
    if (state.menuAktif === menu) return;
    YT.jeda();
    state.menuAktif = menu;
    tutupLaciAntrean();

    if (menu === 'ruang-kerja') {
      await pilihVideoDefaultRuangKerja();
    } else if (menu === 'verifikasi') {
      pilihVideoDefaultVerifikasi();
    }

    perbaruiLencanaNavigasi();
    renderSesuaiMenuAktif(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderSesuaiMenuAktif(paksaMuatVideo) {
    const seksiKerja = document.getElementById('seksiKerja');
    const seksiRekap = document.getElementById('seksiRekapitulasi');

    perbaruiLencanaNavigasi();

    if (state.menuAktif === 'rekapitulasi') {
      if (seksiKerja) seksiKerja.classList.add('hidden');
      if (seksiRekap) seksiRekap.classList.remove('hidden');
      YT.jeda();
      renderMenuRekapitulasi();
      return;
    }

    if (seksiRekap) seksiRekap.classList.add('hidden');
    if (seksiKerja) seksiKerja.classList.remove('hidden');
    renderLayarKerja(Boolean(paksaMuatVideo));
  }

  /* =====================================================================
     RENDER PEMUTAR (BAR KUNCI, PIN GARIS WAKTU, PROGRES)
     ===================================================================== */
  function renderBarKunci() {
    const bar = document.getElementById('barInfoKunci');
    if (!bar) return;
    const v = ambilVideoAktif();

    if (state.menuAktif === 'ruang-kerja' && v && v.status === 'belum-dinilai' && dikunciOlehSaya(v)) {
      bar.classList.remove('hidden');
      bar.innerHTML =
        '<div class="flex items-center gap-2 min-w-0">' +
          '<span class="w-2 h-2 rounded-full bg-biruUtama animate-pulse shrink-0"></span>' +
          '<span class="font-semibold text-biruUtama truncate">' +
            'Terkunci untuk Anda · <span data-countdown-id="' + U.escapeHtml(v.id) + '" class="font-mono font-bold">' + U.formatMenitDetik(sisaKunciDetik(v)) + '</span>' +
          '</span>' +
        '</div>' +
        '<button type="button" data-lepas-kunci="' + U.escapeHtml(v.id) + '" class="px-2.5 py-1 rounded-lg bg-white border border-biruMudaPekat text-teksSekunder hover:text-merahStatus font-semibold shrink-0 transition">' +
          'Lepas Kunci' +
        '</button>';

      const btn = bar.querySelector('[data-lepas-kunci]');
      if (btn) {
        btn.addEventListener('click', function () { lepasKunciManual(v.id, false); });
      }
    } else {
      bar.classList.add('hidden');
      bar.innerHTML = '';
    }
  }

  function renderPinGarisWaktu() {
    const wadah = document.getElementById('wadahPinGarisWaktu');
    const teksJml = document.getElementById('teksJumlahPin');
    const v = ambilVideoAktif();
    if (!wadah || !v) return;

    const daftar = v.penandaMenit || [];
    if (teksJml) teksJml.textContent = daftar.length + ' penanda menit';

    const durasi = state.durasiSekarang > 0 ? state.durasiSekarang : (v.durasi || 0);
    if (!durasi || daftar.length === 0) {
      wadah.innerHTML = '';
      return;
    }

    wadah.innerHTML = daftar.map(function (p) {
      const pos = Math.min(99, Math.max(1, (p.detik / durasi) * 100));
      const judul = 'Lompat ke ' + U.formatMenitDetik(p.detik) + (p.catatan ? ': ' + p.catatan : '');
      return '<button type="button" data-lompat-detik="' + p.detik + '" title="' + U.escapeHtml(judul) + '" style="left:' + pos + '%" ' +
        'class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-amber-400 border-2 border-white shadow hover:scale-125 transition z-10"></button>';
    }).join('');

    wadah.querySelectorAll('[data-lompat-detik]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const d = Number(btn.getAttribute('data-lompat-detik'));
        YT.lompatKeDetik(d, true);
        catatAktivitasPengguna(true);
      });
    });
  }

  function perbaruiProgresPemutarDOM() {
    const v = ambilVideoAktif();
    const durasi = state.durasiSekarang > 0 ? state.durasiSekarang : (v ? v.durasi : 0);
    const persen = durasi > 0 ? Math.min(100, Math.max(0, (state.waktuSekarang / durasi) * 100)) : 0;

    const bar = document.getElementById('barProgresVideo');
    const teksWaktu = document.getElementById('teksWaktuVideo');
    const labelTandai = document.getElementById('labelMenitTombolTandai');

    if (bar) bar.style.width = persen + '%';
    if (teksWaktu) {
      teksWaktu.textContent = U.formatMenitDetik(state.waktuSekarang) + ' / ' + (durasi > 0 ? U.formatMenitDetik(durasi) : '--:--');
    }
    if (labelTandai) {
      labelTandai.textContent = U.formatMenitDetik(state.waktuSekarang);
    }
  }

  function perbaruiTombolJedaSesiDOM() {
    const dBtn = document.getElementById('tombolJedaSesiDesktop');
    const hBtn = document.getElementById('tombolJedaSesiHp');
    const pill = document.getElementById('statusPemutarPill');

    if (dBtn) dBtn.textContent = state.sesiDijeda ? 'Lanjutkan Sesi' : 'Jeda Sesi';
    if (hBtn) hBtn.textContent = state.sesiDijeda ? 'Lanjut' : 'Jeda';
    if (pill) {
      if (state.sesiDijeda) {
        pill.textContent = 'Sesi Dijeda · Draf Tersimpan';
      } else if (YT.sedangMemutar()) {
        pill.textContent = 'Sedang Diputar · YouTube Resmi';
      } else {
        pill.textContent = 'Pemutar Resmi YouTube';
      }
    }
  }

  /* =====================================================================
     RENDER LAYAR KERJA (MENU 1 RUANG KERJA & MENU 2 VERIFIKASI)
     ===================================================================== */
  function renderLayarKerja(paksaMuatVideo) {
    const v = ambilVideoAktif();
    const modeVerif = state.menuAktif === 'verifikasi';
    const kotakKosong = document.getElementById('kotakKosongKerja');
    const slotInfo = document.getElementById('slotInfoVideo');
    const slotBawah = document.getElementById('slotKontenBawah');
    const judulAntrean = document.getElementById('judulAntreanDesktop');
    const barMobile = document.getElementById('infoBarCepatMobile');
    const btnLaci = document.getElementById('tombolBukaLaciAntrean');

    // Update label bar atas HP/Tablet & judul antrean desktop
    if (modeVerif) {
      const jmlVerif = state.daftarVideo.filter(function (x) { return x.status === 'menunggu-verifikasi'; }).length;
      if (judulAntrean) judulAntrean.textContent = 'Antrean Menunggu Verifikasi (' + jmlVerif + ')';
      if (barMobile) barMobile.innerHTML = '<span class="font-semibold text-teksUtama">Menu Verifikator</span> · Validasi penilaian tim';
      if (btnLaci) btnLaci.textContent = 'Antrean Verifikasi (' + jmlVerif + ')';
    } else {
      const jmlKosong = state.daftarVideo.filter(function (x) { return x.status === 'belum-dinilai' && !dikunciOrangLain(x); }).length;
      if (judulAntrean) judulAntrean.textContent = 'Daftar Antrean Ruang Kerja';
      if (barMobile) barMobile.innerHTML = '<span class="font-semibold text-teksUtama">Ruang Kerja Tim</span> · Langsung putar &amp; nilai';
      if (btnLaci) btnLaci.textContent = 'Ganti Video · Antrean (' + jmlKosong + ')';
    }

    renderDaftarAntreanSemuaWadah();

    // Cek hak akses Menu 2 (khusus Verifikator/Admin)
    if (modeVerif && state.sesi && !state.sesi.bisaVerifikasi) {
      sinkronkanPemutarDenganVideoAktif(false, false);
      const blokPemutar = document.getElementById('blokPemutarUtama');
      if (blokPemutar) blokPemutar.classList.add('hidden');
      if (slotInfo) slotInfo.innerHTML = '';
      if (slotBawah) slotBawah.innerHTML = '';
      if (kotakKosong) {
        kotakKosong.classList.remove('hidden');
        kotakKosong.innerHTML =
          '<p class="font-bold text-base text-teksUtama">Menu Verifikasi Khusus Verifikator &amp; Admin</p>' +
          '<p class="text-xs text-teksSekunder max-w-md mx-auto">Peran akun Anda saat ini adalah <strong>Anggota Tim</strong>. Silakan gunakan Menu <strong>Ruang Kerja</strong> untuk menonton, menandai menit, dan mengirim usulan penilaian awal.</p>';
      }
      return;
    }

    if (!v) {
      sinkronkanPemutarDenganVideoAktif(false, false);
      if (slotInfo) slotInfo.innerHTML = '';
      if (slotBawah) slotBawah.innerHTML = '';
      if (kotakKosong) {
        kotakKosong.classList.remove('hidden');
        kotakKosong.innerHTML = modeVerif
          ? '<p class="font-bold text-base text-teksUtama">Antrean Verifikasi Kosong</p><p class="text-xs text-teksSekunder">Semua usulan Hoaks &amp; Framing Insinuatif sudah selesai diverifikasi.</p>'
          : '<p class="font-bold text-base text-teksUtama">Belum Ada Video di Antrean</p><p class="text-xs text-teksSekunder">Anda dapat menambah tautan video manual lewat tombol <strong>+ Tautan</strong> di bilah atas atau menunggu jadwal penarikan otomatis.</p>';
      }
      return;
    }

    if (kotakKosong) kotakKosong.classList.add('hidden');
    sinkronkanPemutarDenganVideoAktif(paksaMuatVideo, false);
    renderInfoVideo();
    renderKontenBawah();
  }

  function renderInfoVideo() {
    const slot = document.getElementById('slotInfoVideo');
    const v = ambilVideoAktif();
    if (!slot || !v) return;

    const tautan = 'https://www.youtube.com/watch?v=' + encodeURIComponent(v.youtubeVideoId);
    const labelSumber =
      v.filterStatus === 'MANUAL_ADDED' ? 'Manual' :
      v.filterStatus === 'PASSED_AI_GUARD' ? 'Cek AI' :
      v.filterStatus === 'PASSED_STRONG_ALIAS' ? 'Cocok Kuat' : 'Lolos Aturan';

    slot.innerHTML =
      '<div class="bg-white rounded-2xl border border-garis p-4 shadow-sm">' +
        '<div class="flex flex-wrap items-start justify-between gap-2">' +
          '<h2 class="font-bold text-base sm:text-lg text-teksUtama leading-snug">' + U.escapeHtml(v.judul) + '</h2>' +
          '<div class="flex items-center gap-1.5 shrink-0">' +
            '<span class="px-2 py-0.5 rounded-full bg-biruMuda text-biruUtama text-[11px] font-semibold">' + U.escapeHtml(labelSumber) + '</span>' +
            (v.berisiko ? '<span class="px-2.5 py-0.5 rounded-full bg-red-50 border border-red-200 text-merahStatus text-[11px] font-bold">Potensi Risiko</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-teksSekunder mt-2">' +
          '<span class="font-semibold text-teksUtama">' + U.escapeHtml(v.kanal) + '</span>' +
          '<span>•</span>' +
          '<span>' + U.escapeHtml(U.formatAngkaViews(v.viewCount)) + '</span>' +
          '<span>•</span>' +
          '<span>' + U.escapeHtml(U.formatTanggalIndonesia(v.publishedAt)) + '</span>' +
          '<a href="' + tautan + '" target="_blank" rel="noopener noreferrer" class="text-biruUtama hover:underline font-semibold ml-auto">Buka di YouTube ↗</a>' +
        '</div>' +
        '<div class="mt-3 pt-3 border-t border-garis">' +
          '<p id="teksDeskripsiVideo" class="text-xs sm:text-sm text-teksSekunder leading-relaxed whitespace-pre-line ' + (state.deskripsiDiperluas ? '' : 'baris-maks-2') + '">' +
            U.escapeHtml(v.deskripsi) +
          '</p>' +
          '<button id="tombolToggleDeskripsi" type="button" class="text-xs font-semibold text-biruUtama mt-1 hover:underline">' +
            (state.deskripsiDiperluas ? 'Sembunyikan deskripsi' : 'Lihat selengkapnya') +
          '</button>' +
        '</div>' +
      '</div>';

    const btnDesc = document.getElementById('tombolToggleDeskripsi');
    if (btnDesc) {
      btnDesc.addEventListener('click', function () {
        state.deskripsiDiperluas = !state.deskripsiDiperluas;
        renderInfoVideo();
      });
    }
  }

  /* =====================================================================
     RENDER KONTEN BAWAH: LACI AKORDEON & PANEL PENILAIAN / VERIFIKASI
     ===================================================================== */
  function renderKontenBawah() {
    const slot = document.getElementById('slotKontenBawah');
    const v = ambilVideoAktif();
    if (!slot || !v) return;

    if (state.menuAktif === 'verifikasi') {
      renderKontenBawahVerifikasi(slot, v);
      return;
    }
    renderKontenBawahRuangKerja(slot, v);
  }

  function renderKontenBawahRuangKerja(slot, v) {
    const teksPrompt = U.buatTeksPromptGemini(v, v.daftarTokoh);
    const sudahDinilai = v.status !== 'belum-dinilai';
    const bisaUbahReview =
      !sudahDinilai ||
      (v.reviewAktif && state.sesi && (v.reviewAktif.reviewer_id === state.sesi.userId || state.sesi.adalahAdmin));

    const daftarPenandaHtml = v.penandaMenit.length === 0
      ? '<p class="text-xs text-teksSekunder py-2">Belum ada penanda menit. Tekan tombol <strong>⚑ Tandai Menit</strong> saat menonton.</p>'
      : v.penandaMenit.map(function (p, idx) {
          return '<div class="flex items-center gap-2">' +
            '<button type="button" data-lompat-penanda="' + p.detik + '" class="px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-300 text-kuningStatus font-mono text-xs font-bold shrink-0 hover:bg-amber-100 transition">' +
              U.formatMenitDetik(p.detik) +
            '</button>' +
            '<input type="text" data-ubah-catatan="' + idx + '" value="' + U.escapeHtml(p.catatan) + '" placeholder="Catatan singkat titik waktu ini…" ' +
              'class="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-garis focus:outline-none focus:border-biruUtama" />' +
            '<button type="button" data-hapus-penanda="' + idx + '" aria-label="Hapus penanda" class="w-8 h-8 rounded-lg text-teksSekunder hover:text-merahStatus hover:bg-red-50 shrink-0">✕</button>' +
          '</div>';
        }).join('');

    const daftarLogHtml = state.logSesi.length === 0
      ? '<p class="text-xs text-teksSekunder">Belum ada aktivitas sesi.</p>'
      : state.logSesi.map(function (l) {
          return '<div class="text-xs flex gap-2">' +
            '<span class="font-mono text-teksSekunder shrink-0">' + U.escapeHtml(l.jam) + '</span>' +
            '<span class="text-teksUtama">' + U.escapeHtml(l.teks) + '</span>' +
          '</div>';
        }).join('');

    const daftarLabel = [
      { kode: 'HOAKS', nama: 'Hoaks' },
      { kode: 'FRAMING_INSINUATIF', nama: 'Framing Insinuatif' },
      { kode: 'KONTEN_AMAN', nama: 'Konten Aman' },
      { kode: 'TIDAK_RELEVAN', nama: 'Tidak Relevan' },
    ];

    const tombolLabelHtml = daftarLabel.map(function (item) {
      const aktif = state.formLabel === item.kode;
      let gaya = 'border-garis bg-kanvas text-teksUtama hover:bg-biruMuda';
      if (aktif) {
        gaya =
          item.kode === 'HOAKS' ? 'border-merahStatus bg-merahStatus text-white' :
          item.kode === 'FRAMING_INSINUATIF' ? 'border-kuningStatus bg-kuningStatus text-white' :
          item.kode === 'KONTEN_AMAN' ? 'border-hijauStatus bg-hijauStatus text-white' :
          'border-teksUtama bg-teksUtama text-white';
      }
      return '<button type="button" data-pilih-label="' + item.kode + '" ' + (!bisaUbahReview ? 'disabled ' : '') +
        'class="min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition disabled:opacity-60 ' + gaya + '">' +
        item.nama +
      '</button>';
    }).join('');

    const daftarPembedaAman = [
      { kode: 'BERITA_FAKTUAL', nama: 'Berita Faktual' },
      { kode: 'OPINI_KRITIK_SAH', nama: 'Opini & Kritik Sah' },
      { kode: 'KANAL_RESMI', nama: 'Kanal Resmi' },
    ];

    const kotakPembedaHtml = state.formLabel === 'KONTEN_AMAN'
      ? '<div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">' +
          '<p class="text-xs font-semibold text-hijauStatus">Pilih Pembeda Ringan (wajib saat mengirim Konten Aman):</p>' +
          '<div class="flex flex-wrap gap-2">' +
            daftarPembedaAman.map(function (p) {
              const on = state.formPembedaAman === p.kode;
              return '<button type="button" data-pilih-pembeda="' + p.kode + '" class="px-3 py-1.5 rounded-lg text-xs font-semibold border transition ' +
                (on ? 'bg-hijauStatus text-white border-hijauStatus' : 'bg-white text-hijauStatus border-emerald-300 hover:bg-emerald-100') + '">' +
                p.nama +
              '</button>';
            }).join('') +
          '</div>' +
        '</div>'
      : '';

    const kotakBuktiHtml = (state.formLabel === 'HOAKS' || state.formLabel === 'FRAMING_INSINUATIF')
      ? '<div class="space-y-3 pt-1">' +
          '<div>' +
            '<div class="flex items-center justify-between mb-1">' +
              '<label for="inputKutipanBukti" class="text-xs font-bold text-teksUtama">Kutipan Bukti <span class="text-merahStatus">*</span></label>' +
              '<button id="tombolAmbilBuktiPenanda" type="button" class="text-xs font-semibold text-biruUtama hover:underline">+ Ambil dari Penanda Menit</button>' +
            '</div>' +
            '<textarea id="inputKutipanBukti" rows="2" placeholder="Tuliskan kutipan ucapan/teks layar yang bermasalah…" class="w-full px-3 py-2.5 text-sm rounded-xl border border-garis focus:outline-none focus:border-biruUtama">' +
              U.escapeHtml(state.formKutipanBukti) +
            '</textarea>' +
          '</div>' +
          '<div>' +
            '<label for="inputFaktaSebenarnya" class="block text-xs font-bold text-teksUtama mb-1">Fakta Sebenarnya <span class="text-merahStatus">*</span></label>' +
            '<textarea id="inputFaktaSebenarnya" rows="2" placeholder="Tuliskan klarifikasi singkat berbasis sumber resmi…" class="w-full px-3 py-2.5 text-sm rounded-xl border border-garis focus:outline-none focus:border-biruUtama">' +
              U.escapeHtml(state.formFaktaSebenarnya) +
            '</textarea>' +
          '</div>' +
        '</div>'
      : '';

    const infoStatusTersimpan = sudahDinilai && v.reviewAktif
      ? '<div class="p-3 rounded-xl bg-biruMuda border border-biruMudaPekat text-xs text-teksUtama flex flex-wrap items-center justify-between gap-2">' +
          '<span>Status tersimpan: <strong>' + U.escapeHtml(U.labelKontenRamah(v.reviewAktif.content_label)) + '</strong>' +
            (v.reviewAktif.verification_status ? ' · ' + U.escapeHtml(U.labelVerifikasiRamah(v.reviewAktif.verification_status)) : '') +
          '</span>' +
          (!bisaUbahReview ? '<span class="text-teksSekunder">Hanya penulis awal atau Admin yang dapat mengubah usulan ini.</span>' : '') +
        '</div>'
      : '';

    slot.innerHTML =
      '<!-- Laci Buka-Tutup (Akordeon: 1 Laci Terbuka Sekali Jalan) -->' +
      '<div class="bg-white rounded-2xl border border-garis shadow-sm overflow-hidden divide-y divide-garis">' +
        '<!-- 1. Laci Prompt Analisa Gemini -->' +
        '<div>' +
          '<button type="button" data-toggle-laci="prompt" class="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-kanvas transition">' +
            '<span class="font-bold text-sm text-teksUtama">Prompt Analisa Gemini (Format Final 2 Jan 2027)</span>' +
            '<span class="text-xs font-semibold text-biruUtama shrink-0 ml-2">' + (state.laciTerbuka === 'prompt' ? 'Tutup ▲' : 'Buka ▼') + '</span>' +
          '</button>' +
          '<div class="laci-akordeon ' + (state.laciTerbuka === 'prompt' ? 'terbuka' : '') + '">' +
            '<div class="laci-akordeon-dalam">' +
              '<div class="px-4 pb-4 space-y-2.5">' +
                '<pre id="pratinjauPromptGemini" class="p-3 rounded-xl bg-kanvas border border-garis text-[11px] sm:text-xs text-teksUtama whitespace-pre-wrap font-sans leading-relaxed max-h-60 overflow-y-auto gulir-tipis m-0">' +
                  U.escapeHtml(teksPrompt) +
                '</pre>' +
                '<button id="tombolSalinPrompt" type="button" class="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-biruUtama hover:bg-biruHover text-white text-xs sm:text-sm font-semibold shadow-sm transition">Salin Prompt Gemini</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<!-- 2. Laci Penanda Menit -->' +
        '<div>' +
          '<button type="button" data-toggle-laci="penanda" class="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-kanvas transition">' +
            '<span class="font-bold text-sm text-teksUtama">Penanda Menit (' + v.penandaMenit.length + ')</span>' +
            '<span class="text-xs font-semibold text-biruUtama shrink-0 ml-2">' + (state.laciTerbuka === 'penanda' ? 'Tutup ▲' : 'Buka ▼') + '</span>' +
          '</button>' +
          '<div class="laci-akordeon ' + (state.laciTerbuka === 'penanda' ? 'terbuka' : '') + '">' +
            '<div class="laci-akordeon-dalam">' +
              '<div class="px-4 pb-4 space-y-2.5">' +
                '<p class="text-[11px] text-hijauStatus bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">Otomatis tersimpan ke Supabase (<code>human_reviews.marked_timestamps</code>) saat penilaian dikirim agar langsung terbaca Verifikator.</p>' +
                daftarPenandaHtml +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<!-- 3. Laci Log Sesi -->' +
        '<div>' +
          '<button type="button" data-toggle-laci="log" class="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-kanvas transition">' +
            '<span class="font-bold text-sm text-teksUtama">Log Sesi (' + state.logSesi.length + ')</span>' +
            '<span class="text-xs font-semibold text-biruUtama shrink-0 ml-2">' + (state.laciTerbuka === 'log' ? 'Tutup ▲' : 'Buka ▼') + '</span>' +
          '</button>' +
          '<div class="laci-akordeon ' + (state.laciTerbuka === 'log' ? 'terbuka' : '') + '">' +
            '<div class="laci-akordeon-dalam">' +
              '<div class="px-4 pb-4 space-y-1.5 max-h-48 overflow-y-auto gulir-tipis">' +
                daftarLogHtml +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<!-- Panel Penilaian Tim (Opsional saat menonton) -->' +
      '<div class="bg-white rounded-2xl border border-garis p-4 sm:p-5 shadow-sm space-y-4">' +
        '<div>' +
          '<h3 class="font-bold text-sm sm:text-base text-teksUtama">Panel Penilaian Tim</h3>' +
          '<p class="text-xs text-teksSekunder">Opsional saat menonton/menandai; validasi hanya aktif ketika tombol Kirim Penilaian ditekan.</p>' +
        '</div>' +
        infoStatusTersimpan +
        '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">' + tombolLabelHtml + '</div>' +
        kotakPembedaHtml +
        kotakBuktiHtml +
        '<div class="flex flex-wrap items-center gap-2 pt-2">' +
          '<button id="tombolKirimPenilaian" type="button" ' + (!bisaUbahReview || state.sedangMenyimpan ? 'disabled ' : '') +
            'class="min-h-[44px] flex-1 sm:flex-none px-5 rounded-xl bg-biruUtama hover:bg-biruHover disabled:opacity-60 text-white text-sm font-bold shadow-sm transition">' +
            (state.sedangMenyimpan ? 'Menyimpan…' : (sudahDinilai ? 'Perbarui Penilaian' : 'Kirim Penilaian')) +
          '</button>' +
          '<button id="tombolSalinLaporanKerja" type="button" class="min-h-[44px] px-4 rounded-xl border border-garis bg-white hover:bg-kanvas text-teksUtama text-sm font-semibold transition">Salin Laporan</button>' +
        '</div>' +
      '</div>';

    // Pasang pendengar acara
    slot.querySelectorAll('[data-toggle-laci]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nama = btn.getAttribute('data-toggle-laci');
        state.laciTerbuka = state.laciTerbuka === nama ? null : nama;
        renderKontenBawah();
      });
    });

    const btnSalinPrompt = document.getElementById('tombolSalinPrompt');
    if (btnSalinPrompt) {
      btnSalinPrompt.addEventListener('click', async function () {
        const ok = await U.salinTeks(U.buatTeksPromptGemini(v, v.daftarTokoh));
        tampilkanNotif(ok ? 'Prompt Analisa Gemini berhasil disalin!' : 'Gagal menyalin otomatis. Salin manual dari kotak teks.', ok ? 'hijau' : 'kuning');
        if (ok) tambahLog('Menyalin Prompt Analisa Gemini.');
      });
    }

    slot.querySelectorAll('[data-lompat-penanda]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        YT.lompatKeDetik(Number(btn.getAttribute('data-lompat-penanda')), true);
        catatAktivitasPengguna(true);
      });
    });

    slot.querySelectorAll('[data-ubah-catatan]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        const idx = Number(inp.getAttribute('data-ubah-catatan'));
        if (v.penandaMenit[idx]) {
          v.penandaMenit[idx].catatan = inp.value;
          simpanDrafVideoAktif();
          const pra = document.getElementById('pratinjauPromptGemini');
          if (pra) pra.textContent = U.buatTeksPromptGemini(v, v.daftarTokoh);
          renderPinGarisWaktu();
          catatAktivitasPengguna(true);
        }
      });
    });

    slot.querySelectorAll('[data-hapus-penanda]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const idx = Number(btn.getAttribute('data-hapus-penanda'));
        v.penandaMenit.splice(idx, 1);
        simpanDrafVideoAktif();
        renderPinGarisWaktu();
        renderKontenBawah();
      });
    });

    slot.querySelectorAll('[data-pilih-label]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const kode = btn.getAttribute('data-pilih-label');
        state.formLabel = state.formLabel === kode ? '' : kode;
        if (state.formLabel !== 'KONTEN_AMAN') state.formPembedaAman = '';
        simpanDrafVideoAktif();
        catatAktivitasPengguna(true);
        renderKontenBawah();
      });
    });

    slot.querySelectorAll('[data-pilih-pembeda]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.formPembedaAman = btn.getAttribute('data-pilih-pembeda');
        simpanDrafVideoAktif();
        catatAktivitasPengguna(true);
        renderKontenBawah();
      });
    });

    const btnAmbilBukti = document.getElementById('tombolAmbilBuktiPenanda');
    if (btnAmbilBukti) {
      btnAmbilBukti.addEventListener('click', function () {
        if (v.penandaMenit.length === 0) {
          tampilkanNotif('Belum ada penanda menit pada video ini.', 'kuning');
          return;
        }
        state.formKutipanBukti = v.penandaMenit.map(function (p) {
          return '[' + U.formatMenitDetik(p.detik) + '] ' + (p.catatan || 'Titik penting');
        }).join('\n');
        simpanDrafVideoAktif();
        const area = document.getElementById('inputKutipanBukti');
        if (area) area.value = state.formKutipanBukti;
        tampilkanNotif('Daftar penanda menit dimasukkan ke Kutipan Bukti.', 'hijau');
      });
    }

    const inputBukti = document.getElementById('inputKutipanBukti');
    if (inputBukti) {
      inputBukti.addEventListener('input', function () {
        state.formKutipanBukti = inputBukti.value;
        simpanDrafVideoAktif();
        catatAktivitasPengguna(true);
      });
    }

    const inputFakta = document.getElementById('inputFaktaSebenarnya');
    if (inputFakta) {
      inputFakta.addEventListener('input', function () {
        state.formFaktaSebenarnya = inputFakta.value;
        simpanDrafVideoAktif();
        catatAktivitasPengguna(true);
      });
    }

    const btnKirim = document.getElementById('tombolKirimPenilaian');
    if (btnKirim) {
      btnKirim.addEventListener('click', kirimPenilaianTim);
    }

    const btnSalinLaporan = document.getElementById('tombolSalinLaporanKerja');
    if (btnSalinLaporan) {
      btnSalinLaporan.addEventListener('click', async function () {
        const teks = U.buatFormatLaporan(v, {
          label: state.formLabel,
          safeSubtype: state.formPembedaAman,
          evidenceQuote: state.formKutipanBukti,
          actualFact: state.formFaktaSebenarnya,
        });
        const ok = await U.salinTeks(teks);
        tampilkanNotif(ok ? 'Format laporan berhasil disalin!' : 'Gagal menyalin laporan.', ok ? 'hijau' : 'kuning');
      });
    }
  }

  function renderKontenBawahVerifikasi(slot, v) {
    const rev = v.reviewAktif;
    const penanda = v.penandaMenit || [];
    const teksPrompt = U.buatTeksPromptGemini(v, v.daftarTokoh);

    const daftarPenandaHtml = penanda.length === 0
      ? '<p class="text-xs text-teksSekunder">Tidak ada penanda menit yang dilampirkan oleh Anggota Tim.</p>'
      : '<div class="space-y-2">' + penanda.map(function (p) {
          return '<button type="button" data-verif-lompat="' + p.detik + '" class="w-full text-left flex items-center gap-3 p-2.5 rounded-xl bg-white border border-amber-200 hover:border-biruUtama transition shadow-sm">' +
            '<span class="px-2.5 py-1 rounded-lg bg-kuningStatus text-white font-mono text-xs font-bold shrink-0">▶ ' + U.formatMenitDetik(p.detik) + '</span>' +
            '<span class="text-xs sm:text-sm text-teksUtama">' + U.escapeHtml(p.catatan || 'Titik waktu ditandai tim') + '</span>' +
          '</button>';
        }).join('') + '</div>';

    const opsiStatus = [
      { kode: 'DISETUJUI_VALID', nama: 'Disetujui / Valid' },
      { kode: 'DITOLAK_TIDAK_VALID', nama: 'Ditolak / Tidak Valid' },
      { kode: 'MENUNGGU_VERIFIKASI', nama: 'Menunggu Verifikasi' },
    ];

    const tombolStatusHtml = opsiStatus.map(function (st) {
      const aktif = state.formStatusVerifikasi === st.kode;
      let gaya = 'border-garis bg-kanvas text-teksUtama hover:bg-biruMuda';
      if (aktif) {
        gaya =
          st.kode === 'DISETUJUI_VALID' ? 'border-hijauStatus bg-hijauStatus text-white' :
          st.kode === 'DITOLAK_TIDAK_VALID' ? 'border-merahStatus bg-merahStatus text-white' :
          'border-kuningStatus bg-kuningStatus text-white';
      }
      return '<button type="button" data-status-verif="' + st.kode + '" class="min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition ' + gaya + '">' +
        st.nama +
      '</button>';
    }).join('');

    const badgeLabel = rev && rev.content_label === 'HOAKS'
      ? 'bg-red-50 text-merahStatus'
      : 'bg-amber-50 text-kuningStatus';

    slot.innerHTML =
      '<!-- Kotak Sorotan Penanda Menit dari Anggota Tim (marked_timestamps) -->' +
      '<div class="bg-amber-50/70 rounded-2xl border border-amber-200 p-4 space-y-2.5">' +
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
          '<h3 class="font-bold text-sm text-teksUtama">Penanda Menit dari Anggota Tim (Tersimpan di Supabase)</h3>' +
          '<span class="text-[11px] font-semibold text-kuningStatus">Klik menit untuk langsung lompat &amp; putar</span>' +
        '</div>' +
        daftarPenandaHtml +
      '</div>' +

      '<!-- Ringkasan Usulan Awal Anggota Tim (Hanya Baca / Tidak Tertimpa) -->' +
      '<div class="bg-white rounded-2xl border border-garis p-4 sm:p-5 shadow-sm space-y-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 border-b border-garis pb-2.5">' +
          '<h3 class="font-bold text-sm text-teksUtama">Usulan Awal Anggota Tim (Tidak Tertimpa)</h3>' +
          '<span class="px-2.5 py-1 rounded-full text-xs font-bold ' + badgeLabel + '">' +
            U.escapeHtml(U.labelKontenRamah(rev ? rev.content_label : '')) +
          '</span>' +
        '</div>' +
        '<div class="text-xs text-teksSekunder">Diperbarui pada: <strong class="text-teksUtama">' + U.escapeHtml(U.formatTanggalIndonesia(rev ? rev.updated_at : '')) + '</strong></div>' +
        '<div class="p-3 rounded-xl bg-kanvas border border-garis text-xs sm:text-sm space-y-1">' +
          '<p class="font-bold text-teksUtama">Kutipan Bukti:</p>' +
          '<p class="text-teksSekunder whitespace-pre-line">' + U.escapeHtml((rev && rev.evidence_quote) || '-') + '</p>' +
        '</div>' +
        '<div class="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs sm:text-sm space-y-1">' +
          '<p class="font-bold text-hijauStatus">Fakta Sebenarnya:</p>' +
          '<p class="text-teksUtama whitespace-pre-line">' + U.escapeHtml((rev && rev.actual_fact) || '-') + '</p>' +
        '</div>' +
      '</div>' +

      '<!-- Laci Prompt Analisa Gemini untuk Cek Ulang Verifikator -->' +
      '<div class="bg-white rounded-2xl border border-garis shadow-sm overflow-hidden">' +
        '<button type="button" id="tombolToggleLaciVerifPrompt" class="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-kanvas transition">' +
          '<span class="font-bold text-sm text-teksUtama">Prompt Analisa Gemini (Cek Ulang Verifikator)</span>' +
          '<span class="text-xs font-semibold text-biruUtama shrink-0 ml-2">' + (state.laciVerifikasiTerbuka === 'prompt' ? 'Tutup ▲' : 'Buka ▼') + '</span>' +
        '</button>' +
        '<div class="laci-akordeon ' + (state.laciVerifikasiTerbuka === 'prompt' ? 'terbuka' : '') + '">' +
          '<div class="laci-akordeon-dalam">' +
            '<div class="px-4 pb-4 space-y-2.5">' +
              '<pre class="p-3 rounded-xl bg-kanvas border border-garis text-[11px] sm:text-xs text-teksUtama whitespace-pre-wrap font-sans max-h-56 overflow-y-auto gulir-tipis m-0">' + U.escapeHtml(teksPrompt) + '</pre>' +
              '<button id="tombolSalinPromptVerif" type="button" class="px-4 py-2 rounded-xl bg-biruUtama hover:bg-biruHover text-white text-xs font-semibold">Salin Prompt Gemini</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<!-- Panel Keputusan Verifikator -->' +
      '<div class="bg-white rounded-2xl border-2 border-biruMudaPekat p-4 sm:p-5 shadow-sm space-y-4">' +
        '<div>' +
          '<h3 class="font-bold text-sm sm:text-base text-teksUtama">Keputusan Verifikator</h3>' +
          '<p class="text-xs text-teksSekunder">Menyimpan status akhir tanpa mengubah usulan awal dan penanda menit dari Anggota Tim.</p>' +
        '</div>' +
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">' + tombolStatusHtml + '</div>' +
        '<div>' +
          '<label for="inputCatatanVerifikasi" class="block text-xs font-semibold text-teksUtama mb-1">Catatan Verifikasi (Opsional)</label>' +
          '<textarea id="inputCatatanVerifikasi" rows="2" placeholder="Tambahkan catatan singkat untuk arsip rekapitulasi…" class="w-full px-3 py-2.5 text-sm rounded-xl border border-garis focus:outline-none focus:border-biruUtama">' +
            U.escapeHtml(state.formCatatanVerifikasi) +
          '</textarea>' +
        '</div>' +
        '<button id="tombolSimpanVerifikasi" type="button" ' + (state.sedangMenyimpan ? 'disabled ' : '') +
          'class="min-h-[44px] w-full sm:w-auto px-6 rounded-xl bg-biruUtama hover:bg-biruHover disabled:opacity-60 text-white text-sm font-bold shadow-sm transition">' +
          (state.sedangMenyimpan ? 'Menyimpan…' : 'Simpan Keputusan Verifikasi') +
        '</button>' +
      '</div>';

    slot.querySelectorAll('[data-verif-lompat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        YT.lompatKeDetik(Number(btn.getAttribute('data-verif-lompat')), true);
      });
    });

    const btnLaciVerif = document.getElementById('tombolToggleLaciVerifPrompt');
    if (btnLaciVerif) {
      btnLaciVerif.addEventListener('click', function () {
        state.laciVerifikasiTerbuka = state.laciVerifikasiTerbuka === 'prompt' ? null : 'prompt';
        renderKontenBawah();
      });
    }

    const btnSalinVerif = document.getElementById('tombolSalinPromptVerif');
    if (btnSalinVerif) {
      btnSalinVerif.addEventListener('click', async function () {
        const ok = await U.salinTeks(U.buatTeksPromptGemini(v, v.daftarTokoh));
        tampilkanNotif(ok ? 'Prompt Analisa Gemini disalin!' : 'Gagal menyalin prompt.', ok ? 'hijau' : 'kuning');
      });
    }

    slot.querySelectorAll('[data-status-verif]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.formStatusVerifikasi = btn.getAttribute('data-status-verif');
        renderKontenBawah();
      });
    });

    const areaCat = document.getElementById('inputCatatanVerifikasi');
    if (areaCat) {
      areaCat.addEventListener('input', function () {
        state.formCatatanVerifikasi = areaCat.value;
      });
    }

    const btnSimpanVerif = document.getElementById('tombolSimpanVerifikasi');
    if (btnSimpanVerif) {
      btnSimpanVerif.addEventListener('click', simpanKeputusanVerifikasi);
    }
  }

  /* =====================================================================
     RENDER DAFTAR ANTREAN (DESKTOP PANEL KANAN & LACI HP/TABLET)
     ===================================================================== */
  function buatHtmlAntreanRuangKerja() {
    const antreanUtama = ambilAntreanUtama();
    const berisiko = urutkanPrioritasAntrean(
      state.daftarVideo.filter(function (v) {
        return v.berisiko && v.masukAntreanUtama && (v.status === 'belum-dinilai' || v.status === 'menunggu-verifikasi');
      })
    );
    const dataArsip = state.daftarVideo.filter(function (v) {
      return !v.masukAntreanUtama || v.positifAtauTidakRelevan;
    });
    const semua = urutkanPrioritasAntrean(state.daftarVideo);

    const daftarTampil =
      state.subTabRuangKerja === 'antrean' ? antreanUtama :
      state.subTabRuangKerja === 'berisiko' ? berisiko :
      state.subTabRuangKerja === 'arsip' ? dataArsip : semua;

    let infoTab = '';
    if (state.subTabRuangKerja === 'antrean') {
      infoTab = '<div class="px-2.5 py-1.5 rounded-lg bg-kanvas text-[11px] text-teksSekunder">' +
        'Prioritas: <strong>berisiko hoaks/framing &amp; negatif dulu</strong> (maks. 1 bulan terakhir, atau video ≤1 tahun yang melonjak negatif).' +
      '</div>';
    } else if (state.subTabRuangKerja === 'arsip') {
      infoTab = '<div class="px-2.5 py-1.5 rounded-lg bg-kanvas text-[11px] text-teksSekunder">' +
        'Menampung konten positif/tidak relevan dan video lama (&gt;1 bulan tanpa lonjakan negatif) sebagai data arsip.' +
      '</div>';
    } else if (state.subTabRuangKerja === 'semua') {
      infoTab = '<div class="flex flex-wrap items-center gap-3 px-2 py-1.5 rounded-lg bg-kanvas text-[11px] text-teksSekunder">' +
        '<span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-merahStatus"></span> Belum Dinilai</span>' +
        '<span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-kuningStatus"></span> Sedang Dikerjakan</span>' +
        '<span class="flex items-center gap-1"><span class="w-2.5 h-2.5 rounded-full bg-hijauStatus"></span> Selesai</span>' +
      '</div>';
    }

    const kartuHtml = daftarTampil.length === 0
      ? '<div class="p-6 text-center rounded-xl border border-dashed border-garis text-xs text-teksSekunder">Tidak ada video pada tab ini.</div>'
      : daftarTampil.map(function (v) {
          const aktif = v.id === state.videoAktifRuangKerja;
          const terkunciSaya = dikunciOlehSaya(v);
          const terkunciLain = dikunciOrangLain(v);
          const terkunci = terkunciSaya || terkunciLain;

          let warnaLampu = 'bg-merahStatus';
          let teksStatus = 'Belum Dinilai';
          if (v.status === 'belum-dinilai' && terkunci) {
            warnaLampu = 'bg-kuningStatus';
            teksStatus = 'Dikerjakan ' + (terkunciSaya ? 'Anda' : (v.lockedByLabel || 'Rekan'));
          } else if (v.status !== 'belum-dinilai') {
            warnaLampu = 'bg-hijauStatus';
            const lbl = U.labelKontenRamah(v.reviewAktif ? v.reviewAktif.content_label : '');
            teksStatus =
              v.status === 'menunggu-verifikasi' ? 'Menunggu Verifikasi (' + lbl + ')' :
              v.status === 'valid-bermasalah' ? 'Valid (' + lbl + ')' :
              v.status === 'ditolak-verifikasi' ? 'Ditolak Verifikasi' :
              'Selesai (' + lbl + ')';
          }

          const lencana = [];
          if (v.lonjakanAktivitas) {
            lencana.push('<span class="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-bold shrink-0">Lonjakan</span>');
          }
          if (v.berisiko) {
            const labelRisiko = v.skorRisiko >= 80 ? 'Risiko Tinggi' : 'Risiko';
            lencana.push('<span class="px-1.5 py-0.5 rounded bg-red-50 text-merahStatus text-[10px] font-bold shrink-0">' + labelRisiko + '</span>');
          } else if (v.sentimen === 'POSITIF') {
            lencana.push('<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-hijauStatus text-[10px] font-bold shrink-0">Positif</span>');
          } else if (v.usiaHari > 30) {
            lencana.push('<span class="px-1.5 py-0.5 rounded bg-slate-100 text-teksSekunder text-[10px] font-semibold shrink-0">Arsip</span>');
          }

          const tombolLepasAdmin = terkunciLain && state.sesi && state.sesi.bisaVerifikasi
            ? '<button type="button" data-lepas-admin="' + U.escapeHtml(v.id) + '" class="mt-2 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-kuningStatus text-[11px] font-bold hover:bg-amber-100">' +
                'Lepas Kunci (' + U.escapeHtml(v.lockedByLabel || 'Rekan') + ')' +
              '</button>'
            : '';

          const infoViews = v.viewCount != null ? ' · ' + U.formatAngkaViews(v.viewCount) + ' tayangan' : '';

          return '<div data-pilih-video-kerja="' + U.escapeHtml(v.id) + '" ' +
            'class="p-2.5 rounded-xl border transition cursor-pointer ' +
            (aktif ? 'bg-biruMuda border-biruUtama ring-1 ring-biruUtama/30' : 'bg-white border-garis hover:border-biruUtama/50') +
            (terkunciLain ? ' opacity-85' : '') + '">' +
              '<div class="flex items-start justify-between gap-2 mb-1.5">' +
                '<div class="flex items-center gap-1.5 text-[11px] font-semibold min-w-0">' +
                  '<span class="w-2.5 h-2.5 rounded-full ' + warnaLampu + ' shrink-0"></span>' +
                  '<span class="text-teksSekunder truncate">' + U.escapeHtml(teksStatus) + '</span>' +
                  (terkunci && v.status === 'belum-dinilai'
                    ? '<span data-countdown-id="' + U.escapeHtml(v.id) + '" class="font-mono text-kuningStatus font-bold shrink-0">· ' + U.formatMenitDetik(sisaKunciDetik(v)) + '</span>'
                    : '') +
                '</div>' +
                '<div class="flex items-center gap-1 shrink-0">' + lencana.join('') + '</div>' +
              '</div>' +
              '<div class="flex items-start gap-2.5">' +
                '<div class="relative w-20 h-[46px] rounded-lg overflow-hidden bg-[#142547] shrink-0">' +
                  '<img src="' + U.escapeHtml(v.thumbnailUrl) + '" alt="" loading="lazy" class="w-full h-full object-cover" onerror="this.style.display=\'none\'" />' +
                  (v.durasi > 0 ? '<span class="absolute bottom-0.5 right-0.5 bg-[#0F1E3A]/85 text-white text-[9px] font-mono px-1 rounded">' + U.formatMenitDetik(v.durasi) + '</span>' : '') +
                '</div>' +
                '<div class="min-w-0 flex-1">' +
                  '<p class="text-xs font-semibold text-teksUtama baris-maks-2 leading-snug">' + U.escapeHtml(v.judul) + '</p>' +
                  '<p class="text-[11px] text-teksSekunder mt-0.5 truncate">' + U.escapeHtml(v.kanal) + ' · ' + U.escapeHtml(U.formatTanggalIndonesia(v.publishedAt)) + U.escapeHtml(infoViews) + '</p>' +
                '</div>' +
              '</div>' +
              tombolLepasAdmin +
            '</div>';
        }).join('');

    return '<div class="space-y-3">' +
      '<div class="grid grid-cols-4 gap-1 bg-kanvas p-1 rounded-xl border border-garis text-[11px] font-semibold">' +
        '<button type="button" data-subtab="antrean" class="py-2 px-1 rounded-lg transition truncate ' + (state.subTabRuangKerja === 'antrean' ? 'bg-white text-biruUtama shadow-sm' : 'text-teksSekunder hover:text-teksUtama') + '">Antrean (' + antreanUtama.length + ')</button>' +
        '<button type="button" data-subtab="berisiko" class="py-2 px-1 rounded-lg transition truncate ' + (state.subTabRuangKerja === 'berisiko' ? 'bg-white text-merahStatus shadow-sm' : 'text-teksSekunder hover:text-teksUtama') + '">Berisiko (' + berisiko.length + ')</button>' +
        '<button type="button" data-subtab="arsip" class="py-2 px-1 rounded-lg transition truncate ' + (state.subTabRuangKerja === 'arsip' ? 'bg-white text-teksUtama shadow-sm' : 'text-teksSekunder hover:text-teksUtama') + '">Data (' + dataArsip.length + ')</button>' +
        '<button type="button" data-subtab="semua" class="py-2 px-1 rounded-lg transition truncate ' + (state.subTabRuangKerja === 'semua' ? 'bg-white text-teksUtama shadow-sm' : 'text-teksSekunder hover:text-teksUtama') + '">Semua (' + semua.length + ')</button>' +
      '</div>' +
      infoTab +
      '<div class="space-y-2.5">' + kartuHtml + '</div>' +
    '</div>';
  }

  function buatHtmlAntreanVerifikasi() {
    const daftar = state.daftarVideo.filter(function (v) { return v.status === 'menunggu-verifikasi'; });
    if (daftar.length === 0) {
      return '<div class="p-6 text-center rounded-xl border border-dashed border-garis text-xs text-teksSekunder">Tidak ada video yang menunggu verifikasi.</div>';
    }
    return '<div class="space-y-2.5">' + daftar.map(function (v) {
      const aktif = v.id === state.videoAktifVerifikasi;
      const rev = v.reviewAktif || {};
      const badge = rev.content_label === 'HOAKS' ? 'bg-red-50 text-merahStatus' : 'bg-amber-50 text-kuningStatus';
      return '<div data-pilih-video-verif="' + U.escapeHtml(v.id) + '" class="p-3 rounded-xl border transition cursor-pointer ' +
        (aktif ? 'bg-biruMuda border-biruUtama ring-1 ring-biruUtama/30' : 'bg-white border-garis hover:border-biruUtama/50') + '">' +
        '<div class="flex items-center justify-between gap-2 mb-1">' +
          '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ' + badge + '">Usulan: ' + U.escapeHtml(U.labelKontenRamah(rev.content_label)) + '</span>' +
          '<span class="text-[11px] font-semibold text-biruUtama">' + v.penandaMenit.length + ' penanda</span>' +
        '</div>' +
        '<p class="text-xs sm:text-sm font-semibold text-teksUtama baris-maks-2 leading-snug">' + U.escapeHtml(v.judul) + '</p>' +
        '<p class="text-[11px] text-teksSekunder mt-1 truncate">' + U.escapeHtml(v.kanal) + ' · ' + U.escapeHtml(U.formatTanggalIndonesia(v.publishedAt)) + '</p>' +
      '</div>';
    }).join('') + '</div>';
  }

  function pasangEventDaftarAntrean(wadah) {
    if (!wadah) return;

    wadah.querySelectorAll('[data-subtab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.subTabRuangKerja = btn.getAttribute('data-subtab');
        renderDaftarAntreanSemuaWadah();
      });
    });

    wadah.querySelectorAll('[data-pilih-video-kerja]').forEach(function (card) {
      card.addEventListener('click', function () {
        pilihVideoDiRuangKerja(card.getAttribute('data-pilih-video-kerja'), false);
      });
    });

    wadah.querySelectorAll('[data-lepas-admin]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        lepasKunciManual(btn.getAttribute('data-lepas-admin'), true);
      });
    });

    wadah.querySelectorAll('[data-pilih-video-verif]').forEach(function (card) {
      card.addEventListener('click', function () {
        pilihVideoDiVerifikasi(card.getAttribute('data-pilih-video-verif'));
      });
    });
  }

  function renderDaftarAntreanSemuaWadah() {
    const html = state.menuAktif === 'verifikasi' ? buatHtmlAntreanVerifikasi() : buatHtmlAntreanRuangKerja();

    const desktop = document.getElementById('slotAntreanDesktop');
    if (desktop) {
      desktop.innerHTML = html;
      pasangEventDaftarAntrean(desktop);
    }

    const laci = document.getElementById('wadahLaciAntrean');
    const isiLaci = document.getElementById('isiLaciAntrean');
    if (laci && isiLaci && !laci.classList.contains('hidden')) {
      isiLaci.innerHTML = html;
      pasangEventDaftarAntrean(isiLaci);
    }
  }

  function bukaLaciAntrean() {
    const wadah = document.getElementById('wadahLaciAntrean');
    const judul = document.getElementById('judulLaciAntrean');
    const isi = document.getElementById('isiLaciAntrean');
    if (!wadah || !isi) return;

    if (judul) {
      judul.textContent = state.menuAktif === 'verifikasi' ? 'Antrean Menunggu Verifikasi' : 'Daftar Antrean Ruang Kerja';
    }
    wadah.classList.remove('hidden');
    isi.innerHTML = state.menuAktif === 'verifikasi' ? buatHtmlAntreanVerifikasi() : buatHtmlAntreanRuangKerja();
    pasangEventDaftarAntrean(isi);
  }

  function tutupLaciAntrean() {
    const wadah = document.getElementById('wadahLaciAntrean');
    if (wadah) wadah.classList.add('hidden');
  }

  /* =====================================================================
     RENDER MENU 3 — REKAPITULASI (DISETUJUI_VALID)
     ===================================================================== */
  function ambilDaftarValidTersaring() {
    const semuaValid = state.daftarVideo.filter(function (v) { return v.status === 'valid-bermasalah'; });
    const q = state.cariRekap.trim().toLowerCase();
    return semuaValid.filter(function (v) {
      const lbl = v.reviewAktif ? v.reviewAktif.content_label : '';
      const cocokFilter = state.filterRekap === 'semua' || lbl === state.filterRekap;
      const cocokCari = !q || v.judul.toLowerCase().indexOf(q) !== -1 || v.kanal.toLowerCase().indexOf(q) !== -1;
      return cocokFilter && cocokCari;
    });
  }

  function renderGridKartuRekap() {
    const grid = document.getElementById('gridKartuRekap');
    if (!grid) return;
    const tersaring = ambilDaftarValidTersaring();

    if (tersaring.length === 0) {
      grid.innerHTML = '<div class="md:col-span-2 bg-white rounded-2xl border border-dashed border-garis p-10 text-center text-sm text-teksSekunder">Belum ada video berstatus Disetujui / Valid yang cocok dengan filter ini.</div>';
      return;
    }

    grid.innerHTML = tersaring.map(function (v) {
      const rev = v.reviewAktif || {};
      const tautan = 'https://www.youtube.com/watch?v=' + encodeURIComponent(v.youtubeVideoId);
      const adalahHoaks = rev.content_label === 'HOAKS';
      const penandaHtml = (v.penandaMenit || []).length > 0
        ? '<div class="flex flex-wrap gap-1.5">' + v.penandaMenit.map(function (p) {
            return '<span class="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-kuningStatus text-[11px] font-semibold">' +
              U.formatMenitDetik(p.detik) + (p.catatan ? ' — ' + U.escapeHtml(p.catatan) : '') +
            '</span>';
          }).join('') + '</div>'
        : '';

      return '<article class="bg-white rounded-2xl border border-garis shadow-sm overflow-hidden flex flex-col">' +
        '<div class="h-36 bg-gradient-to-r from-[#0F1E3A] via-[#1E4FD6] to-[#3B6EF5] relative overflow-hidden">' +
          '<img src="' + U.escapeHtml(v.thumbnailUrl) + '" alt="" loading="lazy" class="w-full h-full object-cover opacity-55" onerror="this.style.display=\'none\'" />' +
          '<div class="absolute inset-0 bg-gradient-to-t from-[#0F1E3A]/90 via-[#0F1E3A]/35 to-transparent p-3.5 flex flex-col justify-between text-white">' +
            '<div class="flex items-center justify-between gap-2">' +
              '<span class="px-2.5 py-1 rounded-full text-[11px] font-bold ' + (adalahHoaks ? 'bg-merahStatus' : 'bg-kuningStatus') + '">' +
                U.escapeHtml(U.labelKontenRamah(rev.content_label)) + ' · Valid' +
              '</span>' +
              (v.durasi > 0 ? '<span class="text-[11px] bg-black/45 px-2 py-0.5 rounded font-mono">' + U.formatMenitDetik(v.durasi) + '</span>' : '') +
            '</div>' +
            '<div class="flex items-center gap-2 text-xs text-blue-100 truncate">' +
              '<span class="font-semibold text-white truncate">' + U.escapeHtml(v.kanal) + '</span>' +
              '<span>•</span>' +
              '<span class="shrink-0">' + U.escapeHtml(U.formatAngkaViews(v.viewCount)) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="p-4 flex-1 flex flex-col space-y-3">' +
          '<div>' +
            '<h3 class="font-bold text-sm sm:text-base text-teksUtama leading-snug">' + U.escapeHtml(v.judul) + '</h3>' +
            '<p class="text-[11px] text-teksSekunder mt-1">Tayang: ' + U.escapeHtml(U.formatTanggalIndonesia(v.publishedAt)) + ' · Diverifikasi: ' + U.escapeHtml(U.formatTanggalIndonesia(rev.verified_at || rev.updated_at)) + '</p>' +
          '</div>' +
          penandaHtml +
          '<div class="p-3 rounded-xl bg-kanvas border border-garis text-xs space-y-1">' +
            '<p class="font-bold text-teksUtama">Kutipan Bukti:</p>' +
            '<p class="text-teksSekunder whitespace-pre-line">' + U.escapeHtml(rev.evidence_quote || '-') + '</p>' +
          '</div>' +
          '<div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs space-y-1">' +
            '<p class="font-bold text-hijauStatus">Fakta Sebenarnya:</p>' +
            '<p class="text-teksUtama whitespace-pre-line">' + U.escapeHtml(rev.actual_fact || '-') + '</p>' +
          '</div>' +
          (rev.verification_note
            ? '<p class="text-[11px] text-teksSekunder italic">Catatan Verifikator: "' + U.escapeHtml(rev.verification_note) + '"</p>'
            : '') +
          '<div class="pt-2 mt-auto flex items-center justify-between gap-2 border-t border-garis">' +
            '<a href="' + tautan + '" target="_blank" rel="noopener noreferrer" class="text-xs font-semibold text-biruUtama hover:underline">Buka di YouTube ↗</a>' +
            '<button type="button" data-salin-rekap-id="' + U.escapeHtml(v.id) + '" class="px-3.5 py-2 rounded-xl bg-biruMuda hover:bg-biruMudaPekat text-biruUtama text-xs font-bold transition">Salin Laporan</button>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');

    grid.querySelectorAll('[data-salin-rekap-id]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const id = btn.getAttribute('data-salin-rekap-id');
        const target = state.daftarVideo.find(function (x) { return x.id === id; });
        if (!target) return;
        const ok = await U.salinTeks(U.buatFormatLaporan(target, null));
        tampilkanNotif(ok ? 'Format laporan berhasil disalin!' : 'Gagal menyalin laporan.', ok ? 'hijau' : 'kuning');
      });
    });
  }

  function renderMenuRekapitulasi() {
    const wadah = document.getElementById('seksiRekapitulasi');
    if (!wadah) return;

    const semuaValid = state.daftarVideo.filter(function (v) { return v.status === 'valid-bermasalah'; });
    const totalHoaks = semuaValid.filter(function (v) { return v.reviewAktif && v.reviewAktif.content_label === 'HOAKS'; }).length;
    const totalFraming = semuaValid.filter(function (v) { return v.reviewAktif && v.reviewAktif.content_label === 'FRAMING_INSINUATIF'; }).length;

    const filterOpsi = [
      { id: 'semua', label: 'Semua Valid' },
      { id: 'HOAKS', label: 'Hoaks' },
      { id: 'FRAMING_INSINUATIF', label: 'Framing' },
    ];

    wadah.innerHTML =
      '<div class="space-y-5">' +
        '<div class="grid grid-cols-3 gap-3">' +
          '<div class="bg-white rounded-2xl border border-garis p-4 shadow-sm">' +
            '<p class="text-[11px] sm:text-xs font-semibold text-teksSekunder">Total Valid Bermasalah</p>' +
            '<p class="text-2xl sm:text-3xl font-bold text-biruUtama mt-1">' + semuaValid.length + '</p>' +
          '</div>' +
          '<div class="bg-white rounded-2xl border border-garis p-4 shadow-sm">' +
            '<p class="text-[11px] sm:text-xs font-semibold text-teksSekunder">Hoaks Valid</p>' +
            '<p class="text-2xl sm:text-3xl font-bold text-merahStatus mt-1">' + totalHoaks + '</p>' +
          '</div>' +
          '<div class="bg-white rounded-2xl border border-garis p-4 shadow-sm">' +
            '<p class="text-[11px] sm:text-xs font-semibold text-teksSekunder">Framing Valid</p>' +
            '<p class="text-2xl sm:text-3xl font-bold text-kuningStatus mt-1">' + totalFraming + '</p>' +
          '</div>' +
        '</div>' +

        '<div class="bg-white rounded-2xl border border-garis p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">' +
          '<div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">' +
            '<input id="inputCariRekap" type="text" value="' + U.escapeHtml(state.cariRekap) + '" placeholder="Cari judul atau nama kanal…" class="px-3.5 py-2.5 text-sm rounded-xl border border-garis focus:outline-none focus:border-biruUtama flex-1" />' +
            '<div class="flex items-center gap-1 bg-kanvas p-1 rounded-xl border border-garis text-xs font-semibold">' +
              filterOpsi.map(function (f) {
                return '<button type="button" data-filter-rekap="' + f.id + '" class="px-3 py-1.5 rounded-lg transition ' +
                  (state.filterRekap === f.id ? 'bg-white text-biruUtama shadow-sm' : 'text-teksSekunder hover:text-teksUtama') + '">' +
                  f.label +
                '</button>';
              }).join('') +
            '</div>' +
          '</div>' +
          '<div class="flex flex-wrap items-center gap-2">' +
            '<button id="tombolSalinRekapSemua" type="button" class="px-3.5 py-2 rounded-xl bg-biruUtama hover:bg-biruHover text-white text-xs font-bold shadow-sm transition">Salin Rekap Semua</button>' +
            '<button id="tombolUnduhRekapCsv" type="button" class="px-3 py-2 rounded-xl border border-garis bg-white hover:bg-kanvas text-xs font-semibold text-teksUtama">Unduh CSV</button>' +
            '<button id="tombolUnduhRekapJson" type="button" class="px-3 py-2 rounded-xl border border-garis bg-white hover:bg-kanvas text-xs font-semibold text-teksUtama">Unduh JSON</button>' +
          '</div>' +
        '</div>' +

        '<div id="gridKartuRekap" class="grid grid-cols-1 md:grid-cols-2 gap-4"></div>' +
      '</div>';

    renderGridKartuRekap();

    const inpCari = document.getElementById('inputCariRekap');
    if (inpCari) {
      inpCari.addEventListener('input', function () {
        state.cariRekap = inpCari.value;
        renderGridKartuRekap();
      });
    }

    wadah.querySelectorAll('[data-filter-rekap]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.filterRekap = btn.getAttribute('data-filter-rekap');
        renderMenuRekapitulasi();
      });
    });

    const btnSalinSemua = document.getElementById('tombolSalinRekapSemua');
    if (btnSalinSemua) {
      btnSalinSemua.addEventListener('click', async function () {
        const daftar = ambilDaftarValidTersaring();
        if (daftar.length === 0) {
          tampilkanNotif('Belum ada video valid bermasalah untuk disalin.', 'kuning');
          return;
        }
        const ok = await U.salinTeks(U.buatRekapSemua(daftar));
        tampilkanNotif(ok ? 'Seluruh rekapitulasi berhasil disalin!' : 'Gagal menyalin rekapitulasi.', ok ? 'hijau' : 'kuning');
      });
    }

    const btnCsv = document.getElementById('tombolUnduhRekapCsv');
    if (btnCsv) {
      btnCsv.addEventListener('click', function () { jalankanEksporCadangan('csv', true); });
    }
    const btnJson = document.getElementById('tombolUnduhRekapJson');
    if (btnJson) {
      btnJson.addEventListener('click', function () { jalankanEksporCadangan('json', true); });
    }
  }

  /* =====================================================================
     AKSI: TANDAI MENIT, KIRIM PENILAIAN, VERIFIKASI, TAMBAH MANUAL, EKSPOR
     ===================================================================== */
  function tandaiMenitSekarang() {
    const v = ambilVideoAktif();
    if (!v || state.menuAktif !== 'ruang-kerja') return;

    const detik = YT.ambilWaktuSekarang();
    v.penandaMenit.push({
      detik: detik,
      catatan: 'Titik penting pada ' + U.formatMenitDetik(detik),
    });
    v.penandaMenit.sort(function (a, b) { return a.detik - b.detik; });
    state.laciTerbuka = 'penanda';
    simpanDrafVideoAktif();
    catatAktivitasPengguna(true);
    tambahLog('Menandai menit ' + U.formatMenitDetik(detik) + ' pada "' + v.judul.slice(0, 30) + '…".');
    tampilkanNotif('Menit ' + U.formatMenitDetik(detik) + ' ditandai.', 'biru');
    renderPinGarisWaktu();
    renderKontenBawah();
  }

  function toggleJedaSesi() {
    const v = ambilVideoAktif();
    if (!v) return;
    state.sesiDijeda = !state.sesiDijeda;
    if (state.sesiDijeda) {
      YT.jeda();
      state.waktuSekarang = YT.ambilWaktuSekarang();
      simpanDrafVideoAktif();
      tambahLog('Sesi dijeda pada ' + U.formatMenitDetik(state.waktuSekarang) + ' (draf tersimpan di peramban).');
      tampilkanNotif('Sesi dijeda. Posisi waktu & penanda tersimpan sebagai draf lokal.', 'biru');
    } else {
      YT.putar();
      tambahLog('Melanjutkan sesi dari ' + U.formatMenitDetik(state.waktuSekarang) + '.');
      catatAktivitasPengguna(true);
    }
    perbaruiTombolJedaSesiDOM();
  }

  async function kirimPenilaianTim() {
    const v = ambilVideoAktif();
    if (!v || state.sedangMenyimpan) return;

    // Validasi hanya aktif saat tombol Kirim Penilaian ditekan
    if (!state.formLabel) {
      tampilkanNotif('Pilih salah satu dari 4 label penilaian terlebih dahulu.', 'kuning');
      return;
    }

    if (state.formLabel === 'KONTEN_AMAN' && !state.formPembedaAman) {
      tampilkanNotif('Pilih kategori Pembeda Ringan (Berita Faktual / Opini & Kritik Sah / Kanal Resmi) sebelum mengirim.', 'kuning');
      return;
    }

    if (state.formLabel === 'HOAKS' || state.formLabel === 'FRAMING_INSINUATIF') {
      if (!state.formKutipanBukti.trim() || !state.formFaktaSebenarnya.trim()) {
        tampilkanNotif('Kutipan Bukti dan Fakta Sebenarnya wajib diisi untuk label Hoaks / Framing Insinuatif.', 'merah');
        return;
      }
    }

    state.sedangMenyimpan = true;
    renderKontenBawah();

    try {
      const reviewMilikSendiri =
        v.reviewAktif && state.sesi && (v.reviewAktif.reviewer_id === state.sesi.userId || state.sesi.adalahAdmin)
          ? v.reviewAktif.id
          : null;

      await SB.simpanPenilaianTim({
        reviewId: reviewMilikSendiri,
        videoId: v.id,
        contentLabel: state.formLabel,
        safeSubtype: state.formLabel === 'KONTEN_AMAN' ? state.formPembedaAman : null,
        evidenceQuote: (state.formLabel === 'HOAKS' || state.formLabel === 'FRAMING_INSINUATIF') ? state.formKutipanBukti.trim() : null,
        actualFact: (state.formLabel === 'HOAKS' || state.formLabel === 'FRAMING_INSINUATIF') ? state.formFaktaSebenarnya.trim() : null,
        markedTimestamps: v.penandaMenit || [],
      });

      hapusDrafVideo(v.id);
      if (dikunciOlehSaya(v)) {
        await SB.lepasKunciVideo(v.id).catch(function () {});
      }

      const pesan = (state.formLabel === 'HOAKS' || state.formLabel === 'FRAMING_INSINUATIF')
        ? 'Usulan penilaian & penanda menit tersimpan ke Supabase dan masuk Menu Verifikasi.'
        : 'Penilaian tersimpan ke Supabase. Video ditandai selesai.';
      tambahLog('Mengirim penilaian "' + U.labelKontenRamah(state.formLabel) + '" untuk "' + v.judul.slice(0, 30) + '…".');
      tampilkanNotif(pesan, 'hijau');

      // Muat ulang & otomatis pindah ke antrean kosong berikutnya
      const dataMentah = await SB.ambilSemuaDataKerja();
      gabungkanDataSupabase(dataMentah);
      state.videoAktifRuangKerja = null;
      await pilihVideoDefaultRuangKerja();
      renderIndikatorTarikan();
      renderSesuaiMenuAktif(true);
    } catch (e) {
      tampilkanNotif('Gagal menyimpan penilaian: ' + e.message, 'merah');
    } finally {
      state.sedangMenyimpan = false;
      renderKontenBawah();
    }
  }

  async function simpanKeputusanVerifikasi() {
    const v = ambilVideoAktif();
    if (!v || !v.reviewAktif || state.sedangMenyimpan) return;

    state.sedangMenyimpan = true;
    renderKontenBawah();

    try {
      await SB.simpanKeputusanVerifikasi({
        reviewId: v.reviewAktif.id,
        verificationStatus: state.formStatusVerifikasi,
        verificationNote: state.formCatatanVerifikasi.trim(),
      });

      const pesan =
        state.formStatusVerifikasi === 'DISETUJUI_VALID'
          ? 'Video disetujui Valid dan langsung masuk ke Menu Rekapitulasi.'
          : state.formStatusVerifikasi === 'DITOLAK_TIDAK_VALID'
          ? 'Video ditandai Ditolak / Tidak Valid dan dikeluarkan dari antrean verifikasi.'
          : 'Status video tetap Menunggu Verifikasi.';
      tambahLog('Menyimpan verifikasi (' + U.labelVerifikasiRamah(state.formStatusVerifikasi) + ') untuk "' + v.judul.slice(0, 30) + '…".');
      tampilkanNotif(pesan, state.formStatusVerifikasi === 'DISETUJUI_VALID' ? 'hijau' : 'kuning');

      const dataMentah = await SB.ambilSemuaDataKerja();
      gabungkanDataSupabase(dataMentah);
      state.videoAktifVerifikasi = null;
      pilihVideoDefaultVerifikasi();
      renderIndikatorTarikan();
      renderSesuaiMenuAktif(true);
    } catch (e) {
      tampilkanNotif('Gagal menyimpan verifikasi: ' + e.message, 'merah');
    } finally {
      state.sedangMenyimpan = false;
      renderKontenBawah();
    }
  }

  async function simpanTautanManual(ev) {
    ev.preventDefault();
    const inpUrl = document.getElementById('inputTautanManual');
    const inpJudul = document.getElementById('inputJudulManual');
    const inpDesk = document.getElementById('inputDeskripsiManual');
    const cekRisiko = document.getElementById('cekBerisikoManual');
    const btnSimpan = document.getElementById('tombolSimpanTautanManual');

    const youtubeVideoId = U.ekstrakIdYoutube(inpUrl.value);
    const judul = inpJudul.value.trim();
    const deskripsi = inpDesk.value.trim();

    if (!youtubeVideoId) {
      tampilkanNotif('Tautan YouTube belum dikenali. Gunakan tautan youtube.com/watch?v=... atau youtu.be/...', 'kuning');
      return;
    }
    if (!judul) {
      tampilkanNotif('Tuliskan judul singkat video terlebih dahulu.', 'kuning');
      return;
    }

    // Cek apakah sudah ada di daftar saat ini
    const sudahAda = state.daftarVideo.find(function (v) { return v.youtubeVideoId === youtubeVideoId; });
    if (sudahAda) {
      tutupModalTautan();
      tampilkanNotif('Video ini sudah ada di antrean. Membuka video tersebut.', 'biru');
      state.menuAktif = 'ruang-kerja';
      await pilihVideoDiRuangKerja(sudahAda.id, false);
      return;
    }

    if (btnSimpan) btnSimpan.disabled = true;
    try {
      let namaKanalManual = null;
      try {
        const respOembed = await fetch(
          'https://www.youtube.com/oembed?format=json&url=' +
          encodeURIComponent('https://www.youtube.com/watch?v=' + youtubeVideoId)
        );
        if (respOembed.ok) {
          const infoOembed = await respOembed.json();
          if (infoOembed && infoOembed.author_name) {
            namaKanalManual = String(infoOembed.author_name).trim() || null;
          }
        }
      } catch (e) {
        // Jika gagal ambil nama kanal, tetap lanjut simpan video manual
      }

      const tokohAktifIds = state.daftarTokoh.filter(function (f) { return f.is_active; }).map(function (f) { return f.id; });
      const videoBaru = await SB.tambahVideoManual({
        youtubeVideoId: youtubeVideoId,
        channelTitle: namaKanalManual,
        title: judul,
        description: deskripsi,
        figureIds: tokohAktifIds,
      });

      if (cekRisiko && cekRisiko.checked) {
        tandaiRisikoManualLokal(youtubeVideoId);
      }

      inpUrl.value = '';
      inpJudul.value = '';
      inpDesk.value = '';
      if (cekRisiko) cekRisiko.checked = false;
      tutupModalTautan();

      tampilkanNotif('Video manual berhasil disimpan ke Supabase!', 'hijau');
      tambahLog('Menambah tautan manual: "' + judul.slice(0, 36) + '…".');

      const dataMentah = await SB.ambilSemuaDataKerja();
      gabungkanDataSupabase(dataMentah);
      state.menuAktif = 'ruang-kerja';
      if (videoBaru && videoBaru.id) {
        await pilihVideoDiRuangKerja(videoBaru.id, false);
      } else {
        await pilihVideoDefaultRuangKerja();
        renderSesuaiMenuAktif(true);
      }
    } catch (e) {
      if (e.status === 409 || (e.detail && e.detail.code === '23505')) {
        tampilkanNotif('Video YouTube ini sudah tercatat sebelumnya di Supabase.', 'kuning');
      } else {
        tampilkanNotif('Gagal menambahkan tautan manual: ' + e.message, 'merah');
      }
    } finally {
      if (btnSimpan) btnSimpan.disabled = false;
    }
  }

  function jalankanEksporCadangan(format, hanyaValid) {
    const petaVideo = {};
    state.daftarVideo.forEach(function (v) { petaVideo[v.id] = v; });

    const sumberReview = hanyaValid
      ? state.semuaReview.filter(function (r) { return r.verification_status === 'DISETUJUI_VALID'; })
      : state.semuaReview;

    if (sumberReview.length === 0) {
      tampilkanNotif(
        hanyaValid ? 'Belum ada video valid bermasalah untuk diekspor.' : 'Belum ada data penilaian (human_reviews) untuk diekspor.',
        'kuning'
      );
      return;
    }

    const baris = sumberReview.map(function (r) {
      const v = petaVideo[r.video_id] || {};
      return {
        video_id: r.video_id,
        youtube_video_id: v.youtubeVideoId || '',
        tautan: v.youtubeVideoId ? 'https://www.youtube.com/watch?v=' + v.youtubeVideoId : '',
        judul: v.judul || '-',
        kanal: v.kanal || '-',
        jumlah_tayangan: v.viewCount != null ? v.viewCount : '',
        tanggal_tayang: v.publishedAt || '',
        label_penilaian: r.content_label || '',
        pembeda_aman: r.safe_subtype || '',
        status_verifikasi: r.verification_status || '',
        penanda_menit: normalisasiPenanda(r.marked_timestamps),
        kutipan_bukti: r.evidence_quote || '',
        fakta_sebenarnya: r.actual_fact || '',
        catatan_verifikator: r.verification_note || '',
        diperbarui_pada: r.updated_at || r.created_at || '',
      };
    });

    const namaDasar = hanyaValid ? 'rekap_valid_bermasalah' : 'cadangan_penilaian_meja_dengar';
    U.eksporCadangan(baris, format, namaDasar);
    tampilkanNotif('Berhasil mengunduh cadangan ' + format.toUpperCase() + ' (' + baris.length + ' baris).', 'hijau');
  }

  /* =====================================================================
     GERBANG LOGIN & SESI
     ===================================================================== */
  function tampilkanLayarLogin(pesanGalat) {
    hentikanTimerBerkala();
    YT.jeda();
    state.sesi = null;
    state.youtubeIdTerpasang = '';

    const gerbang = document.getElementById('gerbangLogin');
    const app = document.getElementById('aplikasiUtama');
    const galatBox = document.getElementById('pesanGalatLogin');

    if (app) app.classList.add('hidden');
    if (gerbang) gerbang.classList.remove('hidden');

    if (galatBox) {
      if (pesanGalat) {
        galatBox.textContent = pesanGalat;
        galatBox.classList.remove('hidden');
      } else {
        galatBox.classList.add('hidden');
      }
    }
  }

  async function masukKeAplikasi(sesi) {
    state.sesi = sesi;
    const gerbang = document.getElementById('gerbangLogin');
    const app = document.getElementById('aplikasiUtama');
    if (gerbang) gerbang.classList.add('hidden');
    if (app) app.classList.remove('hidden');

    const lblPeran = document.getElementById('labelPeranHeader');
    const infoEmail = document.getElementById('menuInfoEmail');
    const infoPeran = document.getElementById('menuInfoPeran');

    if (lblPeran) lblPeran.textContent = sesi.tamu ? sesi.namaTampil : 'Peran: ' + sesi.labelPeran;
    if (infoEmail) infoEmail.textContent = sesi.email || sesi.namaTampil;
    if (infoPeran) infoPeran.textContent = sesi.tamu ? 'Tamu Tim' : sesi.labelPeran + ' (' + sesi.peran + ')';
    if (infoEmail && sesi.tamu) infoEmail.textContent = sesi.namaTampil;
    const btnUbahNama = document.getElementById('tombolUbahNama');
    if (btnUbahNama) btnUbahNama.classList.toggle('hidden', !sesi.tamu);

    YT.inisialisasi({
      onWaktuBerubah: function (waktu, durasi) {
        state.waktuSekarang = waktu;
        if (durasi > 0) {
          const berubah = state.durasiSekarang !== durasi;
          state.durasiSekarang = durasi;
          const v = ambilVideoAktif();
          if (v && !v.durasi) v.durasi = durasi;
          if (berubah) renderPinGarisWaktu();
        }
        perbaruiProgresPemutarDOM();
      },
      onStatusBerubah: function (info) {
        const btn = document.getElementById('tombolPutarJeda');
        if (btn) btn.textContent = info.sedangPutar ? '⏸ Jeda' : '▶ Putar';
        if (info.sedangPutar && state.sesiDijeda) {
          state.sesiDijeda = false;
        }
        perbaruiTombolJedaSesiDOM();
      },
      onMetadataSiap: function (meta) {
        if (!meta || !meta.youtubeId) return;
        let perluUpdateInfo = false;
        if (meta.penulis && state.kanalDariPemutar[meta.youtubeId] !== meta.penulis) {
          state.kanalDariPemutar[meta.youtubeId] = meta.penulis;
          state.daftarVideo.forEach(function (item) {
            if (item.youtubeVideoId === meta.youtubeId) {
              item.kanal = meta.penulis;
              perluUpdateInfo = true;
            }
          });
        }
        if (meta.durasi > 0) {
          state.daftarVideo.forEach(function (item) {
            if (item.youtubeVideoId === meta.youtubeId && !item.durasi) {
              item.durasi = meta.durasi;
              perluUpdateInfo = true;
            }
          });
        }
        if (perluUpdateInfo) {
          renderInfoVideo();
          renderPinGarisWaktu();
          renderDaftarAntreanSemuaWadah();
        }
      },
      onGalat: function (kode, youtubeId) {
        const overlay = document.getElementById('overlayGalatYoutube');
        const tautan = document.getElementById('tautanGalatYoutube');
        const teks = document.getElementById('teksGalatYoutube');
        if (tautan && youtubeId) {
          tautan.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(youtubeId);
        }
        if (teks) {
          teks.textContent = (kode === 101 || kode === 150 || kode === 153)
            ? 'Pemilik video membatasi pemutaran tanam di luar YouTube (kode ' + kode + '). Buka langsung di YouTube untuk menyimak, lalu isi penilaian di sini.'
            : 'Pemutar YouTube mengalami kendala sementara (kode ' + kode + '). Coba buka langsung di YouTube.';
        }
        if (overlay) overlay.classList.remove('hidden');
      },
    });

    tambahLog('Masuk ke Meja Dengar sebagai ' + sesi.labelPeran + '.');
    await muatSemuaDataAwal();
    mulaiTimerBerkala();
  }

  /* =====================================================================
     MODAL & PENGIKAT ACARA STATIS
     ===================================================================== */
  function bukaModalTautan() {
    const m = document.getElementById('modalTautan');
    if (m) m.classList.remove('hidden');
    const inp = document.getElementById('inputTautanManual');
    if (inp) inp.focus();
  }

  function tutupModalTautan() {
    const m = document.getElementById('modalTautan');
    if (m) m.classList.add('hidden');
  }

  function tutupDropdownLainnya() {
    const dd = document.getElementById('dropdownMenuLainnya');
    if (dd) dd.classList.add('hidden');
  }

  function pasangSemuaEventStatis() {
    // Masuk langsung sebagai tamu tim (cukup nama/inisial)
    const formTamu = document.getElementById('formMasukTamu');
    if (formTamu) {
      const inputNama = document.getElementById('inputNamaTamu');
      if (inputNama && SB.bacaNamaTamu()) inputNama.value = SB.bacaNamaTamu();
      formTamu.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const btn = document.getElementById('tombolMasukTamu');
        const galatBox = document.getElementById('pesanGalatLogin');
        if (galatBox) galatBox.classList.add('hidden');
        if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan ruang kerja…'; }
        try {
          const sesi = await SB.masukSebagaiTamu(inputNama ? inputNama.value : '');
          await masukKeAplikasi(sesi);
        } catch (e) {
          if (galatBox) {
            galatBox.textContent = e.message;
            galatBox.classList.remove('hidden');
          }
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Masuk Langsung'; }
        }
      });
    }

    const btnUbahNama = document.getElementById('tombolUbahNama');
    if (btnUbahNama) {
      btnUbahNama.addEventListener('click', function () {
        tutupDropdownLainnya();
        const baru = window.prompt('Nama atau inisial Anda:', SB.bacaNamaTamu());
        if (baru === null) return;
        const bersih = SB.simpanNamaTamu(baru);
        if (!bersih) return;
        if (state.sesi) state.sesi.namaTampil = bersih;
        const infoEmail = document.getElementById('menuInfoEmail');
        const lblPeran = document.getElementById('labelPeranHeader');
        if (infoEmail) infoEmail.textContent = bersih;
        if (lblPeran) lblPeran.textContent = bersih;
        tampilkanNotif('Nama diubah menjadi ' + bersih + '.', 'hijau');
      });
    }

    // Form Login
    const formLogin = document.getElementById('formLoginInternal');
    if (formLogin) {
      formLogin.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        const email = document.getElementById('inputEmailLogin').value;
        const sandi = document.getElementById('inputSandiLogin').value;
        const btn = document.getElementById('tombolMasukLogin');
        const galatBox = document.getElementById('pesanGalatLogin');

        if (galatBox) galatBox.classList.add('hidden');
        if (btn) { btn.disabled = true; btn.textContent = 'Memeriksa akun…'; }

        try {
          const sesi = await SB.masukDenganEmail(email, sandi);
          document.getElementById('inputSandiLogin').value = '';
          await masukKeAplikasi(sesi);
        } catch (e) {
          if (galatBox) {
            galatBox.textContent = e.message;
            galatBox.classList.remove('hidden');
          }
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = 'Masuk ke Ruang Kerja'; }
        }
      });
    }

    // Navigasi 3 menu (Desktop + HP)
    document.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        pindahMenuUtama(btn.getAttribute('data-menu'));
      });
    });

    // Tarikan Terakhir
    const btnTarikan = document.getElementById('tombolTarikanTerakhir');
    if (btnTarikan) {
      btnTarikan.addEventListener('click', function () { segarkanTarikanTerakhir(true); });
    }

    // Tombol + Tautan & Modal
    const btnModalTautan = document.getElementById('tombolBukaModalTautan');
    if (btnModalTautan) btnModalTautan.addEventListener('click', bukaModalTautan);
    ['latarModalTautan', 'tombolTutupModalTautan', 'tombolBatalModalTautan'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', tutupModalTautan);
    });
    const formManual = document.getElementById('formTautanManual');
    if (formManual) formManual.addEventListener('submit', simpanTautanManual);

    // Dropdown Menu Titik Tiga
    const btnMenu = document.getElementById('tombolMenuLainnya');
    const ddMenu = document.getElementById('dropdownMenuLainnya');
    if (btnMenu && ddMenu) {
      btnMenu.addEventListener('click', function (ev) {
        ev.stopPropagation();
        ddMenu.classList.toggle('hidden');
      });
      document.addEventListener('click', function (ev) {
        if (!ddMenu.classList.contains('hidden') && !ddMenu.contains(ev.target) && !btnMenu.contains(ev.target)) {
          ddMenu.classList.add('hidden');
        }
      });
    }

    const btnSegarkan = document.getElementById('tombolSegarkanData');
    if (btnSegarkan) {
      btnSegarkan.addEventListener('click', async function () {
        tutupDropdownLainnya();
        await muatUlangDataRingan();
        tampilkanNotif('Antrean dan status terbaru disegarkan.', 'hijau');
      });
    }

    const btnJsonAll = document.getElementById('tombolEksporSemuaJson');
    if (btnJsonAll) {
      btnJsonAll.addEventListener('click', function () {
        tutupDropdownLainnya();
        jalankanEksporCadangan('json', false);
      });
    }

    const btnCsvAll = document.getElementById('tombolEksporSemuaCsv');
    if (btnCsvAll) {
      btnCsvAll.addEventListener('click', function () {
        tutupDropdownLainnya();
        jalankanEksporCadangan('csv', false);
      });
    }

    const btnKeluar = document.getElementById('tombolKeluar');
    if (btnKeluar) {
      btnKeluar.addEventListener('click', async function () {
        tutupDropdownLainnya();
        const v = ambilVideoAktif();
        if (v && dikunciOlehSaya(v)) {
          await SB.lepasKunciVideo(v.id).catch(function () {});
        }
        await SB.keluarSesi();
        tampilkanLayarLogin('');
        tampilkanNotif('Anda telah keluar dari sesi internal.', 'biru');
      });
    }

    // Laci Antrean HP/Tablet
    const btnBukaLaci = document.getElementById('tombolBukaLaciAntrean');
    if (btnBukaLaci) btnBukaLaci.addEventListener('click', bukaLaciAntrean);
    ['latarLaciAntrean', 'tombolTutupLaciAntrean'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', tutupLaciAntrean);
    });

    // Kontrol Pemutar YouTube Resmi
    const btnPutar = document.getElementById('tombolPutarJeda');
    if (btnPutar) {
      btnPutar.addEventListener('click', function () {
        YT.togglePutar();
        catatAktivitasPengguna(true);
      });
    }

    const badgeGeser = document.getElementById('badgeGeserDetik');
    YT.pasangTombolTahanGeser(
      document.getElementById('tombolMundur5'),
      -1,
      -5,
      function () { if (badgeGeser) badgeGeser.classList.remove('hidden'); catatAktivitasPengguna(true); },
      function () { if (badgeGeser) badgeGeser.classList.add('hidden'); }
    );
    YT.pasangTombolTahanGeser(
      document.getElementById('tombolMaju5'),
      1,
      5,
      function () { if (badgeGeser) badgeGeser.classList.remove('hidden'); catatAktivitasPengguna(true); },
      function () { if (badgeGeser) badgeGeser.classList.add('hidden'); }
    );

    const pilihKecepatan = document.getElementById('pilihKecepatanPutar');
    if (pilihKecepatan) {
      pilihKecepatan.addEventListener('change', function () {
        state.kecepatanPutar = Number(pilihKecepatan.value);
        YT.ubahKecepatan(state.kecepatanPutar);
        const pill = document.getElementById('labelKecepatanPill');
        if (pill) pill.textContent = state.kecepatanPutar + 'x';
        catatAktivitasPengguna(true);
      });
    }

    const garisWaktu = document.getElementById('garisWaktuVideo');
    if (garisWaktu) {
      garisWaktu.addEventListener('click', function (ev) {
        const durasi = state.durasiSekarang > 0 ? state.durasiSekarang : (ambilVideoAktif()?.durasi || 0);
        if (!durasi) return;
        const rect = garisWaktu.getBoundingClientRect();
        const rasio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        YT.lompatKeDetik(Math.floor(rasio * durasi), false);
        catatAktivitasPengguna(true);
      });
    }

    const btnTandai = document.getElementById('tombolTandaiMenit');
    if (btnTandai) btnTandai.addEventListener('click', tandaiMenitSekarang);

    ['tombolJedaSesiDesktop', 'tombolJedaSesiHp'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', toggleJedaSesi);
    });

    const btnMiniHp = document.getElementById('tombolMiniHp');
    if (btnMiniHp) {
      btnMiniHp.addEventListener('click', function () {
        state.pemutarMiniHp = !state.pemutarMiniHp;
        const bingkai = document.getElementById('bingkaiPemutarYoutube');
        if (bingkai) {
          bingkai.className = 'relative bg-[#0F1E3A] transition-all duration-200 overflow-hidden ' +
            (state.pemutarMiniHp ? 'h-32 md:h-auto md:aspect-video' : 'aspect-video');
        }
        btnMiniHp.textContent = state.pemutarMiniHp ? 'Perbesar Layar' : 'Perkecil Layar';
      });
    }
  }

  /* =====================================================================
     TITIK MASUK AWAL
     ===================================================================== */
  document.addEventListener('DOMContentLoaded', async function () {
    pasangSemuaEventStatis();

    const konfig = SB.ambilKonfig();
    if (!konfig) {
      const warn = document.getElementById('peringatanKonfigLogin');
      const btn = document.getElementById('tombolMasukLogin');
      const btnTamu = document.getElementById('tombolMasukTamu');
      if (warn) warn.classList.remove('hidden');
      if (btn) btn.disabled = true;
      if (btnTamu) btnTamu.disabled = true;
      return;
    }

    const sesiTersimpan = await SB.pulihkanSesi();
    if (sesiTersimpan) {
      await masukKeAplikasi(sesiTersimpan);
    } else if (SB.bacaNamaTamu()) {
      // Pernah masuk sebagai tamu di peramban ini: langsung masuk tanpa layar apa pun
      try {
        await masukKeAplikasi(await SB.masukSebagaiTamu(SB.bacaNamaTamu()));
      } catch (e) {
        tampilkanLayarLogin(e.message);
      }
    } else {
      tampilkanLayarLogin('');
    }
  });
})();
