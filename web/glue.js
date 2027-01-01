// Browser glue: forwards WebGL2 calls, the clock and the keyboard. No game logic lives here.

const decoder = new TextDecoder()

/** Imports for the module. Integer handles index `objects`; 0 is WebGL's null. */
function createImports(gl, memory, hud) {
  const objects = [null]
  const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic')
  const keep = (object) => objects.push(object) - 1
  const text = (ptr, len) => decoder.decode(new Uint8Array(memory(), ptr >>> 0, len >>> 0))
  const floats = (ptr, len) => new Float32Array(memory(), ptr >>> 0, len >>> 0)

  const shader = (type, source) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(`Shader failed to compile:\n${gl.getShaderInfoLog(s)}`)
    }
    return s
  }

  return {
    gl_program(vp, vn, fp, fn) {
      const program = gl.createProgram()
      gl.attachShader(program, shader(gl.VERTEX_SHADER, text(vp, vn)))
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, text(fp, fn)))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`Program failed to link:\n${gl.getProgramInfoLog(program)}`)
      }
      return keep(program)
    },
    gl_use_program: (p) => gl.useProgram(objects[p]),
    gl_uniform: (p, ptr, len) => keep(gl.getUniformLocation(objects[p], text(ptr, len))),
    gl_set1i: (l, x) => gl.uniform1i(objects[l], x),
    gl_set1f: (l, x) => gl.uniform1f(objects[l], x),
    gl_set2f: (l, x, y) => gl.uniform2f(objects[l], x, y),
    gl_set3f: (l, x, y, z) => gl.uniform3f(objects[l], x, y, z),
    gl_set4fv: (l, ptr, len) => gl.uniform4fv(objects[l], floats(ptr, len)),
    gl_set_matrix: (l, ptr, len) => gl.uniformMatrix4fv(objects[l], false, floats(ptr, len)),

    gl_create_vertex_array: () => keep(gl.createVertexArray()),
    gl_bind_vertex_array: (a) => gl.bindVertexArray(objects[a]),
    gl_create_buffer: () => keep(gl.createBuffer()),
    gl_bind_buffer: (b) => gl.bindBuffer(gl.ARRAY_BUFFER, objects[b]),
    gl_buffer_data: (ptr, len, usage) => gl.bufferData(gl.ARRAY_BUFFER, floats(ptr, len), usage),
    gl_attribute(location, size, stride, offset, divisor) {
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
      gl.vertexAttribDivisor(location, divisor)
    },

    gl_create_texture: () => keep(gl.createTexture()),
    gl_bind_texture(unit, target, texture) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(target, objects[texture])
    },
    gl_texture_layers: (target, size, layers, ptr, len) => gl.texImage3D(target, 0, gl.RGBA8, size, size, layers, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(memory(), ptr >>> 0, len >>> 0)),
    gl_texture_image: (internal, width, height, format, kind) =>
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, kind, null),
    gl_create_framebuffer: () => keep(gl.createFramebuffer()),
    gl_bind_framebuffer: (f) => gl.bindFramebuffer(gl.FRAMEBUFFER, objects[f]),
    gl_attach_texture: (attachment, texture) =>
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, objects[texture], 0),
    gl_create_renderbuffer: () => keep(gl.createRenderbuffer()),
    gl_attach_renderbuffer: (attachment, r) =>
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, objects[r]),
    gl_renderbuffer_storage(r, samples, internal, width, height) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, objects[r])
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, internal, width, height)
    },
    gl_blit(from, to, width, height, mask) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, objects[from])
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, objects[to])
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, mask, gl.NEAREST)
    },
    gl_blend_func: (source, destination) => gl.blendFunc(source, destination),
    gl_front_face: (winding) => gl.frontFace(winding),
    gl_generate_mipmap: (target) => gl.generateMipmap(target),
    gl_texture_parameter: (target, name, value) => gl.texParameteri(target, name, value),
    gl_sharpen: (target, samples) => anisotropy && gl.texParameterf(target, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(samples, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT))),

    gl_viewport: (w, h) => gl.viewport(0, 0, w, h),
    gl_clear: (mask) => gl.clear(mask),
    gl_enable: (c) => gl.enable(c),
    gl_depth_func: (comparison) => gl.depthFunc(comparison),
    gl_disable: (c) => gl.disable(c),
    gl_draw_arrays: (mode, first, count) => gl.drawArrays(mode, first, count),
    gl_draw_instanced: (mode, first, count, instances) => gl.drawArraysInstanced(mode, first, count, instances),

    hud_update: hud,
  }
}

const KEYS = { KeyA: 0, ArrowLeft: 0, KeyD: 1, ArrowRight: 1, Escape: 2, KeyR: 3, KeyF: 6 }
const BOOST_KEYS = ['KeyW', 'ArrowUp']
const BOOST_ON = 4
const BOOST_OFF = 5
const PHASES = ['playing', 'paused', 'over']
const MAX_PIXEL_RATIO = 1.5

/**
 * Loads the module and opens a game on `canvas`. `frame(dt)` advances and draws once; `run()`
 * drives it from the display clock. Keeping them apart lets tests step the game exactly.
 */
export async function createGame({ canvas, root, seed }) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' })
  if (!gl) throw new Error('This game needs WebGL2, which this browser or GPU does not provide.')
  if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This game needs a GPU that can render HDR colour (EXT_color_buffer_float).')

  const score = root.querySelectorAll('[data-score]')
  const speed = root.querySelector('[data-speed]')
  let shown = ''
  const hud = (points, kmh, phase) => {
    const next = `${points}|${kmh}|${phase}`
    if (next === shown) return
    shown = next
    for (const node of score) node.textContent = (points >>> 0).toLocaleString('en-US')
    speed.textContent = kmh
    root.dataset.phase = PHASES[phase]
  }

  let exports
  const imports = { env: createImports(gl, () => exports.memory.buffer, hud) }
  const response = await fetch('game.wasm')
  if (!response.ok) throw new Error(`game.wasm could not be loaded (HTTP ${response.status}).`)
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), imports)
  exports = instance.exports
  exports.__wasm_call_ctors?.()
  const handle = exports.game_open(seed >>> 0)

  const frame = (dt) => {
    const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO)
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
    exports.game_frame(handle, dt, width, height)
  }

  return {
    gl,
    frame,
    input: (action) => exports.game_input(handle, action),
    run(onError) {
      let last = performance.now()
      const tick = (now) => {
        try {
          frame((now - last) / 1000)
          last = now
          requestAnimationFrame(tick)
        } catch (error) {
          onError(error)
        }
      }
      requestAnimationFrame(tick)
      // Both boost keys may be down at once, so boost ends only when the last one is released.
      const held = new Set()
      const release = (code) => {
        if (held.delete(code) && held.size === 0) exports.game_input(handle, BOOST_OFF)
      }
      addEventListener('keyup', (event) => release(event.code))
      // A window without focus never hears the release.
      addEventListener('blur', () => [...held].forEach(release))
      addEventListener('keydown', (event) => {
        if (BOOST_KEYS.includes(event.code) && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault()
          if (held.size === 0) exports.game_input(handle, BOOST_ON)
          held.add(event.code)
          return
        }
        const action = KEYS[event.code]
        if (action === undefined || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
        event.preventDefault()
        exports.game_input(handle, action)
      })
      canvas.addEventListener('webglcontextlost', () => onError(new Error('The GPU context was lost. Reload the page.')))
    },
  }
}
