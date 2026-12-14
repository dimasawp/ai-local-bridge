# Changelog

All notable changes to **Local Project Bridge (Multi-AI Chat)** (`ai-local-bridge`) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-14

### Added
- Atomic `patch_file` action with unique `search` match validation and automatic backup prior to disk writes.
- Multi-AI chat domain support in `ai-local-bridge-extention/manifest.json` (`gemini.google.com`, `claude.ai`, `chatgpt.com`, `chat.openai.com`, `chat.deepseek.com`, `copilot.microsoft.com`, `www.copilot.microsoft.com`, `www.perplexity.ai`, `grok.com`, `x.com/i/grok`, `poe.com`, `huggingface.co/chat`, and `chat.mistral.ai`).
- Extension lifecycle cleanup and runtime context guard in `content.js` to detach listeners, timers, observers, and dock UI cleanly when the extension context is invalidated or disabled without requiring a manual page reload.
- Version-agnostic release workflow guide in `docs/RELEASE-GUIDE.md` with SemVer conventions and `v0.1.0` reference examples.

### Changed
- Bumped extension version in `ai-local-bridge-extention/manifest.json` from `0.1.0` to `0.2.0`.
- Updated `README.md` with `v0.2.0` capabilities, `patch_file` workflow details, multi-platform chat support, and updated directory structure.

## [0.1.0] - 2026-12-12

### Added
- Initial baseline release of **Local Project Bridge** (`commit 941d4bc`) with local HTTP bridge server (`127.0.0.1`), automatic port discovery (`3333–3345`), deterministic `projectId` (`<folder>#<hash>`), and isolated backups under `~/.ai-bridge-backups/`.
- Browser extension with toolbar popup binding/export/import controls, floating mini-dock, and `PLAN` / `BUILD` mode prefix injection.
