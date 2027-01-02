/* =====================================================================
   MODUL PEMUTAR RESMI YOUTUBE (YouTube IFrame Player API)
   Memutar video resmi YouTube langsung di peramban tanpa mengunduh
   berkas video/audio. Mendukung kecepatan 0.25x–2x, lompat ±5 detik,
   tekan-tahan geser per detik, dan lompat ke titik penanda menit.
   ===================================================================== */

window.MejaPemutar = (function () {
  let ytPlayer = null;
  let apiSiap = false;
  let apiDimuat = false;
  let pemutarSiap = false;
  let videoTertunda = null;
  let videoAktifId = '';
  let kecepatanAktif = 1;
  let sedangPutar = false;
  let durasiTerakhir = 0;
  let waktuTerakhir = 0;
  let intervalDetak = null;

  let pendengar = {
    onWaktuBerubah: function () {},
    onStatusBerubah: function () {},
    onMetadataSiap: function () {},
    onGalat: function () {},
  };

  function muatSkripYoutube() {
    if (apiDimuat) return;
    apiDimuat = true;

    if (window.YT && window.YT.Player) {
      apiSiap = true;
      buatInstanceJikaPerlu();
      return;
    }

    const fungsiLama = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      apiSiap = true;
      if (typeof fungsiLama === 'function') {
        try { fungsiLama(); } catch (e) {}
      }
      buatInstanceJikaPerlu();
    };

    const skrip = document.createElement('script');
    skrip.src = 'https://www.youtube.com/iframe_api';
    skrip.async = true;
    document.head.appendChild(skrip);
  }

  function buatInstanceJikaPerlu() {
    if (!apiSiap || ytPlayer) return;
    const wadah = document.getElementById('wadahIframeYoutube');
    if (!wadah) return;

    const idAwal = videoTertunda ? videoTertunda.youtubeId : '';

    ytPlayer = new window.YT.Player('wadahIframeYoutube', {
      videoId: idAwal,
      playerVars: {
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: function () {
          pemutarSiap = true;
          try { ytPlayer.setPlaybackRate(kecepatanAktif); } catch (e) {}
          mulaiDetak();

          if (videoTertunda) {
            const t = videoTertunda;
            videoTertunda = null;
            jalankanMuatVideo(t.youtubeId, t.mulaiDetik, t.putarLangsung);
          }
        },
        onStateChange: function (ev) {
          const YTState = window.YT ? window.YT.PlayerState : {};
          sedangPutar = ev.data === YTState.PLAYING;

          if (ev.data === YTState.PLAYING || ev.data === YTState.PAUSED || ev.data === YTState.CUED) {
            kirimMetadataDariPemutar();
          }

          pendengar.onStatusBerubah({
            sedangPutar: sedangPutar,
            kodeStatus: ev.data,
          });
          laporkanWaktu();
        },
        onError: function (ev) {
          sedangPutar = false;
          pendengar.onStatusBerubah({ sedangPutar: false, kodeStatus: -1 });
          pendengar.onGalat(ev.data, videoAktifId);
        },
      },
    });
  }

  function kirimMetadataDariPemutar() {
    if (!ytPlayer || !pemutarSiap) return;
    try {
      const durasi = Math.floor(Number(ytPlayer.getDuration() || 0));
      const dataVideo = typeof ytPlayer.getVideoData === 'function' ? ytPlayer.getVideoData() : null;
      if (durasi > 0) durasiTerakhir = durasi;
      pendengar.onMetadataSiap({
        youtubeId: videoAktifId,
        durasi: durasiTerakhir,
        penulis: dataVideo && dataVideo.author ? String(dataVideo.author).trim() : '',
        judul: dataVideo && dataVideo.title ? String(dataVideo.title).trim() : '',
      });
    } catch (e) {
      // Abaikan bila metadata belum tersedia
    }
  }

  function laporkanWaktu() {
    if (!ytPlayer || !pemutarSiap) return;
    try {
      const t = Number(ytPlayer.getCurrentTime() || 0);
      const d = Number(ytPlayer.getDuration() || 0);
      if (isFinite(t) && t >= 0) waktuTerakhir = Math.floor(t);
      if (isFinite(d) && d > 0) durasiTerakhir = Math.floor(d);
      pendengar.onWaktuBerubah(waktuTerakhir, durasiTerakhir);
    } catch (e) {}
  }

  function mulaiDetak() {
    if (intervalDetak) clearInterval(intervalDetak);
    intervalDetak = setInterval(function () {
      if (pemutarSiap && ytPlayer) {
        laporkanWaktu();
      }
    }, 450);
  }

  function jalankanMuatVideo(youtubeId, mulaiDetik, putarLangsung) {
    if (!youtubeId) return;
    videoAktifId = youtubeId;
    waktuTerakhir = Math.max(0, Math.floor(Number(mulaiDetik || 0)));
    durasiTerakhir = 0;

    try {
      if (putarLangsung) {
        ytPlayer.loadVideoById({ videoId: youtubeId, startSeconds: waktuTerakhir });
      } else {
        ytPlayer.cueVideoById({ videoId: youtubeId, startSeconds: waktuTerakhir });
      }
      ytPlayer.setPlaybackRate(kecepatanAktif);
    } catch (e) {}

    pendengar.onWaktuBerubah(waktuTerakhir, durasiTerakhir);
  }

  function inisialisasi(opsi) {
    pendengar = Object.assign(pendengar, opsi || {});
    muatSkripYoutube();
  }

  function muatVideo(youtubeId, mulaiDetik, putarLangsung) {
    videoAktifId = youtubeId || '';
    sedangPutar = false;
    waktuTerakhir = Math.max(0, Math.floor(Number(mulaiDetik || 0)));
    pendengar.onStatusBerubah({ sedangPutar: false, kodeStatus: 5 });

    if (!youtubeId) return;

    if (!pemutarSiap || !ytPlayer) {
      videoTertunda = {
        youtubeId: youtubeId,
        mulaiDetik: waktuTerakhir,
        putarLangsung: Boolean(putarLangsung),
      };
      muatSkripYoutube();
      buatInstanceJikaPerlu();
      return;
    }

    jalankanMuatVideo(youtubeId, waktuTerakhir, Boolean(putarLangsung));
  }

  function putar() {
    if (!pemutarSiap || !ytPlayer) return;
    try { ytPlayer.playVideo(); } catch (e) {}
  }

  function jeda() {
    if (!pemutarSiap || !ytPlayer) return;
    try { ytPlayer.pauseVideo(); } catch (e) {}
  }

  function togglePutar() {
    if (sedangPutar) {
      jeda();
    } else {
      putar();
    }
  }

  function lompatKeDetik(detik, langsungPutar) {
    const maks = durasiTerakhir > 0 ? durasiTerakhir : 86400;
    const target = Math.max(0, Math.min(maks, Math.floor(Number(detik || 0))));
    waktuTerakhir = target;

    if (pemutarSiap && ytPlayer) {
      try {
        ytPlayer.seekTo(target, true);
        if (langsungPutar) ytPlayer.playVideo();
      } catch (e) {}
    }
    pendengar.onWaktuBerubah(waktuTerakhir, durasiTerakhir);
  }

  function geserDetik(selisih) {
    const sekarang = ambilWaktuSekarang();
    lompatKeDetik(sekarang + Number(selisih || 0), false);
  }

  function ubahKecepatan(nilai) {
    const angka = Number(nilai);
    if (!isFinite(angka) || angka < 0.25 || angka > 2) return;
    kecepatanAktif = angka;
    if (pemutarSiap && ytPlayer) {
      try { ytPlayer.setPlaybackRate(angka); } catch (e) {}
    }
  }

  function ambilWaktuSekarang() {
    if (pemutarSiap && ytPlayer) {
      try {
        const t = Number(ytPlayer.getCurrentTime());
        if (isFinite(t) && t >= 0) {
          waktuTerakhir = Math.floor(t);
          return waktuTerakhir;
        }
      } catch (e) {}
    }
    return waktuTerakhir;
  }

  function ambilDurasi() {
    if (pemutarSiap && ytPlayer) {
      try {
        const d = Number(ytPlayer.getDuration());
        if (isFinite(d) && d > 0) {
          durasiTerakhir = Math.floor(d);
          return durasiTerakhir;
        }
      } catch (e) {}
    }
    return durasiTerakhir;
  }

  // Pengendali tombol klik (±5 dtk) vs tekan-tahan (±1 dtk terus-menerus)
  function pasangTombolTahanGeser(tombol, arah, langkahKlik, onMulaiTahan, onSelesaiTahan) {
    if (!tombol) return;
    let timerTunggu = null;
    let timerUlang = null;
    let sempatTahan = false;
    let aktif = false;

    function hentikan() {
      if (timerTunggu) clearTimeout(timerTunggu);
      if (timerUlang) clearInterval(timerUlang);
      timerTunggu = null;
      timerUlang = null;
      if (sempatTahan && typeof onSelesaiTahan === 'function') {
        onSelesaiTahan();
      }
    }

    tombol.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      aktif = true;
      sempatTahan = false;
      hentikan();

      timerTunggu = setTimeout(function () {
        sempatTahan = true;
        if (typeof onMulaiTahan === 'function') onMulaiTahan();
        geserDetik(arah);
        timerUlang = setInterval(function () {
          geserDetik(arah);
        }, 180);
      }, 320);
    });

    tombol.addEventListener('pointerup', function (ev) {
      ev.preventDefault();
      if (!aktif) return;
      aktif = false;
      const tadiTahan = sempatTahan;
      hentikan();
      if (!tadiTahan) {
        geserDetik(langkahKlik);
      }
      sempatTahan = false;
    });

    tombol.addEventListener('pointerleave', function () {
      if (!aktif) return;
      aktif = false;
      hentikan();
      sempatTahan = false;
    });

    tombol.addEventListener('pointercancel', function () {
      if (!aktif) return;
      aktif = false;
      hentikan();
      sempatTahan = false;
    });
  }

  return {
    inisialisasi: inisialisasi,
    muatVideo: muatVideo,
    putar: putar,
    jeda: jeda,
    togglePutar: togglePutar,
    lompatKeDetik: lompatKeDetik,
    geserDetik: geserDetik,
    ubahKecepatan: ubahKecepatan,
    ambilWaktuSekarang: ambilWaktuSekarang,
    ambilDurasi: ambilDurasi,
    sedangMemutar: function () { return sedangPutar; },
    pasangTombolTahanGeser: pasangTombolTahanGeser,
  };
})();
