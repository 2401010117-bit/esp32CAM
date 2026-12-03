(() => {
  'use strict';

  /* ===== Alamat kamera =====
     Diketik lewat kotak "alamat IP" di aplikasi dan disimpan di HP.
     Alamat IP kamera tampil di Serial Monitor Arduino setelah kamera tersambung Wi-Fi. */
  let HOST = '';
  let BASE = '';

  const STORE_KEY = 'pantau-kamera:v3';
  const OLD_KEY = 'pantau-kamera:v2';
  const DEFAULTS = {
    host: '',         // alamat IP kamera (diisi pengguna)
    rot: 90,          // 90 = gambar tampil tegak (portrait)
    zoom: 0,          // 0 = gambar tampil utuh (tidak terpotong), 100 = isi layar (terpotong)
    wake: 1,
    framesize: 8,     // VGA 640x480
    quality: 12,      // angka kecil = lebih halus (titik awal; mode otomatis menyesuaikan sendiri)
    vmode: 'lancar',  // lancar | seimbang | tajam | manual
    brightness: 1,
    contrast: 0,
    saturation: -2,
    vflip: 1,
    hmirror: 0
  };
  const SENSOR_KEYS = ['framesize', 'quality', 'brightness', 'contrast', 'saturation', 'vflip', 'hmirror'];
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

  // Target ukuran tiap frame (KB) yang dijaga kamera. 0 = mati (kehalusan manual).
  // Frame lebih kecil = lebih lancar, frame lebih besar = lebih tajam tetapi fps turun.
  const BUDGET = { lancar: 25, seimbang: 45, tajam: 90, manual: 0 };
  const MODE_HINT = {
    lancar: 'Mode lancar: frame dibuat kecil agar fps stabil',
    seimbang: 'Mode seimbang: tajam dan cukup lancar',
    tajam: 'Mode tajam: gambar halus, fps lebih rendah',
    manual: 'Mode manual: kehalusan diatur dari slider'
  };

  // Daftar resolusi: id sama dengan nomor yang dikirim ke kamera.
  // w x h = ukuran asli dari kamera. Di layar ditulis terbalik jika gambar diputar 90°/270°.
  const RES = [
    { id: 14, name: 'FHD',   w: 1920, h: 1080, note: '16:9' },
    { id: 13, name: 'UXGA',  w: 1600, h: 1200 },
    { id: 12, name: 'SXGA',  w: 1280, h: 1024 },
    { id: 11, name: 'HD',    w: 1280, h: 720,  note: '16:9' },
    { id: 10, name: 'XGA',   w: 1024, h: 768 },
    { id: 9,  name: 'SVGA',  w: 800,  h: 600 },
    { id: 8,  name: 'VGA',   w: 640,  h: 480 },
    { id: 7,  name: 'HVGA',  w: 480,  h: 320 },
    { id: 6,  name: 'CIF',   w: 400,  h: 296 },
    { id: 5,  name: 'QVGA',  w: 320,  h: 240 },
    { id: 4,  name: '',      w: 240,  h: 240 },
    { id: 3,  name: 'HQVGA', w: 240,  h: 176 },
    { id: 2,  name: 'QCIF',  w: 176,  h: 144 },
    { id: 1,  name: 'QQVGA', w: 160,  h: 120 },
    { id: 0,  name: '',      w: 96,   h: 96 }
  ];
  const RES_BY_ID = {};
  RES.forEach((r) => { RES_BY_ID[r.id] = r; });
  const DOCK_IDS = [1, 5, 8, 9, 10, 11, 13];   // tombol cepat di dock

  // Titik awal kehalusan sesuai resolusi (mode otomatis lalu menyesuaikan sendiri di kamera).
  function qualityFor(id) {
    id = Number(id);
    if (id <= 5) return 6;
    if (id <= 8) return 10;
    return 14;
  }

  const $ = (id) => document.getElementById(id);
  const el = {
    stage: $('stage'), canvas: $('camCanvas'), img: $('camImg'),
    chip: $('chip'), chipText: $('chipText'), chipSub: $('chipSub'),
    offlineTitle: $('offlineTitle'), offlineHint: $('offlineHint'),
    ipForm: $('ipForm'), ipInput: $('ipInput'),
    ipFormSheet: $('ipFormSheet'), ipInputSheet: $('ipInputSheet'),
    btnFlash: $('btnFlash'),
    btnRotate: $('btnRotate'), btnFit: $('btnFit'),
    btnSettings: $('btnSettings'), btnClose: $('btnClose'),
    dock: $('dock'), btnTab: $('btnTab'), resWrap: $('resWrap'),
    zoom: $('zoom'), zoomOut: $('zoomOut'),
    sheet: $('sheet'), backdrop: $('backdrop'),
    rot: $('rot'), wake: $('wake'), vmode: $('vmode'), hostText: $('hostText'),
    btnReload: $('btnReload'), btnReset: $('btnReset'),
    toast: $('toast')
  };
  let resBtns = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ===== State ===== */
  let state = load();
  if (!BUDGET.hasOwnProperty(state.vmode)) state.vmode = 'lancar';
  let online = false;
  let flashOn = false;
  let flashBusy = false;
  let resBusy = false;
  let failCount = 0;
  let hostGen = 0;          // naik setiap alamat IP diganti
  let pingTimer = null;
  let toastTimer = null;
  let wakeLock = null;

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return Object.assign({}, DEFAULTS, JSON.parse(raw));
      // Migrasi dari versi lama: ambil hanya alamat IP dan putaran, sisanya pakai bawaan baru
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || '{}');
      const s = Object.assign({}, DEFAULTS);
      if (old.host) s.host = old.host;
      if (old.rot !== undefined) s.rot = old.rot;
      return s;
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* abaikan */ }
  }

  /* ===== Alamat IP ===== */
  // Bersihkan ketikan: buang http://, port, dan garis miring
  function cleanHost(raw) {
    let h = String(raw || '').trim().toLowerCase();
    h = h.replace(/^[a-z]+:\/\//, '');
    h = h.split('/')[0].split('?')[0].split('#')[0];
    h = h.replace(/:\d+$/, '');
    return h;
  }
  function validHost(h) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    return !!m && m.slice(1).every((n) => Number(n) <= 255);
  }
  function setHostValue(h) {
    HOST = h;
    BASE = h ? 'http://' + h : '';
  }
  function syncHostUI() {
    el.hostText.textContent = HOST ? 'Kamera di ' + HOST : 'Alamat IP belum diisi';
    el.ipInput.value = HOST;
    el.ipInputSheet.value = HOST;
  }

  /* ===== Perintah ke ESP32-CAM ===== */
  // mode "no-cors": perintah tetap terkirim walau halaman dibuka dari asal lain
  async function call(path, ms) {
    if (!BASE) return false;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms || 3500);
    try {
      await fetch(BASE + path, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
      return true;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  const sendVar = (name, val) => call('/control?var=' + name + '&val=' + val);

  async function applyAll() {
    if (state.vmode !== 'manual') state.quality = qualityFor(state.framesize);
    syncQualityUI();
    await sendVar('budget', BUDGET[state.vmode]);
    for (const key of SENSOR_KEYS) await sendVar(key, state[key]);
    await sleep(300); // beri waktu sensor menyesuaikan resolusi
  }

  /* ===== Tampilan ===== */
  function setChip(kind, text) {
    el.chip.dataset.state = kind;
    el.chipText.textContent = text;
    el.chipSub.textContent = '';
    el.chipSub.classList.remove('slow');
  }
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2600);
  }
  function zoomLabel() {
    const z = Number(state.zoom);
    return z >= 100 ? 'Isi layar' : z <= 0 ? 'Utuh' : z + '%';
  }
  function isTurned() {
    return (((Number(state.rot) % 360) + 360) % 360) % 180 !== 0;
  }
  // Atur ukuran dan putaran video. zoom 0 = seluruh gambar terlihat (tidak ada yang terpotong).
  function layoutView() {
    const r = ((Number(state.rot) % 360) + 360) % 360;
    const turn = r % 180 !== 0;
    const rw = (imgMode ? el.img.naturalWidth : el.canvas.width) || 640;
    const rh = (imgMode ? el.img.naturalHeight : el.canvas.height) || 480;
    const iw = turn ? rh : rw;   // ukuran gambar setelah diputar
    const ih = turn ? rw : rh;
    const W = el.stage.clientWidth || window.innerWidth;
    const H = el.stage.clientHeight || window.innerHeight;
    const contain = Math.min(W / iw, H / ih);
    const cover = Math.max(W / iw, H / ih);
    const z = Math.max(0, Math.min(100, Number(state.zoom))) / 100;
    const s = contain + (cover - contain) * z;
    [el.canvas, el.img].forEach((v) => {
      v.style.width = rw * s + 'px';
      v.style.height = rh * s + 'px';
      v.style.transform = 'translate(-50%, -50%) rotate(' + r + 'deg)';
    });
  }
  function applyRot() {
    el.rot.value = String(((Number(state.rot) % 360) + 360) % 360);
    layoutView();
    refreshResLabels();
  }
  let layoutQueued = false;
  function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => { layoutQueued = false; layoutView(); });
  }
  window.addEventListener('resize', queueLayout);
  window.addEventListener('orientationchange', queueLayout);
  function updateFlashUI() {
    document.body.classList.toggle('flash-on', flashOn);
    el.btnFlash.setAttribute('aria-pressed', String(flashOn));
  }

  /* ===== Daftar resolusi (ukuran ditulis sesuai arah tampilan) ===== */
  function dimsText(r) {
    return isTurned() ? r.h + 'x' + r.w : r.w + 'x' + r.h;
  }
  function frameDims() {
    const w = el.canvas.width, h = el.canvas.height;
    return isTurned() ? h + 'x' + w : w + 'x' + h;
  }
  function refreshResLabels() {
    const sel = $('framesize');
    Array.from(sel.options).forEach((o) => {
      const r = RES_BY_ID[Number(o.value)];
      if (r) o.textContent = (r.name ? r.name + ' ' : '') + dimsText(r) + (r.note ? ' (' + r.note + ')' : '');
    });
    resBtns.forEach((b) => {
      const r = RES_BY_ID[Number(b.dataset.res)];
      if (!r) return;
      b.querySelector('.rn').textContent = r.name;
      b.querySelector('.rd').textContent = dimsText(r);
      b.title = r.w + 'x' + r.h + ' dari kamera';
    });
  }
  function buildResUI() {
    // pilihan di Pengaturan
    const sel = $('framesize');
    sel.innerHTML = '';
    RES.forEach((r) => {
      const o = document.createElement('option');
      o.value = String(r.id);
      sel.appendChild(o);
    });
    // tombol cepat di dock
    el.resWrap.innerHTML = '';
    DOCK_IDS.forEach((id) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'res-btn';
      b.setAttribute('role', 'radio');
      b.dataset.res = String(id);
      b.innerHTML = '<span class="rn"></span><span class="rd"></span>';
      b.addEventListener('click', () => changeResolution(id));
      el.resWrap.appendChild(b);
    });
    resBtns = Array.from(el.resWrap.querySelectorAll('.res-btn'));
    refreshResLabels();
  }
  function syncResUI() {
    resBtns.forEach((b) => {
      const on = Number(b.dataset.res) === Number(state.framesize);
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    $('framesize').value = String(state.framesize);
  }
  function syncQualityUI() {
    const q = $('quality');
    q.value = String(state.quality);
    const out = q.closest('.cell').querySelector('output');
    if (out) out.textContent = state.quality;
  }
  function syncForm() {
    syncHostUI();
    el.wake.checked = !!Number(state.wake);
    el.vmode.value = state.vmode;
    el.zoom.value = String(state.zoom);
    el.zoomOut.textContent = zoomLabel();
    document.querySelectorAll('[data-sensor]').forEach((input) => {
      const key = input.dataset.sensor;
      if (input.type === 'checkbox') input.checked = !!Number(state[key]);
      else input.value = String(state[key]);
      const out = input.closest('.cell').querySelector('output');
      if (out) out.textContent = state[key];
    });
    syncResUI();
  }

  /* ===== Pemutar video =====
     Frame dibaca langsung dari stream, hanya frame terbaru yang diproses
     (frame lama dibuang), lalu digambar tepat saat layar memperbarui tampilan. */
  const canFetchStream = typeof createImageBitmap === 'function' && !!window.ReadableStream && typeof TextDecoder === 'function';
  const ctx = el.canvas.getContext('2d', { alpha: false });

  let imgMode = !canFetchStream;   // cadangan: pakai <img> biasa
  let streaming = false;
  let gotFirst = false;
  let streamGen = 0;
  let streamCtl = null;
  let retryTimer = null;
  let streamFails = 0;
  let streamStartedAt = 0;
  let lastFrameAt = 0;
  let frames = 0;
  let fps = 0;
  let rxBytes = 0;
  let rxFrames = 0;
  let avgKB = 0;

  // <parser>
  let buf = new Uint8Array(256 * 1024);
  let len = 0;
  const dec = new TextDecoder();

  function resetParser() { len = 0; }

  function headerEnd(from) {
    for (let i = from; i <= len - 4; i++) {
      if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) return i;
    }
    return -1;
  }

  function feed(chunk) {
    if (len + chunk.length > buf.length) {
      let n = buf.length;
      while (n < len + chunk.length) n *= 2;
      if (n > 8 * 1024 * 1024) { len = 0; return; }
      const nb = new Uint8Array(n);
      nb.set(buf.subarray(0, len));
      buf = nb;
    }
    buf.set(chunk, len);
    len += chunk.length;

    let latest = null;
    let pos = 0;
    for (;;) {
      const he = headerEnd(pos);
      if (he < 0) {
        if (len - pos > 512) pos = len - 3;  // sampah, sinkron ulang
        break;
      }
      const m = /content-length:\s*(\d+)/i.exec(dec.decode(buf.subarray(pos, he)));
      const start = he + 4;
      if (!m) { pos = start; continue; }
      const size = parseInt(m[1], 10);
      if (!(size > 0) || size > 4 * 1024 * 1024) { pos = start; continue; }
      if (start + size > len) break;          // frame belum lengkap
      latest = buf.slice(start, start + size); // simpan yang terbaru saja
      rxBytes += size;
      rxFrames++;
      pos = start + size;
    }
    if (pos > 0) { buf.copyWithin(0, pos, len); len -= pos; }
    if (latest) submitFrame(latest);
  }
  // </parser>

  let bmpOpts = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };  // decode lebih cepat
  let decoding = false;
  let pending = null;
  let nextBmp = null;
  let paintQueued = false;

  function submitFrame(bytes) {
    pending = bytes;
    if (!decoding) pump();
  }
  async function decodeJpeg(data) {
    const blob = new Blob([data], { type: 'image/jpeg' });
    if (bmpOpts) {
      try { return await createImageBitmap(blob, bmpOpts); }
      catch (e) { bmpOpts = null; }     // browser tidak mendukung opsi: pakai cara biasa
    }
    return createImageBitmap(blob);
  }
  async function pump() {
    decoding = true;
    while (pending) {
      const data = pending;
      pending = null;
      try {
        const bmp = await decodeJpeg(data);
        if (!streaming) { bmp.close(); continue; }
        showBitmap(bmp);
      } catch (e) { /* frame rusak dilewati */ }
    }
    decoding = false;
  }
  // Gambar hanya frame terbaru, tepat saat layar siap menampilkan (tanpa sobek atau tersendat)
  function showBitmap(bmp) {
    if (nextBmp) nextBmp.close();
    nextBmp = bmp;
    if (!paintQueued) {
      paintQueued = true;
      requestAnimationFrame(paint);
    }
  }
  function paint() {
    paintQueued = false;
    const bmp = nextBmp;
    nextBmp = null;
    if (!bmp) return;
    if (el.canvas.width !== bmp.width || el.canvas.height !== bmp.height) {
      el.canvas.width = bmp.width;
      el.canvas.height = bmp.height;
      layoutView();
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    onFrame();
  }

  function onFrame() {
    lastFrameAt = performance.now();
    frames++;
    if (!gotFirst) {
      gotFirst = true;
      streamFails = 0;
      setLive();
    }
  }
  function setLive() {
    setChip('live', 'Langsung');
    renderLive();
  }
  function renderLive() {
    if (el.chip.dataset.state !== 'live') return;
    if (imgMode) { el.chipSub.textContent = ''; return; }
    el.chipSub.textContent = fps + ' fps · ' + frameDims() + (avgKB ? ' · ' + avgKB + ' KB' : '');
    el.chipSub.classList.toggle('slow', fps < 8);
  }

  function startStream() {
    stopStream();
    if (!BASE) return;
    streaming = true;
    gotFirst = false;
    frames = 0;
    rxBytes = 0;
    rxFrames = 0;
    streamStartedAt = lastFrameAt = performance.now();
    if (imgMode) {
      el.canvas.hidden = true;
      el.img.hidden = false;
      el.img.src = BASE + ':81/stream?t=' + Date.now();
      return;
    }
    el.img.hidden = true;
    el.canvas.hidden = false;
    runStream(streamGen);
  }

  function stopStream() {
    streaming = false;
    streamGen++;
    clearTimeout(retryTimer);
    if (streamCtl) { try { streamCtl.abort(); } catch (e) { /* abaikan */ } streamCtl = null; }
    resetParser();
    pending = null;
    if (nextBmp) { try { nextBmp.close(); } catch (e) { /* abaikan */ } nextBmp = null; }
    if (imgMode) el.img.src = BLANK; // putuskan koneksi agar ESP32-CAM bebas
  }

  async function runStream(gen) {
    const ctl = new AbortController();
    streamCtl = ctl;
    try {
      const res = await fetch(BASE + ':81/stream', { cache: 'no-store', signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error('stream');
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (gen !== streamGen) { try { reader.cancel(); } catch (e) { /* abaikan */ } return; }
        if (done) break;
        feed(value);
      }
    } catch (e) { /* ditangani di bawah */ }
    if (gen === streamGen) handleStreamEnd();
  }

  function handleStreamEnd() {
    if (!streaming) return;
    if (!gotFirst) {
      streamFails++;
      if (streamFails >= 4 && online && !imgMode) {
        imgMode = true;                  // cadangan: mode video sederhana
        streamFails = 0;
        toast('Memakai mode video sederhana');
      }
    }
    setChip('connecting', 'Memulihkan…');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { if (streaming && online) startStream(); }, 1200);
  }

  el.img.addEventListener('load', () => {
    if (streaming && imgMode && el.img.src !== BLANK) { gotFirst = true; setLive(); layoutView(); }
  });
  el.img.addEventListener('error', () => { if (streaming && imgMode) handleStreamEnd(); });

  // Pengawas: hitung fps dan ukuran frame, sambung ulang bila video benar-benar macet
  setInterval(() => {
    fps = frames;
    frames = 0;
    avgKB = rxFrames ? Math.round(rxBytes / rxFrames / 1024) : 0;
    rxBytes = 0;
    rxFrames = 0;
    renderLive();
    if (!streaming || !online || imgMode) return;
    const now = performance.now();
    if (gotFirst && now - lastFrameAt > 6000) startStream();
    else if (!gotFirst && now - streamStartedAt > 8000) handleStreamEnd();
  }, 1000);

  /* ===== Resolusi ===== */
  async function changeResolution(v) {
    state.framesize = v;
    if (state.vmode !== 'manual') {
      state.quality = qualityFor(v);
      syncQualityUI();
    }
    save();
    syncResUI();
    if (!online || resBusy) return;
    resBusy = true;
    stopStream();
    setChip('connecting', 'Ganti resolusi…');
    await sendVar('framesize', v);
    if (state.vmode !== 'manual') await sendVar('quality', state.quality);
    await sleep(500);
    resBusy = false;
    if (online && !document.hidden) startStream();
    if (v >= 10) toast('Resolusi tinggi lebih berat. Jika patah-patah, turunkan ke VGA.');
  }

  /* ===== Pemantau koneksi ===== */
  async function onConnected() {
    online = true;
    streamFails = 0;
    document.body.classList.remove('offline');
    setChip('connecting', 'Menghubungkan…');
    flashOn = false;
    updateFlashUI();
    await sendVar('flash', 0);    // pastikan flash mati
    await applyAll();             // kirim ulang pengaturan tersimpan
    if (!document.hidden) startStream();
  }
  function onDisconnected() {
    online = false;
    document.body.classList.add('offline');
    stopStream();
    flashOn = false;
    updateFlashUI();
    setChip('offline', 'Terputus');
    el.offlineTitle.textContent = 'Kamera tidak terhubung';
    el.offlineHint.textContent = (location.protocol === 'https:')
      ? 'Halaman ini dibuka lewat HTTPS sehingga browser memblokir kamera (HTTP). Pakai versi aplikasi atau buka dari file lokal.'
      : 'Pastikan HP dan kamera memakai Wi-Fi yang sama dan alamat IP benar. Aplikasi mencoba lagi otomatis.';
  }
  function showNoHost() {
    online = false;
    document.body.classList.add('offline');
    stopStream();
    flashOn = false;
    updateFlashUI();
    setChip('offline', 'Belum ada alamat');
    el.offlineTitle.textContent = 'Masukkan alamat IP kamera';
    el.offlineHint.textContent = 'Lihat alamat IP di Serial Monitor Arduino (115200), lalu ketik di bawah ini.';
  }
  async function tick() {
    clearTimeout(pingTimer);
    if (!HOST) { showNoHost(); return; }

    // Saat video sedang mengalir, tidak perlu ping tambahan ke kamera.
    // Ping hanya mengganggu aliran video, dan aliran video sendiri sudah menandakan kamera hidup.
    if (online && streaming && gotFirst && performance.now() - lastFrameAt < 3000) {
      failCount = 0;
      pingTimer = setTimeout(tick, 4000);
      return;
    }

    const gen = hostGen;
    const ok = await call('/status', 2500);
    if (gen !== hostGen) return;      // alamat diganti saat menunggu
    if (ok) {
      failCount = 0;
      if (!online) await onConnected();
    } else {
      failCount++;
      // butuh 2 kali gagal berturut-turut agar tampilan tidak berkedip
      if ((online && failCount >= 2) || (!online && failCount === 1)) onDisconnected();
    }
    pingTimer = setTimeout(tick, ok ? 4000 : 2000);
  }

  // Simpan alamat IP baru lalu coba sambung
  function applyHost(raw) {
    const h = cleanHost(raw);
    if (!validHost(h)) { toast('Alamat IP tidak valid. Contoh: 192.168.1.20'); return; }
    if (h === HOST && online) { closeSheet(); toast('Sudah terhubung ke ' + h); return; }
    hostGen++;
    state.host = h;
    save();
    setHostValue(h);
    syncHostUI();
    closeSheet();
    online = false;
    failCount = 0;
    stopStream();
    document.body.classList.add('offline');
    setChip('connecting', 'Menghubungkan…');
    el.offlineTitle.textContent = 'Menghubungkan ke ' + h + '…';
    el.offlineHint.textContent = 'Pastikan HP dan kamera memakai Wi-Fi atau hotspot yang sama.';
    tick();
  }

  /* ===== Flash (ON 100% atau OFF 0%) ===== */
  async function toggleFlash() {
    if (flashBusy) return;
    if (!online) { toast('Kamera belum terhubung'); return; }
    flashBusy = true;
    const next = !flashOn;
    const ok = await sendVar('flash', next ? 1 : 0);
    flashBusy = false;
    if (ok) { flashOn = next; updateFlashUI(); }
    else toast('Perintah flash gagal terkirim');
  }

  /* ===== Layar tetap menyala ===== */
  async function syncWake() {
    try {
      if (Number(state.wake) && 'wakeLock' in navigator && !document.hidden && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!Number(state.wake) && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (e) { /* tidak didukung */ }
  }

  /* ===== Dock (tersembunyi, muncul lewat panah) ===== */
  let dockTimer = null;
  function bumpDock() {
    clearTimeout(dockTimer);
    if (el.dock.classList.contains('open')) dockTimer = setTimeout(hideDock, 6000);
  }
  function showDock() {
    el.dock.classList.add('open');
    el.btnTab.setAttribute('aria-expanded', 'true');
    bumpDock();
  }
  function hideDock() {
    clearTimeout(dockTimer);
    el.dock.classList.remove('open');
    el.btnTab.setAttribute('aria-expanded', 'false');
  }

  /* ===== Lembar pengaturan ===== */
  function openSheet() {
    hideDock();
    el.sheet.classList.add('open');
    el.backdrop.classList.add('open');
    el.sheet.setAttribute('aria-hidden', 'false');
  }
  function closeSheet() {
    el.sheet.classList.remove('open');
    el.backdrop.classList.remove('open');
    el.sheet.setAttribute('aria-hidden', 'true');
  }

  /* ===== Event ===== */
  el.ipForm.addEventListener('submit', (e) => { e.preventDefault(); applyHost(el.ipInput.value); });
  el.ipFormSheet.addEventListener('submit', (e) => { e.preventDefault(); applyHost(el.ipInputSheet.value); });

  el.btnFlash.addEventListener('click', toggleFlash);

  el.btnTab.addEventListener('click', () => {
    if (el.dock.classList.contains('open')) hideDock(); else showDock();
  });
  el.dock.addEventListener('pointerdown', bumpDock);
  el.stage.addEventListener('click', hideDock);

  el.btnRotate.addEventListener('click', () => {
    state.rot = (Number(state.rot) + 90) % 360;
    save(); applyRot();
  });

  function setZoom(z) {
    state.zoom = z;
    el.zoom.value = String(z);
    el.zoomOut.textContent = zoomLabel();
    layoutView();
  }
  el.btnFit.addEventListener('click', () => {
    setZoom(Number(state.zoom) >= 50 ? 0 : 100);
    save();
    toast(Number(state.zoom) >= 100 ? 'Video memenuhi layar (tepi terpotong)' : 'Video tampil utuh, tidak terpotong');
  });
  el.zoom.addEventListener('input', () => setZoom(Number(el.zoom.value)));
  el.zoom.addEventListener('change', save);
  el.rot.addEventListener('change', () => {
    state.rot = Number(el.rot.value);
    save(); applyRot();
  });

  el.btnSettings.addEventListener('click', openSheet);
  el.btnClose.addEventListener('click', closeSheet);
  el.backdrop.addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  document.querySelectorAll('[data-sensor]').forEach((input) => {
    const key = input.dataset.sensor;
    const out = input.closest('.cell').querySelector('output');
    if (input.type === 'range' && out) {
      input.addEventListener('input', () => { out.textContent = input.value; });
    }
    input.addEventListener('change', async () => {
      if (key === 'framesize') { changeResolution(Number(input.value)); return; }
      state[key] = input.type === 'checkbox' ? (input.checked ? 1 : 0) : Number(input.value);
      if (key === 'quality') {
        // menggeser kehalusan = beralih ke mode manual
        state.vmode = 'manual';
        el.vmode.value = 'manual';
        save();
        if (online) { await sendVar('budget', 0); await sendVar('quality', state.quality); }
        return;
      }
      save();
      if (online) sendVar(key, state[key]);
    });
  });

  el.vmode.addEventListener('change', async () => {
    state.vmode = el.vmode.value;
    if (state.vmode !== 'manual') state.quality = qualityFor(state.framesize);
    syncQualityUI();
    save();
    toast(MODE_HINT[state.vmode]);
    if (online) {
      await sendVar('budget', BUDGET[state.vmode]);
      await sendVar('quality', state.quality);
    }
  });

  el.wake.addEventListener('change', () => {
    state.wake = el.wake.checked ? 1 : 0;
    save(); syncWake();
  });

  el.btnReload.addEventListener('click', () => {
    closeSheet();
    if (online) { setChip('connecting', 'Memuat ulang…'); startStream(); }
    else tick();
  });

  el.btnReset.addEventListener('click', async () => {
    const keepHost = state.host;       // alamat IP tidak ikut direset
    state = Object.assign({}, DEFAULTS, { host: keepHost });
    save(); syncForm(); applyRot(); syncWake();
    if (online) {
      stopStream();
      await applyAll();
      startStream();
    }
    toast('Pengaturan dikembalikan ke bawaan');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopStream();            // hemat daya dan koneksi saat di latar belakang
    } else {
      syncWake();
      if (online) startStream();
      tick();
    }
  });

  // Kunci layar tegak (jalan di aplikasi/layar penuh; diabaikan bila tidak didukung)
  try {
    if (screen.orientation && screen.orientation.lock) screen.orientation.lock('portrait').catch(() => {});
  } catch (e) { /* abaikan */ }

  /* ===== Mulai ===== */
  (function initHost() {
    const h = cleanHost(state.host);
    setHostValue(validHost(h) ? h : '');
  })();
  buildResUI();
  syncForm();
  applyRot();
  updateFlashUI();
  syncWake();
  showDock();   // tampil sebentar agar kelihatan, lalu sembunyi sendiri
  tick();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  }
})();