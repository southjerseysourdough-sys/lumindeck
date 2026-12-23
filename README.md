# Lumindeck

A DJ app for Windows with two decks, a mixer and your own music files. The sound engine is written in Rust
and runs apart from the screen, so the music does not depend on what the screen is doing.

## Install

You need Windows 10 or 11 (64 bit).

1. Download `Lumindeck_<version>_x64-setup.exe` from the [release page](https://github.com/southjerseysourdough-sys/lumindeck/releases)
   and run it. It installs for you only and needs no administrator.
2. The app is not signed yet, so Windows may say that it protected your PC. "More info" and then "Run anyway"
   goes on. To be sure the file is the right one, compare it with the `.sha256` file next to it:
   `Get-FileHash <file>`.
3. On the first start, a short welcome asks where the sound should come out and where your music is.

Installing a newer version over the old one keeps everything. To uninstall, use Settings > Apps in Windows. It
asks whether to delete the library and the settings too. Your music and your recordings are never touched.

## What is in it

- **Decks:** turntables you can scratch with the arrow keys or the mouse, or CDJ mode for nudging; pitch from ±8 to ±50 %, 33 and
  45; reverse, brake and spinback; eight hot cues per track.
- **Loops:** 1/8 to 32 beats, by hand or saved on a hot cue, loop roll and beat jump.
- **Beats and keys:** BPM, beat grid and key are found by themselves. Sync follows tempo and beat. Key lock keeps
  the key when the tempo changes, and key shift moves it.
- **Mixer:** three band EQ with kills, a filter, level meters, a crossfader with two curves, and a limiter on the
  master. The headphones have their own mix, also through a splitter cable or a second pair of outputs.
- **Effects:** two units, each for either deck or both, in time with the beat.
- **Recording:** the master as WAV or FLAC, into the folder "Lumindeck recordings" in your music.
- **Library:** your folders, watched for changes, with crates, history, ratings, covers, search and tracks that fit
  what is playing.
- **Files:** MP3, WAV, AIFF, FLAC, AAC, M4A and OGG.
- **Keyboard:** every key can be changed, in Settings > Keybindings or with `/`.
- **MIDI controllers:** learn any knob, fader, button or jog wheel. **Not tested with a real controller yet**, only
  with simulated messages.
- **Sound output:** WASAPI, shared with other apps, or exclusive for the shortest delay.

Not in it: Spotify and other streaming services, whose terms do not allow DJ apps.

Known limits: the effects are not heard on the headphones, and with key lock off the shown key stays that of the
file when the pitch moves. Clips of a few seconds and songs without a steady tempo may show no BPM.

## Where it keeps things

| What                                    | Where                                    |
| --------------------------------------- | ---------------------------------------- |
| Library, analysis, cues, page settings  | `%LOCALAPPDATA%\com.lumindae.lumindeck`  |
| Sound output                            | `%APPDATA%\com.lumindae.lumindeck`       |
| Recordings                              | `Lumindeck recordings` in your music     |
| What went wrong, if the app ever failed | `crash.log`, in the first of the folders |

Nothing leaves your computer.

## Build it

You need [Rust](https://rustup.rs) (stable), [Node.js](https://nodejs.org) LTS and the Microsoft C++ Build Tools
with the Windows SDK. `ffmpeg` is only used by one test.

```powershell
npm ci
npm run tauri:dev     # run it, and stop if the audio thread ever allocates memory
npx tauri build       # make the installer, in target/release/bundle/nsis
```

The checks, which CI runs too:

```powershell
npm run format:check; npm run lint; npm run typecheck; npm test
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
cargo deny check
```

| Folder            | What                                                  |
| ----------------- | ----------------------------------------------------- |
| `crates/engine`   | The sound engine: output, decks, mixer, recording     |
| `crates/dsp`      | EQ, filter, limiter and effects                       |
| `crates/stretch`  | Key lock, around Signalsmith Stretch                  |
| `crates/analysis` | BPM, beat grid, key, loudness and waveforms           |
| `crates/library`  | The database, tags, covers and folders                |
| `crates/midi`     | MIDI input                                            |
| `src-tauri`       | The app around it, and the commands the page can call |
| `src`             | The page: React and TypeScript                        |
| `tools/fixtures`  | Makes the test sounds. No music is ever committed     |

More: [PLAN.md](PLAN.md) for decisions, [DESIGN.md](DESIGN.md) for the look, [CHANGELOG.md](CHANGELOG.md) for
what is new, and [docs/RELEASING.md](docs/RELEASING.md) for releases, signing and updates.

## Code signing policy

Lumindeck is not signed yet. Who may change it, who approves a release and what it does with your data is in the
[code signing policy](docs/CODE_SIGNING.md).

## Licenses

Lumindeck is open source under the [MIT License](LICENSE). The software of others in it is listed in
[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md), which is also installed with the app: Settings > Display >
"Open source licenses".
