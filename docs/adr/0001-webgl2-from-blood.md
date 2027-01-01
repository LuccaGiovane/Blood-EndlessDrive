# ADR 0001: WebGL2 imported directly from BLOOD

Status: accepted

## Context

The game must run in a browser with its logic and rendering written in BLOOD 0.0.30. What that
release offers for graphics:

- `ui` and `ui.web` draw 2D interfaces. Neither exposes a 3D pipeline.
- `gpu` defines a typed GPU service and a simulator. Its README leaves every real driver, including
  browser WebGPU, outside the package.
- `shader` covers full-screen WGSL fragment shaders, with no vertices, textures or matrices.
- `wasm32-unknown-unknown` modules can import host functions through `extern service`.

## Decision

- Import WebGL2 through an `extern service`, one BLOOD operation per WebGL call, with integer handles.
- Keep the GLSL as string constants in BLOOD, next to the code that sets its uniforms.
- Keep `web/glue.js` to forwarding: GL calls, the display clock, key codes and the score readout.
- Split the code in two packages. `drive` is pure: rules, camera, city, meshes and textures.
  `app` holds the bindings, the passes and the exports.

## Alternatives

- **WebGPU.** Closer to `gpu`, but needs pipeline and bind-group descriptors to cross the boundary,
  so more JavaScript, and it reaches fewer browsers. Nothing planned here needs compute shaders.
- **A JavaScript engine.** Would move the rendering out of BLOOD.

## Consequences

- No driver comes with the language, so shader errors only appear in a browser. `tools/verify.mjs`
  loads the real page, checks `getError` and the console, and takes screenshots.
- A package that imports host functions cannot link native tests, which is why `drive` has none.
- BLOOD is pre-alpha and breaks compatibility often. The project is tied to 0.0.30.
