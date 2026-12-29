// Halaman status koneksi. Hanya memakai kunci PUBLIK (anon/publishable) dari config.js.
// Kunci service_role / secret TIDAK PERNAH boleh dipakai di sini.
(function () {
  function set(id, ok, teks) {
    var li = document.getElementById(id);
    li.className = ok ? "ok" : "gagal";
    li.querySelector("span").textContent = teks;
  }
  function tutupTimeout(ms) {
    var c = new AbortController();
    setTimeout(function () { c.abort(); }, ms);
    return c.signal;
  }

  set("hosting", true, "tayang (halaman ini terbuka)");
  var k = window.PEMANTAU_KONFIG;
  if (!k || !k.supabaseUrl || !k.kunciPublik) {
    set("konfigurasi", false, "belum diisi (cek variabel di Cloudflare Pages)");
    set("basis-data", false, "dilewati");
    set("gembok", false, "dilewati");
    return;
  }
  set("konfigurasi", true, "terisi");
  var kepala = { apikey: k.kunciPublik };

  fetch(k.supabaseUrl + "/auth/v1/health", { headers: kepala, signal: tutupTimeout(8000) })
    .then(function (r) { set("basis-data", r.ok, r.ok ? "tersambung" : "menjawab kode " + r.status); })
    .catch(function () { set("basis-data", false, "tidak terjangkau"); });

  // Pengunjung belum login harus DITOLAK. Dijawab 401/403 = gembok benar.
  fetch(k.supabaseUrl + "/rest/v1/videos?select=id&limit=1", { headers: kepala, signal: tutupTimeout(8000) })
    .then(function (r) {
      if (r.status === 401 || r.status === 403) { set("gembok", true, "tertutup (benar)"); return; }
      if (r.ok) { set("gembok", false, "TERBUKA: periksa aturan keamanan!"); return; }
      set("gembok", false, "jawaban tak terduga: kode " + r.status);
    })
    .catch(function () { set("gembok", false, "tidak terjangkau"); });

  document.getElementById("waktu").textContent = "Diperiksa: " + new Date().toLocaleString("id-ID");
})();
