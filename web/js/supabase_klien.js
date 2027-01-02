/* =====================================================================
   MODUL KLIEN SUPABASE (AUTENTIKASI, DATA, & KUNCI VIDEO RPC)
   Hanya memakai kunci PUBLIK dari config.js (hasil web/buat_config.py).
   Kunci rahasia (service_role) tidak pernah ada di peramban.
   ===================================================================== */

window.MejaSupabase = (function () {
  const KUNCI_SESI_LOKAL = 'meja_dengar_sesi_supabase_v1';
  const PERAN_RESMI = ['admin', 'final_checker', 'reviewer'];
  const KUNCI_NAMA_TAMU = 'meja_dengar_nama_tamu_v1';

  let sesiAktif = null;
  let janjiSegarkanToken = null;

  function ambilKonfig() {
    const k = window.PEMANTAU_KONFIG;
    if (!k || !k.supabaseUrl || !k.kunciPublik) return null;
    return {
      url: String(k.supabaseUrl).replace(/\/+$/, ''),
      kunciPublik: String(k.kunciPublik).trim(),
    };
  }

  function bacaPayloadJwt(token) {
    try {
      const bagian = String(token || '').split('.')[1];
      if (!bagian) return null;
      const base64 = bagian.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const biner = atob(padded);
      const bytes = Uint8Array.from(biner, function (c) { return c.charCodeAt(0); });
      const teks = new TextDecoder().decode(bytes);
      return JSON.parse(teks);
    } catch (e) {
      return null;
    }
  }

  function labelPeranIndonesia(peran) {
    if (peran === 'admin') return 'Admin';
    if (peran === 'final_checker') return 'Verifikator';
    if (peran === 'reviewer') return 'Anggota Tim';
    return 'Belum Diatur';
  }

  /* --- Nama tamu (tersimpan di peramban ini saja) --- */
  function bacaNamaTamu() {
    try {
      return String(localStorage.getItem(KUNCI_NAMA_TAMU) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function simpanNamaTamu(nama) {
    const bersih = String(nama || '').trim().slice(0, 40);
    try {
      if (bersih) localStorage.setItem(KUNCI_NAMA_TAMU, bersih);
    } catch (e) {
      // Abaikan jika penyimpanan lokal dibatasi peramban
    }
    if (sesiAktif && sesiAktif.tamu && bersih) sesiAktif.namaTampil = bersih;
    return bersih;
  }

  function ekstrakProfilSesi(dataSesi) {
    if (!dataSesi || !dataSesi.access_token) return null;
    const payload = bacaPayloadJwt(dataSesi.access_token) || {};
    const user = dataSesi.user || {};
    const appMeta = payload.app_metadata || user.app_metadata || {};
    const userMeta = payload.user_metadata || user.user_metadata || {};
    // Tamu = sesi anonymous sign-in. Peran sebenarnya ditentukan basis data;
    // di sini hanya untuk menyesuaikan tampilan (tamu diperlakukan sebagai Verifikator).
    const tamu = payload.is_anonymous === true || user.is_anonymous === true;
    const peran = tamu ? 'final_checker' : String(appMeta.role || '').trim();
    const email = user.email || payload.email || '';
    const namaTampil =
      (tamu && bacaNamaTamu()) ||
      (userMeta.full_name && String(userMeta.full_name).trim()) ||
      (userMeta.name && String(userMeta.name).trim()) ||
      (email ? email.split('@')[0] : 'Anggota Tim');

    const expiresAt = dataSesi.expires_at
      ? Number(dataSesi.expires_at)
      : payload.exp
      ? Number(payload.exp)
      : Math.floor(Date.now() / 1000) + 3600;

    return {
      accessToken: dataSesi.access_token,
      refreshToken: dataSesi.refresh_token || '',
      expiresAt: expiresAt,
      userId: user.id || payload.sub || '',
      email: email,
      namaTampil: namaTampil,
      peran: peran,
      tamu: tamu,
      labelPeran: tamu ? 'Tamu Tim' : labelPeranIndonesia(peran),
      peranSah: PERAN_RESMI.indexOf(peran) !== -1,
      bisaVerifikasi: peran === 'admin' || peran === 'final_checker',
      adalahAdmin: peran === 'admin',
    };
  }

  function simpanSesiLokal(dataMentah) {
    try {
      if (!dataMentah) {
        localStorage.removeItem(KUNCI_SESI_LOKAL);
      } else {
        localStorage.setItem(KUNCI_SESI_LOKAL, JSON.stringify({
          access_token: dataMentah.access_token,
          refresh_token: dataMentah.refresh_token,
          expires_at: dataMentah.expires_at,
          user: dataMentah.user || null,
        }));
      }
    } catch (e) {
      // Abaikan jika penyimpanan lokal dibatasi peramban
    }
  }

  function bacaSesiLokal() {
    try {
      const mentah = localStorage.getItem(KUNCI_SESI_LOKAL);
      return mentah ? JSON.parse(mentah) : null;
    } catch (e) {
      return null;
    }
  }

  function pesanGalatRamah(status, tubuh) {
    const pesan = (tubuh && (tubuh.error_description || tubuh.msg || tubuh.message || tubuh.error)) || '';
    if (status === 400 && /invalid login credentials/i.test(pesan)) {
      return 'Email atau kata sandi belum cocok. Periksa kembali dan coba lagi.';
    }
    if (status === 401) {
      return 'Sesi login telah berakhir. Silakan masuk kembali.';
    }
    if (status === 403) {
      return 'Akses ditolak oleh aturan keamanan basis data (RLS).';
    }
    if (pesan) return pesan;
    return 'Permintaan gagal dengan kode ' + status + '.';
  }

  async function segarkanTokenJikaPerlu(paksa) {
    const konfig = ambilKonfig();
    if (!konfig || !sesiAktif || !sesiAktif.refreshToken) return sesiAktif;

    const sekarang = Math.floor(Date.now() / 1000);
    if (!paksa && sesiAktif.expiresAt - sekarang > 90) {
      return sesiAktif;
    }

    if (janjiSegarkanToken) return janjiSegarkanToken;

    janjiSegarkanToken = (async function () {
      try {
        const resp = await fetch(konfig.url + '/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: {
            apikey: konfig.kunciPublik,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ refresh_token: sesiAktif.refreshToken }),
        });
        const tubuh = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !tubuh.access_token) {
          sesiAktif = null;
          simpanSesiLokal(null);
          return null;
        }
        sesiAktif = ekstrakProfilSesi(tubuh);
        simpanSesiLokal(tubuh);
        return sesiAktif;
      } catch (e) {
        return sesiAktif;
      } finally {
        janjiSegarkanToken = null;
      }
    })();

    return janjiSegarkanToken;
  }

  async function masukDenganEmail(email, kataSandi) {
    const konfig = ambilKonfig();
    if (!konfig) {
      throw new Error('Pengaturan Supabase belum terpasang (config.js kosong).');
    }

    const resp = await fetch(konfig.url + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: {
        apikey: konfig.kunciPublik,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: String(email || '').trim(),
        password: String(kataSandi || ''),
      }),
    });
    const tubuh = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !tubuh.access_token) {
      throw new Error(pesanGalatRamah(resp.status, tubuh));
    }

    const profil = ekstrakProfilSesi(tubuh);
    if (!profil || !profil.peranSah) {
      await fetch(konfig.url + '/auth/v1/logout', {
        method: 'POST',
        headers: {
          apikey: konfig.kunciPublik,
          Authorization: 'Bearer ' + tubuh.access_token,
        },
      }).catch(function () {});
      simpanSesiLokal(null);
      sesiAktif = null;
      throw new Error('Akun ini belum memiliki peran internal (admin / final_checker / reviewer). Hubungi Admin.');
    }

    sesiAktif = profil;
    simpanSesiLokal(tubuh);
    return sesiAktif;
  }

  async function masukSebagaiTamu(nama) {
    const konfig = ambilKonfig();
    if (!konfig) {
      throw new Error('Pengaturan Supabase belum terpasang (config.js kosong).');
    }
    const bersih = simpanNamaTamu(nama);
    if (!bersih) throw new Error('Isi nama atau inisial Anda dulu.');

    const resp = await fetch(konfig.url + '/auth/v1/signup', {
      method: 'POST',
      headers: {
        apikey: konfig.kunciPublik,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ data: { full_name: bersih } }),
    });
    const tubuh = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !tubuh.access_token) {
      if (/anonymous/i.test(String(tubuh.msg || tubuh.message || tubuh.error_description || ''))) {
        throw new Error('Masuk langsung belum dinyalakan di Supabase (Allow anonymous sign-ins). Hubungi Admin.');
      }
      throw new Error(pesanGalatRamah(resp.status, tubuh));
    }

    sesiAktif = ekstrakProfilSesi(tubuh);
    simpanSesiLokal(tubuh);
    return sesiAktif;
  }

  async function pulihkanSesi() {
    const konfig = ambilKonfig();
    if (!konfig) return null;

    const tersimpan = bacaSesiLokal();
    if (!tersimpan || !tersimpan.access_token) return null;

    sesiAktif = ekstrakProfilSesi(tersimpan);
    if (!sesiAktif) {
      simpanSesiLokal(null);
      return null;
    }

    const segar = await segarkanTokenJikaPerlu(false);
    if (!segar || !segar.peranSah) {
      sesiAktif = null;
      simpanSesiLokal(null);
      return null;
    }
    return segar;
  }

  async function keluarSesi() {
    const konfig = ambilKonfig();
    const token = sesiAktif ? sesiAktif.accessToken : '';
    const sedangTamu = Boolean(sesiAktif && sesiAktif.tamu);
    sesiAktif = null;
    simpanSesiLokal(null);
    if (sedangTamu) {
      try { localStorage.removeItem(KUNCI_NAMA_TAMU); } catch (e) {}
    }

    if (konfig && token) {
      try {
        await fetch(konfig.url + '/auth/v1/logout', {
          method: 'POST',
          headers: {
            apikey: konfig.kunciPublik,
            Authorization: 'Bearer ' + token,
          },
        });
      } catch (e) {
        // Tetap keluar di sisi peramban walau jaringan terputus
      }
    }
  }

  async function permintaanRest(jalur, opsi) {
    const konfig = ambilKonfig();
    if (!konfig) throw new Error('Pengaturan Supabase belum tersedia.');

    const sesi = await segarkanTokenJikaPerlu(false);
    if (!sesi || !sesi.accessToken) {
      const galatSesi = new Error('Sesi login telah berakhir. Silakan masuk kembali.');
      galatSesi.kode = 'SESI_HABIS';
      throw galatSesi;
    }

    const pengaturan = opsi || {};
    const headers = Object.assign(
      {
        apikey: konfig.kunciPublik,
        Authorization: 'Bearer ' + sesi.accessToken,
      },
      pengaturan.headers || {}
    );

    if (pengaturan.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const resp = await fetch(konfig.url + '/rest/v1/' + jalur, {
      method: pengaturan.method || 'GET',
      headers: headers,
      body: pengaturan.body ? JSON.stringify(pengaturan.body) : undefined,
    });

    const teks = await resp.text();
    let data = null;
    if (teks) {
      try { data = JSON.parse(teks); } catch (e) { data = teks; }
    }

    if (!resp.ok) {
      const galat = new Error(pesanGalatRamah(resp.status, typeof data === 'object' ? data : null));
      galat.status = resp.status;
      galat.detail = data;
      throw galat;
    }

    return data;
  }

  async function panggilRpc(namaFungsi, parameter) {
    return permintaanRest('rpc/' + namaFungsi, {
      method: 'POST',
      body: parameter || {},
    });
  }

  async function ambilTarikanTerakhir() {
    const hasil = await permintaanRest(
      'collector_runs?select=id,started_at,finished_at,status,search_calls,new_videos,failed_jobs&order=started_at.desc&limit=1'
    );
    return Array.isArray(hasil) && hasil.length > 0 ? hasil[0] : null;
  }

  async function ambilSemuaDataKerja() {
    const sesi = sesiAktif;
    const daftarJanji = [
      permintaanRest(
        'videos?select=id,youtube_video_id,youtube_channel_id,channel_title,channel_id,title,description,thumbnail_url,published_at,duration_seconds,view_count,like_count,comment_count,has_activity_spike,spike_detected_at,source,filter_status,youtube_status,is_hidden,locked_by,locked_by_label,locked_at,lock_expires_at,created_at&filter_status=neq.REJECTED&is_hidden=eq.false&youtube_status=eq.AVAILABLE&order=published_at.desc.nullslast,created_at.desc&limit=250'
      ),
      permintaanRest(
        'human_reviews?select=id,video_id,reviewer_id,content_label,safe_subtype,evidence_quote,actual_fact,marked_timestamps,verification_status,verified_by,verified_at,verification_note,created_at,updated_at&order=updated_at.desc&limit=600'
      ),
      permintaanRest(
        'video_analyses?select=id,video_id,analyzer,indication,sentiment,risk_score,evidence_quote,confidence,created_at&order=created_at.desc&limit=600'
      ),
      permintaanRest(
        'figures?select=id,slug,display_name,is_active&order=display_name.asc'
      ),
      permintaanRest(
        'video_figures?select=video_id,figure_id,match_type&limit=1000'
      ),
      ambilTarikanTerakhir(),
    ];

    // Admin boleh memuat daftar nama kanal pantauan untuk melengkapi label kanal
    if (sesi && sesi.adalahAdmin) {
      daftarJanji.push(
        permintaanRest('channels?select=id,youtube_channel_id,name&limit=500').catch(function () { return []; })
      );
    } else {
      daftarJanji.push(Promise.resolve([]));
    }

    const hasil = await Promise.all(daftarJanji);
    return {
      videos: Array.isArray(hasil[0]) ? hasil[0] : [],
      reviews: Array.isArray(hasil[1]) ? hasil[1] : [],
      analyses: Array.isArray(hasil[2]) ? hasil[2] : [],
      figures: Array.isArray(hasil[3]) ? hasil[3] : [],
      videoFigures: Array.isArray(hasil[4]) ? hasil[4] : [],
      tarikanTerakhir: hasil[5] || null,
      channels: Array.isArray(hasil[6]) ? hasil[6] : [],
    };
  }

  async function kunciVideo(videoId, label) {
    return panggilRpc('claim_video_lock', {
      p_video_id: videoId,
      p_label: label || (sesiAktif ? sesiAktif.namaTampil : null),
    });
  }

  async function perpanjangKunciVideo(videoId) {
    return panggilRpc('extend_video_lock', {
      p_video_id: videoId,
    });
  }

  async function lepasKunciVideo(videoId) {
    return panggilRpc('release_video_lock', {
      p_video_id: videoId,
    });
  }

  async function tambahVideoManual(data) {
    if (!sesiAktif) throw new Error('Anda harus masuk terlebih dahulu.');

    const payload = {
      youtube_video_id: data.youtubeVideoId,
      channel_title: data.channelTitle || null,
      title: data.title,
      description: data.description || null,
      thumbnail_url: 'https://i.ytimg.com/vi/' + data.youtubeVideoId + '/hqdefault.jpg',
      source: 'MANUAL',
      filter_status: 'MANUAL_ADDED',
      youtube_status: 'AVAILABLE',
      is_hidden: false,
      added_by: sesiAktif.userId,
    };

    const hasil = await permintaanRest('videos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: payload,
    });

    const videoBaru = Array.isArray(hasil) ? hasil[0] : hasil;

    // Hubungkan otomatis ke tokoh aktif bila ada (match_type = MANUAL sesuai kebijakan RLS)
    if (videoBaru && videoBaru.id && Array.isArray(data.figureIds) && data.figureIds.length > 0) {
      const barisTokoh = data.figureIds.map(function (fid) {
        return { video_id: videoBaru.id, figure_id: fid, match_type: 'MANUAL' };
      });
      await permintaanRest('video_figures', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates' },
        body: barisTokoh,
      }).catch(function () {});
    }

    return videoBaru;
  }

  async function simpanPenilaianTim(data) {
    if (!sesiAktif) throw new Error('Anda harus masuk terlebih dahulu.');

    const payload = {
      video_id: data.videoId,
      reviewer_id: sesiAktif.userId,
      content_label: data.contentLabel,
      safe_subtype: data.contentLabel === 'KONTEN_AMAN' ? data.safeSubtype : null,
      evidence_quote: data.evidenceQuote || null,
      actual_fact: data.actualFact || null,
      marked_timestamps: Array.isArray(data.markedTimestamps) ? data.markedTimestamps : [],
    };

    if (data.reviewId) {
      const hasilUpdate = await permintaanRest(
        'human_reviews?id=eq.' + encodeURIComponent(data.reviewId),
        {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: {
            content_label: payload.content_label,
            safe_subtype: payload.safe_subtype,
            evidence_quote: payload.evidence_quote,
            actual_fact: payload.actual_fact,
            marked_timestamps: payload.marked_timestamps,
          },
        }
      );
      return Array.isArray(hasilUpdate) ? hasilUpdate[0] : hasilUpdate;
    }

    const hasilInsert = await permintaanRest('human_reviews', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: payload,
    });
    return Array.isArray(hasilInsert) ? hasilInsert[0] : hasilInsert;
  }

  async function simpanKeputusanVerifikasi(data) {
    if (!sesiAktif || !sesiAktif.bisaVerifikasi) {
      throw new Error('Hanya Verifikator atau Admin yang boleh menyimpan keputusan verifikasi.');
    }

    // Hanya mengubah kolom verifikasi — usulan awal & penanda menit tim tidak pernah ditimpa
    const hasil = await permintaanRest(
      'human_reviews?id=eq.' + encodeURIComponent(data.reviewId),
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: {
          verification_status: data.verificationStatus,
          verification_note: data.verificationNote || null,
        },
      }
    );
    return Array.isArray(hasil) ? hasil[0] : hasil;
  }

  return {
    ambilKonfig: ambilKonfig,
    ambilSesiAktif: function () { return sesiAktif; },
    masukDenganEmail: masukDenganEmail,
    masukSebagaiTamu: masukSebagaiTamu,
    bacaNamaTamu: bacaNamaTamu,
    simpanNamaTamu: simpanNamaTamu,
    pulihkanSesi: pulihkanSesi,
    keluarSesi: keluarSesi,
    ambilTarikanTerakhir: ambilTarikanTerakhir,
    ambilSemuaDataKerja: ambilSemuaDataKerja,
    kunciVideo: kunciVideo,
    perpanjangKunciVideo: perpanjangKunciVideo,
    lepasKunciVideo: lepasKunciVideo,
    tambahVideoManual: tambahVideoManual,
    simpanPenilaianTim: simpanPenilaianTim,
    simpanKeputusanVerifikasi: simpanKeputusanVerifikasi,
  };
})();
