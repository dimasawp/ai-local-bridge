# AI Local Bridge (v0.3.0)

Jembatan lokal ringan untuk menghubungkan berbagai chat AI berbasis browser (**Gemini**, **Claude**, **ChatGPT**, **DeepSeek**, **Copilot**, **Perplexity**, **Grok**, **Poe**, **HuggingChat**, **Mistral**, dll.) dengan folder projek di komputer lokal secara terisolasi, aman, dan terarah.

Dengan alat ini, Anda dapat menjalankan banyak projek sekaligus secara terpisah. Setiap projek memiliki identitas unik (`projectId`), port otomatis (`3333–3345`), folder *backup* terisolasi, serta *binding* langsung ke URL chat tertentu agar konteks antar-projek tidak pernah tertukar.

---

## Fitur Utama v0.3.0

* **Multi-Project Isolation & Auto-Port Fallback (`3333–3345`):** Menjalankan beberapa server bridge secara bersamaan untuk folder projek yang berbeda. Port otomatis mencari slot kosong jika `3333` sedang dipakai.
* **Deterministic `projectId` & Isolated Backup:** Setiap folder menghasilkan `projectId` unik (format `<nama-folder>#<hash>`) dengan direktori *backup* terpisah di `~/.ai-bridge-backups/<nama-folder>_<hash>/`.
* **Atomic `patch_file` & `batch` dengan Auto-Backup:** Menyunting sebagian file secara presisi dengan validasi kecocokan tunggal (`search` unik), mengeksekusi banyak aksi berantai dalam satu `batch` (hingga 50 operasi dengan dukungan `stopOnError` dan konfirmasi eksplisit untuk aksi destruktif/`restore_backup`), serta menyimpan cadangan otomatis sebelum perubahan ditulis ke disk.
* **Lifecycle Cleanup & Context Guard:** Membersihkan *listener*, *timer*, *observer*, dan elemen *dock* saat konteks ekstensi tidak valid atau dinonaktifkan tanpa harus menunggu *refresh* manual.
* **Multi-AI Chat Domain Support (`manifest.json`):** Mendukung banyak platform chat AI web melalui *host permissions* di `ai-local-bridge-extention/manifest.json`.
* **Two-Tier UI (Toolbar Popup + Floating Mini-Dock):**
  * **Toolbar Popup:** Mengaktifkan ekstensi *on-demand* per tab, melakukan *port discovery*, mengikat/melepas *binding* URL chat ke `projectId`, serta *export/import* konfigurasi *binding* dalam format JSON.
  * **Floating Mini-Dock:** Panel melayang yang dapat digeser (*drag*) dan diperkecil (*collapse*), dilengkapi pemilih fase **Plan** vs **Build** serta *auto-restore* otomatis saat membuka atau me-*refresh* URL chat yang sudah ter-bind.
* **Dual-Mode Workflow (`PLAN` & `BUILD`) dengan Auto-Prefix:**
  * Cukup kirim kontrak awal (**Brief ke Chat**) satu kali di awal sesi.
  * Saat Anda beralih antara tombol **Plan** (diskusi/desain tanpa mutasi file) dan **Build** (eksekusi file via blok `bridge`), ekstensi otomatis menyisipkan tag `[MODE: PLAN]` atau `[MODE: BUILD]` di awal pesan saat dikirim.

---

## Struktur Folder Projek

```text
ai-local-bridge/
├── ai-local-bridge-server/
│   └── server.js              # Server HTTP lokal (scope folder, auto-port 3333-3345, patch_file, backup terisolasi)
├── ai-local-bridge-extention/
│   ├── manifest.json          # Konfigurasi ekstensi Manifest V3 (port 3333-3345 & domain web chat AI)
│   ├── background.js          # Service worker (port discovery, URL binding, auto-restore tab ter-bind)
│   ├── popup.html             # Antarmuka Toolbar Popup (aktivasi tab, binding projek, export/import)
│   ├── popup.js               # Logika kontrol Toolbar Popup
│   └── content.js             # Floating Mini-Dock, toggle Plan/Build, auto-prefix mode, cleanup, & parser bridge
├── docs/
│   └── RELEASE-GUIDE.md       # Panduan rilis umum lintas versi (dengan contoh tahap dari rilis v0.1.0)
└── README.md
```

---

## Prasyarat

1. **Node.js** (disarankan versi 18 atau lebih baru) terinstal di komputer Anda.
2. **Browser berbasis Chromium** (Google Chrome, Microsoft Edge, Brave, dll.) untuk memuat ekstensi *unpacked*.
3. Akun aktif pada platform chat AI web yang didukung di `manifest.json` (seperti Gemini, Claude, ChatGPT, DeepSeek, Copilot, Perplexity, Grok, Poe, HuggingChat, atau Mistral).

---

## Tahap 1: Menjalankan Bridge Server

1. Buka terminal dan masuk ke folder `ai-local-bridge-server`:
   ```bash
   cd ai-local-bridge/ai-local-bridge-server
   ```
2. Jalankan `server.js` dengan menyertakan **path folder projek target**:
   ```bash
   node server.js ../company-profile-test/
   ```
3. Server akan menampilkan informasi koneksi, `projectId`, ruang lingkup folder, dan direktori *backup*:
   ```text
   ======================================================
   [AI Local Bridge v0.3.0] Aktif di http://127.0.0.1:3333
   [Project ID]      company-profile-test#02929d75
   [Folder Scope]    C:\Users\LENOVO\Desktop\company-profile-test
   [Status Git]      Tidak ada .git (Auto-backup aktif)
   [Backup Dir]      C:\Users\LENOVO\.ai-bridge-backups\company-profile-test_02929d75
   ======================================================
   ```
4. *(Opsional Multi-Projek)* Jika Anda menjalankan terminal kedua untuk projek lain, server otomatis berpindah ke port berikutnya (`3334`, dst.).

> **Catatan Keamanan & Scope:**
> - Server hanya mendengarkan di `127.0.0.1` dan menolak akses keluar dari folder projek yang diizinkan (*path traversal protection*).
> - Direktori berat seperti `node_modules`, `.git`, `dist`, dan `build` dilewati saat pemindaian file, sedangkan file sensitif seperti `.env` diblokir.
> - Setiap kali file dimodifikasi (`write_file`, `patch_file`) atau dihapus (`delete_file`), salinan cadangan otomatis disimpan di folder *backup* khusus projek tersebut sebelum perubahan dilakukan.

---

## Tahap 2: Memasang Browser Extension

1. Buka halaman ekstensi di browser Chromium (`chrome://extensions` atau `edge://extensions`).
2. Aktifkan **Developer mode** di pojok kanan atas.
3. Klik tombol **Load unpacked**, lalu pilih folder **`ai-local-bridge-extention`**.
4. Sematkan (*pin*) ikon **AI Local Bridge** pada toolbar browser agar mudah diakses.

---

## Tahap 3: Aktivasi, Binding URL Chat, & Alur Kerja Plan ↔ Build

### 1. Aktivasi & Binding Projek (Cukup Sekali per URL Chat)
1. Buka tab chat AI web yang didukung (misalnya **ChatGPT**, **Gemini**, **Claude**, **DeepSeek**, dll.) di browser.
2. Klik ikon ekstensi **AI Local Bridge** di toolbar untuk membuka **Popup**:
   * Klik **Aktifkan Tab** untuk memunculkan *Floating Mini-Dock* di pojok kanan bawah halaman chat.
   * Pilih server projek dari daftar *dropdown*, lalu klik **Bind Chat** untuk mengikat URL chat tersebut ke `projectId` pilihan Anda.
   * *(Catatan: URL chat yang sudah ter-bind akan otomatis memunculkan kembali Mini-Dock saat halaman di-refresh atau dibuka ulang.)*

### 2. Mengirim Kontrak Awal (Brief)
1. Pada *Floating Mini-Dock* di halaman chat, pastikan status menunjukkan **`● Connected`** beserta nama projek dan port-nya.
2. Klik **Brief ke Chat** (atau **Copy Brief**), lalu kirim pesan tersebut **satu kali** di awal sesi percakapan. AI akan memahami aturan kontrak untuk fase `PLAN` dan `BUILD` khusus pada `projectId` tersebut.

### 3. Bolak-Balik Mode `Plan` dan `Build`
* **Mode `Plan` (Default):**
  * Gunakan untuk berdiskusi, merancang arsitektur, dan menyusun rencana perubahan tanpa risiko mutasi file.
  * Saat Anda mengetik dan mengirim prompt, ekstensi otomatis menyisipkan `[MODE: PLAN]` di awal pesan.
* **Mode `Build`:**
  * Klik tombol **Build** pada Mini-Dock saat rencana sudah siap dieksekusi. Prompt berikutnya otomatis diawali `[MODE: BUILD]`.
  * **Eksekusi Semi-Otomatis (Default):** Klik **Jalankan** pada baris *Perintah AI Terakhir* setiap kali AI mengeluarkan blok perintah `bridge` (`get_info`, `list_files`, `read_file`, `patch_file`, `write_file`, `delete_file`, `batch`, `list_backups`, `restore_backup`). Hasilnya akan diisikan ke kotak chat untuk Anda kirim kembali.
  * **Eksekusi Otomatis:** Ubah pilihan *Eksekusi* ke **Otomatis** untuk menjalankan rangkaian perintah secara berantai hingga selesai (dengan *loop guard* untuk mencegah perulangan perintah identik berlebih).
  * **Konfirmasi Hapus (`delete_file`):** Penghapusan file selalu meminta konfirmasi eksplisit (**Ya, Hapus** / **Batal**) di Mini-Dock dan membuat *backup* terlebih dahulu.

---

## Tahap 4: Backup Binding & Penanganan Kendala

* **Backup / Pindah Perangkat (`Export` & `Import JSON`):** Gunakan tombol **Export JSON** dan **Import JSON** di *Toolbar Popup* untuk mencadangkan atau memulihkan daftar *binding* URL chat Anda.
* **Peringatan `Mismatch`:** Jika URL chat terikat ke projek A tetapi server yang menyala pada port tersebut adalah projek B, ekstensi memblokir eksekusi untuk mencegah salah sasaran. Sesuaikan server aktif atau perbarui *binding* lewat *Toolbar Popup*.
* **Konteks Sesi Panjang / Lupa Aturan:** Klik kembali **Brief ke Chat** kapan saja untuk menyegarkan kontrak kerja (*re-brief*) di tengah percakapan.