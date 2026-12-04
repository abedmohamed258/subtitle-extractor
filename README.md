# CourseStudio — ستوديو الكورسات (تحكّم بالفيديو والترجمات)

A Chrome (MV3) extension that gives you complete playback control (precision speed `0.25–4×`, volume boost up to `300%`, quality switching & locked HLS pinning, `A-B` loop, instant `±10s` seek, timestamp bookmarks, Picture-in-Picture) **plus** extracting captions and transcripts (SRT/VTT/TXT/Markdown for AI) from courses you are subscribed to across any platform.

> **Scope, on purpose:** playback controls + captions and transcripts only. It does not download videos, does not break DRM or any content protection, and does not open content your account cannot already open. It only reads what your own logged-in session is allowed to see.

امتداد كروم متكامل للتحكم الاحترافي بفيديو أي منصة تعليمية (سرعة دقيقة `0.25–4×`، تضخيم صوت حتى `300%`، تبديل الجودة وتثبيت مسار HLS، تكرار جزء محدد `A-B Loop`، علامات زمنية بالثانية، ونافذة عائمة PiP) مع استخراج الترجمات والنصوص للكورسات **المشترك بها فقط** للمذاكرة الشخصية بالصيغ: SRT / VTT / TXT / Markdown للذكاء الاصطناعي. لا تنزيل فيديو، لا تجاوز DRM، لا وصول لمحتوى غير مشترك به. التفاصيل بالعربي في [`docs/README_DETAILED_AR.md`](docs/README_DETAILED_AR.md).

## Current version: 2.4.0

Quick start in Arabic: [`docs/USER_GUIDE_AR.md`](docs/USER_GUIDE_AR.md). Per-version changes are at the bottom of this file.

## v2.4.0

- **Quality is read from the playing video, not guessed** (`ui/panel/player_controls_view.js`, `content/player_main.js`): the panel picks the same video frame the background controls (same `resolveVideoFrameId` weights), so the available qualities shown are the ones the actual player reports; resets the retry counter on a new video source and clears stale HLS manifest levels on `emptied`.
- **Playback hardening** (`content/player_main.js`, `content/player_controls.js`): YouTube menu exhaustion falls back to the player API, external regressions to `144p` are re-applied, and a suspended `AudioContext` resumes automatically after returning to the tab.
- **VdoCipher / Linux honesty** (`content/vdo_notice.js`, `content/content_main.js`, `background/colab_handoff.js`, `core/classify.js`): detects `license.vdocipher.com` 403 via Resource Timing and shows a clear notice with optional YouTube/support links; the Colab handoff stays explicitly `blocked` for DRM sources; empty `captions:[]` no longer becomes a false subtitle candidate.
- **Coverage**: 95/95 tests, including behavioral `node:vm` tests for frame choice, quality regression, `emptied`, `onstatechange`, the DRM notice, and the Colab blocked plan. No DRM bypass and no heavy local model installation.

## v2.3.8

- **Real Live Quality Switching on `elabakra.com` & 2026 `WEB_EMBEDDED_PLAYER` YouTube (`controls=0` + SABR) (`background/rules_engine.js`, `content/player_main.js`, `content/player_controls.js`)**:
  - Added a targeted `declarativeNetRequest` `sub_frame` rule rewriting YouTube embed `controls=0` → `controls=1&subex_c0=1` so the player exposes its native settings controller even on `controls=0` embeds, while `subex_c0` hides the extra YouTube overlay buttons visually (`opacity: 0; pointer-events: none`) to keep custom site players (e.g., Elabakra Plyr) untouched.
  - Added native menu automation for the 2026 YouTube embedded settings UI (`button.player-settings-icon` → `yt-list-item-view-model`) alongside legacy `.ytp-settings-button`, silently (`html.subex-yt-menu-busy`).
  - Eliminated SABR / `MutationObserver` fighting loops: stops overwriting `yt-player-quality` and stops re-dispatching `subex-pc-cmd` on benign DOM mutations, and avoids calling `setPlaybackQualityRange` after menu selection so `SABR` never aborts switches back down to `144p`. Automatically applies saved quality cleanly once playback begins (`playing` / `onStateChange(1)`) and updates the panel immediately on `<video>` `resize`.

## v2.3.7

- **Fix Infinite Buffering Spinner / Freeze at Current Time on Elabakra & YouTube Embeds (`content/player_main.js`, `content/player_controls.js`)**:
  - Removed `onStateChange(BUFFERING)` re-triggering, removed destructive `seekTo()` on quality switch, checked actual `video.videoHeight` in `YouTube.cur()`, and rate-limited `setPlaybackQualityRange` calls cleanly — eliminating the MSE `SourceBuffer` abort loop where repeated quality/boost/poll cycles froze playback with an infinite loading spinner.
  - Stopped dispatching forced `quality` commands whenever only `speed` or `boost` changes (`lastDispatchedQ`), and avoided rewriting `yt-player-quality` when it already stores the active target height.

## v2.3.6

- **Elabakra & Embedded YouTube (`controls=0`) Quality Persistence (`content/player_controls.js`, `content/player_main.js`)**:
  - Synchronously seeds and maintains YouTube's `yt-player-quality` (`{"quality":N,"previousQuality":N}`) at `document_start`, hooks `onPlaybackQualityChange`/`onStateChange` on `#movie_player`, removes permanent lockout after initial poll attempts (`appliedKey` / `attempts > 3`) for API players, and re-syncs position when switching directly on `controls=0` embeds (e.g., Elabakra).
  - Expands clickable unit headers (`[class*="header-row"]`, `cursor: pointer`) in [core/course_harvest.js](core/course_harvest.js).
- **Volume Boost `100% (عادي)` Audio Fix (`content/player_controls.js`, `ui/panel/player_controls_view.js`, `ui/panel/panel.html`)**: Replaced `إيقاف` label with `100% (عادي)` and stopped calling `AudioContext.suspend()` once `createMediaElementSource` is attached (preventing total audio silence when resetting boost back to 100%).
- **Colab CPU Auto Step-Down (`colab/Whisper_T4_Subtitles.ipynb`)**: Automatically selects `small` / `base` with `beam_size=2` when running on CPU (`vram_gb == 0`) so free-tier GPU exhaustion (`Failed to assign a backend`) no longer stalls for hours on `large-v3`.

## v2.3.5

- **Colab Python 3.13 `ctranslate2` Fix (`colab/Whisper_T4_Subtitles.ipynb`, `colab/Whisper_Audio_To_Subtitles.ipynb`)**: Removed fallback downgrade to `ctranslate2==4.4.0` (which has no PyPI wheel for `cp313` and caused `CalledProcessError` exit code 1 on Python 3.13 Colab) and updated the VAD sanity probe to use the public `get_speech_timestamps()` API while preserving `numpy<2.5` and 10-minute streaming WAV chunking.

## v2.3.4

- **Colab Kernel Stability, Memory Chunking & Bandwidth Optimization (`colab/Whisper_T4_Subtitles.ipynb`, `colab/Whisper_Audio_To_Subtitles.ipynb`)**:
  - Replaced `pip install -U ... numpy` (which pushed `numpy 2.5.5` and broke Colab's preinstalled C extensions/numba) with `numpy<2.5`, plus an isolated subprocess probe that auto-aligns `ctranslate2==4.4.0` when Colab runs cuDNN < 9 (preventing silent `AsyncIOLoopKernelRestarter` C++ segfaults).
  - Replaced full-lecture PCM memory buffers with 10-minute streaming `ffmpeg` WAV segments (`/content/audio_chunks/chunk_%03d.wav`) read one chunk at a time via Python's `wave` module (~38 MB peak RAM per chunk instead of ~2.5 GB for 4+ hour lessons) with VAD fallback recovery.
  - Switched `yt-dlp` format selector to `bestaudio[acodec!=none]/best[height<=480][acodec!=none]/worst[acodec!=none]/best` with per-URL hash cache filenames so muxed HLS streams (e.g., Bunny Stream) download up to 5× smaller/faster without colliding across lessons.

## v2.3.3

- **Colab Python 3.12 / 3.13 PyAV & Wheel Fixes (`colab/Whisper_T4_Subtitles.ipynb`, `colab/Whisper_Audio_To_Subtitles.ipynb`)**: Replaced pinned `faster-whisper==1.0.3` with `--prefer-binary "faster-whisper>=1.1.0" yt-dlp numpy`, decoded media via native `ffmpeg` (`decode_audio_pcm` to 16kHz float32 PCM `AUDIO_INPUT`) so `faster-whisper` bypasses `av.open(..., metadata_errors=...)` completely on Python 3.13+, added audio-only fast download (`-f bestaudio/best`), and auto-filled Colab `@param` `INPUT` directly from the extension.

## v2.3.1

- **Zero-404 Smart Colab Launcher (`background/handlers/extraction.js`, `background/colab_handoff.js`, `ui/panel/result_view.js`)**: Automatically detects whether the GitHub repository is publicly reachable (`200` on GitHub Contents API); when private (`404`), injects the lesson's exact `url`, embed `referer`, `lang`, and `title` directly into `Whisper_T4_Subtitles.ipynb` (`injectColabConfig`), downloads the ready `.ipynb`, and opens `colab.research.google.com/` cleanly with zero manual copying or Python editing.

## v2.3.0

- **Universal Course Harvester & Batch Subtitle Extractor (`core/course_harvest.js`, `background/universal_batch.js`, `background/handlers/batch.js`)**:
  - Replaced hardcoded keyword/domain batch restrictions with structural accordion & `<details>` expansion (`expandAndCollectCourseInPage`) + dominant URL path clustering, working automatically across arbitrary platforms (e.g., Lotfy Zahran, Fares Amer, Khaled Sabry, Mohamed Salah, Ibn Al-Azhar, WordPress/Next.js/React portals).
  - Extracts subtitles per lesson via fast HTML probing (`fetchYtCaptions` / direct `.vtt`/`.srt`) with an automatic live-tab sniffer fallback (`waitForSniffedCaptions` + `runExtraction`) for XHR/JSON/WebVTT/HLS players.
  - Added live-tab `sourceTabId` reuse for SPA sessions and non-blaming SPA messaging.

## v2.2.2

- **Ibn Al-Azhar / Al-Gohary SPA Hydration & Accordion Collection (`core/ibn.js`, `ui/panel/batch_view.js`)**: `ibnCollectLessonsInPage` now waits up to 7s for client-side React/Next.js hydration before aborting, expands all collapsed `[aria-expanded="false"]` course sections outside `<header>/<nav>/<footer`, and `#btn-ytb-start` auto-fills the current page URL when left blank.
- **1-Click Pre-Loaded Google Colab Workflow (`ui/panel/panel.html`, `ui/panel/result_view.js`, `colab/Whisper_T4_Subtitles.ipynb`, `background/colab_handoff.js`)**: Clicking the Colab button opens the GitHub-hosted notebook directly in Colab (`colab.research.google.com/github/...`) while copying a clean 1-line JSON config (`url`, embed-first `referer`, `lang`, `title`); the notebook uses `@param` form inputs, auto-switches URL vs upload mode without editing Python code, and auto-downloads SRT + VTT + TXT + Markdown.

## v2.2.1

- **Dark-Mode Pill Contrast Fix (`ui/shared/base.css`)**: Increased CSS specificity on `.seg.pills .seg-b[aria-pressed="true"]` so active speed, boost, and quality buttons render bright green (`var(--accent)`) with dark readable text instead of matching the dark card background.
- **Full Multi-Quality Discovery (`content/player_main.js`, `content/main_world.js`)**: Stopped single-level adapters (e.g., 1-level `hls.js`) from hiding multi-level adapters (`Bunny/MediaChrome` or `hlsManifestLevels`), added nested `.hls` container unwrapping in `ancestorObjects`, replayed stored unpinned master M3U8 manifests on `subex-rescan`, and preserved raw unpinned manifests on pinned XHR responses.
- **Instant Bail on Non-Subtitle HLS & Fast Ibn Al-Azhar Course Batch (`background/extraction_levels.js`, `background/ibn_batch.js`)**: `cuesFromSubtitlePlaylist` reuses cached playlist text, rejects binary media segments (including extensionless `chunk_*`), checks only segment `0` first before downloading remaining chunks, tightens subtitle candidate fetch timeouts (`7–8s`, `0` retries), and speeds up `runIbnBatch` with direct HTML player detection (`detectPlayerFast`) before falling back to tabs.

## v2.2.0

- **Rebrand to `ستوديو الكورسات — CourseStudio`**: Updated extension title, Popup, Panel, and Options branding across all views to reflect complete video-control + study-transcript capabilities (preserving internal `subex_*` / `settings` / `userSites` storage keys so upgrades never lose user data).
- **Quick Playback Bar, A-B Loop & Lesson Timestamp Bookmarks (`content/player_controls.js`, `ui/panel/player_controls_view.js`, `background/handlers/player.js`)**:
  - Added instant `-10s` / `Play-Pause` / `+10s` transport buttons and live `currentTime / duration` readout right in the Panel.
  - Added non-intrusive **A-B Loop** (`تحديد A` / `تحديد B` / `إلغاء A-B`) so students can continuously repeat tricky explanation segments on any player.
  - Added **Lesson Timestamp Bookmarks** (`videoBookmarks` in `chrome.storage.local`) with optional notes, 1-click seek-to-second, and Markdown copy.
- **Reload & Extension-Context Resilience (`background/rules_engine.js`, `content/player_controls.js`, `content/content_main.js`)**:
  - Coalesced concurrent `syncSessionRules()` triggers (60ms debounce) during install/startup/reload to eliminate `unregisterContentScripts`/`registerContentScripts` churn.
  - Guarded all content-script `chrome.*` calls and periodic timers with `isExtAlive()` cleanup so open tabs never emit `Extension context invalidated` when the extension is reloaded.

## v2.1.1

- **Modular Architecture (`background/`, `ui/`)**: Split monolithic background and UI controllers into single-responsibility modules (`background/http_client.js`, `background/keepalive.js`, `background/tab_wait.js`, `background/colab_handoff.js`, `background/extraction_levels.js`, `background/panel_ports.js`, `background/tab_injector.js`, `background/handlers/*`, `ui/shared/{dom,theme,runtime,candidates}.js`, `ui/panel/*_view.js`, and `ui/options/options_*.js`).
- **Security & Privacy Hardening**: Added SSRF and embedded-credential blocking in `background/http_client.js` (including post-redirect checks), strict `extOnly` sender validation and `WHOAMI` frame verification for Panel/Options/Popup actions, sensitive-URL redaction/filtering in `sniffer_store.js`, and same-origin HTTPS validation in `core/ibn.js`.
- **Player, Speed & Quality Reliability**: Stopped the periodic interval in `content/player_controls.js` from overwriting manual speed changes, suspended `AudioContext` when volume boost returns to `100%`, hardened `dash.js`/`hls.js`/YouTube quality switching and `pinM3u8Variant` (`AVERAGE-BANDWIDTH`, portrait resolutions, `@bitrate`), and fixed missing `decodeHtmlEntities` calls in `core/learndash.js`.
- **UI/UX, Accessibility & Tests**: Fixed `Escape` closing custom select menus without collapsing the Panel, improved radio-group keyboard navigation and RTL contrast, synchronized docs, and expanded test coverage to `81/81` unit checks + `42/42` live Chrome 158 checks.

## v2.1.0

- **Universal Quality Switching & Locked-Player Pinning (`content/player_main.js`, `content/main_world.js`, `core/classify.js`)**:
  - Intercepted global constructors at `document_start` (`Hls.prototype.attachMedia`, `Plyr`, `shaka.Player.prototype.load`, `dashjs.MediaPlayer`) so closure-scoped player instances without `window.hls`/`window.player` expose live quality controls.
  - Added YouTube settings-gear menu fallback switching alongside `setPlaybackQualityRange`, Bunny/MediaChrome `videoRenditions` API support, Video.js resolution menu fallback, and HTML5 multi-`<source>` switching.
  - Added `HLS (تثبيت المسار)` variant discovery & `#EXT-X-STREAM-INF` master playlist pinning (`pinM3u8Variant` / `subex_hls_q`) with 1-click frame reload (`#pc-pin-apply`) so even opaque bundled HLS players (where site quality buttons fail) lock onto the chosen resolution cleanly.
- **Extra Student Utilities & Universal Captions (`content/content_main.js`, `content/player_controls.js`, `ui/panel/`)**:
  - Universal `video.textTracks` capture across all frames and Shadow DOMs (catches programmatic `addTextTrack` cues on any site).
  - Highlighted active playing video in a clean Hero Card (`▶ الفيديو الحالي · ترجمة جاهزة`), filtered YouTube recommended links (`SUGGESTED01` etc.), collapsed page lesson links, added horizontal LTR pill speed/quality bars, Picture-in-Picture (`#pc-pip`), plain-text transcript copy (`#btn-copy-plain`), and fixed `ibn` batch progress routing.

**What it does now**
- **Universal Platform Support**: Works out of the box across **any** educational platform or video player on `http`/`https` (e.g., Lotfy Zahran, Khaled Sabry, Mohamed Salah, LearnDash, WordPress, custom portals, YouTube, Vimeo, Bunny Stream) — no hardcoded domain whitelist limits.
- **My Platforms & Shortcuts**: Pin the current site in 1 click from the popup or manage custom platform shortcuts + per-site Linux Compatibility and Auto-bubble toggles in Options.
- **Single-click Dark/Light Theme & Quick Dismiss (`×`)**: Fixed 2-click theme cycling in both Popup and Panel; added instant `×` close/dismiss buttons to Popup header, Floating Bubble, and Panel header.
- **Reliable Controls & Already-Open Tabs**: MV3 Service Worker auto-injects tabs opened prior to reload/wake (`OPEN_PANEL` / `subex-ping`), caches tab capture state in `chrome.storage.session`, strips `www.` mismatches in `player_controls.js`/`panel.js`, pushes live `pc-apply` changes, and controls speed/quality on YouTube, Plyr, Video.js, Bunny Shadow DOM, hls.js, dash.js, Shaka, JW Player, and HTML5 `<video>`.
- **Linux Compatibility Mode & DRM Honesty**: Zero-lag `document_start` script (`compat_force.js`) + per-site/global DNR Windows UA headers for custom/added domains; clearly explains VdoCipher DRM Error `2105` (*Linux not supported* inside Widevine CDM, which is not bypassed).
- **Single & Batch Subtitles + Library**: SRT, VTT, TXT, Markdown (chunked AI copy), local Arabic search with click-to-seek, Whisper Colab notebooks.

Tests: `node tests/run_tests.mjs` (unit), `python3 tests/validate_nb.py` (Colab notebooks), and `node tests/yt_embed_sim.mjs`.

## v2.0.0

- Removed hardcoded platform restrictions (`http://*/*` + `https://*/*` support); added user-managed `userSites` shortcuts and per-site settings (`compatMode`, `panelAuto`, `defaultFormat`, `langHint`) in Popup and Options.
- Fixed Light/Dark single-click toggling and added quick `×` dismiss buttons on Popup header and Floating Bubble.
- Eliminated `"غير مدعوم"` and blank open-panel failures via `chrome.storage.session` hydration, `ensureContentInjected` SW fallback, `yt-hint` early embed detection (`youtube.com/embed/?autoplay=0`), and extensionless caption/manifest capture in `main_world.js`.
- Improved video player controls (`www.` normalization, immediate `pc-apply`, YouTube `setPlaybackRate` + ABR reset, ancestor DOM `.plyr`/`.video-js`/Shadow DOM discovery) and simplified user-facing Arabic copy (hiding technical debug noise).
- Added dynamic `compat_force.js` `MAIN` `document_start` registration alongside DNR header rules for Linux Compatibility Mode (while transparently documenting VdoCipher Error `2105` Widevine hardware constraint).

## v1.8.32

- **Shadow DOM & Bunny Stream (`player.mediadelivery.net` v1.3.42 / `roshdylab.com`)**:
  - Traversed open `shadowRoot`s in `content_main.js`, `player_controls.js`, and `player_main.js` so `<bunny-stream-video>` `<video>` elements get full Speed, Audio Boost (`300%`), Click-to-Seek, and DOM discovery, plus added a `Bunny / MediaChrome` quality adapter reading `<bunny-rendition-menu>`.
  - Filtered Bunny storyboard sprite tracks (`<track kind="metadata">`, `thumbnails.vtt`, and `#xywh=` image-sprite cues) in `content_main.js`, `sniffer_store.js`, `classify.js`, `format.js`, and `learndash.js`.
  - Grouped `b-cdn.net` streams with their `mediadelivery.net` embed UUID in `core/group.js`, and surfaced a `'video'` bubble (`"مشغّل الفيديو جاهز"`) or `'drm'` bubble when a player exists without captions yet.
- **Instant YouTube capture & multi-player SPA support (`ibnalazhar.com`, `faresaamer.com`, `mrmohamedatef.com`, `ahmed-elgohary.com`)**:
  - Hooked both `fetch` and `XMLHttpRequest` in `content/yt_embed.js` for `/youtubei/v1/(player|embedded_player)` and live `/api/timedtext` responses (`fmt=json3` / `vtt`) plus `<video>` `loadeddata` lecture switches inside dynamic `youtube.com/embed/?enablejsapi=1` players.
  - Added DOM YouTube hint extraction (`[data-video-id]`, `embed/ID`, and lesson `youtube.com/watch` links) plus a `yt-watch` extraction level in `background/jobs.js` so pre-play embeds and YouTube lesson links extract directly from the platform page.
  - Detected `vdocipher` DRM iframes in `sniffer_store.getCandidates()` so DRM notices appear reliably instead of empty candidate lists.
- **Course batch fixes (`ahmed-elgohary.com` & `mrmohamedatef.com`)**:
  - Extended `core/ibn.js` and `background/ibn_batch.js` to support `ahmed-elgohary.com` courses (nested sub-buttons, `youtube.com/watch` lesson links, DRM vendor labels).
  - Updated `core/learndash.js` (`Continue Study` / `afتح الحصه` slug fallback) and `background/batch.js` (prioritize `/user-profile2/` enrolled courses before full REST catalog; match embed/watch YouTube URLs alongside `data-video-id`).

## v1.8.31

- **JSON caption parser (`parseJsonSubtitles`) + pipeline support**: `parseSubtitle` now parses YouTube `json3` (`events`/`tStartMs`/`segs`) and generic timed JSON captions (`cues`/`captions`/`subtitles`/`transcript`/arrays), `classify.js` allows YouTube `/api/timedtext` JSON, and `sniffed-subs` + bubble/ready-state counters include verified `json` caption candidates.
- **Candidate-targeted extraction & `<track>` preservation**: `sniffer_store.setDom` now preserves `<track>` subtitles even on `<video>` tags without `src` (and merges dynamically added tracks + falls back to `<source[src]>`), while `buildLevels` runs the selected candidate's level and prioritizes same-video sources cleanly.
- **Profile & platform completeness**: added the missing `faresaamer` profile in `core/profiles.js`, unified `isSupportedPageUrl` so the popup recognizes YouTube watch/playlist/embed and Vimeo/Bunny embed tabs instead of showing "unsupported" (plus panel fallback label `'YouTube / مشغّل مضمّن'`), and grouped candidates cleanly in the popup.
- **UI, batch & content-script bug fixes**:
  - Fixed `.subex-panel.collapsed` selector in `content/content_main.js` (was `[collapsed]`, so collapsing never hid the panel iframe), read standard `<track srclang>`, reset bubbles on SPA navigation, and guarded `maybeBubble` when transitioning from a no-captions/playlist bubble.
  - Fixed `#batch-controls` staying `hidden` after `loadBatchCourses()` on LearnDash platforms, updated `#cue-preview` and transcript viewer (`tvSet`) when switching tracks, reset dual-track state on new jobs, fixed `cancelBatch`/`cancelYtBatch`/`cancelIbnBatch` active tracking, and passed `pageUrl` on panel downloads so Library links work.
  - Fixed `yt_embed.js` per-track error isolation and SPA `yt-navigate-finish` polling; scoped `embedFallbackDone` per tab so reloads still recover embed transcripts; raised `yt_panel.js` timeout budget and preserved manual Arabic track labels.
  - Fixed `tests/run_tests.mjs` so all tests execute (including async tests) before the final summary and exit-code check, stripped dead video-download / unused `cdn-rule` code, synced docs, and removed the broken `node_modules` symlink.

## Older notes (1.4.0)

- Captions from the player itself: `<track>`, captured VTT/SRT/HLS subtitle files, TTML/DFXP.
- **YouTube embeds** (`youtube.com/embed`, `youtube-nocookie.com/embed`): reads the caption tracks the embedded player announces. Verified by simulation only, not on a live video with captions.
- **YouTube watch pages** (`youtube.com/watch`, v1.5.0): same caption-track reader. Gohary opens lessons this way. Simulation only.
- **Bunny Stream** (`mediadelivery.net`, v1.4.1): roshdylab uses it. Host support added, caption availability not verified live.

Live-checked platform players (login + lesson page, extension not loaded): ibnalazhar, mrmohamedatef, selahelazharybooks, faresaamer (YouTube embed); ahmed-elgohary (YouTube watch page); roshdylab (Bunny); abdelmaaboud (lecture page failed to load).
- **Whole-course batch mode** for mrmohamedatef.com (WordPress + LearnDash), using your own session, with a polite request rate. Lessons your account cannot open are listed as unavailable.
- **Markdown export** with 2-minute section headers.
- Optional **Linux compatibility mode** (off by default): presents a Windows platform string on the supported platform domains so your own subscribed lessons play on Linux. Not DRM circumvention.
- Free **Whisper on Google Colab (T4)** fallback for videos with no captions, using audio you supply.
- Generic Vimeo player support (`video.textTracks`). **Not tested on a live Vimeo player.**

## Supported platforms

| Platform | Domain | Login tested | Player seen |
|---|---|---|---|
| Mohamed Atef | mrmohamedatef.com | yes | YouTube embed |
| Ibn Al-Azhar | ibnalazhar.com | yes | YouTube embed |
| Selah Al-Azhary | selahelazharybooks.com | yes | YouTube (nocookie) embed |
| Abdelmaaboud | abdelmaaboud.com | yes | not confirmed (lecture page failed to load) |
| Roshdy Lab | roshdylab.com | yes | not confirmed |
| Fares Amer | faresaamer.com | yes | YouTube / JSON |
| Ahmed El-Gohary | ahmed-elgohary.com | yes | YouTube watch/embed / VdoCipher |
| Elabakra | elabakra.com | — | LearnDash / YouTube / HLS |

"Login tested" means the sign-in worked in a cloud browser. It does not mean the extension was run live on that platform. Live runs of the extension itself are still pending.

## Install

1. Download or clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. **Load unpacked** and pick the `subtitle-extractor` folder (the one with `manifest.json`).
4. Pin the icon. Chrome 116 or newer.

## Use

1. Sign in to your platform and open a lesson you are subscribed to.
2. Play the video for 5 to 10 seconds. A bubble says captions are available.
3. Open the panel, press **Extract**, pick the track and format (SRT, VTT, TXT, MD), download.
4. No captions found: use the Whisper/Colab section (see `docs/WORKED_EXAMPLES.md`).

Extraction tries five levels in priority order (`dom-tracks`, `sniffed-subs`, `hls-subs`, `platform-api`, `yt-watch`), reordering dynamically when a specific candidate is selected.

## Privacy

Everything runs in your browser. Nothing is sent to a server we run. Captured text stays in memory per tab. See `docs/SECURITY_PRIVACY.md`.

## Known limits

See `docs/KNOWN_LIMITATIONS.md`. Short version: platform API endpoints start disabled until verified, DASH subtitle tracks go to the Colab path, and Linux compatibility mode can be detected by a determined fingerprinting script.

## Tests

```bash
node tests/run_tests.mjs      # 81/81 unit & integration checks
node tests/yt_embed_sim.mjs   # YouTube embed caption capture simulation
python3 tests/validate_nb.py  # Both Colab notebooks JSON & AST checks
```

## Responsible use

Use this only on courses you pay for, for your own study. Respect each teacher's terms. Do not redistribute transcripts.

## Live test in real Chromium (v1.6.0)
`tests/live/mock_youtube.mjs` loads the extension in Chrome (puppeteer-core, `enableExtensions`) and serves a mocked YouTube watch page with and without caption tracks. Run: `node tests/live/mock_youtube.mjs caps` or `none`. Real YouTube blocks datacenter IPs (LOGIN_REQUIRED), so a mock is used.
Also in 1.6.1: the Colab/Whisper and yt-dlp video-download guidance was removed from the panel (captions only).
Bugs this found and fixed in 1.6.0: `import()` is not allowed in the service worker (extraction always failed), job updates never reached the panel, the panel could not load on youtube.com, junk YouTube UI files were listed as candidates, the video download button is removed, and a clear message now shows when a video has no captions.

## v1.7.0: DRM notice, Linux findings
- VdoCipher pages (used by ahmed-elgohary.com Biology) now show a clear notice in the panel. The extension does not bypass DRM or download video.
- Finding: VdoCipher shows "Error 2105 - Linux not supported" on Linux. That is the DRM vendor's own platform policy (Windows/macOS Chrome only), not a site bug. No user-agent spoofing is provided for it. Options: use Windows/macOS Chrome (a VM counts), or ask the platform's support. VdoCipher metadata for the checked video listed no captions.
  - 2026-12-04 live check: enabling Linux Compatibility Mode for `ahmed-elgohary.com` makes the license request carry Windows UA and `sec-ch-ua-platform="Windows"`, yet `license.vdocipher.com/auth4` still returns 403 with the same message — the decision comes from the Widevine challenge, not from headers. The extension therefore shows an honest notice instead of claiming a bypass; it never modifies DRM or license tokens.
  - Subtitle check for lesson 18101: VdoCipher metadata reported `"captions":[]` and the DASH MPD had only audio/video `AdaptationSet`s (no `contentType="text"`). There is no published track to extract; Colab cannot invent one. `jsonLooksLikeCaptions` no longer treats an empty `captions:[]` key as a candidate.
- `tests/live/mock_vdocipher.mjs` checks the notice in real Chrome.

## Local transcription helper (v1.7.1)
`helper/transcribe.py` transcribes an audio/video file you already have (your own recording, a file the teacher gave you, a non-DRM lecture) offline with faster-whisper into SRT, VTT, TXT and Markdown. It does not touch websites, does not record playback and cannot read protected streams. `pip install faster-whisper`, then `python helper/transcribe.py lecture.mp4 --lang ar --model small --out out`. Verified on a sample file with the tiny model.

### Colab notebook (no strong PC needed)
`colab/Whisper_Audio_To_Subtitles.ipynb` (downloaded directly from the panel's audio section) and `colab/Whisper_T4_Subtitles.ipynb`: open in Google Colab (`File > Upload notebook`), pick a **T4 GPU** runtime, run the cells, and upload personal recordings/files you legitimately own to download SRT/VTT/TXT/MD. (Offline template script: `helper/build_notebook.py`.)

## v1.8.0
- نسخ Markdown للـ AI بزر واحد (مع تعليمات: تلخيص/فصول/ترجمة) وتنظيف ذكي للنص.
- دفعة قوائم تشغيل YouTube (حتى 100 فيديو، ترجماتها المعلنة فقط) إلى ملف Markdown واحد.
- زر نوتبوك Whisper لتسجيلاتك الشخصية أو ملفات مسموحة لك.
- إصلاح: تنزيل النوتبوك كان يُحفظ بامتداد .json.
- Personal study only. No DRM circumvention, no video download, no sharing or publishing. Tests: tests/live/mock_ytplaylist.mjs and mock_aicopy.mjs (real Chrome, mock pages; run with LANG=C.UTF-8).

## v1.8.1
- إصلاح مهم: وضع الدفعة لم يكن يعمل على mrmohamedatef (الملف التعريفي بلا lms)، وكان لا يفهم مشغّل YouTube المغلّف (data-video-id). الآن يقرأ الدورات المفعّلة من صفحة حسابك، ودروس كل دورة، وترجمة كل فيديو YouTube، ويصدّر Markdown للـ AI (الافتراضي) أو TXT/SRT.
- اختبار حقيقي في Chrome على موقع محاكى: tests/live/mock_atef.mjs.

## v1.8.2
- YouTube لم يعد يعطي ملف الترجمة لطلب مباشر (يرجع فارغًا). الآن عند ترجمة فارغة تقرأ الإضافة لوحة "Show transcript" في تبويب خلفي بجلستك، توقف التشغيل فورًا، وتغلق التبويب. يعمل في دفعة القوائم ودفعة المنصات التي تضمّن YouTube.
- صلاحية جديدة: scripting (لقراءة اللوحة فقط على youtube.com/watch).
- اختبار Chrome حقيقي: tests/live/mock_ytpanel.mjs (يوجّه www.youtube.com لخادم HTTPS محلي). لم يُختبر على youtube.com الحقيقي من داخل الإضافة نفسها، لكن نفس قراءة اللوحة جُرّبت على 95 فيديو حقيقيًا عبر متصفح سحابي.
- Personal study only.

## v1.8.3
- مكتبة التفريغ والبحث (صفحة الإعدادات): كل نص تستخرجه (دفعة منصة، قائمة YouTube، تنزيل من اللوحة) يُحفظ محليًا في IndexedDB، ويُبحث فيه بتوحيد عربي (يتجاهل التشكيل والهمزات والتاء المربوطة)، ورابط يفتح الفيديو عند اللحظة نفسها (&t=). لا شبكة.
- إعدادات لكل موقع: الفقاعة، الصيغة الافتراضية، اللغة، لكل منصة ولـ YouTube. القيم الفارغة ترث الإعدادات العامة.
- إصلاح: قائمة "الأذونات" كانت تعرض أذونات المنصات الأساسية والثابتة كأنها قابلة للسحب.
- إصلاح: فقاعة قائمة YouTube كانت تتجاهل خيار إيقاف الفقاعة.
- اختبارات Chrome حقيقي: mock_options.mjs، mock_libhook.mjs، mock_sitebubble.mjs (تُشغّل مع LANG=C.UTF-8).

## v1.8.4
- مشغّل YouTube المضمّن في صفحة درس: لو ملف الترجمة فارغ تقرأ الإضافة لوحة النص وتضيفها كمرشّح ترجمة عادي.
- حماية من حلقة التبويب المساعد، وtabId الصريح من صفحات الإضافة له الأولوية.
- اختبار Chrome حقيقي جديد: tests/live/mock_embedpanel.mjs.
- مفتوح: اختيار لغة اللوحة تلقائيًا (العربية)، واكتشاف دروس ابن الأزهر تلقائيًا.

## v1.8.5
- رقم الإصدار في الإعدادات واللوحة صار يُقرأ من manifest (كان ثابتًا ومتقادمًا: 1.8.3 و1.8.1).

## v1.8.6
- كورس ابن الأزهر: الصق رابط الكورس في خانة دفعة YouTube في اللوحة. تفتح الإضافة صفحة الكورس في تبويب خلفي، تفتح كل الأقسام، تجمع الدروس، تقرأ مشغّل كل درس: YouTube يُسحب نصه من لوحة النص، وBunny يُبلَّغ كدرس بلا ترجمة. ملف .md واحد + المكتبة.
- يتطلب أن تكون مسجّلًا دخولك ومشتركًا في الكورس داخل متصفحك.
- اختبار: tests/live/mock_ibn.mjs (Chrome حقيقي + موقع تجريبي) واكتشاف الدروس نفسه على الموقع الحقيقي (كورس 80: 4 دروس).

## v1.8.7
- مراجعة بصرية للنوافذ: رقم الإصدار في النافذة المنبثقة (كان v1.0.0 ثابتًا)، وصف مربع القائمة يذكر كورس ابن الأزهر، وحقل الرابط يعرض النص المساعد بشكل صحيح.

## v1.8.8
- نتائج بحث المكتبة تظهر 20 نتيجة في المرة مع زر "عرض المزيد" (كانت 100 نتيجة تطول الصفحة). اختُبرت على 71 نص حقيقي: الاستيراد 0.65 ثانية، والبحث فوري، والتظليل يعمل مع البادئات (المنهج/بالمنهج).

## v1.8.9
- فقاعة قائمة YouTube: ترتيب الكلمات كان معكوسًا بصريًا (RTL مع كلمة لاتينية وعلامة نقطتين). صارت "اسحب ترجمات قائمة YouTube".

## v1.8.10
- إيقاف دفعة ابن الأزهر لم يكن يعمل (الإيقاف يتوقف عند أول نتيجة false من دفعة YouTube). صُلح، وبلا معرّف دفعة يوقف كل الدفعات النشطة.
- اختبارات جديدة في mock_ibn: كورس فارغ (رسالة واضحة)، رابط غير مفهوم، إيقاف في المنتصف.

## v1.8.11
- اختيار العربية تلقائيًا في لوحة النص للفيديوهات متعددة المسارات (إن وُجد مسار عربي والنص الحالي ليس عربيًا). لو لم تُوجد قائمة اللغة أو خيار العربية يبقى النص الافتراضي مع تنبيه في خانة المصدر. (مُختبر على موقع تجريبي: قائمة اللغة الحقيقية لم تُرَ بعد على موقع حقيقي).
- استئناف دفعة ابن الأزهر بعد الإيقاف: الدروس المحفوظة في المكتبة لا تُسحب من جديد.
- اختبار mock_ibn100 (حجم قابل للضبط N) وmock_ytlang.

## v1.8.12
- دليل استخدام عربي: docs/USER_GUIDE_AR.md. فُحصت صيغ التصدير (vtt/srt/txt/md) على 71 نصًا حقيقيًا: لا قيم تالفة، والذهاب والإياب vtt/srt يحفظ كل المقاطع.

## v1.8.13
- ترقية: عند التحديث تُدمج الإعدادات القديمة مع المفاتيح الجديدة بدل إبقائها ناقصة. اختبار mock_persist (إعادة تشغيل Chrome بنفس الملف الشخصي): الإعدادات والمكتبة تبقى.
- رسائل الأخطاء في دفعات YouTube وابن الأزهر صارت عربية مفهومة بدل رسائل Chrome الإنجليزية.

## v1.8.14
- بطاقة ترحيب لأول استخدام في النافذة المنبثقة (3 خطوات) تُغلق بزر «فهمت» ولا تعود.

## v1.8.15
- حالة المكتبة الفارغة: رسالة توضح بدل "لا نتائج من 0 درس". اختبار ترقية في المكان من 1.8.3 (mock_upgrade): الإعدادات والمكتبة والبحث تعمل. README محدّث.

## v1.8.16
- زر "تصدير المكتبة كلها (Markdown)" في الإعدادات: ملف واحد مجمّع حسب الكورس.

## v1.8.17
- نسخ للـ AI على أجزاء (12 أو 30 ألف حرف): كل ضغطة تنسخ الجزء التالي مع ترقيمه، التعليمات في الجزء الأول فقط.

## v1.8.18
- إعادة محاولة تلقائية (حتى 3) للأخطاء المؤقتة في دفعات YouTube وابن الأزهر، وعرض الوقت المتبقي وعدد الإعادات.
- تصدير ZIP للمكتبة (مجلد لكل كورس، ملف لكل درس) مع خيار الترقيم، ودمج المكرر. خطة الويب في docs/WEB_PLAN.md.

## v1.8.19
- إعادة محاولة الدرس إذا لم يظهر مشغّله (صفحة بطيئة) قبل اعتباره بلا مشغّل. اختبار حقيقي بخادم متقطع (mock_flaky): الدرس الأول فشل ثم نجح بعد إعادة واحدة.

## v1.8.20
- دعم موقع العباقرة (elabakra.com): كان الموقع خارج قائمة المنصات فالنافذة تقول "غير مدعوم". أُضيف النطاق للأذونات والسكريبتات والقوائم وملف تعريف. اختبار بصفحة مشابهة (درس داخل نافذة منبثقة على /course/N). لم يُتحقق بعد من نوع المشغّل أو وجود ترجمات على دروس الموقع الحقيقية.
  - تشخيص تعارض `Enhancer for YouTube`: إن ارتدّت الجودة إلى 144p فافحص `qualityembeds=true/tiny` وعطّل «فرض الجودة» في الإضافة الأخرى؛ فرضها يتقدّم على الجودة المحفوظة.

## v1.8.21
- Rolling auto-caption cues (YouTube) are de-duplicated at parse time. Real export: 1500 of 1772 lines were repeats.
- Downloads keep their extension (md, srt, vtt, txt, json): MIME is derived from the file name. Chrome was forcing .txt.
- Icon and API JSON (iconify and similar) no longer listed as caption candidates.
- Clear message when a platform course URL cannot be batched (elabakra course page).
- Result card moves under the page card, scrolls into view, toasts, and shows a 3-cue preview.
- New calm green/ink palette, no gradients, no purple. New icons and bubble.

## v1.8.22
- Video controls card in the panel: playback speed (0.75x to 3x), audio boost (off by default; refused on DRM and on cross-origin audio that would go silent; starts after the first click in the video), and quality (selectable on YouTube only via the player's own API; display only elsewhere). Saved per site or for all sites; site beats global. Supported sites only, not universal.
- Page-structure probe: one button saves a sanitized, local-only structure of the lesson list and any open modal (no scripts, hidden fields, data attributes, query strings, storage or network).
- Selected format is unambiguous; custom select and checkbox; flat bubble without glow; shorter empty state and diagnostic text; popup shows the host once.
- Tests: tests/live/player_controls.mjs, tests/live/probe_structure.mjs.
- Quality adapters (content/player_main.js): hls.js, dash.js v4, Shaka, Video.js (quality-levels), JW Player, Plyr (multi-source), YouTube. Detection uses public APIs and window-held instances only; players that keep their instance in a closed module are display-only. Pref is a height (or auto). Tests: tests/live/player_adapters.mjs.

## v1.8.23
- Speed: fine slider plus numeric input (0.25x to 4x, step 0.01) with the presets kept as shortcuts. Boost: fine slider plus input (100% to 300%, step 1%), still off by default with the limiter and DRM/CORS refusal.
- Quality lists every level the player exposes, including several bitrates at the same height (shown as "480p · 1.50M"). Saved as a height, or height@bitrate when several share a height.
- Panel layout: detected items first, then video controls; YouTube list, page diagnostic and audio transcription moved into one collapsible "extra tools" section (opens by itself while a YouTube list batch runs).

## v1.8.24
- One row per video: the list groups detected candidates by the video they point to (YouTube id, Vimeo id, Bunny GUID, or URL stem without language/format suffix). A page that produced dozens of caption URLs for one video now shows one title and one "extract" button. Other sources of the same video sit under a collapsed "other sources" line; after 5 videos the rest fold under "more videos"; media files with no captions fold separately. Title comes from the YouTube player metadata when the embed exposes it, else the page title (single video), else platform + id. Format is chosen once, in the result card.
- Speed is restored when a site resets it on play, seek, pause or fullscreen toggle (seen in igrigorik/videospeed #238 and #370); a change made from the site's own controls outside those events is respected (#1521 shows the opposite bug when a tool ignores native changes).
- Tests: tests/live/many_candidates.mjs (60 candidates for one video; 40 lessons); the unit suite now exits non-zero on failure and its content_scripts count was fixed (it was failing in 1.8.22 and 1.8.23 and I had checked it with the wrong grep). tests/live/player_adapters.mjs YouTube mock now starts at a different level than the one requested.

## v1.8.25
- Options page: "التحكم في الفيديو" card with global default speed (0.25 to 4) and boost (100 to 300%, empty = off), plus a list of per-site saved video settings with a delete button. Tested in real Chrome (tests/live/options_video_defaults.mjs).
- Panel: the "extra tools" fold has a clear title, a short subtitle and a chevron.
- (1.8.26 update: dash.js v5 is now supported, see below.) Not done on purpose: no Vimeo or Bunny quality adapter. Both players keep their internals private (no public page-level API), so any control would be a guess. Speed still works on them.

## v1.8.26
- dash.js v5 quality adapter (getRepresentationsByType / setRepresentationForTypeById) next to the v4 one. Tested against the real dashjs 5.3.0 build (list, select, auto restore, re-apply after reload) and the real v4 build.
- The quality polling loop can no longer be broken by a player that throws.
- Full regression sweep of every live mock (19 scripts plus player controls, adapters, options defaults, probe, many-candidates): all pass. One test (mock_aicopy) had to open the collapsed "extra tools" fold first; that was a test change, not a code change.
- Known flake: the very first Chrome launch after the sandbox restarts can miss the first video detection; a rerun passes.

## v1.8.30

- **YouTube transcript route actually works again on live YouTube.** `timedtext` returns an empty file to a plain request now, so the transcript panel is the only route that still works, and the panel scraper was giving up too early: it waited for the player but not for the page UI, looked for "Show transcript" exactly once, and returned "no captions" when the button had not been drawn yet. It now expands the description and keeps looking for up to 14 s, and re-clicks once if the panel opens empty.
- Verified end to end in real Chrome against a live video with captions: 24 cues read from the panel, SRT built through the normal export path (2,896 bytes, correct timestamps). Before the fix the same video returned zero cues.
- Still unverified: lessons whose video is unlisted behind a YouTube login (a real course lesson returned `LOGIN_REQUIRED` from the watch page in this sandbox, and the lesson's embed announced no caption tracks at all).

## v1.8.29

- **No more phantom captions on real course pages.** A real logged-in run on faresaamer.com (Angular course player) showed the bubble claiming "4 captions available" while the panel listed four JSON files: `config.json`, `maintenance-status.json` and `i18n/ar.json`. Three separate causes, all fixed at the source:
  - Relative URLs (`/i18n/ar.json`) broke URL parsing, so the noise filter silently passed them; the store now resolves every entry against the tab URL before classifying, and stores absolute URLs (a relative candidate could never be fetched anyway).
  - JSON is now a candidate only when it can actually carry captions (`jsonLooksLikeCaptions`: caption/subtitle/cue/transcript hint in the path, or timed cues in the body). `parseSubtitle` has no JSON reader, so every other JSON was pure noise. Config/status/settings endpoints are also on the noise list.
  - The bubble count is captions only (subtitle entries and `<track>` sources), not every captured request. On that page it now reads 0 and stays hidden.
- Same run: panel showed platform "—" for faresaamer (no profile yet) — unchanged, tracked for the next version.
- Unit suite 60/60 (three new assertions cover the relative-URL and JSON-gate cases plus the real-site payload).

## v1.8.28
- Full visual redesign of the panel, popup and options page. One paper surface with hairline section rules instead of a stack of bordered cards; 8px radii; no drop shadows except floating menus and dialogs; IBM Plex Sans Arabic with tabular numerals for every value (speed, counts, timestamps, version).
- Every control is custom-drawn: dropdown lists, confirm dialog, switches, sliders, number fields, segmented groups, checkboxes, format pills. No native browser menus, selects or dialogs anywhere.
- Panel: flat status strip (platform, detected items, DRM warning), candidate rows with an outline action (filled only when there is a single candidate), transcript viewer with click-to-seek and per-row copy, 8-format grid (SRT, VTT, TXT, TXT+time, JSON, CSV, ASS, Markdown), bilingual dual-track merge, AI prompt and chunk pickers, one filled primary action at the end.
- Popup: detected-page header with host, three-step onboarding with numbered markers, supported-platform grid instead of a wall of pills, single primary action, version line in mono.
- Options: version tag, hairline setting rows, denser per-site grid with the custom selects.
- Dark theme retuned (deeper accent, mint fills for selected states).
- Keyboard shortcuts: Alt+Shift+E opens/closes the panel, Alt+Shift+X starts a quick extraction, Alt+Shift+S opens the popup.
- The popup accepts `?tab=<id>` so a specific tab can be inspected while diagnosing.
- Screenshots for this version were taken on mock pages (panel light/dark, popup empty and detected, options light). Real-site behaviour is unchanged and still unverified where it was unverified in 1.8.27.

## v1.8.27
- Invisible bidi control and zero-width characters are stripped from cue text (they polluted search and copy-for-AI). New edge-case unit test (empty, BOM, CRLF, HTML error page, hidden marks).
- Library sweep (no code change needed): diacritic-insensitive Arabic search, hamza/ya/ta-marbuta folding, ZIP file names with illegal characters, empty titles and 400-character titles all behave. tests/live/library_edge_probe.mjs is a manual probe, not an assertion test.
