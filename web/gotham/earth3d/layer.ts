import type * as Maplibre from "maplibre-gl"
import { FADE_START } from "./fade"
import { assetBase } from "../public-mode"

type Tex = { kind: "dxt1" | "565" | "bitmap"; w: number; h: number; data: ArrayBufferView | ImageBitmap }
type InMesh = { pos: Float32Array; uv: Uint16Array; oct: Uint8Array; idx: Uint16Array; uvos: number[]; tex: Tex }
type GpuMesh = { vao: WebGLVertexArrayObject; bufs: WebGLBuffer[]; tex: WebGLTexture; count: number; uvos: number[] }
type GpuNode = { meshes: GpuMesh[]; bytes: number; used: number; level: number }
type Node = { refined: boolean; present: number }

export type EarthStatus = { state: "loading" | "ready" | "failed"; message?: string }

const C = 2 * Math.PI * 6371008.8
const MAX_BYTES = 768 << 20
const PROGRAM = "useProgram"

const VS = `#version 300 es
uniform mat4 u_mvp;
uniform vec4 u_uvos;
uniform float u_ref;
in vec3 a_pos;
in vec2 a_uv;
in uint a_oct;
out vec2 v_uv;
flat out uint v_oct;
void main() {
  v_uv = (a_uv + u_uvos.xy) * u_uvos.zw;
  v_oct = a_oct;
  gl_Position = u_mvp * vec4(a_pos.xy, a_pos.z - u_ref, 1.0);
}`

const FS = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform uint u_mask;
uniform float u_alpha;
uniform float u_tone;
in vec2 v_uv;
flat in uint v_oct;
out vec4 o;
void main() {
  if (((u_mask >> v_oct) & 1u) != 0u) discard;
  vec3 c = texture(u_tex, v_uv).rgb * u_tone;
  o = vec4(c * u_alpha, u_alpha);
}`

const mul = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const o = new Float64Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}

export function earthLayer(opts: { id: string; lat: number; lon: number; dark: boolean; onStatus: (s: EarthStatus) => void }) {
  const ox = (opts.lon + 180) / 360
  const oy = 0.5 - Math.log(Math.tan(Math.PI / 4 + (opts.lat * Math.PI) / 360)) / (2 * Math.PI)
  const s0 = 1 / (C * Math.cos((opts.lat * Math.PI) / 180))
  const model = new Float64Array([s0, 0, 0, 0, 0, s0, 0, 0, 0, 0, s0, 0, ox, oy, 0, 1])
  const gpu = new Map<string, GpuNode>()
  const tree = new Map<string, Node>()
  const uploads: { p: string; meshes: InMesh[]; level: number }[] = []
  let map: Maplibre.Map | null = null
  let worker: Worker | null = null
  let prog: WebGLProgram | null = null
  let loc: Record<string, WebGLUniformLocation | null> = {}
  let attr = { pos: -1, uv: -1, oct: -1 }
  let s3tc: WEBGL_compressed_texture_s3tc | null = null
  let aniso: EXT_texture_filter_anisotropic | null = null
  let bytes = 0
  let frame = 0
  let ref: number | null = null
  let refTarget: number | null = null
  let refLevel = -1
  let lastView = ""
  let lastPost = Number.NEGATIVE_INFINITY
  let lastMatrix: number[] | null = null
  let lastSize = { h: 0, fov: 0.6 }
  let budget = 700
  let ema = 16.7
  let lastT = 0
  let tuned = 0
  let shown = false
  let reveal = 0
  const prefixes = new Map<string, number>()
  const t0 = performance.now()
  const stats = {
    firstMeshMs: 0,
    fullMs: 0,
    coverage: 0,
    nodes: 0,
    mb: 0,
    budget,
    requests: 0,
    limited: 0,
    decodeMsPerNode: 0,
    queued: 0,
    frameMs: 0,
  }
  ;(globalThis as { __earth3d?: typeof stats }).__earth3d = stats
  const tone = opts.dark ? 0.8 : 1
  let failed = false
  let idle = false

  const postView = (force = false) => {
    if (!worker || !lastMatrix || !map || failed) return
    if (map.getZoom() < FADE_START - 0.75) return
    const now = performance.now()
    const key = lastMatrix.map((v) => v.toPrecision(6)).join(",")
    if (key === lastView) return
    if (!force && ((map as unknown as { isEasing?: () => boolean }).isEasing?.() || now - lastPost < 200)) return
    lastView = key
    lastPost = now
    worker.postMessage({
      type: "view",
      view: { m: lastMatrix, h: lastSize.h, dpr: devicePixelRatio || 1, fov: lastSize.fov, budget, maxLevel: 22, zmin: -300, zmax: 1000 },
    })
  }
  const onMoveEnd = () => postView(true)

  const upload = (g: WebGL2RenderingContext, p: string, meshes: InMesh[], level: number) => {
    const out: GpuMesh[] = []
    let size = 0
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1)
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    for (const m of meshes) {
      const vao = g.createVertexArray() as WebGLVertexArrayObject
      g.bindVertexArray(vao)
      const buf = (data: BufferSource, target: number = g.ARRAY_BUFFER) => {
        const b = g.createBuffer() as WebGLBuffer
        g.bindBuffer(target, b)
        g.bufferData(target, data, g.STATIC_DRAW)
        return b
      }
      const bp = buf(m.pos as Float32Array<ArrayBuffer>)
      g.enableVertexAttribArray(attr.pos)
      g.vertexAttribPointer(attr.pos, 3, g.FLOAT, false, 0, 0)
      const bu = buf(m.uv as Uint16Array<ArrayBuffer>)
      g.enableVertexAttribArray(attr.uv)
      g.vertexAttribPointer(attr.uv, 2, g.UNSIGNED_SHORT, false, 0, 0)
      const bo = buf(m.oct as Uint8Array<ArrayBuffer>)
      g.enableVertexAttribArray(attr.oct)
      g.vertexAttribIPointer(attr.oct, 1, g.UNSIGNED_BYTE, 0, 0)
      const bi = buf(m.idx as Uint16Array<ArrayBuffer>, g.ELEMENT_ARRAY_BUFFER)
      g.bindVertexArray(null)
      const tex = g.createTexture() as WebGLTexture
      g.bindTexture(g.TEXTURE_2D, tex)
      const { kind, w, h, data } = m.tex
      let mips = true
      if (kind === "dxt1" && s3tc) {
        g.compressedTexImage2D(g.TEXTURE_2D, 0, s3tc.COMPRESSED_RGB_S3TC_DXT1_EXT, w, h, 0, data as ArrayBufferView)
        mips = false
        size += (w * h) / 2
      } else if (kind === "565") {
        g.texImage2D(g.TEXTURE_2D, 0, g.RGB, w, h, 0, g.RGB, g.UNSIGNED_SHORT_5_6_5, data as ArrayBufferView)
        size += w * h * 2.7
      } else {
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, data as ImageBitmap)
        ;(data as ImageBitmap).close()
        size += w * h * 5.4
      }
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR)
      if (mips) {
        g.generateMipmap(g.TEXTURE_2D)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR)
        if (aniso) g.texParameterf(g.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, g.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
      } else g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR)
      size += m.pos.byteLength + m.uv.byteLength + m.oct.byteLength + m.idx.byteLength
      out.push({ vao, bufs: [bp, bu, bo, bi], tex, count: m.idx.length, uvos: m.uvos })
    }
    gpu.set(p, { meshes: out, bytes: size, used: frame, level })
    bytes += size
    for (let i = 2; i < p.length; i++) prefixes.set(p.slice(0, i), (prefixes.get(p.slice(0, i)) ?? 0) + 1)
  }

  const free = (g: WebGL2RenderingContext, p: string) => {
    const n = gpu.get(p)
    if (!n) return
    for (const m of n.meshes) {
      g.deleteVertexArray(m.vao)
      for (const b of m.bufs) g.deleteBuffer(b)
      g.deleteTexture(m.tex)
    }
    bytes -= n.bytes
    gpu.delete(p)
    for (let i = 2; i < p.length; i++) {
      const k = p.slice(0, i)
      const c = (prefixes.get(k) ?? 1) - 1
      if (c) prefixes.set(k, c)
      else prefixes.delete(k)
    }
  }

  const evict = (g: WebGL2RenderingContext) => {
    if (bytes <= MAX_BYTES) return
    const old = [...gpu.entries()].filter(([, n]) => n.used < frame - 2).sort((a, b) => a[1].used - b[1].used)
    const gone: string[] = []
    for (const [p] of old) {
      if (bytes <= MAX_BYTES * 0.8) break
      free(g, p)
      gone.push(p)
    }
    if (gone.length) worker?.postMessage({ type: "evict", paths: gone })
  }

  const layer: Maplibre.CustomLayerInterface = {
    id: opts.id,
    type: "custom",
    renderingMode: "3d",
    onAdd(m: Maplibre.Map, g: WebGL2RenderingContext) {
      map = m
      s3tc = g.getExtension("WEBGL_compressed_texture_s3tc") ?? g.getExtension("WEBKIT_WEBGL_compressed_texture_s3tc")
      aniso = g.getExtension("EXT_texture_filter_anisotropic")
      const shader = (type: number, src: string) => {
        const s = g.createShader(type) as WebGLShader
        g.shaderSource(s, src)
        g.compileShader(s)
        if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? "shader")
        return s
      }
      prog = g.createProgram() as WebGLProgram
      g.attachShader(prog, shader(g.VERTEX_SHADER, VS))
      g.attachShader(prog, shader(g.FRAGMENT_SHADER, FS))
      g.linkProgram(prog)
      if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog) ?? "link")
      loc = Object.fromEntries(
        ["u_mvp", "u_uvos", "u_ref", "u_tex", "u_mask", "u_alpha", "u_tone"].map((n) => [n, g.getUniformLocation(prog as WebGLProgram, n)]),
      )
      attr = { pos: g.getAttribLocation(prog, "a_pos"), uv: g.getAttribLocation(prog, "a_uv"), oct: g.getAttribLocation(prog, "a_oct") }
      worker = new Worker(`${assetBase}/earth-worker.js`)
      worker.onmessage = (ev) => {
        const d = ev.data
        if (d.type === "cut") {
          idle = false
          tree.clear()
          for (const [p, refined, present] of d.tree as [string, number, number][]) tree.set(p, { refined: !!refined, present })
          opts.onStatus({ state: "loading" })
        } else if (d.type === "node") {
          uploads.push(d)
          if (d.ground != null && d.level > refLevel) {
            refLevel = d.level
            refTarget = d.ground
          }
        } else if (d.type === "idle" || d.type === "progress") {
          stats.requests = d.requests
          stats.limited = d.limited
          stats.queued = d.queued
          idle = d.type === "idle"
          stats.decodeMsPerNode = d.decoded ? Math.round((d.decodeMs / d.decoded) * 10) / 10 : 0
          if (d.type === "idle") opts.onStatus({ state: "ready" })
        } else if (d.type === "error") {
          failed = true
          opts.onStatus({ state: "failed", message: d.message })
        }
        map?.triggerRepaint()
      }
      worker.onerror = (e) => {
        failed = true
        opts.onStatus({ state: "failed", message: e.message })
      }
      worker.postMessage({ type: "init", s3tc: !!s3tc, origin: { lat: opts.lat, lon: opts.lon } })
      m.on("moveend", onMoveEnd)
    },
    onRemove(m: Maplibre.Map, g: WebGL2RenderingContext) {
      m.off("moveend", onMoveEnd)
      worker?.terminate()
      worker = null
      for (const p of [...gpu.keys()]) free(g, p)
      if (prog) g.deleteProgram(prog)
      map = null
    },
    render(g: WebGL2RenderingContext, args: Maplibre.CustomRenderMethodInput) {
      g[PROGRAM](prog)
      if (!map || !prog || failed) return
      frame++
      const now = performance.now()
      const dt = now - lastT
      if (lastT && dt < 200) {
        ema += (dt - ema) * 0.08
        stats.frameMs = Math.round(ema * 10) / 10
        if (map.isMoving() && now - tuned > 1200) {
          if (ema > 28 && budget > 250) {
            budget = Math.max(250, Math.round(budget * 0.85))
            tuned = now
            lastView = ""
          } else if (ema < 18 && budget < 700) {
            budget = Math.min(700, budget + 40)
            tuned = now
          }
          stats.budget = budget
        }
      }
      lastT = now
      lastMatrix = Array.from(args.defaultProjectionData.mainMatrix as ArrayLike<number>)
      lastSize = { h: g.drawingBufferHeight, fov: args.fov }
      postView()
      for (let i = 0; uploads.length && (i < 2 || performance.now() - now < 8); i++) {
        const u = uploads.shift() as (typeof uploads)[number]
        if (gpu.has(u.p)) free(g, u.p)
        upload(g, u.p, u.meshes, u.level)
      }
      if (uploads.length) map.triggerRepaint()
      if (refTarget != null) {
        ref = ref == null ? refTarget : ref + (refTarget - ref) * 0.25
        if (Math.abs(refTarget - ref) > 0.05) map.triggerRepaint()
        else ref = refTarget
      }
      const zoom = map.getZoom()
      const t = Math.min(1, Math.max(0, (zoom - FADE_START) / 0.7))
      const draws: [GpuNode, number][] = []
      let leaves = 0
      let covered = 0
      const below = (p: string, depth: number) => {
        if (!prefixes.has(p)) return
        for (let d = 0; d < 8; d++) {
          const k = `${p}${d}`
          const g = gpu.get(k)
          if (g) draws.push([g, 0])
          else if (depth < 4) below(k, depth + 1)
        }
      }
      const cover = new Map<string, boolean>()
      const can = (p: string): boolean => {
        const n = tree.get(p)
        if (!n) return false
        let all = n.refined
        let any = false
        if (n.refined)
          for (let d = 0; d < 8; d++) {
            const k = `${p}${d}`
            if (!tree.has(k)) continue
            any = true
            if (!can(k)) all = false
          }
        const c = (all && any) || gpu.has(p)
        cover.set(p, c)
        return c
      }
      const walk = (p: string, paint: boolean) => {
        const n = tree.get(p)
        if (!n) return
        const own = gpu.get(p)
        if (!n.refined) {
          leaves++
          if (!paint || own) covered++
          if (!paint) return
          if (own) draws.push([own, 0])
          else below(p, 0)
          return
        }
        let mask = 0
        let all = true
        let any = false
        for (let d = 0; d < 8; d++) {
          const k = `${p}${d}`
          if (!tree.has(k)) continue
          any = true
          if (cover.get(k)) mask |= 1 << d
          else all = false
        }
        const drawn = paint && !!own && !(all && any)
        if (drawn) draws.push([own, mask])
        for (let d = 0; d < 8; d++) {
          const k = `${p}${d}`
          if (tree.has(k)) walk(k, paint && (!drawn || !!cover.get(k)))
        }
      }
      for (const p of ["02", "03", "12", "13", "20", "21", "30", "31"]) {
        can(p)
        walk(p, true)
      }
      const coverage = leaves ? covered / leaves : 0
      stats.coverage = Math.round(coverage * 100) / 100
      stats.nodes = gpu.size
      stats.mb = Math.round(bytes / 1e6)
      if (coverage >= 0.8) shown = true
      else if (coverage < 0.3) shown = false
      const step = (now - (lastT || now)) / 350
      const target = shown && t > 0 ? 1 : 0
      reveal = target > reveal ? Math.min(1, reveal + Math.max(step, 0.05)) : Math.max(0, reveal - Math.max(step, 0.05))
      if (reveal !== target) map.triggerRepaint()
      const r = Math.min(t, reveal)
      const alpha = r * r * (3 - 2 * r)
      if (alpha > 0.5 && !stats.firstMeshMs) stats.firstMeshMs = Math.round(now - t0)
      if (coverage > 0.98 && idle && !uploads.length && !stats.fullMs) stats.fullMs = Math.round(now - t0)
      if (alpha <= 0.001 || ref == null || !draws.length) return
      draws.sort((a, b) => a[0].level - b[0].level)
      const full = mul(args.defaultProjectionData.mainMatrix as ArrayLike<number>, model)
      for (let c = 0; c < 4; c++) full[c * 4 + 2] = 0.5 * full[c * 4 + 2] - 0.5 * full[c * 4 + 3]
      const mvp = new Float32Array(full)
      g.uniformMatrix4fv(loc.u_mvp, false, mvp)
      g.uniform1f(loc.u_ref, ref)
      g.uniform1f(loc.u_alpha, alpha)
      g.uniform1f(loc.u_tone, tone)
      g.uniform1i(loc.u_tex, 0)
      g.activeTexture(g.TEXTURE0)
      g.disable(g.CULL_FACE)
      g.disable(g.STENCIL_TEST)
      g.enable(g.DEPTH_TEST)
      g.depthMask(true)
      g.clear(g.DEPTH_BUFFER_BIT)
      g.enable(g.POLYGON_OFFSET_FILL)
      const pass = () => {
        for (const [n, mask] of draws) {
          n.used = frame
          g.polygonOffset(0, -4 * (n.level - 12))
          g.uniform1ui(loc.u_mask, mask)
          for (const m of n.meshes) {
            g.uniform4f(loc.u_uvos, m.uvos[0], m.uvos[1], m.uvos[2], m.uvos[3])
            g.bindTexture(g.TEXTURE_2D, m.tex)
            g.bindVertexArray(m.vao)
            g.drawElements(g.TRIANGLE_STRIP, m.count, g.UNSIGNED_SHORT, 0)
          }
        }
      }
      if (alpha < 0.999) {
        g.depthFunc(g.LESS)
        g.colorMask(false, false, false, false)
        pass()
        g.colorMask(true, true, true, true)
        g.depthFunc(g.LEQUAL)
        g.depthMask(false)
        g.enable(g.BLEND)
        g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA)
      } else {
        g.depthFunc(g.LESS)
        g.disable(g.BLEND)
      }
      pass()
      g.bindVertexArray(null)
      g.disable(g.POLYGON_OFFSET_FILL)
      g.depthMask(true)
      g.clear(g.DEPTH_BUFFER_BIT)
      evict(g)
    },
  }
  return layer
}
