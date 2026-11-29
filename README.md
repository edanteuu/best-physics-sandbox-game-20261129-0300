# Tumbleworks — Crash-Test Physics Sandbox

**Build it. Break it. Rebuild it stronger.** Tumbleworks is an original 2D
physics sandbox game that runs entirely offline in a desktop browser from
static files — no network requests, no libraries, no build step.

## What it is

A verlet point-mass physics engine (written for this game, in
`game/js/physics.js`) drives everything: beams, ropes, springs, wheels,
balloons, rockets, blocks, glass and TNT, all connected by breakable joints.
Beams glow red as their strain climbs, then snap with a crack, a puff of
splinters and a thud. Gravity, wind and time scale are all adjustable, and
the world answers with quakes, explosions and slow motion.

- **12 build parts** — wood beam, steel beam, rope, spring, wheel, balloon,
  rocket, wood block, glass pane, TNT barrel, test ball, crate
- **8 build challenges** — First Span (bridge), Sky Tower, Rover Run,
  Catapult Strike, Wrecking Crew, Balloon Lift, Quake-Proof, Domino Cascade —
  each with a scrap budget, live judging and 1–3 stars (24 stars total)
- **Damage that reads** — strain-glow, snapping joints, splinters, smoke,
  dust, screen shake, synthesized WebAudio sounds (no audio files)
- **Save & share** — named builds in localStorage, plus short base64 share
  codes a friend can paste in
- **Precise building** — joints snap together, beams snap to a grid, ghost
  preview with live length, grab-and-shake any joint with the mouse

## How to play

```
node serve.ts            # serves game/ at http://localhost:8080
```

Open `game/index.html` in desktop Chrome. Pick a part (keys `1`–`0`), drag
between two joints to place beams/ropes/springs/glass, click to place the
rest. Press **Space** to play/pause, **A / D** to drive, **W** to ignite
rockets, **T** to detonate TNT. Pick a challenge from the top bar, build
inside its budget, press **✓ TEST BUILD**.

## Layout

| File | Job |
| --- | --- |
| `main.ts` | Hand-in program: copies `game/` + `screenshots/` to `/output`, writes `dossier.json` |
| `vendor/makefun-game.ts` | Kit library, unchanged |
| `game/index.html` | Page shell + HUD |
| `game/css/style.css` | Dusk-workshop HUD styling |
| `game/js/main.js` | Boot, input, game loop, screenshot presets |
| `game/js/physics.js` | Verlet engine: points, sticks, breaking, collisions |
| `game/js/parts.js` | The 12 parts, costs, save/share serialisation |
| `game/js/levels.js` | The 8 challenges: setup + live judging |
| `game/js/render.js` | Canvas drawing: sky, materials, stress, particles |
| `game/js/audio.js` | Synthesized WebAudio sound effects |
| `game/js/save.js` | localStorage saves, stars, share codes |
| `game/js/ui.js` | Toolbar, challenge card, sliders, toasts |
| `screenshots/` | 4 real renders of the game's own code |

## Screenshots

1. `1-cover.jpg` — free sandbox: tower, rover, balloon lift and test ball, mid-motion
2. `2-rover-flight.jpg` — the rocket rover mid-flight off a ramp
3. `3-tower-collapse.jpg` — the condemned tower mid-collapse after a TNT blast
4. `4-bridge-test.jpg` — the First Span bridge under load, ball mid-span

Taken headlessly in Chromium from the game's own `?shot=` presets, which
build each scene, run the simulation forward and freeze it mid-action.

## License

MIT — see `LICENSE`.
