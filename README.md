# Pantau Kamera - Dashboard ESP32-CAM (OV5640)

Aplikasi web (PWA) untuk melihat video langsung dan mengendalikan kamera **ESP32-CAM AI Thinker + OV5640** lewat Wi-Fi atau hotspot HP. Proyek ini terdiri dari dua bagian:

| Bagian | Isi | Berjalan di |
|---|---|---|
| `dashboard/` | Tampilan dan kontrol kamera (7 file: HTML, CSS, JavaScript, manifest, service worker, 2 ikon) | HP (browser atau aplikasi) |
| `firmware/HELIX_CAM/` | Program kamera (`HELIX_CAM.ino`) | Chip ESP32-CAM |

Komunikasi **langsung dari HP ke kamera lewat jaringan lokal, tanpa server perantara**. Dashboard tidak disimpan di dalam ESP32. Wi-Fi kamera diatur lewat **WiFiManager**, jadi hotspot bisa diganti tanpa mengubah kode atau upload ulang.

<!-- Tambahkan tangkapan layar di sini, mis. docs/screenshot.png -->

## Fitur

- Video langsung (MJPEG) dengan tampilan **tegak (portrait)**, atau mendatar di layar lebar.
- Flash **ON 100% / OFF 0%**.
- **15 pilihan resolusi**, dari 96x96 sampai FHD 1920x1080. Ukuran ditulis sesuai arah tampilan, misalnya QVGA tertulis 240x320 saat gambar diputar 90°.
- **Mode video** untuk menyeimbangkan lancar dan tajam: Lancar, Seimbang, Tajam, dan Manual. Kamera mengatur ukuran tiap frame sendiri (auto-bitrate).
- Putar gambar (0°, 90°, 180°, 270°), balik atas-bawah, balik kiri-kanan, kecerahan, kontras, saturasi.
- Pojok kiri atas menampilkan status, **fps**, ukuran gambar, dan ukuran rata-rata frame.
- Alamat IP kamera **diketik di dashboard** dan tersimpan di HP.
- Hotspot kamera bisa diganti lewat portal **WiFiManager** (`HELIX-CAM-SETUP`).
- Layar HP tetap menyala saat video berjalan, dan halaman aplikasi bisa dibuka offline (PWA).

## Struktur folder

```
.
├── README.md
├── dashboard/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   ├── manifest.json
│   ├── service-worker.js
│   ├── icon-192.png
│   └── icon-512.png
└── firmware/
    └── HELIX_CAM/
        └── HELIX_CAM.ino
```

Nama folder `HELIX_CAM` harus sama dengan nama file `.ino` supaya Arduino IDE bisa membukanya.

## Kebutuhan

**Perangkat keras**
- ESP32-CAM **AI Thinker** dengan kamera **OV5640** dan **PSRAM** (dibutuhkan untuk resolusi tinggi).
- Catu daya **5V, minimal 2A**. Catu daya lemah membuat kamera restart atau video tersendat.
- Adaptor USB-serial (FTDI/CH340) atau board pemrogram ESP32-CAM.
- HP dengan hotspot **2.4 GHz** (ESP32 tidak mendukung 5 GHz).

**Perangkat lunak**
- Arduino IDE dengan paket board **esp32 (Arduino-ESP32)** dari Espressif.
- Library **WiFiManager** oleh tzapu (pasang lewat Library Manager).

## Memasang firmware

1. Buka `firmware/HELIX_CAM/HELIX_CAM.ino` di Arduino IDE.
2. Pasang library **WiFiManager** (Sketch > Include Library > Manage Libraries).
3. Atur menu **Tools**:
   - Board: `AI Thinker ESP32-CAM`
   - PSRAM: `Enabled`
   - Partition Scheme: `Huge APP (3MB No OTA/1MB SPIFFS)`
4. Hubungkan GPIO 0 ke GND untuk masuk mode upload, tekan reset, lalu **Upload**. Lepas GPIO 0 dan reset setelah selesai.
5. Buka **Serial Monitor** pada 115200 baud. Pastikan `Camera sensor PID: 0x5640` muncul.

Tidak ada nama atau sandi Wi-Fi di kode, jadi aman diunggah ke GitHub.

## Menghubungkan kamera ke hotspot (WiFiManager)

1. Nyalakan kamera. Jika belum ada hotspot tersimpan atau hotspot lama tidak ditemukan selama 20 detik, kamera membuat Wi-Fi bernama **`HELIX-CAM-SETUP`**.
2. Sambungkan HP atau laptop **lain** ke `HELIX-CAM-SETUP`. HP yang menjadi hotspot tidak bisa dipakai untuk ini. Halaman pengaturan terbuka otomatis, atau buka `192.168.4.1`.
3. Pilih **Configure WiFi**, pilih hotspot, isi sandi, lalu **Save**.
4. Kamera tersambung dan mencetak alamat IP di Serial Monitor, misalnya `ALAMAT IP KAMERA : 192.168.1.20`. IP juga bisa dilihat di daftar perangkat hotspot, dengan nama `HELIX-CAM`.

**Mengganti hotspot**
- Buka `http://IP-KAMERA/wifi-reset?ok=1` di browser. Kamera menghapus hotspot tersimpan, restart, dan membuka portal lagi.
- Atau matikan hotspot lama. Setelah sekitar 30 detik tanpa jaringan, kamera restart dan membuka portal.

## Menjalankan dashboard

1. Salin isi folder `dashboard/` ke HP (atau bungkus menjadi aplikasi), lalu buka `index.html`.
2. Pastikan HP dan kamera memakai **hotspot yang sama**.
3. Ketik **alamat IP kamera** di kotak yang muncul, lalu tekan **Hubungkan**. IP tersimpan dan tidak perlu diketik lagi.
4. Tekan panah di tengah bawah untuk membuka kontrol. Kontrol tertutup sendiri setelah beberapa detik.

> **Jangan membuka dashboard lewat GitHub Pages (HTTPS).** Browser memblokir halaman HTTPS yang mengakses kamera berbasis HTTP (`mixed content`). Pakai aplikasi, file lokal di HP, atau server lokal, misalnya `python -m http.server` lalu buka `http://localhost:8000` di laptop.

**Memasang sebagai aplikasi (PWA)**
- `manifest.json` mengatur tampilan layar penuh dan orientasi tegak. Service worker hanya aktif di HTTPS atau `localhost`, dan tidak diperlukan agar dashboard bisa berjalan.
- Jika dibungkus menjadi APK, atur juga orientasi **portrait** di aplikasi pembungkusnya.
- Setiap mengubah file dashboard, naikkan nomor `CACHE` di `service-worker.js` (mis. `pantau-kamera-v8` menjadi `v9`), lalu hapus dan pasang ulang aplikasinya.

## Mode video

Frame yang besar membuat video tajam tetapi fps turun, karena Wi-Fi ESP32 terbatas. Kamera menjaga ukuran tiap frame di sekitar target dengan mengatur kompresi JPEG sendiri.

| Mode | Target ukuran frame | Cocok untuk |
|---|---|---|
| Lancar (bawaan) | 25 KB | Gerakan lancar, sinyal biasa |
| Seimbang | 45 KB | Tajam dan cukup lancar |
| Tajam | 90 KB | Gambar halus, fps lebih rendah |
| Manual | tanpa batas | Kehalusan diatur dari slider (angka kecil = lebih halus) |

Fps nyata bergantung pada sinyal Wi-Fi dan resolusi. Untuk video yang paling lancar, pakai VGA atau QVGA dengan mode Lancar. Pojok kiri atas dashboard menampilkan fps dan ukuran frame, dan Serial Monitor mencetak laporan dari kamera setiap 5 detik.

## Antarmuka HTTP kamera

Port **80**:

| Alamat | Fungsi |
|---|---|
| `/` | Teks "HELIX_CAM ESP32-CAM online" |
| `/status` | Status kamera (JSON: `ok`, `flash`, `ip`, `q`, `budget`) |
| `/control?var=NAMA&val=NILAI` | Mengatur kamera (lihat tabel di bawah) |
| `/flash?state=on` atau `state=off` | Menyalakan atau mematikan flash |
| `/capture` | Satu foto JPEG (berguna untuk tes) |
| `/wifi-reset?ok=1` | Hapus hotspot tersimpan, restart, buka portal WiFiManager |

Port **81**:

| Alamat | Fungsi |
|---|---|
| `/stream` | Video MJPEG (`multipart/x-mixed-replace`) |

Variabel `/control`:

| `var` | Nilai |
|---|---|
| `flash` | `0` mati, di atas `0` menyala penuh |
| `framesize` | `0` sampai `14` (tabel resolusi di bawah) |
| `quality` | `4` sampai `63` (kecil = lebih halus) |
| `brightness`, `contrast`, `saturation` | `-2` sampai `2` |
| `vflip`, `hmirror` | `0` atau `1` |
| `budget` | Target ukuran frame dalam KB, `0` sampai `300` (`0` = auto-bitrate mati) |

Nomor resolusi (`framesize`):

| Nomor | Resolusi | Nomor | Resolusi |
|---|---|---|---|
| 0 | 96x96 | 8 | VGA 640x480 |
| 1 | QQVGA 160x120 | 9 | SVGA 800x600 |
| 2 | QCIF 176x144 | 10 | XGA 1024x768 |
| 3 | HQVGA 240x176 | 11 | HD 1280x720 |
| 4 | 240x240 | 12 | SXGA 1280x1024 |
| 5 | QVGA 320x240 | 13 | UXGA 1600x1200 |
| 6 | CIF 400x296 | 14 | FHD 1920x1080 |
| 7 | HVGA 480x320 | | |

## Pemecahan masalah

| Masalah | Penyebab dan solusi |
|---|---|
| `Camera init failed` atau `frame buffer malloc failed` | PSRAM belum aktif. Set **Tools > PSRAM > Enabled**, board **AI Thinker ESP32-CAM**, dan cek kabel modul kamera. |
| Portal `HELIX-CAM-SETUP` tidak muncul | Tunggu sampai 20 detik setelah kamera menyala. Pastikan hotspot lama sudah mati atau pakai `/wifi-reset?ok=1`. |
| Kamera tidak mau tersambung ke hotspot | Pakai hotspot **2.4 GHz** dan cek sandinya. |
| Dashboard menampilkan "Kamera tidak terhubung" | Pastikan IP benar dan HP satu jaringan dengan kamera. Beberapa router punya *AP isolation* yang memblokir antarperangkat. Tes cepat: buka `http://IP-KAMERA/capture` di browser HP. |
| Fps sering 0 atau patah-patah | Dekatkan HP dan kamera, pakai mode **Lancar**, turunkan resolusi ke VGA atau QVGA, dan pastikan catu daya minimal 2A. Cek laporan fps di Serial Monitor. |
| Kamera restart saat flash menyala | Catu daya kurang kuat. |
| Gambar miring atau terbalik | Tekan tombol putar, atau atur **Putaran gambar** dan **Balik** di Pengaturan. |
| Gambar kotak-kotak | Pakai mode **Tajam** atau **Manual** dengan kehalusan rendah, dan beri cahaya yang cukup. |
| Dashboard tidak bisa dipakai lewat GitHub Pages | Lihat catatan HTTPS di atas. |

## Lisensi dan penulis

Tambahkan lisensi pilihanmu di sini (mis. MIT).

Dibuat oleh: _isi nama atau tim_
