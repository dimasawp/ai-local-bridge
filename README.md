# AI Local Bridge

Jembatan lokal ringan untuk menghubungkan chat AI berbasis browser (**Gemini Web** dan **Claude Web**) dengan folder projek di komputer lokal secara aman dan terarah.

Dengan alat ini, alih-alih menyalin kode mentah dari chat satu per satu, AI dapat membaca struktur/isi folder yang Anda izinkan, menyusun rencana, serta membuat atau mengubah file langsung di dalam folder projek tersebut.

---

## Struktur Folder Projek

Simpan kedua komponen ke dalam satu folder projek utama `ai-local-bridge`:

```text
ai-local-bridge/
├── ai-local-bridge-server/
│   └── server.js              # Server HTTP lokal (scope folder, keamanan, auto-backup)
├── ai-local-bridge-extension/
│   ├── manifest.json          # Konfigurasi ekstensi browser (Manifest V3)
│   ├── background.js          # Perantara request dari content script ke localhost
│   └── content.js             # Panel kontrol di chat AI, parser perintah, & mode kerja
└── README.md
```

---

## Prasyarat

1. **Node.js** (disarankan versi 18 atau lebih baru) terinstal di komputer Anda.
2. **Browser berbasis Chromium** (Google Chrome, Microsoft Edge, Brave, dll.) untuk memuat ekstensi *unpacked*.
3. Akun aktif di **Gemini Web** (`https://gemini.google.com`) dan/atau **Claude Web** (`https://claude.ai`).

---

## Tahap 1: Setup & Menjalankan Bridge Server

1. Buka terminal dan arahkan ke folder `ai-local-bridge-server`:
   ```bash
   cd ai-local-bridge/ai-local-bridge-server
   ```
2. Jalankan `server.js` dengan menyertakan **path folder projek target yang diizinkan**:
   ```bash
   node server.js ~/Desktop/projek-kasir
   ```
   *(Ganti path sesuai folder projek Anda. Jika folder target belum ada, server dapat membuatnya saat aksi `list_files` / `write_file`.)*

3. Pastikan muncul log bahwa server aktif dan scope folder sudah terkunci:
   ```text
   ======================================================
   [AI Local Bridge] Berjalan di http://127.0.0.1:3333
   [Folder Scope]    /home/user/Desktop/projek-kasir
   [Status Git]      ...
   [Backup Dir]      /home/user/.ai-bridge-backups/projek-kasir
   ======================================================
   ```

> **Catatan Keamanan & Scope:**
> - Server hanya mendengarkan di `127.0.0.1` port `3333` dan menolak akses di luar folder projek yang diizinkan (*path traversal protection*).
> - Direktori umum yang berat/internal seperti `node_modules`, `.git`, `dist`, dan `build` dilewati pada daftar file, sedangkan file sensitif seperti `.env` diblokir.
> - Setiap kali file yang sudah ada ditimpa (`write_file`) atau dihapus (`delete_file`), salinan cadangan otomatis disimpan ke `~/.ai-bridge-backups/<nama-projek>/<timestamp>/` di luar folder projek.

---

## Tahap 2: Memasang Browser Extension

1. Buka browser Chromium Anda lalu masuk ke:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
2. Aktifkan **Developer mode** di pojok kanan atas.
3. Klik tombol **Load unpacked**, lalu pilih folder **`ai-local-bridge-extension`**.
4. Pastikan ekstensi **Local Project Bridge (Gemini & Claude)** aktif dan tidak ada error.

---

## Tahap 3: Menggunakan di Chat Browser (Gemini / Claude)

1. Buka tab **Gemini** atau **Claude** di browser, lalu **refresh (`F5` / `Ctrl+R`)** halaman jika tab sudah terbuka sebelum ekstensi dipasang atau di-reload.
2. Pastikan panel **Local Bridge** di pojok kanan bawah menampilkan **`● Bridge Terhubung`** beserta nama folder projek Anda.
3. **Kirim Instruksi Awal (cukup 1x per sesi chat):**
   - Klik tombol **`1. Copy Instruksi Folder`** pada panel ekstensi.
   - *Paste* (`Ctrl+V` / `Cmd+V`) ke kotak chat, tambahkan permintaan Anda di bawahnya, lalu kirim.
   - *Contoh folder sudah berisi file:* *"Pelajari isi folder ini lalu tambahkan tombol 'Bayar' pada card di `abc.html`."*
   - *Contoh folder kosong:* *"Buatkan landing page toko sepatu A."*
4. **Proses Perintah AI:**
   - **Mode Semi-Otomatis (Default):** Setiap kali AI mengeluarkan blok perintah JSON (`list_files`, `read_file`, `write_file`, atau `delete_file`) dan proses generasi balasan AI sudah selesai, klik tombol **`2. Proses Perintah AI Terakhir`**. Hasil eksekusi akan masuk ke kotak chat; kirimkan (`Enter`) agar AI melanjutkan ke langkah berikutnya.
   - **Mode Otomatis:** Ubah pilihan **Mode** menjadi **`Otomatis`** bila ingin eksekusi perintah dan pengiriman hasil ke chat berjalan berantai (dibatasi maksimal putaran per giliran agar aman). Untuk perubahan besar, perapian struktur, atau penghapusan file, disarankan kembali ke **Semi-Otomatis**.
   - **Konfirmasi Hapus File (`delete_file`):** Jika AI meminta menghapus file, akan muncul kotak konfirmasi di panel ekstensi. Klik **Ya, Hapus** untuk mengeksekusi (dengan backup otomatis) atau **Batal** untuk membatalkannya.

---

## Tahap 4: Melanjutkan Pengembangan, Reset Kuota, & Penanganan Gangguan

### 1. Melanjutkan Fitur Baru di Chat yang Sama
- Tidak perlu mengklik `1. Copy Instruksi Folder` lagi selama masih di sesi chat dan folder yang sama.
- Langsung ketik permintaan lanjutan di chat, lalu proses seperti biasa.

### 2. Sesi Habis Token / Kena Batas Lalu Lanjut Setelah Reset
- Lanjutkan di *thread* chat yang sama setelah kuota/sesi reset.
- Periksa kondisi file terbaru di folder projek bila sempat terputus di tengah penulisan file, lalu beri tahu ringkas langkah terakhir yang ingin dilanjutkan.

### 3. Jika `node server.js` Mati atau Terputus
- Status panel akan berubah menjadi **`● Bridge Offline`**.
- Jalankan kembali `node server.js <path-folder-projek>` di terminal hingga status kembali **`● Bridge Terhubung`**, lalu klik **`2. Proses Perintah AI Terakhir`** (di mode Semi-Otomatis) untuk mengulang perintah yang tertunda.

### 4. Jika Muncul Error `Extension context invalidated`
- Terjadi ketika ekstensi di-reload saat tab chat terbuka.
- Klik **Clear all** pada halaman **Errors** ekstensi bila ada, lalu **refresh (`F5`)** tab chat Gemini/Claude agar skrip memuat ulang konteks baru.