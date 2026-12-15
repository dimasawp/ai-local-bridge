# Changelog
All notable changes to **Local Project Bridge (Multi-AI Chat)** (`ai-local-bridge`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-15

### Added
- `batch` action execution (up to 50 operations, `stopOnError` support, and explicit confirmation guard for destructive/restore actions) along with `list_backups` and `restore_backup` support in `server.js`.
- Included `operations` and `timestamp` in `buildCommandLoopKey` and reset `repeatedCommandCount` on successful execution in `ai-local-bridge-extention/content.js` to avoid false-positive loop detection.

### Changed
- Updated `README.md` and `CHANGELOG.md` for the `v0.3.0` release line.

## [0.2.0] - 2026-12-14

### Added
- Atomic `patch_file` action with unique `search` match validation and automatic backup prior to disk writes.
- `batch` action execution (up to 50 operations, `stopOnError` support, and explicit confirmation guard for destructive/restore actions) along with `list_backups` and `restore_backup` support in `server.js`.
- Multi-AI chat domain support in `ai-local-bridge-extention/manifest.json` (`gemini.google.com`, `claude.ai`, `chatgpt.com`, `chat.openai.com`, `chat.deepseek.com`, `copilot.microsoft.com`, `www.copilot.microsoft.com`, `www.perplexity.ai`, `grok.com`, `x.com/i/grok`, `poe.com`, `huggingface.co/chat`, and `chat.mistral.ai`).
- Extension lifecycle cleanup and runtime context guard in `content.js` to detach listeners, timers, observers, and dock UI cleanly when the extension context is invalidated or disabled without requiring a manual page reload.
- Version-agnostic release workflow guide in `docs/RELEASE-GUIDE.md` with SemVer conventions and `v0.1.0` reference examples.

### Changed
- Bumped extension version in `ai-local-bridge-extention/manifest.json` from `0.1.0` to `0.2.0`.
- Updated `README.md` with `v0.2.0` capabilities, `patch_file` workflow details, multi-platform chat support, and updated directory structure.

## [0.1.0] - 2026-12-12

Rilis perdana **AI Local Bridge** untuk menghubungkan chat AI berbasis browser (**Gemini Web** dan **Claude Web**) ke folder projek lokal secara terisolasi.

### Added (Fitur Baru)
- **Local HTTP Bridge Server (`server.js`):**
  - Dukungan *auto-port fallback* (`3333–3345`) untuk menjalankan beberapa projek secara bersamaan tanpa bentrok port.
  - Identifikasi projek deterministik (`projectId` dengan format `<nama-folder>#<hash>`).
  - Isolasi direktori cadangan (*backup*) per projek di `~/.ai-bridge-backups/<nama-folder>_<hash>/`.
  - Proteksi *path traversal* dan pemblokiran file sensitif (`.env`) serta folder berat (`node_modules`, `.git`, `dist`, `build`).
- **Browser Extension Manifest V3 (`ai-local-bridge-extention`):**
  - **Port Discovery (`background.js`):** Pemindaian otomatis server lokal aktif pada rentang port `3333–3345`.
  - **URL-to-Project Binding:** Pengikatan spesifik antara URL chat dengan `projectId` menggunakan `chrome.storage.local` serta pemulihan otomatis (*auto-restore*) saat halaman di-refresh.
  - **Two-Tier UI (`popup.html` & `popup.js`):** *Toolbar Popup* untuk aktivasi *on-demand* per tab, *bind/unbind* projek, peringatan *mismatch*, serta *export/import* konfigurasi *binding* dalam format JSON.
  - **Floating Mini-Dock (`content.js`):** Panel melayang yang dapat digeser (*drag*) dan diperkecil (*collapse*), dilengkapi pemilih fase **Plan** vs **Build**, kontrak dual-mode sekali kirim (**Brief ke Chat**), serta penyisipan otomatis tag `[MODE: PLAN]` / `[MODE: BUILD]` saat mengirim pesan.
  - **Eksekusi Perintah File & Pengaman Hapus:** Dukungan aksi `list_files`, `read_file`, `write_file`, dan `delete_file` (dengan konfirmasi eksplisit serta *auto-backup* sebelum eksekusi) dalam mode *Semi-Otomatis* maupun *Otomatis*.
- **Dokumentasi:**
  - Panduan instalasi, konfigurasi, dan alur kerja harian pada `README.md`.
  - Panduan alur rilis Git (`dev` ke `main`) pada `RELEASE_GUIDE.md`.
