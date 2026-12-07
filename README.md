<p align="center">
  <img src="assets/icon.png" width="96" alt="TG Sync icon">
</p>

<h1 align="center">TG Sync</h1>

<p align="center">
  <b>Your client's Telegram chat, as a folder Claude can read.</b><br>
  Text, voice notes, videos and files — mirrored, transcribed and kept up to date in the background.
</p>

<p align="center">
  <a href="https://github.com/freeman0204/tg-sync/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/freeman0204/tg-sync?label=download&color=2b8fd6"></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green">
</p>

<p align="center">
  <img src="docs/screenshots/main.png" alt="TG Sync main window" width="860">
</p>

## Why

Clients rarely send a tidy brief. They send a screen recording, three voice notes and a password in the middle of a sentence. Forwarding all of that to an AI assistant by hand gets old fast.

TG Sync sits in the Windows tray and keeps a plain-Markdown copy of the chats you pick. Point Claude (or any agent that reads files) at the folder, and it sees the whole conversation: what the client wrote, what they said in voice notes, and what they showed on video.

## Features

- **Pick chats, not your whole account.** Each chat gets its own tab, folder and start date. Sync from "today", "last week" or the very first message.
- **One readable file per chat.** Everything lands in `chat.md` with message numbers, replies and links to attachments. New messages are appended; if someone edits a message later, its text is updated in place and marked as edited.
- **Voice and video, transcribed locally.** Speech is turned into text with [whisper.cpp](https://github.com/ggerganov/whisper.cpp) on your own machine, with GPU acceleration (Vulkan) and automatic CPU fallback. 25 languages to pick from, or auto-detect.
- **Videos become frames.** ffmpeg pulls a frame every few seconds, so the assistant can actually see what the client is pointing at.
- **Secrets stay out.** Passwords, API keys, tokens and card numbers are replaced with `🔒 hidden` markers in messages, transcripts and text files. Originals are kept only in the app's private folder.
- **Optional manual review.** Turn on *Review messages before mirroring* and new messages wait in the app until you read, edit or skip them. Only approved messages and their attachments reach the folder.
- **Long chats, no re-downloads.** Paged history download, resumable files, and existing media is recognised after a reinstall.
- **Lives in the tray.** Checks for new messages on a schedule (every minute to every hour), can start with Windows, and shows per-chat progress.
- **QR login.** Scan the code with Telegram on your phone, no SMS codes needed. 2FA passwords are supported.
- **English and Russian.** The interface and `chat.md` come in both languages. The default follows your Windows language.

## What Claude sees

```
C:\ClientChat\Acme Store\
├── chat.md
└── media\
    ├── 2026-12-02_1532_5108_screen-recording.mp4
    └── 2026-12-02_1532_5108_screen-recording_frames\
        ├── 0001.jpg
        └── ...
```

```markdown
### #5108 · 02.12.2026 15:32 · Acme Store
Screen recording
📎 Video (00:42): `media/2026-12-02_1532_5108_screen-recording.mp4`
🖼 Frames: `media/2026-12-02_1532_5108_screen-recording_frames/` (17, about every 2.5 s)
🗣 Transcript:
> [00:00] When I add a hoodie to the cart, the counter in the header doesn't update until I reload the page.
> [00:09] And on iPhone the checkout button hides behind the Safari bar.

### #5126 · 03.12.2026 10:12 · Acme Store
WP admin access:
login: acme-admin
password: [🔒 hidden: password]
```

## Install

1. Download `TG-Sync-Setup-x.y.z.exe` from [Releases](https://github.com/freeman0204/tg-sync/releases/latest) and run it.
2. Windows SmartScreen may warn about an unknown publisher, because the installer isn't code-signed. Click **More info → Run anyway**.
3. The app installs per user to `%LOCALAPPDATA%\Programs\tg-sync` (no admin rights) and opens right away. Updates install over the previous version and keep your settings.

## Setup

1. **Get Telegram API keys.** Go to [my.telegram.org](https://my.telegram.org) → *API development tools*, create an app (any name) and copy `api_id` and `api_hash`.
2. **Log in.** Paste the keys into TG Sync and scan the QR code with Telegram on your phone (*Settings → Devices → Link Desktop Device*). Enter your cloud password if you have one.
3. **Add a chat.** Click **+ Chat**, search by name or `@username`, pick a start date and a folder.
4. **Give the folder to Claude.** Add the folder to your Claude project / workspace and ask it to read `chat.md`. For example:

   > Read `chat.md` and the video frames in this folder. List everything the client asked for in the last week as a task list.

## Settings

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Settings" width="420">
  <img src="docs/screenshots/dark.png" alt="Dark theme" width="420">
</p>

| Setting | What it does |
|---|---|
| Transcribe speech | Voice notes and video audio go into `chat.md` as text. Runs offline. |
| Speech language | Auto-detect or one of 25 languages (English, Spanish, German, French, Ukrainian, Russian, Japanese, Chinese and more). |
| Accuracy | Whisper model: *Fast* (base), *Balanced* (small), *Accurate* (medium). Downloaded once on first use. |
| Use GPU | Vulkan build of whisper.cpp; falls back to CPU if the GPU isn't supported. |
| CPU power | How many cores to use for CPU transcription: eco, half, max. |
| Video frames | Frame interval in seconds and a per-video cap. |
| Max file size | Skip attachments above this size. |
| Hide passwords, keys and card numbers | Redaction on/off, plus a viewer for the hidden originals. |
| Review messages before mirroring | Off by default. When on, new messages and attachments wait in the app's folder until you approve them; you can edit the text or skip a message entirely. |
| Background sync | Interval, close-to-tray, start with Windows. |
| Interface language | English or Russian. New `chat.md` files are written in the same language. |
| Theme | System, light, dark. |

## Privacy & security

<p align="center"><img src="docs/screenshots/review.png" alt="Review before chat.md" width="640"></p>

- TG Sync talks to Telegram directly via MTProto ([GramJS](https://github.com/gram-js/gramjs)). There is no server in between and no telemetry.
- Your `api_hash` and Telegram session are encrypted with Windows DPAPI (Electron `safeStorage`) and stored in `%APPDATA%\TG Sync`. They are never written to the chat folders.
- Transcription runs on your computer. Audio is never uploaded anywhere.
- Hidden secrets are stored in `%APPDATA%\TG Sync\hidden.md` and `hidden-files\`, outside the folder you share with the assistant.
- Redaction is pattern-based. It catches common formats (`password: …`, API keys, JWTs, private keys, card numbers with a Luhn check, secrets in URLs), but it is not a guarantee. For sensitive chats, turn on review mode and approve messages by hand before they reach the folder.
- Your Telegram account logs in as a normal user session. Use it for your own conversations and respect the people you talk to.

## Build from source

Requirements: Node.js 20+, Linux or WSL for the installer step (it uses `makensis`, no Wine needed).

```bash
git clone https://github.com/freeman0204/tg-sync.git
cd tg-sync
npm ci
npm start              # run in development
```

Native binaries aren't committed. Put them in `vendor/win/` before building:

| File | Source |
|---|---|
| `ffmpeg.exe` | `npm pack @ffmpeg-installer/win32-x64@4.1.0` → `package/ffmpeg.exe` |
| `whisper.node` | `npm pack @fugood/node-whisper-win32-x64@1.1.3` → `package/index.node` (rename) |
| `whisper-vulkan.node` | `npm pack @fugood/node-whisper-win32-x64-vulkan@1.1.3` → `package/index.node` (rename) |

Then:

```bash
sudo apt-get install -y nsis   # optional: the script falls back to electron-builder's bundled NSIS
npm run dist                   # → dist/TG-Sync-Setup-<version>.exe
node test/redact.test.js       # redaction tests
```

`build/afterPack.js` embeds the icon and version info into `TG Sync.exe` with [resedit](https://github.com/jet2jet/resedit-js). `build/installer.nsi` is a small hand-written NSIS script with a stable uninstall key, so new versions install over old ones.

## Project structure

```
main.js              tray, window, per-chat sync queue, IPC API
preload.js           bridge between UI and main process
src/tg.js            Telegram: QR/code login, chat list, paged history, attachments
src/media.js         ffmpeg frames, whisper worker manager, model download
src/whisper-worker.js  transcription in a separate utility process
src/redact.js        secret detection and masking
src/review.js        review queue: messages wait for approval before chat.md
src/mdformat.js      chat.md format in English and Russian
src/vault.js         storage for hidden originals
src/store.js         settings, chat tabs, per-chat state, encrypted secrets
src/preview.js       chat.md preview for the UI
ui/                  interface (vanilla HTML/CSS/JS), i18n.js — EN/RU strings
build/               icon embedding, NSIS installer
test/                redaction tests
```

## Built with

[Electron](https://www.electronjs.org/) · [GramJS](https://github.com/gram-js/gramjs) · [whisper.cpp](https://github.com/ggerganov/whisper.cpp) via [@fugood/whisper.node](https://github.com/mybigday/whisper.node) · [FFmpeg](https://ffmpeg.org/)

## License

[MIT](LICENSE) © [artflow.dev](https://artflow.dev)

TG Sync is an independent project and is not affiliated with Telegram or Anthropic.
