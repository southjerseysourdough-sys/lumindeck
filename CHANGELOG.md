# Changelog

All notable changes to Lumindeck. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- Scratching with the keys works like a hand. A key pulls or pushes the record one stroke, and when you let go it comes
  back to where it was and the music runs on. The speed rises and falls within each stroke, back and ahead are equally
  strong, and the scratch stays on the same sound however uneven the taps are. Until now a held key ran the record at
  one speed, like rewinding. How long and how fast a stroke is are in Settings > Platters.
- With the mouse the record turns the way you pull it, wherever you hold it. Up and down or left and right for the
  whole record are still in Settings > Platters. If you had chosen left and right, it stays.
- A record gets quieter as it slows down, as with a real cartridge, so a stroke fades where it turns round.

### Fixed

- Fast scratches and spinbacks had a harsh digital noise in them, from high sounds folding back down.

## [1.1.0] - 2026-12-23

### Added

- Scratching with the keys: hold right or up to push the record ahead, left or down to pull it back, on the arrow
  keys or the number pad. With Shift it is the other deck. How fast is in Settings > Platters.
- The crossfader moves finer with Shift held, in steps with the wheel, and to the center with a double click.

### Changed

- The arrow keys had other uses: jumping back and ahead is now on `;` and `'`, and the channel fader on Page Up and
  Page Down. Keys you had changed yourself stay as they are.
- The crossfader follows the mouse from where you take it, without a jump and without steps, also between two frames
  on the screen. The scratch keys go on working while the mouse holds it or any other control.
- The page with the keys is now called Keybindings.
- Lumindeck is open source under the MIT License.

## [1.0.1] - 2026-12-23

### Fixed

- Many songs with a clear beat showed no BPM and no beat grid. Busy hats and claps between the beats counted
  against the beat, and a tempo that wanders very slightly was forced onto a straight grid.
- A tempo counted as two beats where the music has three is put right.
- Songs with a wandering tempo could have their grid half a beat off, between the kicks.
- Short recordings of speech get a false BPM less often.

Tracks are analysed once more after the update, so the missing numbers fill in on their own.

## [1.0.0] - 2026-12-22

The first full version: two decks, mixer, scratching, sync, loops, effects, recording, a library and an installer.
There is nothing new since 0.9.0. The sections below tell what is in it.

What nobody has checked yet:

- **How it sounds and feels with real music.** It was measured with generated sounds: levels, timing, tempo and
  key detection, and ten minutes of mixing without a dropout. Nobody has judged it by ear.
- **MIDI controllers.** They were only tried with simulated messages.
- **Headphones** through a splitter cable or a second pair of outputs, and the app with a screen reader.

The installer is not signed, so Windows warns before it runs.

## [0.9.0] - 2026-12-22

The first version with an installer. MIDI is still untested on hardware.

### Added

- An installer for Windows. It needs no administrator, and a newer version goes over the old one. Uninstalling
  leaves your music and recordings alone.
- Closing the window asks first while a deck plays or a recording runs.
- Starting the app a second time brings the first one to the front.
- If the app cannot start, it says why. What went wrong is also kept in `crash.log`.
- If the screen has a problem, it says so and can be brought back while the music plays on.
- The licenses of the open source software in the app, in the settings under Display.
- Updates from inside the app are built, but switched off until there is a key to sign them with. The app asks
  nobody for anything.

### Changed

- The keys and the menu of the built-in browser are off. F5 or a right-click could reload the screen in the
  middle of a mix.

### Fixed

- A damaged file that states an impossible sample rate kept a deck loading, or the library analysis busy, without
  an end.

## [0.8.0] - 2026-12-22

Phases 7 and 8 together; there was no 0.7.0.

**MIDI is untested on hardware.** Controllers, jog wheels and the ready-made mapping were only tried with
simulated messages, because there was no controller to test with.

### Added

- All keys at a glance, with / or a click on "Keys" in the top bar. Press a key there to see what it does, or
  click one to change it. The buttons and tooltips of the decks and the mixer show the keys you chose, named as
  on your keyboard, also when it is not an American one.
- MIDI controllers: connect one, open the keys and choose "MIDI controller". Click what you want to control, then
  move the knob or press the button for it. Faders with fine steps and pitch bend work too. A knob or fader takes
  over once it reaches the value on the screen, so nothing jumps. Each controller keeps its own settings, and you
  can save them to a file and load them again. A new one can start with a ready-made mapping for keyboards and
  pads that follow the MIDI standard.
- Jog wheels: turn yours once while the app watches, and it knows how it counts. With a hand on top you scratch,
  from the side you nudge, and on a stopped deck you find a cue in fine steps. In CDJ mode it only nudges.
- Key lock and a channel in the headphones can have a key.
- A track or file can be dropped on a deck's waveform, and an empty deck says so.
- A welcome on the first start: where the sound comes out, where your music is, and the first keys to know. Not
  if you have music in the library already. You can see it again from the settings, under Display.
- A splash while the engine starts. Any key or click ends it.
- Settings in one place, with the gear in the top bar: sound, platters, keyboard, MIDI controller, music folders
  and display. The other buttons open the page they are about.
- Panels, dialogs, loaded tracks and new hot cues move into place. Nothing moves, and there is no splash, if
  animation effects are off in Windows.
- Screen readers hear which track came onto a deck, and which deck a position belongs to.
- Waveforms can have a colour for each band (lows red, mids green, highs white) instead of one for each deck: the
  palette next to the zoom.

### Changed

- The app icon is clear in the taskbar and title bar, where the ring used to blur.
- Small labels are brighter, and the slim keys on the decks and effects are easier to hit than they look.

### Fixed

- With a contrast theme in Windows, knobs and faders lost their marks.
- Engine stats came up below the edge of most windows. They now scroll into view.

## [0.6.0] - 2026-12-22

### Added

- Effects: two units above the decks, each with echo, reverb, flanger, phaser, filter, crush or gate. Their
  length is set in beats and follows the tempo of the deck, and each unit can be on deck A, deck B or both.
  They come after the faders, so an echo or reverb rings on when you cut the channel. The keys , and . turn them on and off.
- Record your mix: the button next to Library writes the master to a 24-bit WAV or FLAC file in "Lumindeck
  recordings" in your music folder, and shows how long and how loud it is. The headphones are never on it. A
  recording that is cut off by a crash is still there the next time the app starts. The audio settings have
  the choice of format.
- Stress test, in the engine stats: both decks play for 30 seconds with key lock and effects, without a sound,
  and you see whether this computer keeps up. Afterwards every setting is as it was.

### Changed

- A track no longer counts as played while the master is all the way down.

## [0.5.0] - 2026-12-22

### Added

- Library (L, or the button in the top bar). Add your music folders and every track in them is listed
  with its tags. New, changed and deleted files show
  up by themselves within a few seconds, and so does a drive that is plugged in. Your files are never changed.
- Search by title, artist, album or genre (Ctrl+F), whatever the case and accents, and sort by any
  column. Up, down and Enter browse and load while every other key keeps playing the decks.
- Load a track with Enter or a double-click: it goes to the deck the keys act on, or to the other one if
  that is playing. Or drag it onto a deck. A deck that is playing is never replaced without asking.
- BPM, key, beats and waveform of the whole library are worked out in the background, the newest tracks
  first, without getting in the way of the decks. The library shows how far it is and can pause it. A file
  that cannot be read is marked.
- Mixing hints: BPM and key light up in the deck's colour on every track that goes with what is playing. A
  key goes with the same one, one step round the wheel, and the minor or major with the same notes; a tempo
  if the pitch fader reaches it at 8%, also at half or double time. The deck that has played the longest
  counts, with its pitch and key shift. "Fits A" next to the search leaves only those tracks.
- Filters for BPM, key, genre, artist, date added and rating.
- Rate tracks with one to five stars, with a click or with Alt and 0 to 5. The files are not changed.
- Crates: your own lists, in your own order. Drag tracks onto a crate, or right-click a track. Within a
  crate, drag or Alt+up and Alt+down put it in order and Delete takes a track out, with an undo.
- Prepare: a list for what to play next (Alt+P). A track leaves it once it has been played.
- History: every track that was heard for 30 seconds, and when. What was played tonight has a tick in the
  list.
- Right-click a track to load, rate or sort it into crates.
- Files that were moved or renamed are recognised and keep their hot cues, analysis, rating, crates and
  history.
- Covers from the files in the track list and on the decks.
- Decks show the title and artist from the tags.

## [0.4.0] - 2026-12-22

### Added

- Cue button (A). On a stopped deck it puts the cue where the track is, or plays from the cue while
  held. On a playing deck it stops and goes back. Pressing play while it is held keeps the deck going.
- Eight hot cues per track on keys 1 to 8 and on pads, saved with the track. An empty one is set where
  the track is; a set one jumps there, or plays from it while held on a stopped deck. Ctrl and the key,
  or a right-click, clears it, with an undo. Both waveforms show them in their colours.
- Beat loops from 1/8 to 32 beats (Q), halved and doubled while they play (W, E), and loop in and out
  (I, O). They start on the nearest beat, repeat without a click, stay in key with key lock on, and
  show on both waveforms. R goes back into the last loop or leaves it.
- Loop roll (T): loops while held, then carries on where the track would have been.
- Beat jump by the loop length (left and right arrow) without losing the beat.
- Sync (S): a deck follows the tempo and beat of the one that leads, also through pitch moves, and
  starts right on the beat. The deck that was playing first leads; when it stops, the other takes over
  at the tempo it has. A nudge or a scratch keeps the offset it left. Moving the pitch fader of a
  synced deck ends sync.
- Saved loops: pressing an empty hot cue while a loop is on saves the loop there. Pressing it later goes
  back into the loop.
- Snap (P, or the switch in the top bar), on by default. New cues and loops land on the nearest beat,
  and jumping to a hot cue on a playing deck keeps the beat. Off, everything happens exactly where and
  when it is pressed. The setting is remembered.
- Reverse (Y): plays backwards, also round a loop, until it is switched off or the track starts. A synced
  deck goes back to the beat afterwards.
- Brake (B): the record slows to a stop in about a second. Spinback (V): it is thrown backwards and runs
  out. Pressing either again, or play, before it stands still picks the record up.
- CDJ mode, per deck, on the switch beside the platter. Pulling the platter nudges the speed instead of
  scratching, by how fast the hand moves; on a stopped deck it moves the track in fine steps. In vinyl
  mode the rim does the same while the record scratches.
- Platter settings (the record button in the top bar): mouse direction (up and down, or left and
  right), sensitivity with a silent record to try it on, and how long the motor takes to start and to
  brake. They are remembered.

### Fixed

- Seeking in the last few milliseconds of a track could leave the deck silent.

## [0.3.0] - 2026-12-22

### Added

- BPM, beat grid and key for every track, worked out in the background after loading. The scrolling
  waveforms show a line per beat and a tabbed line per bar. The BPM on the deck follows the pitch
  fader and the key follows the key shift. Click the key to switch between Camelot (8A) and note
  names (Am). A track without a steady beat gets no grid.
- Loudness matching. Each deck shows the trim that brings its track to the level of every other
  matched track (-11 LUFS). Click it to set the channel's trim; nothing changes on its own.
- Tracks are analysed once. The waveform, BPM, beat grid, key and loudness are kept on this computer,
  so a track you have loaded before shows everything at once. An edited file is analysed again. A bar
  on the deck shows how far a new track is.
- Waveforms. Each deck shows its whole track with the played part dimmed, and both decks scroll
  past one playhead above the mixer. Dark is bass, mid tone is mids, bright is highs, split where
  the EQ splits them. The mouse wheel or the buttons zoom from 2 to 32 seconds, and the pitch fader
  stretches the picture, so two decks at the same tempo line up.

## [0.2.0] - 2026-12-22

### Added

- AIFC files.
- Headphone cue: a button on each channel sends it to the headphones before its fader, with a mix
  knob (cue to master) and a level knob. The headphones use outputs 3 and 4 of a device that has
  them, or split a stereo output into master left and headphones right. Off by default.
- Key lock on each deck: the tempo changes, the key does not. Play starts in key at once, and a
  scratch still sounds like vinyl.
- Key shift by semitones, up to an octave either way. Double-click the readout for the original key.
- Pitch bend: hold [ or ] to nudge the deck 4 percent slower or faster, or turn the mouse wheel
  over a playing deck. Letting go returns to the exact fader pitch. On a stopped deck the wheel
  moves the record in 20 ms steps.
- Keys: - and = step the pitch fader (hold to run), up and down arrows move the channel fader. Shift
  acts on the other deck. A slider reached with Tab keeps its own arrow keys.
- Audio settings: choose the output device, shared or exclusive mode, and the exclusive buffer (2 to
  20 ms). Exclusive mode cuts the output delay from about 31 ms to 3 to 5 ms. Tracks, positions and
  the mixer carry over, and the choice is remembered.
- An alert with a restart button when the audio device is unplugged or taken by another app.
- Three band EQ on each channel with a kill key per band. A killed band is silent, not just quieter.
- One-knob filter per channel: low pass to the left, high pass to the right, off in the centre.
- Master limiter with a -0.5 dBFS ceiling and a lamp that shows when it is working.
- Keys: H, J and K kill low, mid and high; N and M sweep the filter while held. Shift acts on the
  other deck.
- Photo-real look for both turntables and the whole mixer, with all three level meters side by side
  in the master column.
- Pitch fader with ±8, ±16 and ±50 percent ranges, and a 33/45 speed switch.
- Tonearm that tracks progress through the track, and a platter rim that turns with the motor.
- Two independently playable decks and a working mixer on Windows. Both deck panels accept
  files, and the mixer includes trim and master knobs, channel faders, deck routing, live
  peak meters and a Blend/Cut crossfader.
- Mixer commands ramp gains in the Rust engine. Tests cover the equal-power curve, exact
  endpoint mutes, channel routing and allocation-free processing.
- Turntable layout: Deck A, mixer, Deck B. Each deck has a platter that turns at 33⅓ rpm from
  the interpolated engine position, and a focus ring for the keyboard focus deck.
- Live keys by physical position: Space play/pause (Shift for the other deck), ` swap focus,
  D/F cut, G fader mode, Z/X glide, C centre, Esc release all. Text fields keep their keys,
  auto-repeat is ignored and held keys release when the window loses focus.
- Live fader mode (rest open / rest closed) shared by the keys and the crossfader slider.
  Every crossfader change reaches the engine, so the shortest cut tap is never dropped.
- Turntable physics in the engine: a critically damped hand follower, slipmat motor catch-up
  (about 12 ms), coasting on a stopped deck, speed-dependent gain so a held record is silent,
  and a pitch ratio (±50 %) kept across loads.
- Grab-and-pull scratching: hold the left button on a loaded platter and move the mouse up or
  down. Pointer lock with raw mouse counts where available. Scratch commands are ordered and
  merged while in flight, so a 1000 Hz mouse cannot flood IPC.

### Fixed

- Grabbing the record reacts faster: 7.5 ms from click to sound in exclusive mode at 3 ms, down from
  12 ms, and the slowest grabs take 10 ms instead of 25 ms.
- Platters were squashed into ovals in windows 760 px high or less.
- The master and channel B meters spilled out of their mixer strips.
- Track titles were crushed in narrow windows.

## [0.1.0] - 2026-12-20

### Added

- Real-time engine: cpal output, lock-free command queue, chunked track buffer that plays while
  decoding, symphonia decode with rubato resampling, click-free gain ramps, cubic interpolation,
  track memory freed off the audio thread.
- One deck with load (dialog or drag and drop), eject, play/pause, return to start and seek, with
  a position readout interpolated from engine time.
- Engine status dot and stats panel: load, overruns, late callbacks, worst callback gap, driver
  xruns, stream errors, buffer, latency.
- Fixture generator for test audio (tones, click tracks at 90/120/128/174 BPM, chord
  progressions in known keys).
- CI workflow for Windows with cargo-deny license checks and THIRD_PARTY_LICENSES.md.
- DESIGN.md v0 tokens.

### Fixed

- ESLint skips the Cargo `target/` directory so generated Tauri assets no longer break lint.
- The accessible seek slider clears the previous track's position on eject and updates its
  duration when a replacement track has the same elapsed time.
- The render deadline benchmark runs in the dedicated release CI step. The debug workspace suite
  still exercises the audio allocation guard.

### Dropout proof

- Headless deadline test, 10 minutes of two playing decks in 256-frame blocks (release build):
  average 3.3 µs per block against a 5.33 ms deadline, worst 40.5 µs, 0 missed.
- Allocation test: the callback and every engine command run allocation free (debug build).
- Device soak, WASAPI shared, SteelSeries Sonar, 96 kHz, 960-frame device buffer, ~31 ms latency:
  - First 10-minute run (heavy compiles running at the same time): 0 overruns, 0 xruns,
    0 errors, 3 late callbacks. Worst gap was not measured yet.
  - Clean run after adding the worst-gap stat: stopped early at 550 s, before it could print a
    verdict. Up to then: 0 overruns, 0 late callbacks, 0 xruns, 0 errors, worst gap 12.4 ms
    against about 31 ms queued, peak load 20.8 %.
  - Full 30-minute run on 2026-12-20 with builds and tests idle:

    ```text
    Done: 180266 callbacks in 30.0 minutes. overruns 0, xruns 0, errors 0, late 0, worst gap 13.9 ms vs 31.4 ms queued: PASS
    ```
