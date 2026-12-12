# Changelog

Semua perubahan penting pada projek **AI Local Bridge** akan didokumentasikan dalam file ini.

Format catatan ini mengacu pada standar [Keep a Changelog](https://keepachangelog.com/id/1.0.0/), dan projek ini menggunakan [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

Rilis perdana **AI Local Bridge** untuk menghubungkan chat AI berbasis browser (**Gemini Web** dan **Claude Web**) ke folder projek lokal secara terisolasi.

### Added (Fitur Baru)
- **Local HTTP Bridge Server (`server.js`):**
  - Dukungan *auto-port fallback* (`3333–3345`) untuk menjalankan beberapa projek secara bersamaan tanpa bentrok port.
  - Identifikasi projek deterministik (`projectId` dengan format `<nama-folder>#<hash>`).
  - Isolasi direktori cadangan (*backup*) per projek di `~/.ai-bridge-backups/<nama-folder>_<hash>/`.
  - Proteksi *path traversal* dan pemblokiran file sensitif (`.env`) serta folder berat (`node_modules`, `.git`, `dist`, `build`).
- **Browser Extension Manifest V3 (`ai-local-bridge-extension`):**
  - **Port Discovery (`background.js`):** Pemindaian otomatis server lokal aktif pada rentang port `3333–3345`.
  - **URL-to-Project Binding:** Pengikatan spesifik antara URL chat dengan `projectId` menggunakan `chrome.storage.local` serta pemulihan otomatis (*auto-restore*) saat halaman di-refresh.
  - **Two-Tier UI (`popup.html` & `popup.js`):** *Toolbar Popup* untuk aktivasi *on-demand* per tab, *bind/unbind* projek, peringatan *mismatch*, serta *export/import* konfigurasi *binding* dalam format JSON.
  - **Floating Mini-Dock (`content.js`):** Panel melayang yang dapat digeser (*drag*) dan diperkecil (*collapse*), dilengkapi pemilih fase **Plan** vs **Build**, kontrak dual-mode sekali kirim (**Brief ke Chat**), serta penyisipan otomatis tag `[MODE: PLAN]` / `[MODE: BUILD]` saat mengirim pesan.
  - **Eksekusi Perintah File & Pengaman Hapus:** Dukungan aksi `list_files`, `read_file`, `write_file`, dan `delete_file` (dengan konfirmasi eksplisit serta *auto-backup* sebelum eksekusi) dalam mode *Semi-Otomatis* maupun *Otomatis*.
- **Dokumentasi:**
  - Panduan instalasi, konfigurasi, dan alur kerja harian pada `README.md`.
  - Panduan alur rilis Git (`dev` ke `main`) pada `RELEASE_GUIDE.md`.