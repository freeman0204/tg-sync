# Changelog

## 3.4.2 — 2026-12-07

- Fixed: when a message was edited in Telegram after it had been synced, chat.md kept the old text. Each sync now checks the last 200 messages for edits and rewrites them in place, marked `_(edited …)_`. In review mode the edited version goes to the review queue and replaces the old one when approved.

## 3.4.1 — 2026-12-04

- Fixed: switching the interface language didn't apply until the app was restarted.

## 3.4.0 — 2026-12-04

- **Review before mirroring** (off by default): new messages wait in the app until you approve, edit or skip them. Attachments stay outside Claude's folder until approved.
- English interface. Pick English or Russian in Settings → Appearance; the first launch follows the Windows language.
- `chat.md` in English: new chat files are written in the interface language, existing ones keep their language.
- 25 speech languages for transcription (was 3), plus auto-detect. Auto-detect is the default for new installs outside RU/UA.
- Passwords in config lines (`DB_PASSWORD=…`, `"password": "…"`) are now labelled "password" instead of "key".

## 3.3.1 — 2026-12-03

First public release.

- Status, progress and log are shown per chat instead of globally.
- Transcription progress with percentage and GPU/CPU indicator.
- GPU transcription (Vulkan) with automatic CPU fallback, plus a "CPU power" setting.
- Already downloaded media is recognised after a reinstall; no full re-download.
- Faster "add chat" sheet (removed heavy backdrop blur).

## 3.2

- Chat tabs: several chats, each with its own folder and start date.
- Paged history download, so very long chats are mirrored completely.
- Fixed video duration crash ("Right-hand side of 'instanceof' is not callable").

## 3.0

- Rewritten as a native Windows app (Electron) with a one-click installer.
- Redaction of passwords, API keys, tokens and card numbers.
- Automatic migration from the earlier Python prototype.

## 2.x

- Python prototype: QR login, voice/video transcription, video frames, tray mode.
