# Night Drive

A 3D arcade driving game for the browser, written in [BLOOD](https://github.com/anomalyco/blood)
and compiled to WebAssembly. Weave through traffic in a wet neon city for as long as you can.

## Run

Needs Node 22 or newer and a browser with WebGL2 and `EXT_color_buffer_float`.

```sh
bash tools/build.sh       # type-check and build web/game.wasm
node tools/serve.mjs      # http://127.0.0.1:8080
```

The scripts expect BLOOD 0.0.30 in `.toolchain/blood` and LLVM 23 in `.toolchain/llvm` (see
`tools/env.sh`). That folder is not in version control.

| Key | Action |
| --- | --- |
| A / D or left / right arrows | Change lane |
| W or up arrow (hold) | Speed up |
| F | Headlights on or off |
| Esc | Pause or resume |
| R | Restart after a crash |

`?seed=7` in the address replays the same traffic.

## Check

```sh
bash tools/check.sh                     # unit and endurance tests, lint, build
node tools/verify.mjs build/shots/run   # plays the real page in headless Chrome
```

Tests use BLOOD's VM engine by default. Where a native linker and SDK exist, `ENGINE=native` is faster.

## Deploy

The game is static. A push to `main` that changes `web/` publishes that folder to GitHub Pages
through `.github/workflows/pages.yml`. The workflow does not compile BLOOD: after changing the game
code, run `bash tools/check.sh`, which also rebuilds `web/game.wasm`, and commit the result.

## Layout

| Path | Contents |
| --- | --- |
| `drive/` | Pure code: rules, traffic, camera, city, meshes, textures, colour grade |
| `app/` | WebGL2 bindings, GLSL, render passes, exports to the page |
| `web/` | Page, HUD and the JavaScript glue |
| `tools/` | Build, test, serve and verify scripts |
| `docs/adr/` | Architecture decisions |

## A frame

1. The street drawn upside down at half resolution, for reflections on wet asphalt.
2. The city with instancing and PBR materials, in HDR with 4x MSAA.
3. Light scattered by fog, marched at quarter resolution along each view ray.
4. Bloom, built from a chain of smaller images.
5. Tone mapping, vignette and the colour grade.

The render scale drops in steps, down to 55%, when frames arrive late.

## Limits

- Street lamps and signs cast no shadows. Headlight beams are blocked by nearby cars only.
- Planar reflections assume a flat road, and they do not include the fog.
- The fog is lit by at most eight neon signs at a time, and not by individual windows.
