# Acid

A new app (`packages/app/acid`, `@opendaw/app-acid`) that plays generative acid: Playfield loaded with TR-808 and
909 one shots driven by a Euclidean rhythm composer, Cubed as the 303 line, a fixed effect architecture on top.
Everything it makes is a real openDAW project graph, so a jam can be saved as a bundle and opened in the studio.

This document is the research result and the proposed approach. No code has been written yet.

Decided: generation runs on the box graph, and the sample API client is copied into the acid app rather than
moved into `studio-core`.

## What already exists (verified in this repo)

### Cubed is a self-running 303, not a synth that waits for notes

`CubedDeviceBox` (`packages/studio/forge-boxes/src/schema/devices/instruments/CubedDeviceBox.ts`) carries
16 patterns of up to 64 steps, each step one packed int32 (note 0..6, gate 7, slide 8, accent 9,
`CubedStep.pack/unpack`). `pattern-index` (field 20) selects the live one.

The Rust device (`crates/stock-devices/device-cubed/src/device.rs`, `pattern.rs`) observes all 16 pattern
fields (`abi::observe_field`) and emits the selected pattern as ordinary note events from its own
`generate_events`. Consequences that matter for this app:

- Writing a step into the box graph changes what the engine plays, live, with no note region involved.
- Pattern selection through the stored field waits for the next bar line, selection through automation
  (a unit value) takes effect immediately. Both are deliberate.
- The device broadcasts its current step index. The studio reads it with
  `receiver.subscribeIntegers(adapter.address.append(0), ...)`
  (`packages/app/studio/src/ui/devices/instruments/CubedDeviceEditor/PatternGrid.tsx:127`), so a running step
  indicator in the acid UI is a two line subscription.
- Accent is binary (velocity at or above 100/127), slide is note overlap, gate is 0.55 of a step. The device
  reconstructs all three, nothing needs a side channel.

Two generators already exist and can be reused as is:
`CubedRandomize` (root, scale, octave, octaves, density, accent, slide, motif, contour, rootFirst) and
`AblPattern.parse`, which reads AudioRealism `.pat` files in both the ABL2 and ABL3 dialect.

### Playfield is a per pad mixer, not just a sample map

`PlayfieldSampleBox` keys a slot by `index`, which is the MIDI note. Each slot is its own device host with
its own MIDI effect chain and audio effect chain, plus mute, solo, exclude (choke), polyphone, gate mode
(off/on/loop), pitch, sample start and end, attack, release, volume and panning. So per pad crush, per pad
pitch and a real choke group for the open and closed hat are free.

`InstrumentFactories.Playfield` takes an attachment list of `{note, uuid, name, durationInSeconds, exclude}`
and builds the slots in one call.

### The samples are already online

`https://assets.opendaw.studio/samples/index.json` publishes `openDAW/One Shots/TR-808` (16 samples) and
`openDAW/One Shots/909` (11 samples). Both kits are complete enough for the app:

TR-808: Bass Drum, Snare Drum, Rim Shot, Hand Clap, Closed Hi-Hat, Open Hi-Hat, Cymbal, Cowbell, Claves,
Maracas, Hi/Mid/Low Tom, Hi/Mid/Low Conga.
909: Bassdrum, Snare, Clap, Rimshot, Closed Hat, Open Hat, Ride, Crash, Hi/Mid/Low Tom.

The uuids are in the index, so the kit map can be a static table in the app and the loader fetches on demand
through the same path the studio uses.

### Live edits reach the engine

The wasm engine observes note event collections reactively and keeps them sorted
(`crates/engine/src/audio_unit/tracks/note.rs`, `CollectionCache`). Rewriting note events while the transport
runs is a supported operation, not a restart.

### Boot path for a non studio app

`Project.new(env)` needs only
`{audioContext, audioWorklets, sampleManager, soundfontManager, sampleService, soundfontService}`
(`ProjectEnv`). The page must be cross origin isolated, and the boot needs `Workers.install(workersUrl)`,
`AudioWorklets.install(workletsUrl)`, `WasmEngine.install({...})` plus `WasmEngine.ensureReady(context)`.
`packages/app/studio/src/boot.ts` and `main.ts` are the working reference, `packages/app/lab` is the
reference for the small vite setup with COOP/COEP and the local certs.

`project.startAudioWorklet()` connects the engine to the destination itself, so no output device plumbing is
needed. `project.editing.modify(() => ...)` wraps every graph change.

### Effects on the shelf

Audio: Delay, Dattorro Reverb, Free Reverb, Crusher, Fold, Waveshaper, Tidal, Revamp (7 band EQ with
high/low pass), Stereo Tool, Compressor, Gate, Maximizer, Vocoder, Neural Amp, plus the composites
(FX Composite, Stereo Split, Frequency Split).
MIDI: Arpeggio, Pitch, Velocity, Zeitgeist (groove), Spielwerk (scriptable note generator).

Aux buses are `AudioBusFactory.create(skeleton, name, icon, AudioUnitType.Aux, color)` plus an `AuxSendBox`
pointing at the bus input, see `packages/app/studio/src/ui/mixer/AuxSendGroup.tsx`.

## Approach

### The box graph is the score

Generation runs on the main thread and writes into the graph, the engine reacts. Drums become note events in
a note region, the 303 line becomes packed steps in the Cubed pattern bank, macro motion becomes automation
in value regions.

Why this and not an engine side generator: zero engine work, everything is inspectable and hand editable,
the result is a normal project that saves and opens in the studio, and both target devices are already built
for exactly this (Cubed observes its pattern fields, note collections are observed reactively).

The alternative, a Spielwerk script that generates Euclidean notes inside the audio worklet, is real and
already proven by the `303 Sequencer` example
(`packages/app/studio/src/ui/devices/midi-effects/examples/tb-303-sequencer.js`). It is sample accurate and
never touches the graph, but the pattern then lives inside a script string instead of in the project, and
the UI has to mirror it. Worth keeping as a later "infinite mode", not as the foundation.

### Project layout the app builds on boot

```
Output (Maximizer)
├── Drums      Playfield, 16 pads from the 808/909 map
│                per pad: crusher on clap, pitch on toms, tidal on hats
│                unit chain: Compressor, Revamp, Stereo Tool
│                sends: Space
├── Bass       Cubed
│                unit chain: Revamp (HP), Fold or Waveshaper, Crusher, Delay
│                sends: Space
└── Space      Aux bus with Dattorro Reverb
```

Transport is `TimelineBox.loopArea` from 0 to the cycle length, engine plays and loops forever.

### The Euclidean composer

One function does the work:

```
euclid(steps, pulses, rotation) -> boolean[]
```

Bjorklund distribution, then rotate. Everything else is arrangement on top.

Per lane (one lane per pad, 8 lanes by default: kick, snare or clap, closed hat, open hat, rim or clave, tom,
cowbell or ride, perc):

- steps `n` (1..32) and pulses `k`, which is the pattern itself
- rotation `r`
- resolution (1/16 default, 1/8 or 1/12 per lane, which is where polymeter comes from)
- an independent accent Euclid `E(a, n)` that raises velocity, rather than a fixed downbeat rule
- probability per pulse, note length, humanize amount in ticks
- pad assignment, so a lane can be pointed at a different drum without touching its rhythm
- mute and solo

Because lanes have their own `n`, the composite cycle is the least common multiple. The writer resolves this
by generating `cycleBars` worth of events (default 4, configurable) instead of relying on region loop math,
so a 5 step hat against a 16 step kick simply phases the way it should.

The kick is not subject to any of this by default. It is locked to four to the floor, which means the density
macro and the dice leave it alone, and re-locking after a break restores its anchor. A lane lock is the
general mechanism, the kick just ships locked, and unlocking it is how a break gets played.

Global macros over the lanes: density (scales every `k`), swing (either at write time or through Zeitgeist on
the Playfield unit), fill probability (every N cycles, re roll rotation or add one pulse on one lane),
seed (a small deterministic PRNG so a jam is reproducible and shareable).

Writing strategy: generate the next cycle ahead of the play head and write it into the region that is not
currently sounding, using two regions of `cycleBars` each, alternating. That avoids the one real hazard of
live rewriting, which is replacing events under a note that is at that moment being scheduled.

### The 303 line

Base generator is `CubedRandomize`, extended with the things a good acid line needs and it does not have yet:

- tie and slide chains rather than independent per step coin flips, so slides connect runs instead of
  sprinkling
- octave jump rules on accented steps
- mutation instead of re-roll: each cycle mutate a percentage of steps (note within scale, flip accent, flip
  slide, flip gate), which is what makes a jam evolve instead of restart

No transposition, and no progression. An acid line stays in one key on one looping pattern, and everything
that makes it move is timbral: the filter, the accents, the slides. The bank slots hold VARIATIONS of the
same motif rather than a chord sequence, one pattern loops by default, and chaining through the variations
is opt in. Switching a variation is a manual act that the device commits at the next bar line, exactly as a
303 does. That means the automated sweeps on cutoff, resonance and env mod are not a nice-to-have at the end,
they are the instrument's actual movement.

Dropping a `.pat` file onto the app seeds the bank through `AblPattern.parse`, which already handles both
dialects.

### Effects and motion

The rack above is the starting point, and the point of it is that the app exposes a handful of macros
mapped onto real device parameters rather than a full device UI:

- filter macro on Cubed cutoff plus Revamp high pass
- drive macro on Fold or Waveshaper amount plus Crusher mix
- space macro on the Space send gain plus Dattorro decay
- echo macro on Delay wet and feedback
- width macro on Stereo Tool

Motion is where generative gets musical, and on the line it IS the instrument. It is written as value
regions on Value tracks targeting the device parameters, which the engine resolves at its update clock.

ONE macro drives it, and the composer picks its value per track. Low is a slow hand on the cutoff alone. High
means faster sweeps and the other knobs joining in turn, each with its own onset, its own speed factor and its
own phase offset, so they drift against each other instead of pumping in lockstep: cutoff from the first
notch, then resonance, env mod, decay, and finally accent as a stepped sample-and-hold.

No lane holds one speed. The window splits into four sections and every lane draws a new rate multiplier for
each of them (0.5, 1, 2 or 4, with the macro deciding how fast a choice is available). The phase ACCUMULATES
across the section boundary, so the sweep speeds up or slows down without the curve jumping. A modulation
running at one fixed speed for sixteen bars is what makes automation sound like a machine idling.

Two measured facts shaped the cutoff curve. The device's brightness barely moves from dial 0.05 to 0.5 and
then climbs steeply (0.5 reads 0.053, 0.8 reads 0.082, 0.98 reads 0.183 on a high-band ratio), so a sweep
that stops short of the top is inaudible next to the per-note envelope. And the automation curves must be
written BEFORE the worklet starts, so they travel in the engine's initial graph dump.

Tidal on the hat pads gives free tremolo and auto pan without any host side work, and Zeitgeist on the drum
unit gives shuffle that both the drums and, if placed there, the bass follow.

## Package layout

```
packages/app/acid
├── package.json          @opendaw/app-acid, deps mirror app-studio minus the studio only ones
├── vite.config.ts        COOP/COEP, local certs, own port
├── index.html
└── src
    ├── main.tsx          boots, waits for the one gesture a browser demands, plays
    ├── boot.ts           Workers, AudioWorklets, WasmEngine, sample manager, Project.new, compose, play
    ├── samples           the 808/909 kit table and the sample fetcher
    ├── project           DrumMachine, BassLine, Motion: they build the graph from the composed spec
    └── generate          AcidTrack (the composer), Euclid, DrumGenerator, BassGenerator, Rng
```

`OpenSampleAPI` currently lives inside the studio app (`packages/app/studio/src/opendaw-api`). The acid app
copies the three small files (`OpenSampleAPI`, `OpenDAWHeaders`, `SampleIndex`) rather than moving them into
`studio-core`, so nothing in the studio app changes.

Root `package.json` gets `dev:acid`, mirroring `dev:lab`.

## The app has no interface

It is not an editor. Every reload composes ONE acid track from a fresh seed and plays it: tempo, kit
selection, which lanes drop out, the Euclidean parameters per lane, the key and scale, the line, the voice
settings and the motion amount all come out of `AcidTrack.compose(seed)`. The seed goes to the console, so a
track can be reproduced.

The page carries exactly two controls, in the corner, plus the one gesture a browser demands before it will
start audio:

- refresh, which reloads. A new track is a new seed composed BEFORE the engine boots, and the boot order is
  load bearing (see the movement section), so the reload is the mechanism rather than a shortcut.
- download, which encodes the running project as an `.odb` bundle through `ProjectBundle.encode` and saves
  it, so the generated track opens in openDAW with its samples.

## Milestones

Each milestone ends with the app running in a browser and making sound, no exceptions.

1. Skeleton boots. Engine runs, one Playfield unit, one pad with the 808 bass drum, a written note region
   playing four to the floor in a loop. DONE, verified in the browser at 130 bpm, one bar loop.
2. Full kit. The 808 and 909 map loaded into 16 pads, choke on the hats, the Euclid engine and the writer.
   DONE, 8 lanes over 16 pads, verified playing and re-writing live.
3. The line. Cubed unit and generator. DONE, one looping pattern in one key, verified audible on its own.
4. The movement. Value tracks on the line's cutoff, resonance, env mod, decay and accent, driven by one
   macro from slow-and-one-knob to fast-and-many-knobs. DONE, verified: the sweep widens from 0.080 to 0.175
   of brightness spread and moves 1.8x faster from macro 0.2 to 1.0.
5. One track per reload. The composer, no interface, refresh and download. DONE, verified: two reloads give
   different tempo, scale, lane set and motion, and the bundle carries `project.od` plus all 16 samples.
6. The rack. Unit chains, per pad effects, the Space aux and its sends, all composed per track.
7. Evolution. Mutation and fills over the length of a track.

## Risks and open points

- Sample loading needs OPFS through `Workers.install` and a network fetch on first run. The app should show
  a real loading state instead of starting silent.
- Rewriting events under the play head. Handled by the two region alternating write described above, but it
  needs to be verified by ear, not assumed.
- Cubed pattern selection timing. Stored field waits for the bar line, automation is immediate. Pick per use.
- The kit uuids are hardcoded from the published index. If the library is re-published with different uuids
  the map breaks, so the app should fall back to resolving by name from the index rather than only by uuid.
- Sample licensing. The app pulls from the openDAW library, same terms as the studio.
