# Lumindeck: Plan

Living document. Updated at the end of every phase and whenever a decision changes. The spec is
[BRIEF.md](BRIEF.md); standing rules are in [CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md).

Last updated: 2026-12-22 (phase 2: real-gear turntable and channel strip ready for review).

Windows is the sole target for development, testing, and releases, per the owner's 2026-12-20
decision. This supersedes the macOS target in the original brief.

---

## 1. Environment (checked 2026-12-20)

| Tool             | Found                                                    | Status                       |
| ---------------- | -------------------------------------------------------- | ---------------------------- |
| Rust             | rustup with stable 1.100.1 in `%USERPROFILE%\.cargo\bin` | **Action needed, see below** |
| Old Rust MSI     | 1.94.1 in `C:\Program Files\Rust stable MSVC 1.94`       | Shadows rustup on PATH       |
| rustfmt / clippy | Verified through rustup with Rust 1.100.1                | OK                           |
| Node / npm       | 24.22.1 LTS / 11.19.1                                    | OK                           |
| Git              | 2.53.0.windows.2, user.name and user.email set           | OK                           |
| GitHub CLI       | 2.90.0, logged in as `southjerseysourdough-sys`          | OK (confirm account, see 9)  |
| MSVC Build Tools | VS Build Tools 2022 17.14, MSVC 14.44                    | OK                           |
| Windows SDK      | 10.0.26100.0                                             | OK                           |
| WebView2         | 159.0.4402.72                                            | OK                           |
| cargo-about      | 0.9.3 (`cargo install cargo-about --features cli`)       | OK                           |
| cargo-deny       | 0.22.3                                                   | OK                           |
| lefthook         | 2.3.3 as an npm devDependency, hook installed            | OK                           |

**Rust PATH problem.** The machine PATH lists the old MSI Rust (1.94.1) before the user PATH entry
for `%USERPROFILE%\.cargo\bin`, so `rustc --version` still prints 1.94.1 even though rustup has
1.100.1. Fix (needs admin): uninstall "Rust 1.94 (MSVC 64-bit)" from Settings > Apps, or run
`winget uninstall Rustlang.Rust.MSVC` in an elevated terminal, then open a new terminal and confirm
`rustc --version` prints 1.100.1. My own attempt failed with MSI error 1603 (no elevation).
A `rust-toolchain.toml` pinning `stable` with `rustfmt` and `clippy` is added in phase 1 so local
and CI toolchains match; it only takes effect through rustup.

---

## 2. Architecture

### 2.1 Process and thread model

```
 React webview (UI only)                      Rust process (Tauri 2)
 ─────────────────────────                    ─────────────────────────────────────────────
 Zustand stores  ──invoke(cmd)──────────────► Tauri command handlers (control thread)
                                                 │  validate, then push EngineCommand
                                                 ▼
                                              rtrb SPSC queue (fixed capacity, preallocated)
                                                 │
                                                 ▼
                                              Audio callback thread (cpal)
                                                 decks → mixer → FX → master/cue buses
                                                 │  push EngineEvent / state snapshot
                                                 ▼
                                              rtrb SPSC queue
                                                 │
 rAF renderer  ◄──Channel<DeckState> ~60 Hz──── Publisher thread (coalesces, timestamps)
 (interpolates position from                     │
  position + rate + timestamp)                Low priority threads: analysis of the library
                                              Library thread: SQLite, folder watcher
                                              MIDI thread: midir input → same command queue
```

- **Audio thread** owns all engine state outright. It reads commands from one rtrb queue and
  publishes deck state through a per-deck seqlock (`DeckState`, fixed size, never blocks the
  writer) and atomic counters (`EngineCounters`). No allocation, locks, I/O, logging or `unwrap`. Enforced in debug and test
  builds with `assert_no_alloc` wrapped around the callback (Cargo feature `alloc-guard`; the
  crate compiles itself out of release builds, so the check is debug only).
- **Track memory.** A loaded track is decoded on a worker into a preallocated, chunked `f32`
  stereo buffer at the engine sample rate (rubato resamples). Chunks are published as they fill, so
  playback starts before decoding finishes. The buffer handle is an `Arc` sent to the audio thread
  through the command queue; when a track is unloaded the audio thread sends the `Arc` back on a
  garbage queue so the drop (deallocation) happens on the `lumindeck-gc` thread, never on the
  audio thread. Commands that could retire a track are only applied while the garbage queue has
  room, so the audio thread never has to drop one itself.
- **Why full decode into RAM:** scratching, reverse, backspin and loop roll need instant random
  access in both directions. Streaming decode cannot seek backward fast enough. Cost is about
  23 MB per stereo minute at 48 kHz (`f32`); see risk R4.
- **Engine to UI:** a Tauri 2 `ipc::Channel` per subscription carries compact deck state
  (position in frames, playback rate, engine timestamp, levels) at about 60 Hz. The UI keeps a
  clock offset between engine time and `performance.now()` and extrapolates position every frame.
  Events are coalesced: only the latest snapshot per deck is sent.
- **Waveform data:** analysis produces a small per-track summary (peak and band energy per
  ~5 ms bin, `u8`), sent once as a binary payload and cached in SQLite. This is display data,
  not audio samples, which keeps the "webview never touches audio" rule.
- **TrackSource abstraction:** `trait TrackSource { list, metadata, open_stream }` in the library
  crate. Phase 5 ships `LocalFileSource`. A future licensed streaming source implements the same
  trait; nothing above the library layer knows where audio comes from.

### 2.2 Repository layout (Cargo workspace plus one npm package)

```
/                     package.json, Vite, ESLint, Prettier, lefthook (frontend root)
src/                  React app (components, stores, renderers, ipc bindings)
src-tauri/            Tauri shell crate: commands, events, app setup. Thin.
crates/engine/        Real time engine: decks, mixer, routing, transport. No Tauri dependency.
crates/dsp/           Pure DSP: EQ, filters, crossfader curves, FX, limiter. No I/O. Heavily tested.
crates/analysis/      BPM, beat grid, key, waveform summary, loudness.
crates/library/       SQLite schema and migrations, TrackSource, tag reading, folder watcher.
crates/midi/          midir input, MIDI learn, mapping profiles.
tools/fixtures/       Fixture generator binary (sine tones, click tracks, chords) → fixtures/audio/
```

Keeping `engine`, `dsp` and `analysis` free of Tauri means `cargo test` exercises them headless,
and the stress test can run them without a window.

### 2.3 Type sharing

**Changed in phase 1.** `tauri-specta` only supports Tauri 2 in release candidates
(2.0.0-rc.x), which we do not ship on. Instead, a Rust test in `src-tauri/src/ipc.rs` serializes a
sample of every IPC type to `src/lib/ipc-contract.json` and fails if the committed file differs;
`src/lib/engine/ipc-contract.test.ts` checks that file against the hand-written TypeScript types
with `satisfies`, so a field added or renamed on either side fails a test. Regenerate with
`UPDATE_IPC_CONTRACT=1 cargo test -p lumindeck`. Revisit tauri-specta when it reaches a stable
release for Tauri 2.

**App name** lives in one place: `productName` in `src-tauri/tauri.conf.json`. Rust sets the window
title from `package_info().name`; the frontend reads it through the `app_info` command. Bundle
identifier: `com.lumindae.lumindeck`.

### 2.4 Audio output

- Shared mode through cpal (default). Exclusive mode through the `wasapi` crate, because cpal has
  none; both run the same render code (`crates/engine/src/output/`).
- **Measured in phase 1:** WASAPI shared mode ignores the requested buffer and uses the device
  period (960 frames at 96 kHz, about 31 ms reported output latency on the dev machine).
- **Measured in phase 2:** exclusive mode reports 2.9 ms at a 3 ms buffer and about 5 ms at a 5 ms
  buffer, on every output of the dev machine. A virtual device adds its own delay after that.
- The exclusive buffer is set in whole milliseconds (2 to 20, default 5), not frames. Some drivers
  time their buffers with a millisecond clock: at 256 frames SteelSeries Sonar asked for data faster
  than it played it. If a driver still runs off time, the health light turns red.
- Exclusive mode keeps the device's own sample rate where it can, so loaded tracks stay usable. It
  takes float, 32, 24 or 16-bit formats; 16-bit output is dithered.
- Changing the output keeps tracks, positions, pitch and the mixer. A refused change returns to the
  previous output. Settings live in `settings.json` in the app's config folder.
- A stream with no callback for a second counts as stopped, whatever error code came with it.
- Headphone cue: master on 1/2 and cue on 3/4 of a device with 4 or more outputs, or split mono on
  any device (master mono left, cue mono right). The user picks it and it starts off. It is never
  automatic, because on a surround device 3/4 are the centre speaker and the subwoofer: the dev
  machine's default output reports 8 channels. A second separate device
  for cue is phase 2 stretch work, because two clocks need drift correction (rubato).
- ASIO: optional Cargo feature `asio` through cpal's ASIO host. Not in default or CI builds.
  See 4.3 for license terms and setup.

### 2.5 Decisions made (with reasons)

| Decision                | Choice                                                                                                | Why                                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Command queue           | `rtrb`                                                                                                | Wait-free SPSC, used by cpal examples, simpler API than ringbuf for our one-producer one-consumer queues.                                                                                                          |
| SQLite access           | `rusqlite` (bundled), schema steps in `crates/library`                                                | Library queries and the analysis cache live in Rust anyway; tauri-plugin-sql would push SQL into the webview. `refinery` 0.10 stops at rusqlite 0.40, and SQLite's own `user_version` does the job in a few lines. |
| BPM, grid, key          | `stratum-dsp` for tempo, beats and key; our own grid alignment and bar detection in `crates/analysis` | Measured in phase 3: tempo and key exact, bars mostly wrong. MIT/Apache, built for DJ software, actively maintained.                                                                                               |
| Time stretch / key lock | Signalsmith Stretch C++ headers, vendored, with our own binding in `crates/stretch`                   | MIT, good quality at DJ ratios. The Rust crate needs LLVM to build and hides split computation, which spreads the work over callbacks. Rubber Band is GPL and banned.                                              |
| EQ and filters          | Own biquads in `crates/dsp` (RBJ cookbook) using `biquad` crate for coefficients                      | Tiny, testable, allocation free. fundsp kept for FX prototyping only if needed.                                                                                                                                    |
| FLAC export             | `flacenc` (Apache-2.0) on a worker thread; WAV via `hound`                                            | Both permissive. Encoding never runs on the audio thread.                                                                                                                                                          |
| Frontend tests          | Vitest + Testing Library + jsdom                                                                      | All MIT, fast, Vite native.                                                                                                                                                                                        |
| Waveform rendering      | Canvas 2D first, WebGL2 for the scrolling waveform if profiling demands it                            | Lowest complexity first. PixiJS only if WebGL2 hand code becomes unwieldy.                                                                                                                                         |
| TypeScript              | Pinned to 6.0.3                                                                                       | TypeScript 7 is latest, but typescript-eslint 8.76 supports `<6.1`. Revisit when typescript-eslint supports 7.                                                                                                     |
| Pre-commit hook         | lefthook (MIT)                                                                                        | One binary, no husky + lint-staged pair, runs rustfmt too.                                                                                                                                                         |
| npm license report      | `generate-license-file` (ISC)                                                                         | Produces a single combined file, fits THIRD_PARTY_LICENSES.md.                                                                                                                                                     |
| Anime.js                | 5.1.0, used since phase 8: `animate` and `createTimeline` work as in v4                               | Brief named v4; v5 is now current. Checked when it is first used in phase 8.                                                                                                                                       |
| Fixture generator       | Rust binary (`tools/fixtures`, uses `hound`)                                                          | No Python dependency in CI; fixtures are regenerated, never committed.                                                                                                                                             |

The first mixer slice uses a separate gain ramp for channel level, crossfader gain and master
level. This keeps channel peak meters useful for gain staging when a side is faded out. Use a
single mixer snapshot alongside the deck snapshots so the UI can initialize the controls and
display levels from the same render path. The first mixer UI reuses Radix sliders and toggle
groups. It adapts the small MixCN knob gesture instead of importing audiocn's context and audio
hooks with the full knob.

### 2.6 Relationship to J0SHstudio (decided 2026-12-20)

Josh's other project, J0SHstudio (its own repository), is a native C++ DAW on
Tracktion Engine and JUCE, AGPL-3.0, for personal use. We considered adding DJ features to it
instead of building Lumindeck. **Decision: Lumindeck stays a separate app, built fresh.**

Why:

- Tracktion is built around one timeline and one transport. DJ decks need independent,
  constantly changing speed, position and direction, plus scratching, which Tracktion does not do.
- Most of Lumindeck's work (scratch engine, sync, hot cues, loops, analysis, library, DJ FX) is new
  either way; the reusable parts (device selection, mixer, meters) are small and covered by cpal
  and our own DSP.
- J0SHstudio's UI is native JUCE; Lumindeck's design direction is web based (React, shadcn).
- J0SHstudio's docs note its engine has not passed a real time allocation/lock audit.
- Building on Tracktion/JUCE would make Lumindeck AGPL and rule out selling it.

**No code is copied from J0SHstudio** (it is AGPL and depends on GPL/AGPL code). Patterns worth
reusing as ideas only: the output stall watchdog and device-loss handling, save plus periodic
recovery checkpoints, and verifying audio output with an independent decoder in tests.

---

## 3. Dependencies

License and maintenance checked on crates.io / npm on 2026-12-20. "Updated" is the last publish.
Versions are the latest at time of check and will be pinned in Cargo.toml / package.json when added.

### 3.1 Rust

| Crate                        | Version           | License                                 | Updated | Use                                                                    | Phase |
| ---------------------------- | ----------------- | --------------------------------------- | ------- | ---------------------------------------------------------------------- | ----- |
| tauri / tauri-build          | 2.13.1 / 2.8.1    | MIT OR Apache-2.0                       | 2026-12 | App shell                                                              | 1     |
| tauri-plugin-dialog          | 2.9.0             | MIT OR Apache-2.0                       | 2026-11 | File and folder pickers                                                | 1     |
| tauri-plugin-log             | 2.10.2            | MIT OR Apache-2.0                       | 2026-11 | Non real time logging                                                  | 1     |
| tauri-plugin-updater         | 2.14.1            | MIT OR Apache-2.0                       | 2026-10 | Updater (disabled until signing key)                                   | 9     |
| specta / tauri-specta        | 1.0.5 / 1.0.2     | MIT                                     | 2026-12 | **Not used** (Tauri 2 support is RC only, see 2.3)                     | -     |
| cpal                         | 0.18.2            | Apache-2.0                              | 2026-08 | Audio output, devices                                                  | 1     |
| wasapi                       | 0.28.0            | MIT                                     | 2026-11 | Exclusive-mode output, device list                                     | 2     |
| audio_thread_priority        | 0.35.1            | MPL-2.0                                 | 2026-04 | Real-time priority for the exclusive audio thread                      | 2     |
| asio-sys (via cpal)          | 0.4.0             | Apache-2.0                              | 2026-08 | Optional ASIO feature                                                  | 2     |
| symphonia                    | 0.6.1             | MPL-2.0                                 | 2026-08 | Decode MP3, WAV, AIFF, FLAC, AAC/M4A, OGG                              | 1     |
| rubato                       | 5.1.1             | MIT OR Apache-2.0                       | 2026-12 | Resampling                                                             | 1     |
| rtrb                         | 0.4.1             | MIT OR Apache-2.0                       | 2026-10 | Lock free SPSC queues                                                  | 1     |
| assert_no_alloc              | 1.1.2             | BSD-1-Clause                            | 2021-08 | Debug/test allocation guard on audio thread (dev only)                 | 1     |
| atomic_float                 | 1.1.0             | MIT (chosen from MIT/Apache/Unlicense)  | 2024-08 | Atomic meters/params                                                   | 1     |
| thiserror / anyhow           | 2.0.21 / 1.0.105  | MIT OR Apache-2.0                       | 2026    | Errors (anyhow outside engine only)                                    | 1     |
| serde / serde_json           | 1.0.230 / 1.0.157 | MIT OR Apache-2.0                       | 2026-12 | Serialization                                                          | 1     |
| tracing / tracing-subscriber | 0.1.45 / 0.3.24   | MIT                                     | 2026-12 | Logging (never on audio thread)                                        | 1     |
| crossbeam-channel            | 0.5.17            | MIT OR Apache-2.0                       | 2026-09 | Non real time thread messaging                                         | 1     |
| hound                        | 3.5.1             | Apache-2.0                              | 2023-09 | WAV write (fixtures, recording)                                        | 1     |
| Signalsmith Stretch / Linear | 1.3.1 / vendored  | MIT (C++ headers)                       | 2025-09 | Key lock time stretch, bound by `crates/stretch`                       | 2     |
| cc                           | 1.15.0            | MIT OR Apache-2.0                       | 2026    | Builds the C++ stretcher (build only)                                  | 2     |
| biquad                       | 0.6.0             | MIT OR Apache-2.0                       | 2026-03 | Filter coefficients                                                    | 2     |
| rustfft                      | 6.4.1             | MIT OR Apache-2.0                       | 2025-09 | FFT for analysis                                                       | 3     |
| stratum-dsp                  | 2.2.0             | MIT OR Apache-2.0                       | 2026-12 | BPM, key and beats                                                     | 3     |
| ebur128                      | 0.1.11            | MIT                                     | 2026-10 | Loudness (LUFS)                                                        | 3     |
| rusqlite (bundled)           | 0.44.0            | MIT                                     | 2026-12 | Library, analysis cache                                                | 3     |
| lofty                        | 0.26.0            | MIT OR Apache-2.0                       | 2026-12 | Tags and artwork                                                       | 5     |
| notify                       | 8.2.2             | **CC0-1.0** (approved, this crate only) | 2026-12 | Folder watching. Not 9: it needs `xxhash-rust` (BSL-1.0, not approved) | 5     |
| walkdir                      | 3.1.1             | MIT (chosen from Unlicense/MIT)         | 2026-12 | Folder scan                                                            | 5     |
| thread-priority              | 3.1.1             | MIT                                     | 2026    | Keeps the analysis of the library below everything else                | 5     |
| uuid                         | 1.29.3            | MIT OR Apache-2.0                       | 2026-11 | Track/crate IDs                                                        | 5     |
| directories                  | 6.0.0             | MIT OR Apache-2.0                       | 2025-01 | App data paths                                                         | 5     |
| image                        | 0.25.10           | MIT OR Apache-2.0                       | 2026-03 | Artwork thumbnails                                                     | 5     |
| percent-encoding             | 2.3.2             | MIT OR Apache-2.0                       | 2025    | Addresses of covers. Tauri uses it as well                             | 5     |
| flacenc                      | 0.5.1             | Apache-2.0                              | 2025-12 | FLAC recording export                                                  | 6     |
| midir                        | 0.11.2            | MIT                                     | 2026-11 | MIDI controllers                                                       | 7     |
| cargo-about (tool)           | 0.9.3             | MIT OR Apache-2.0                       | 2026-10 | THIRD_PARTY_LICENSES.md                                                | 1     |
| cargo-deny (tool, CI)        | 0.22.3            | MIT OR Apache-2.0                       | 2026    | License, advisory and source checks                                    | 1     |

**Added in phase 1:** tauri, tauri-build, tauri-plugin-dialog, cpal, symphonia, rubato, rtrb,
assert_no_alloc (dev and `alloc-guard` feature only), thiserror, serde, serde_json, hound.
**Added in phase 2:** wasapi and audio_thread_priority (exclusive output), biquad (EQ crossover coefficients; brings in num-traits and libm, both MIT or
Apache-2.0).
**Deferred** because phase 1 did not need them: tauri-plugin-log, tracing, atomic_float, anyhow,
crossbeam-channel. Each is added in the phase that first uses it.

Considered and not chosen: `ringbuf` (fine, but rtrb is simpler for SPSC), `triple_buffer` (MPL,
not needed with snapshot queues), `basedrop` (low activity; our return-the-Arc pattern covers it),
`fundsp` (kept in reserve for FX), `beat-this` (MIT, ML beat tracker; revisit in phase 3 only if
stratum-dsp and our own tracker both miss targets, and only after checking the model weights
license), `bpm-key` (too young).

### 3.2 npm

| Package                                                                                                                        | Version                 | License           | Updated           | Use                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------------- | ----------------- | ----------------- | -------------------------------------------------------------------------------- |
| react / react-dom                                                                                                              | 19.3.1                  | MIT               | 2026-12           | UI                                                                               |
| vite / @vitejs/plugin-react                                                                                                    | 8.4.4 / 6.3.1           | MIT               | 2026-12           | Build                                                                            |
| typescript                                                                                                                     | 6.0.3 (pinned)          | Apache-2.0        | 2026              | Types                                                                            |
| tailwindcss / @tailwindcss/vite                                                                                                | 4.3.5                   | MIT               | 2026-12           | Styling                                                                          |
| shadcn (CLI)                                                                                                                   | 4.24.1                  | MIT               | 2026-12           | Component generator                                                              |
| radix-ui                                                                                                                       | 1.9.1                   | MIT               | 2026-12           | Primitives behind shadcn/ui                                                      |
| class-variance-authority                                                                                                       | 0.7.1                   | Apache-2.0        | 2024-11           | shadcn variants                                                                  |
| clsx / tailwind-merge                                                                                                          | 2.1.1 / 3.7.3           | MIT               | 2026              | Class helpers                                                                    |
| cmdk / sonner                                                                                                                  | 1.1.1 / 2.0.8           | MIT               | 2025-08 / 2026-08 | Command palette, toasts                                                          |
| zustand                                                                                                                        | 5.1.0                   | MIT               | 2026-11           | UI state                                                                         |
| lucide-react                                                                                                                   | 1.94.0                  | ISC               | 2026-12           | Icons                                                                            |
| animejs                                                                                                                        | 5.1.0                   | MIT               | 2026-12           | UI motion (never audio synced)                                                   |
| tauri-plugin-single-instance / tauri-plugin-updater                                                                            | 2.5.5 / 2.14.1          | MIT OR Apache-2.0 | 2026-12           | One copy at a time; updates, off without a key                                   |
| rfd                                                                                                                            | 0.18.0                  | MIT               | 2026-12           | Says why the app cannot start. Was in the tree already through the dialog plugin |
| @tauri-apps/api / @tauri-apps/cli                                                                                              | 2.13.0 / 2.13.1         | MIT OR Apache-2.0 | 2026-12           | Tauri bridge, CLI                                                                |
| pixi.js                                                                                                                        | 8.24.0                  | MIT               | 2026-12           | Only if WebGL2 hand code is not enough                                           |
| @tanstack/react-virtual                                                                                                        | 3.15.4                  | MIT               | 2026              | Track list: only the rows in view                                                |
| vitest / @testing-library/react / jsdom                                                                                        | 5.1.2 / 16.3.3 / 31.3.0 | MIT               | 2026              | Tests                                                                            |
| eslint, @eslint/js, typescript-eslint, eslint-plugin-react-hooks, eslint-plugin-react-refresh, eslint-config-prettier, globals | see package.json        | MIT               | 2026              | Lint                                                                             |
| prettier                                                                                                                       | 3.10.3                  | MIT               | 2026-12           | Format                                                                           |
| lefthook                                                                                                                       | 2.3.3                   | MIT               | 2026-12           | Pre-commit hook                                                                  |
| generate-license-file                                                                                                          | 4.2.5                   | ISC               | 2026-08           | npm side of THIRD_PARTY_LICENSES.md                                              |
| @tauri-apps/plugin-dialog                                                                                                      | 2.9.0                   | MIT OR Apache-2.0 | 2026-11           | File picker (phase 1)                                                            |

**npm overrides (phase 1):** `generate-license-file` pulls old `tar`, `glob` and `minimatch`
versions with known advisories (1 high, 4 moderate, dev only). `package.json` overrides them to
tar 8.1.10, glob 15.0.9 and minimatch 11.0.19; `npm audit` is clean and the tool still works.
The shadcn CLI tried to add `next-themes` and an unrelated npm package named `cn`; both were
removed (toasts use a fixed dark theme, `cn` lives in `src/lib/utils.ts`).

#### UI reuse candidates (reviewed 2026-12-20)

| UI surface                                       | Reuse                                                                                                                                                                                                                                                                                                                                   | License and maintenance                                                                                                                                   |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crossfader, pitch and channel faders             | Use the shadcn Radix Slider source with the existing `radix-ui` package. It handles pointer and keyboard input and supports both orientations. Keep Lumindeck's layout, center mark and gain curves. [Slider](https://ui.shadcn.com/docs/components/radix/slider)                                                                       | MIT, already in the dependency tree.                                                                                                                      |
| Curve and jog mode selectors, channel assignment | Use Radix Toggle Group and Select with existing Lumindeck buttons, icons and tooltips. [Toggle Group](https://www.radix-ui.com/primitives/docs/components/toggle-group) · [Select](https://www.radix-ui.com/primitives/docs/components/select)                                                                                          | MIT, already in the dependency tree.                                                                                                                      |
| Jog platter                                      | Evaluate adapting MixCN's pointer capture and continuous angle tracking. Feed timestamped pointer deltas to the Rust engine and render an original platter from engine state. Its UI currently calls a browser deck engine. [Jog source](https://github.com/melromyeah/MixCN/blob/main/components/dj/jog-wheel.tsx)                     | [Apache-2.0](https://github.com/melromyeah/MixCN/blob/main/LICENSE), pushed July 2026, no release. Adapt the relevant source as a small, attributed unit. |
| Trim, EQ, filter knobs and level meters          | Evaluate audiocn's controlled Knob and Level Meter. Use Rust parameter values and level snapshots. The registry items include shared hooks, so inspect their dependency graph before adopting the components. [Knob](https://www.audiocn.dev/docs/components/knob) · [Level Meter](https://www.audiocn.dev/docs/components/level-meter) | [MIT component code](https://github.com/audiocn/ui/blob/main/license.md), pushed December 2026. Third-party demo media has separate terms.                |
| Knob and meter alternative                       | Ouest Labs audio/ui offers headless controls and meters with direct values or a live value source. Evaluate its registry items if the audiocn dependency graph is a poor fit. [Primitives](https://www.audio-ui.dev/docs/primitives) · [Meter](https://www.audio-ui.dev/docs/components/base/meter)                                     | [MIT](https://github.com/ouestlabs/audio-ui/blob/main/LICENSE), pushed December 2026.                                                                     |

Use the existing Radix controls for standard inputs. MixCN is the starting point for the
platter gesture because it follows continuous rotation across the angle seam. The browser UI
sends control values and reads engine state. Rust owns scratch playback, the crossfader curve,
gain ramps and meter measurements. Review the exact source, notices and dependencies before
adding anything, and record what ships in THIRD_PARTY_LICENSES.md.

**Used in the first mixer slice:** Radix Slider and Toggle Group from the existing MIT
dependency. The rotary knob adapts the pointer drag from [MixCN's knob source at b347d3c](https://github.com/melromyeah/MixCN/blob/b347d3c426d78f6bff511767d107dd8eb6782c6a/components/dj/knob.tsx),
Apache-2.0, last pushed July 2026. The license generator records the adaptation. CSS draws the
knob and level meters using Lumindeck's tokens. No package dependencies were added.

**Owner's design resource list (reviewed 2026-12-22 for the real-gear slice).** None of the listed
libraries has a turntable, tonearm or DJ fader. Findings:

| Source                                             | License                 | Decision                                                                                         |
| -------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| audiocn Knob cap (existing candidate above)        | MIT                     | **Used.** Brushed-metal face recipe adapted into `gear.css`; our knob keeps its own interaction. |
| audiocn Level Meter                                | MIT                     | Not used: about a dozen shared modules for what is a 15 segment ladder here.                     |
| Radix Slider and Toggle Group                      | MIT                     | **Used** for the pitch fader, channel fader, speed switch and assign switch. Already installed.  |
| Cult UI metal button                               | MIT                     | Not used: it runs a shader, and the mixing screen has no WebGL.                                  |
| Kokonut UI detent dial                             | MIT                     | Not used: needs the Motion package and has notches; mixer knobs are continuous.                  |
| Uiverse, Magic UI, Motion Primitives, Vengeance UI | MIT                     | Nothing for this screen. Good candidates for splash, onboarding and settings in phase 8.         |
| React Bits (Comet Dial, Metallic Paint)            | MIT + Commons Clause    | Not used: still needs the owner's approval (section 6).                                          |
| Animate UI                                         | GitHub reports no known | Not used: read its license before phase 8.                                                       |

### 3.3 Unusual terms and rejected code

| Item                                                                         | Terms                                                                                                                      | Our use allowed?                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **React Bits**                                                               | MIT + Commons Clause (forbids selling the components themselves, or a product whose value derives substantially from them) | **Probably yes** for splash/idle effects inside a DJ app, since we are not selling the components. But Commons Clause is not on the allowed list, so it needs your OK. Until then, use none. Decide before phase 8.                                                                                                                               |
| **VengeanceUI**                                                              | MIT, verified on GitHub 2026-12-22                                                                                         | **Yes.** Candidate for phase 8. Nothing used so far.                                                                                                                                                                                                                                                                                              |
| **Steinberg ASIO SDK**                                                       | Dual: Steinberg proprietary license agreement (free, accept online) or GPLv3 (since 2025)                                  | **Yes, under the proprietary license only.** We never take it under GPLv3. The SDK is not committed or redistributed in source; the developer downloads it, accepts Steinberg's terms, and sets `CPAL_ASIO_DIR`. Shipping an ASIO build requires the Steinberg agreement and their logo/trademark guidelines. Default builds do not include ASIO. |
| **notify** (crate)                                                           | CC0-1.0 (public domain dedication)                                                                                         | More permissive than MIT, but not on the list. **Approved by the owner on 2026-12-22 for this crate only**, as an exception in deny.toml and about.toml. Version 8, because 9 needs `xxhash-rust` (BSL-1.0).                                                                                                                                      |
| Transitive licenses                                                          | `Unicode-3.0` (ICU and unicode-ident), `BSL-1.0`, `CDLA-Permissive-2.0`, `0BSD`                                            | Unicode-3.0 is approved for the phase 1 dependency tree. Each other license requires owner approval before use.                                                                                                                                                                                                                                   |
| Tracktion Engine                                                             | GPLv3 (or paid commercial)                                                                                                 | **No.** Built on JUCE. See 2.6.                                                                                                                                                                                                                                                                                                                   |
| JUCE                                                                         | AGPLv3 (or paid commercial)                                                                                                | **No.**                                                                                                                                                                                                                                                                                                                                           |
| Rubber Band, Mixxx, aubio, Essentia, libKeyFinder (incl. `libkeyfinder-sys`) | GPL family                                                                                                                 | **No.** Reading for ideas only, never copying.                                                                                                                                                                                                                                                                                                    |

**Phase 1 allowlist status:** `deny.toml` allows the original list plus `BSD-1-Clause`
(assert_no_alloc) and `Unicode-3.0` (ICU and unicode-ident, required by Tauri). The owner approved
Unicode-3.0 on 2026-12-20.

**Lumindeck itself is MIT** (owner's decision, 2026-12-23), to be signed by SignPath Foundation, see
`docs/RELEASING.md`. SignPath allows no paid second license. The rule for dependencies stays as it is.

License enforcement: `cargo-deny` with an explicit allowlist runs in CI from phase 1, and the npm
side is checked with `generate-license-file` output review. Any new license string fails CI.

---

## 4. Phase plan

Every phase: branch `phase-N-name`, small Conventional Commits, app builds and runs, tests pass,
CI green, CHANGELOG.md entry, THIRD_PARTY_LICENSES.md regenerated, merge to main, tag `v0.N.0`.

### Phase 1: Foundation (`phase-1-foundation`, v0.1.0)

1. Scaffold Tauri 2 + React 19 + Vite + TS strict + Tailwind v4 + shadcn/ui at the repo root;
   `APP_NAME` constant in one place (Rust `consts.rs`, read by the frontend via a command and used
   in `tauri.conf.json` through the build script).
2. Cargo workspace with `engine`, `dsp`, `tools/fixtures`; `rust-toolchain.toml`.
3. Engine skeleton: cpal output on default device, rtrb command/event queues, `assert_no_alloc`
   guard, underrun and callback timing counters.
4. Decode one file (WAV/MP3/FLAC first) with symphonia on a worker, resample with rubato,
   chunked buffer, return-the-Arc unload.
5. One deck: load via file dialog, play, pause, seek, basic transport and position readout using
   the interpolated position model.
6. Fixture generator: sine tones, click tracks at 90/120/128/174 BPM, chords in known keys,
   written to `fixtures/audio/` (git ignored).
7. Short DESIGN.md v0 (palette tokens, type scale, spacing) so the first UI uses real tokens.
   Refero MCP is not connected in this environment; design research is done from first principles
   and published references, original visuals only.
8. CI: GitHub Actions on windows-latest (fmt, clippy -D warnings, cargo test,
   eslint, tsc, vitest, cargo-deny, `tauri build --no-bundle` check), cached Cargo and npm.
9. Dropout proof: a headless test that runs the engine render loop for 10 minutes of audio at a
   256 frame buffer with timing assertions, plus a manual 30 minute playback run with the
   underrun counter at zero recorded in CHANGELOG.

### 4.1 Phase 1 as built (differences from the plan above)

- Type sharing uses a checked JSON contract instead of tauri-specta (2.3). App name source is
  `productName`, not a `consts.rs` constant.
- `crates/dsp` was not created in phase 1, which had no DSP beyond gain ramps and interpolation.
  It arrived with the EQ in phase 2.
- The release-only headless dropout test (`crates/engine/tests/deadline.rs`) renders 10 minutes of
  two playing decks in 256-frame blocks: average 3.3 µs per block against a 5.33 ms deadline,
  worst 40.5 µs, 0 missed (dev machine). The debug benchmark missed deadlines on the macOS runner.
  `crates/engine/tests/realtime.rs` checks the callback and commands for allocations in debug.
- The 30-minute WASAPI device soak passed on SteelSeries Sonar Gaming at 96 kHz. It recorded
  zero overruns, driver xruns, stream errors and late callbacks, with a worst gap of 13.9 ms
  against 31.4 ms queued. See [CHANGELOG.md](CHANGELOG.md) for the full verdict.
- Use the release deadline test for routine verification. Reserve a full device soak for a
  required phase gate or a change that could affect dropout behavior on the device.
- Windows Tauri smoke test with the allocation guard verified fixture load, play, pause, seek,
  eject and the engine stats panel.
- The owner approved the release. Windows CI passed at `03d511b`, then `main` fast-forwarded
  to that commit and received the annotated `v0.1.0` tag.
  [Release CI](https://github.com/southjerseysourdough-sys/lumindeck/actions/runs/50699372451)

### Phase 2: Two decks and mixer (`phase-2-mixer`, v0.2.0)

All formats (AIFF, AAC/M4A, OGG added and tested), 2 decks (engine sized for 4), pitch fader
±8/16/50, pitch bend, key lock via signalsmith-stretch, key shift, trim, 3 band EQ with kills,
filter knob, channel faders, crossfader with curve and assignment, VU and master meters, master
limiter, cue bus with 4 channel and split mono routing, device/driver/buffer settings, WASAPI
exclusive, optional ASIO feature. DSP unit tests: EQ magnitude response, filter, crossfader curves,
limiter ceiling.

**Performance UI (decided 2026-12-20).** The mixing and scratching screen, mouse gestures and
keyboard map are specified in [docs/performance-ui.md](docs/performance-ui.md). Phase 2 now also
covers the turntable layout, the engine-driven platter readout, the focus deck, the first live
keys (play, focus swap, crossfader glide, cut keys, fader mode) and ends with a **scratch spike**:
grab-and-pull scratching with pointer lock and the motor model, plus a measured input to audio
latency. Scratch tuning still happens in phase 4, after WASAPI exclusive mode lands.

**Crossfader UI proposal.** Put one horizontal fader below the mixer channel faders, with A and
B at the endpoints and a visible center mark. In the default assignment, either endpoint solos
its deck. Start with an equal-power Blend curve for mixing and a sharp Cut curve for scratching.
Keep the curve and channel assignment beside the fader. Use drag and keyboard adjustment, with
a visible focus ring and an accessible value that describes the active blend. Leave center
free of snapping so a fast move across the fader stays continuous. The engine applies the
curve and gain ramps.

**First slice built.** Two deck panels feed a mixer with independent trim and channel level,
left/right/Thru assignment, both crossfader curves, master level and peak meters. The
limiter, EQ, filter, pitch and tempo, format verification, headphone cue and WASAPI exclusive
routing were left for later slices.

**Performance slice built (2026-12-20).** Turntable layout with engine-driven platters, focus
deck, live keys (play, focus swap, cuts, fader mode, glide, centre, release) and the
store-driven crossfader. The engine now has turntable physics (`crates/engine/src/platter.rs`):
signed-speed playback, hand follower, motor catch-up, coasting, speed gain and pitch ratio. The
platter accepts grab-and-pull scratching through `scratch_grab`, `scratch_move` and
`scratch_release`. Still open for the spike: a listening pass on the follower bandwidth and mouse
sensitivity.

**Mouse-to-audio latency (2026-12-22).** From the browser's timestamp of a click on the record to the
moment the speakers get the change, about 60 grabs per mode on SteelSeries Sonar at 96 kHz:

| Output          | Median  | 95th percentile |
| --------------- | ------- | --------------- |
| Exclusive, 3 ms | 7.8 ms  | 9.1 ms          |
| Exclusive, 5 ms | 10.6 ms | 13.3 ms         |
| Shared          | 41.7 ms | 46.1 ms         |

- Method: a grabbed record stops a fixed distance after the engine hears of it, so the position it
  stops at dates the grab on the engine's own clock. Not included: the mouse and Windows before the
  browser, what the device adds after its buffer, and the 5 ms the hand follower takes to settle.
- The first run gave 12 ms with a tail of 25 ms at 3 ms exclusive. The page was to blame: the mixer
  rendered on every engine update, and the deck's focus change rendered before the grab was sent.

**Real-gear look (2026-12-22), approved by the owner and applied everywhere.** Both decks are
photo-real turntables and the whole mixer is one hardware faceplate. The earlier flat look is gone.

- Drawing: `src/lib/gear/paint.ts` paints each part once into a bitmap; the frame loop only
  places and turns bitmaps, and skips frames where nothing moved. Canvas 2D, no WebGL.
- Every moving part reads the engine: record from audio position, rim from motor speed (it keeps
  turning under a held record), tonearm from progress through the track.
- New working controls: start/stop, 33/45, and a pitch fader with ±8, ±16 and ±50 percent ranges.
  Down is faster, as on hardware. The deck snapshot now carries `pitch`, and the engine accepts
  ratios up to 2.1 so 45 rpm at +50 percent fits.
- Cue is left off the strip until the engine has it.
- Measured in the app on the dev machine: 100 fps with the turntable playing, 100 fps with it
  hidden, no overruns.

**Tone slice built (2026-12-22).** `crates/dsp` holds the signal processing, free of I/O and tested
on its own at 44.1, 48 and 96 kHz.

- EQ: a three band isolator with fourth-order Linkwitz-Riley crossovers at 250 Hz and 2.5 kHz. Flat
  within 0.01 dB at neutral. Knobs run from -26 to +6 dB with 0 dB upright, and the bottom stop is
  fully off. Each band has a kill key.
- Filter: one knob, low pass to the left and high pass to the right, 24 dB per octave. The centre is
  bit-exact bypass. State variable filters, so fast sweeps stay stable.
- Limiter: look-ahead (1.5 ms) on the master with a -0.5 dBFS ceiling, replacing the phase 1 clamp.
  A lamp on the mixer shows when it works. Published positions include its delay.
- EQ and filter come before the deck's own fade, so nothing rings on when a deck stops.
- Keys: `H` `J` `K` kill low, mid, high; `N` `M` sweep the filter while held and stop at the centre on
  the way back. Shift picks the other deck.
- Release benchmark with two decks: 18.8 µs average per 5.33 ms block, 0 missed.

**Output slice built (2026-12-22).** Exclusive mode, device and buffer settings; see 2.4.

**Nudge slice built (2026-12-22).** `EngineCommand::Bend` multiplies the motor speed and leaves the
fader's pitch alone, so a released bend is exact. Pitch and channel faders moved to shared stores
because keys and mouse both drive them. Checked in the real app with keys, mouse drag and wheel.

**Key slice built (2026-12-22).** Key lock and key shift (an octave either way) per deck.

- The track is read at the speed that gives the wanted key, then stretched back to the deck's tempo.
  Reading ahead by the stretcher's latency keeps beats on the playhead. Tested: key within 2 cents,
  beats within 1.5 ms of the plain path, output identical to the source at normal speed.
- A stopped deck warms the stretcher up silently, so Play starts in key. After a jump or a scratch
  the plain turntable sound covers about 20 ms. Scratching always sounds like vinyl.
- Two decks with key lock: 4.5 percent of a 5.33 ms block on average, 0 missed in 10 minutes. One
  minute on a real device at 3 ms exclusive: 0 dropouts, 3.6 percent average load, 20 percent peak.
- The deadline test now runs at audio thread priority. Without it Windows moves the test to the
  slow cores and interrupts it for milliseconds.
- The C and C++ runtimes are linked statically (`.cargo/config.toml`), so the app needs no Visual
  C++ redistributable.

**Headphone slice built (2026-12-22).** Cue buttons, headphone output, mix and level.

- A cued channel is taken after EQ and filter, before its fader. The headphones hear the master
  before its knob, so turning the room down leaves them alone. They have their own limiter with the
  same delay as the master's, so both stay in time.
- Changing to a device without outputs 3 and 4 turns that routing off instead of losing it silently.
- Tested by sample values in the engine and by clicks in the real app. Not yet heard on a real
  four-output interface or through a splitter cable.

**Formats verified (2026-12-22).** `tests/formats.rs` decodes one generated signal from every format
and compares length, timing, channels and level.

- Exact: WAV 16/24/float, AIFF 16/24, AIFC, FLAC 16/24, ALAC. Correct within codec loss: MP3 CBR and
  VBR, AAC in M4A and MP4, Ogg Vorbis. Cover art does not disturb MP3 or M4A.
- Fixed: AAC in MP4 started 23 ms late and ran 43 ms long, because symphonia does not apply the
  edit list. `mp4.rs` reads the edit list or the `iTunSMPB` tag and the decoder trims to it.
- Files that state no padding keep it: raw `.aac`, MP3 without a Xing/LAME header, and AAC from the
  Windows encoder (20 ms of silence at the end).
- Not supported, with a plain message: Opus, surround AAC and HE-AAC. HE-AAC was not tested; there
  was no encoder for it.
- ffmpeg (GPL build) only makes the test files. It is not a dependency and does not ship. Without it
  the test is skipped locally and fails in CI, where a step installs it.

**Device gate passed (2026-12-22).** Two 30-minute soaks at the same time, key lock on both decks:

| Output                             | Dropouts | Average load | Peak load | Worst gap, of queued |
| ---------------------------------- | -------- | ------------ | --------- | -------------------- |
| SteelSeries Sonar, shared, 96 kHz  | 0        | 5.9 %        | 28 %      | 12.9 of 40.8 ms      |
| LG monitor, exclusive 3 ms, 48 kHz | 0        | 3.7 %        | 37 %      | 4.3 of 5.9 ms        |

The first CI run with ffmpeg 9.1.0 found one frame too many in AAC: files whose edit list counts
single samples got a tick of slack meant for millisecond clocks. Fixed in `mp4.rs`.

**Released as v0.2.0 on 2026-12-22.** CI passed in full on `4f7377b` (run 51136664316), including the
deadline test and the Tauri build. Listening and feel checks by the owner are still open.

### Phase 3: Waveforms and analysis (`phase-3-analysis`, v0.3.0)

Analysis crate: waveform summary with 3 band energy, BPM, beat grid, key (Camelot plus standard,
toggle), loudness. Accuracy gate against fixtures: BPM within ±0.1 on click tracks, correct key on
synthesized chord fixtures. SQLite analysis cache. Overview waveform and zoomable scrolling
waveform with grid markers, rendered from interpolated position.

**Waveform slice built (2026-12-22).** `crates/analysis` turns audio into one bin per 5 ms with the
peak of the lows, mids and highs. It splits with the EQ's own crossovers (`BandSplit` in
`crates/dsp`), so a kill removes what its colour shows. `src-tauri/src/analysis.rs` runs it on a
thread per track, following the decoder, and the page fetches the bins as raw bytes until the track
is complete. No new dependency.

- Canvas 2D is enough. The scrolling view draws the track once in 512 px tiles and then only moves
  them. In the development build it held 100 fps, worst frame 10.3 ms, at 2560 px wide with both
  pitch faders sweeping, which redraws every tile. WebGL2 stays out.
- A five minute track decodes in 0.27 s and its waveform is complete after 0.45 s (release build,
  96 kHz output).
- The width of the view is time as heard: the pitch fader stretches it.

**Tempo slice built (2026-12-22).** `stratum-dsp` was measured on synthetic tracks with known answers
before it went in. Tempo was within 0.01 BPM on all 15 and the key right on all 6, so it does those.
Its first beat of the bar was wrong on 14 of 15 and its beats were up to 13 ms off, so
`crates/analysis` does those itself:

- `grid.rs` lays one straight line through all beats, moves it to where the sound suddenly gets
  louder (heard separately in lows, mids and highs), and shifts it half a beat if the kick says so.
  Tracks whose tempo wanders keep the beats as tracked. No grid is shown when the beats do not stand
  out from chance.
- `bars.rs` picks beat one from changes of chord and bass, the kick, and loudness.
- Gate, `tests/accuracy.rs`: BPM within 0.02 (the plan asks for 0.1), every beat within 4 ms (measured:
  0.8 ms at worst), bars on beat one, all six keys. It covers clicks, house, drum and bass, swung hip
  hop, drums buried in a dense mix and a five minute track. A wandering drummer is tracked within
  12 ms; noise, pads and speech get no grid.
- A five minute track takes 2.6 s in the background (release build). BPM and key are on each deck: BPM
  follows the pitch fader, key follows the key shift, and a click switches Camelot and note names.

Limits: bars are taken to have four beats, files over 20 minutes get no tempo or key, and all of this
has only been measured on synthetic music (risk R6).

**Loudness slice built (2026-12-22).** `ebur128` measures the integrated loudness of each track while it
decodes; reference tones read within 0.1 LUFS at 44.1, 48 and 96 kHz. Each deck shows the trim that
brings its track to -11 LUFS (`src/lib/performance/loudness.ts`) and a click sets it. It is an offer, not
an automatic gain: the DJ's trim is never moved behind their back. In the app, two copies of a tune
7.9 dB apart metered 0.1 dB apart after matching. A five minute track now has its waveform after 0.8 s
and everything else after 2.8 s (release build, 96 kHz output).

**Analysis cache built (2026-12-22).** `crates/library` keeps one SQLite file, `library.db`, in the app's
local data folder. A row per file holds the waveform and everything found, and counts only while the
file's size and date and the analysis version (`VERSION` in `crates/analysis`) are the same: raise
`VERSION` when results change. The deck shows a bar that fills while the track is read and pulses while
beat and key are worked out.

- In the app a five minute track that was analysed before is complete after about 37 ms instead of
  2.9 s, also after the app was killed. The audio itself is still decoded on every load.
- A damaged file, or one from a newer version, is left alone: the app says that nothing will be saved
  and works on.
- A moved or renamed file is analysed again. The library in phase 5 can match those by content.

**Complete as v0.3.0 (2026-12-22).** Open for the owner: compare BPM, grid and key with real tracks.

**Missing BPM fixed in v1.0.1 (2026-12-23).** 20 of the owner's first 101 files had no BPM.
12 of them have one now, the other 8 are clips of 6 to 37 seconds and one song without a steady tempo.
`VERSION` is 2, so libraries are analysed again.

- The check that the beats are real measured them against the spread of the whole beat, so hats and claps between
  the beats raised the bar. It now uses medians. Speech is told apart better too; under 32 beats the bar is higher.
- When the tracked beats fit the sound far better than the straight line does, the tracked ones are kept.
- `stratum-dsp` can count two beats where there are three. The grid is recounted when that makes the beats at least
  a tenth stronger: 1.24 times in the one song that needed it, 0.70 at most in other full songs.
- The kick decides between beat and half beat for wandering tempos as well.
- Known: the BPM of a wandering song is its average, which a passage without drums can pull off by half a percent.

### Phase 4: Performance (`phase-4-performance`, v0.4.0)

Jog wheel with vinyl and CDJ modes. Scratch engine: the platter drives a target velocity; the
engine smooths it with a critically damped follower and reads the buffer with variable rate
cubic (then windowed sinc if needed) interpolation, so slow drags, backspins and stops sound like
vinyl without zipper noise. Motor model for brake, spinback and release-to-play. Pointer events
at full rate are coalesced into the command queue. Hot cues (8, colored, saved), loops (1/8 to 32,
in/out, halve/double, roll, saved), beat jump, sync with leader deck (tempo and phase). Most time in
this phase goes to the scratch feel, with listening tests recorded in CHANGELOG.

**Scratch UI proposal** (superseded in detail by [docs/performance-ui.md](docs/performance-ui.md),
which chose grab-and-pull with pointer lock over circling the platter). Give each deck a platter with a clear Vinyl/CDJ mode control and a
position marker driven by the engine. In Vinyl mode, pressing the platter face holds the audio.
Clockwise and counterclockwise drags scrub it forward and backward from its current position.
The outer rim nudges playback, as does the face in CDJ mode. Choose the gesture at press time
and capture the pointer so moving across the rim keeps the same gesture. Preserve the deck's
prior play or pause state when the gesture ends. Release the gesture on cancellation or focus
loss.

Prototype momentary keyboard cuts so one hand can scratch with the mouse while the other
cuts the crossfader. A held key moves the fader to an endpoint. Release restores its previous
position. Verify forward and reverse strokes, release-to-play, rim nudges and quick cuts against
synthesized fixtures before tuning the feel on an audio device. Full shortcut remapping and
MIDI learn remain in phase 7.

**Cue slice built (2026-12-22).** The engine has the CDJ cue logic (`Deck::cue`, `hot_cue`, `cue_end` in
`renderer.rs`): a deck that only plays because a cue is held is `previewing`, and play latches it. Cues
fade in over 1 ms instead of 5 so the beat they sit on keeps its attack. Hot cues live in their own
table and do not depend on the file's date, so editing tags does not lose them.

- Hot cues belong to a path: moving or renaming a file leaves them behind until the library in phase 5
  matches files by content.
- A hot cue lands where it was pressed. Snapping to the beat comes with loops and sync.

**Loop slice built (2026-12-22).** `looping.rs` reads a looped track as if the loop repeated forever:
the last 5 ms before the end fade into what comes just before the start, so nothing clicks at the seam.
Key lock reads ahead through the same function and never falls out of key at the seam. Every other
change of course (resizing, leaving, rolls, beat jumps) cross-fades from the old reading to the new one.

- Loops snap to the beat grid. Without one, only in and out work, unsnapped.
- A snapshot says whether the playhead has come round (`lapped`), because the page draws what is heard,
  which is a little behind the engine.
- Not saved with the track yet: saved loops from the brief are still to do.
- A roll replaces the last loop, so R afterwards goes to the roll.

**Sync built (2026-12-22).** The engine does it (`sync.rs`), so it does not depend on the page keeping up.
Beat grids reach the audio thread the way decoded audio does: set once in the `TrackBuffer`, read without
a lock. A follower takes its speed from the leader and both grids; phase errors under 10 ms are steered
out with less than 1 % of speed, larger ones are fixed with a cross-faded jump.

- Leading is automatic: a playing deck keeps the lead until it stops. There is no button to force it.
- Double and half tempo count as the same tempo.
- Beats are matched, bars are not: a deck can start on beat 3 of the leader's bar.
- With key lock on, the first 30 ms after an aligning jump play without it, as after any jump.

**Snap and saved loops built (2026-12-22).** The page snaps what it places (hot cues, loops); the engine
snaps what depends on the exact playhead (the cue button, and jumps that keep the beat, `Deck::in_time`).
A saved loop is a hot cue with an end (`end_seconds`, schema step 3).

- A snapped jump from a playing deck lands up to half a beat beside the cue, so the beat goes on. A
  stopped deck always starts exactly on the cue.
- Snap is one switch for both decks.
- A saved loop stays on after its pad is let go on a stopped deck, so play starts looping.

**Reverse, brake and spinback built (2026-12-22).** All three are the platter model in `platter.rs` with
another drive: a motor that turns the other way, or a record that slides without one (`Slide` in
`renderer.rs`). `BRAKE_S`, `SPIN_SPEED`, `SPIN_S` and `THROW_S` are first guesses to tune by ear.

- A braked or thrown deck counts as stopped at once, so the lead passes to the other deck and the page
  shows play as off while the record still slides.
- Key lock pauses while a deck runs backwards or slides, as it does while scratching.
- A loop works in both directions with the same seam. A spinback runs back past its start; the loop stays
  on, so playing on from there goes into it again.
- Reverse is a switch. A held reverse that carries on where the track would be is not built.

**CDJ mode and platter settings built (2026-12-22).** `useLockedDrag` is the press-and-pull with pointer
lock that `useScratchGesture`, `useNudgeGesture` and the test record share. A nudge is the hand's speed
times `NUDGE_SHARE` (0.03), smoothed over 50 ms and limited to the engine's 10 percent, sent as a bend.
So 100 counts shift a deck by about 6 ms, however fast they are pulled below the limit. On a stopped
deck the hand moves the track by a tenth of what it would scratch. `src/stores/platter.ts` keeps the
mode per deck, the stroke and the motor times. The engine command `Motor{start,brake}` sets all decks;
`Drive::Start` ramps up in a straight line, and only `play` uses it, because cues must start at once.
`AppState` keeps the times so a new audio output starts with them. MixCN's jog source was not needed:
it tracks an angle, and grab-and-pull has none.

**Complete as v0.4.0 (2026-12-22).** Open for the owner: the listening and feel pass (scratching, nudging,
brake, spinback, loops, sync) with real tracks. The tunables are listed in HANDOFF.md.

### Phase 5: Library (`phase-5-library`, v0.5.0)

TrackSource + LocalFileSource, folder import and watch, lofty tags and artwork, background
analysis queue with rayon and a progress indicator, search/sort/filter (BPM, key, artist, genre,
date added, rating), harmonic hints, crates/playlists, drag to deck, history, prepare queue.

**First slice built (2026-12-22): folders, list, search, sort, load.** Schema step 4 adds `folders` and
`tracks`. `TrackSource` (`source.rs`) lists tracks with their stamps and reads their tags; `LocalFolder` is
the only one so far. `Library::scan` reads what is new or changed and marks what is gone as `missing`, so
a file that comes back is the same track; an unplugged drive hides nothing.

- The page holds the whole list and searches and sorts it itself (`lib/library/view.ts`). 5,009 files on
  this PC: first scan 0.7 s, later ones 0.2 s, reading the list 25 ms, longest frame while typing 15 ms.
  Those were small files on an SSD; large ones on a slow disk are not measured.
- The index `analysis_facts` gives tempo and key to the list. Without it SQLite reads past every waveform.
- The library takes the place of the mixer and turntables. They are hidden, not removed, so controls keep
  their state. The live keys go on working.
- Only rows in view exist, through TanStack Virtual (MIT), the ready-made list the reuse rule asks for.
- Dragging uses pointer events: on Windows the webview's own drag and drop is taken by files from Explorer.
- `mp4` files are left out of folders (nearly always films) but can still be loaded by hand.

**Folder watching built (2026-12-22).** `FolderWatch` (`watch.rs`) runs `notify` on a thread of its own and
says only that something changed; the page then asks for the usual scan. It waits for a second of quiet, so
a file is not read while it is being copied, and never longer than 15 s. Every 5 s it looks whether a
folder has come or gone, because nothing reports a drive being plugged in. Measured on this PC: one new
file shows after 1.2 s, 1,500 after 1.5 s, with a deck playing and no dropout. Network drives are not tested.

**Background analysis built (2026-12-22).** `Queue` (`src-tauri/src/queue.rs`) works through the tracks that
have no analysis yet, the newest first, and starts again after every scan.

- One thread per four cores, four at most, at the lowest priority. The plan said rayon, but these are a few
  long jobs that must stay below everything else, which its shared pool does not do. It is not used.
- `hear_track` streams a file through the analysis at its own sample rate, so a two hour mix does not have
  to fit in memory. It gives the same samples as a deck at that rate.
- A file that cannot be read gets a warning sign in the list and is left alone until it changes or the app
  restarts. Pausing is remembered for the next start.
- 44 tracks, 40 of them five minutes long and one a two hour mix, took 40 s including a five second pause,
  on this PC with both decks playing: no dropout, worst frame 14 ms, up to 1.4 GB of memory seen, given back
  afterwards. That is near an hour for 5,000 tracks. The library file grows by about 0.3 MB for each five
  minutes. Real music, exclusive output and slow computers are not measured.

**Mixing hints and filters built (2026-12-22).** `lib/library/harmony.ts` says what goes together,
`lib/library/filter.ts` what stays in the list, `stores/mix-reference.ts` which deck it is about.

- The deck that has been playing the longest counts, as it does for sync, so starting the next track does not
  turn the hints round. With none playing it is the deck the keys act on.
- Tempo and key are the ones the deck shows. Without key lock a pitch change moves the key too, which neither
  the deck nor the hints take into account.
- A track without a tempo or key does not pass a filter for it. Filters are not kept for the next start, so
  nobody finds half the music missing; only whether the row is open is.
- Genre and artist are the system's own lists: quick with thousands of names, and no new dependency.
- 5,000 tracks and 1,500 artists with both decks playing and the pitch moving all the time: no dropout,
  median frame 10 ms, worst 20 ms (development build on this PC).

**Rating, crates, prepare and history built (2026-12-22).** Schema steps 5 to 7. All go by path, like hot
cues, so they are there again when a folder comes back.

- The page is the only one that changes a crate and saves it whole (`fill_crate`), so its order is always
  the one on the screen. A track that is not in the library now keeps its place; the list says how many.
- Prepare is crate number 0, so it needed nothing of its own but its name.
- A track counts as played after 30 s with its fader up and the crossfader not against it, or half of a
  shorter one. Listening in the headphones does not count. The rule is `lib/library/played.ts`.
- Clicking a column in a crate sorts it; the third click goes back to the crate's own order.
- The menu is Radix's context menu from the `radix-ui` package that is already here.
- Only one track can be selected at a time, so crates are filled one by one.

**Moved files built (2026-12-22).** A new file with the size and the exact time of a known one that is gone
is that file (`crates/library/src/moved.rs`). If several agree, the name decides; if that does not either,
they count as new. A file on a drive that is not plugged in was copied, not moved.

**Covers built (2026-12-22).** The page asks for `http://cover.localhost/<path>` like for any picture; one
thread below everything else reads the picture from the file, makes it 112 pixels large and keeps it in the
library (schema step 8, about 5 KB each). The last one asked for goes first, as the list has moved on from
the others. Pictures next to the file (`cover.jpg`) are not looked at. JPEG and PNG only.

Checked in the app with 5,000 tracks and 204 new covers of 1,400 pixels: 10 ms per frame while scrolling, no
late audio.

**Complete as v0.5.0 (2026-12-22).** Open for the owner: the library with real tracks (tags, covers, BPM and
key at scale). Known limits: with key lock off, pitch moves the key but the hints and the deck still show the
key of the file; crates are filled one track at a time.

### Phase 6: Effects and recording (`phase-6-fx`, v0.6.0)

Echo, reverb, flanger, phaser, filter, bitcrusher, gater: beat synced, wet/dry, FX units
assignable per deck, all preallocated. Master recording to WAV (worker thread fed by an SPSC
queue from the audio thread) and FLAC, level shown while recording. Stress test dev mode: both
decks with FX, CPU load, underruns, dropped frames.

**Recording to WAV built (2026-12-22).** `crates/engine/src/recording.rs`.

- The audio thread copies the master into a queue of 5 s (`EngineCommand::Record`), a normal thread writes the
  file. What finds no room is counted and shown, never waited for.
- It is what the room hears: after the master knob and limiter, without the headphones, also in split mode.
- The file is called `.wav.part` until it is complete, so the library leaves it alone. Its header is brought
  up to date every 5 s; at the next start a file that was cut off gets its name (`rescue`).
- After 4 GB (2 hours at 96 kHz) it goes on in "part 2". A change of the output ends the recording, because
  the new one can have another sample rate.
- Checked in the app with a pure tone: no break in any file, also after the app was killed; 0 overruns.

**FLAC built (2026-12-22).** `crates/engine/src/flac.rs` packs blocks of 4,096 frames as they come in with
`flacenc` (without its default features), so nothing is kept in memory and there is no limit to the length.
The start of the file is written again at the end, with the length and checksum. ffmpeg decodes a recording from
the app to the same checksum. The last block is filled up with silence to 64 frames (0.7 ms at 96 kHz) if it is
shorter, because the encoder takes no less.

**Effects built (2026-12-22).** `crates/dsp/src/fx.rs`, own code from published structures (delay with feedback,
feedback delay network, swept delay, all-pass chain), no new dependency.

- Two units (`FX_UNITS`), each for any deck. Every deck has its own copy of both, so nothing is allocated when a
  unit is moved or changed. Off, the sound passes bit for bit and costs nothing.
- They come after the channel fader and the crossfader, so echo and reverb ring on after a cut. The price: the
  headphones, which hear the channel before its fader, do not have them.
- The phase comes from the beat grid of the deck at the start of each block. While there is no steady beat (stop,
  scratch, no grid) it goes on at the last tempo, 120 BPM at first.
- Echo and gate go up to 4 beats, the others to 16. An echo that does not fit in 4 s is halved.
- The gate moves 4 ms before the beat; on the beat it softened the hit and let the next one through.
- Checked in the app at 96 kHz (development build), all seven on both decks and in both units: 0 overruns.

**Stress test built (2026-12-22).** `src/stores/stress.ts`, a button in the engine stats.

- 30 s with both decks, key lock with a shift, and reverb and phaser on both decks. It counts what the audio
  thread missed and the pictures the screen did not get.
- It uses the tracks on the decks, needs both to stand still and no recording, and turns the master down first.
  Everything it changes is put back, also after a stop or an error.
- In the app (development build, 96 kHz, shared mode, 960 frames): 0 overruns, peak load 44 %, 1 of 3,000
  pictures dropped. The 256-frame target is held by the deadline test, which now has effects and a recording
  too: 0 of 112,500 blocks missed, worst 0.84 of 5.33 ms.

**Complete as v0.6.0 (2026-12-22).** Open for the owner: how the effects sound with real music (amounts, the
gate, the reverb), and the stress test in exclusive mode with a small buffer, which silences other apps. Known
limit: the effects are not heard on the headphones.

### Phase 7: MIDI and keyboard (`phase-7-midi`, v0.7.0)

midir on its own thread feeding the same command queue, MIDI learn for any control, profiles,
import/export, generic mapping, structure for controller specific mappings. Full keyboard shortcut
map, editable in settings, help overlay.

**Keys built (2026-12-22).** `COMMANDS` in `src/lib/performance/keymap.ts` is the one table of what a key can do;
`src/stores/keys.ts` keeps the changes on top of it, `src/components/shell/key-map.tsx` is the overlay.

- Keys are places on the keyboard; their names come from the layout Windows uses (`navigator.keyboard`).
- A key has one command. Giving it another one takes it from the first, and the overlay says so. A command that
  is new in a later version gets its own key only if that is still free.

**MIDI built (2026-12-22).** `crates/midi` (midir), `src/lib/midi`, `src/stores/midi.ts`,
`src/components/shell/midi-map.tsx`.

- Rust opens every controller, looks for new ones every 2 s and passes on notes, controls and pitch bend in
  batches. One that another program holds is shown with the reason and tried again.
- **Changed from section 2.1:** the messages go to the page, not straight into the command queue. The page has
  what they need (focus, held keys, beats, ranges, what is shown), and keys and mouse go the same way. Jog
  wheels take the same way as scratching with the mouse.
- Learning listens 250 ms, picks the control that moved most and finds the fine half (32 numbers further on).
- Soft takeover: a fader is in charge once it meets the value on the screen, until something else changes that.
- **Not tried with a real controller:** there is none here, and Windows has no MIDI loopback. The parsing is
  tested, and in the app the page got the same events the Rust side sends.

**Jog wheels and mapping files built (2026-12-22).** `src/lib/midi/jog.ts`, `src/lib/midi/files.ts`,
`src-tauri/src/mapping.rs`.

- Wheels differ in steps per turn and in how they count back. Learning asks for one turn to the right and
  measures both. The mouse and the wheel share the nudging (`src/lib/performance/nudger.ts`).
- In the app with a simulated wheel (720 steps a turn, 720 messages a second): one turn moved the held record
  1.800 s, two turns back 3.600 s; 0 overruns.
- A file ends in `.lumindeck-midi` and is JSON. The page can write nothing else. What this version does not know
  is left out when it is read; loading can be undone.

**Ready-made mapping built (2026-12-22).** `src/lib/midi/presets.ts` has "General MIDI": numbers with a meaning in
the standard, pads from 36, a channel for each deck. A mapping for one kind of controller is one more entry with the
names it fits; it is offered first. None is in there yet, because each needs the real thing to try.

**Waveform colours built (2026-12-22),** the last setting the brief asks for: a hue for each deck, or one for each
band (`--wave-bands-*` in `src/index.css`), switched next to the zoom.

**CI split (2026-12-22):** lint, Rust tests and the release build run at the same time, with the same checks.

**Complete, released with phase 8 as v0.8.0 (2026-12-22); there was no v0.7.0.** The owner has no controller and
decided to release it with the note that MIDI is untested on hardware. Open: a try with a real controller, which
also shows how long a real wheel takes until it is heard. Not asked for, but useful: lights on the controller.

### Phase 8: Design polish (`phase-8-polish`, v0.8.0)

Full pass against DESIGN.md, Anime.js motion, React Bits (only if approved) and VengeanceUI (only
if license verified) on splash, onboarding, settings and idle screens with effects paused when
hidden, empty states, app icon, accessibility (focus order, contrast, labels).

Branched from `phase-7-midi`. Order, set after measuring every
screen on 2026-12-22:

1. **Built (2026-12-22): readable and easy to hit.** The third text colour had 4.0:1 on panels, now at least
   4.6:1. Slim keys were 26 px high to the mouse, now 34 to 36 (measured in the app at 1440x900, 1280x800 and
   1100x700). Empty decks and waveform lanes say what to do, and a lane takes a track for its own deck. Engine
   stats opened below the window's edge and now come into view. All controls had a name, and the focus order
   was right.
2. **Built (2026-12-22): first start.** `welcome.tsx`, three steps. It comes by itself once, and only while the
   library has no folder.
3. **Built (2026-12-22): splash and motion** with Anime.js 5.1.0 (`src/lib/motion.ts`), off with reduced motion.
   The library's `cleanInlineStyles` is not used: when a movement starts twice on one element it brings back the
   invisible start, which hid every dialog in development. React Bits stays out unless the owner approves it. No
   effects on idle screens: there is no idle screen.
4. **Built (2026-12-22): settings in one window** (`settings.tsx`, `stores/settings.ts`), **icon** (own drawing for
   16 to 32 px, `node scripts/icons.mjs`), **accessibility:** names, headings, announcements and contrast themes,
   checked in the accessibility tree. Not yet heard with a real screen reader.

**Complete as v0.8.0 (2026-12-22), with phase 7.** Open for the owner: the app with Narrator, and adding a folder in
the welcome.

### Phase 9: Ship (`phase-9-ship`, v0.9.0 then v1.0.0)

NSIS installer for Windows, release workflow on version tags, code signing
notes, updater configured but disabled until a signing key exists, README.

**Built (2026-12-22):**

- **Installer:** NSIS only, for the current user. The licenses are installed with it. No `.msi`: one kind is enough,
  and only NSIS updates without an administrator.
- **Release workflow** (`release.yml`): a tag builds, installs twice, starts, uninstalls and publishes. It stops if
  the versions differ or CI has not passed on the commit. `scripts/check-installer.ps1`, `release-notes.mjs`.
- **Updater:** `updates.rs`, off while `plugins.updater.pubkey` is empty. Tried with a throwaway key and two real
  installers: found, refused while a deck played, installed, started again. It uses the encryption of Windows
  (`native-tls`). How to switch it on is in `docs/RELEASING.md`. Open for the owner: a key to sign with.
- **For real use:** asks before closing, one copy at a time, crash log, error screen, no browser keys.
- **Damaged files:** `formats.rs` damages every format in many ways and wants reading to end. It found the one fault
  in the changelog. 6,800 files here, and 3,600 with damaged tags and covers, had no other.
- **Public (2026-12-22):** the owner made the repository public, so that CI is free. The history was rewritten first
  to leave out a private address and folder names, so commits have new hashes, and runs from before are not linked
  any more. The old repository stays private as `lumindeck-private`.
- **CI minutes:** on 2026-12-22 GitHub stopped starting jobs because of the account's payments or spending limit.
  CI now runs once for each commit, on its branch, and not again on `main` and the tag.
- **Build folder:** it had grown to 154 GB. With `debug = "line-tables-only"` a full build with all tests takes
  3.4 GB. Tests no longer leave their sounds in the temp folder.
- **Ten minutes in the release build** (both decks, key lock, reverb and phaser, recording to FLAC, a new track every
  30 s; 96 kHz, shared, 960 frames): 58,900 callbacks, 0 overruns, 0 late, peak load 27 %. Memory did not grow.
- **Not signed:** Windows warns before the installer. See `docs/RELEASING.md`.
- The owner tests from 1.0 on (decided 2026-12-22). Until then nobody has heard it with real music.

**Scratch feel reworked (2026-12-23, not released).** The owner found the scratching and its direction odd in 1.1.0 and
wants it to sound more real and feel more intuitive. Found: a held key ran at a flat 1.5 times speed, uneven strokes
drifted (four of them by 245 ms), the mouse ignored which side of the record it held, and fast playback aliased. Now
keys make shaped strokes that return (`stroke.rs`), the mouse pulls along the record's edge (`grip` in `scratch.ts`), and
`stylus.rs` filters fast playback. `docs/performance-ui.md` has the details. Open: the owner's judgement by ear and hand.

**v1.1.0 (2026-12-23)**, at the owner's wish: the arrow keys and the number pad scratch, so that the mouse is free for
the crossfader, which became finer. `docs/performance-ui.md` section 3 says how. Jumps and channel faders moved to other
keys; saved keys from before are carried over by `freeArrows` in `stores/keys.ts`.

**v1.0.1 (2026-12-23)** fixes songs without a BPM, see the end of phase 3.

**Complete as v1.0.0 (2026-12-22).** Open for the owner, in this order: real tracks (BPM, grid, key, library), the feel
of the platters, the sound of EQ, filter, key lock and effects, a long set, headphones. The tunables are listed in
HANDOFF.md.

---

## 5. Risks

| #   | Risk                                                     | Mitigation                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Scratch feel is subjective and hard                      | Dedicated phase time, damped follower plus interpolation quality tiers, recorded listening tests, tunable constants exposed in a dev panel.                                                                                    |
| R2  | Webview event latency makes jog input feel laggy         | Coalesce pointer events, send deltas with timestamps, engine smooths; measure input-to-audio latency in phase 4. Fallback: handle jog math in Rust from raw deltas only.                                                       |
| R3  | Underruns at 128/256 frames on WASAPI shared             | Exclusive mode option, no allocation guard, preallocated FX, stress test mode, CPU budget per block tracked.                                                                                                                   |
| R4  | RAM use from full decode (about 23 MB per stereo minute) | Chunked buffers, free on unload, optional 16 bit packed storage later if needed; long mixes are the edge case.                                                                                                                 |
| R5  | The `signalsmith-stretch` Rust wrapper is low activity   | Closed: we vendor the C++ headers and own the binding. Updating means copying newer headers.                                                                                                                                   |
| R6  | BPM/key accuracy on real music below expectations        | Fixture gates plus a manual test set of the user's own tracks (never committed); stratum-dsp vs own implementation chosen by measured accuracy.                                                                                |
| R7  | AAC/M4A patents (not a code license issue)               | Symphonia's code license is fine (MPL-2.0). Whether selling an app with a built-in AAC decoder needs a patent license should be checked before commercial release; fallback is the OS decoders (Media Foundation, Core Audio). |
| R9  | Clock drift if cue goes to a second device               | Out of scope for phase 2; documented; rubato-based drift correction if added.                                                                                                                                                  |
| R10 | Transitive licenses outside the allowlist                | cargo-deny enforces the allowlist in CI. Unicode-3.0 is approved. CC0-1.0 is approved for `notify` only.                                                                                                                       |

---

## 6. Open questions for Josh

1. Uninstall the old Rust 1.94 MSI (admin) so rustup's 1.100.1 is used. See section 1.
2. Review phase 2 for merge and tag after the mixer and device features are complete and CI is green.
3. Answered 2026-12-22: CC0-1.0 is fine for `notify`.
4. React Bits (MIT + Commons Clause): allow for splash and idle effects, or skip it?
5. Note: the parent folder is itself a git repository and sees `Lumindeck/` as untracked.
   Lumindeck now has its own repo; you may want to add `Lumindeck/` to that parent repo's
   `.gitignore`. I have not touched the parent repo.
