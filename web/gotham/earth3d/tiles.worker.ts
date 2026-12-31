import decode from "./rocktree-decoder.js"

type Bulk = {
  childIndices: Int32Array
  epoch: Uint32Array
  bulkMetadataEpoch: Uint32Array
  flags: Uint8Array
  metersPerTexel?: Float32Array
  imageryEpochArray?: Uint32Array
  defaultImageryEpoch: number
  textureFormatArray?: Uint8Array
  defaultTextureFormat: number
}
type Box = { n: number; s: number; w: number; e: number }
type Cand = { p: string; box: Box; bulk: Bulk; i: number; err: number; pe: number; cd: number; vis: boolean; near?: boolean }
type View = { m: number[]; h: number; dpr: number; fov: number; budget: number; maxLevel: number; zmin: number; zmax: number }
type RawMesh = {
  vertices: Uint8Array
  indices: Uint16Array
  layerBounds?: Uint32Array
  uvOffsetAndScale: Float32Array
  texture?: { bytes: Uint8Array; textureFormat: number; width: number; height: number }
}

const R0 = 6371010
const C = 2 * Math.PI * 6371008.8
const DEG = Math.PI / 180
const CONC = 24
const MIN_FETCH = 13
const MAX_ANCESTOR = 18
const TOP: Record<string, number[]> = {
  "02": [0, -90, -180, -90],
  "03": [0, -90, -90, 0],
  "12": [0, -90, 0, 90],
  "13": [0, -90, 90, 180],
  "20": [90, 0, -180, -90],
  "21": [90, 0, -90, 0],
  "30": [90, 0, 0, 90],
  "31": [90, 0, 90, 180],
}

const BASE = "https://kh.google.com/rt/earth/"
let s3tc = false
let origin = { x: 0, y: 0, s: 1, lat: 0, lon: 0 }
let root: Promise<Bulk> | null = null
const bulks = new Map<string, Promise<Bulk | null>>()
const ready = new Map<string, Bulk>()
let last: View | null = null
let kickTimer: ReturnType<typeof setTimeout> | 0 = 0
const sent = new Set<string>()
const inflight = new Set<string>()
let queue: Cand[] = []
let pending: View | null = null
let busy = false
let pauseUntil = 0
const bad = new Map<string, number>()
const stats = { requests: 0, bytes: 0, limited: 0, decodeMs: 0, decoded: 0 }

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const get = async (path: string) => {
  for (let attempt = 0; ; attempt++) {
    const wait = pauseUntil - Date.now()
    if (wait > 0) await sleep(wait)
    const r = await fetch(`${BASE}${path}`)
    stats.requests++
    if (r.ok) {
      const b = new Uint8Array(await r.arrayBuffer())
      stats.bytes += b.length
      return b
    }
    if (![429, 502, 503].includes(r.status) || attempt >= 4) throw new Error(`${path.split("/")[0]} answered ${r.status}`)
    const backoff = Math.min(2000, 200 * 2 ** attempt)
    if (r.status === 429) {
      stats.limited++
      pauseUntil = Math.max(pauseUntil, Date.now() + backoff)
    } else await sleep(backoff)
  }
}

const decodeAs = async <T>(cmd: number, bytes: Uint8Array) => ((await decode(cmd, bytes)) as { payload: T }).payload

const bulkAt = (p: string, epoch: number) => {
  const key = `${p}@${epoch}`
  let b = bulks.get(key)
  if (!b) {
    b = get(`BulkMetadata/pb=!1m2!1s${p}!2u${epoch}`)
      .then((bytes) => decodeAs<Bulk>(0, bytes))
      .then((x) => {
        ready.set(key, x)
        if (last && !kickTimer)
          kickTimer = setTimeout(() => {
            kickTimer = 0
            pending ??= last
            run()
          }, 16)
        return x
      })
      .catch(() => {
        bulks.delete(key)
        return null
      })
    bulks.set(key, b)
  }
  return b
}

const bulkNow = (p: string, epoch: number) => {
  const b = ready.get(`${p}@${epoch}`)
  if (!b) bulkAt(p, epoch)
  return b
}

const indexOf = (bulk: Bulk, p: string) => {
  let c = -1
  for (let f = p.length - 1 - ((p.length - 1) % 4); f < p.length; ++f) c = bulk.childIndices[8 * (c + 1) + (p.charCodeAt(f) - 48)]
  return c
}

const childBox = (b: Box, d: number): Box => {
  let { n, s, w, e } = b
  const ml = (n + s) / 2
  if (!(d & 2)) n = ml
  else s = ml
  if (n !== 90 && s !== -90) {
    const mg = (w + e) / 2
    if (!(d & 1)) e = mg
    else w = mg
  }
  return { n, s, w, e }
}

const mercX = (lon: number) => (lon + 180) / 360
const mercY = (lat: number) => {
  const l = Math.max(-85.05, Math.min(85.05, lat)) * DEG
  return 0.5 - Math.log(Math.tan(Math.PI / 4 + l / 2)) / (2 * Math.PI)
}

const invert = (m: number[]) => {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m
  const b00 = a00 * a11 - a01 * a10
  const b01 = a00 * a12 - a02 * a10
  const b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11
  const b04 = a01 * a13 - a03 * a11
  const b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30
  const b07 = a20 * a32 - a22 * a30
  const b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31
  const b10 = a21 * a33 - a23 * a31
  const b11 = a22 * a33 - a23 * a32
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06)
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det,
    (a02 * b10 - a01 * b11 - a03 * b09) * det,
    (a31 * b05 - a32 * b04 + a33 * b03) * det,
    (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det,
    (a00 * b11 - a02 * b08 + a03 * b07) * det,
    (a32 * b02 - a30 * b05 - a33 * b01) * det,
    (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det,
    (a01 * b08 - a00 * b10 - a03 * b06) * det,
    (a30 * b04 - a31 * b02 + a33 * b00) * det,
    (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det,
    (a00 * b09 - a01 * b07 + a02 * b06) * det,
    (a31 * b01 - a30 * b03 - a32 * b00) * det,
    (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ]
}

const nodeUrl = (c: Cand) => {
  const { bulk, i, p } = c
  const tex = bulk.textureFormatArray ? bulk.textureFormatArray[i] : bulk.defaultTextureFormat
  const img = bulk.imageryEpochArray ? bulk.imageryEpochArray[i] : bulk.defaultImageryEpoch
  return `NodeData/pb=!1m2!1s${p}!2u${bulk.epoch[i]}!2e${tex}${bulk.flags[i] & 16 ? `!3u${img}` : ""}!4b0`
}

const traverse = async (v: View) => {
  if (!root) return
  const r = await root
  last = v
  const m = v.m
  const inv = invert(m)
  const cw = inv[11]
  const cam = [inv[8] / cw, inv[9] / cw, inv[10] / cw]
  const k = (v.h / v.dpr) * Math.min(v.dpr, 2) / (2 * Math.tan(v.fov / 2))
  const camLat = Math.atan(Math.sinh(Math.PI * (1 - 2 * cam[1]))) / DEG
  const sCam = 1 / (C * Math.cos(camLat * DEG))
  const z0 = v.zmin * sCam
  const z1 = v.zmax * sCam
  const measure = (c: Cand) => {
    const x0 = mercX(c.box.w)
    const x1 = mercX(c.box.e)
    const y0 = mercY(c.box.n)
    const y1 = mercY(c.box.s)
    let ax = 0
    let bx = 0
    let ay = 0
    let by = 0
    let az = 0
    let ax2 = 0
    let bx2 = 0
    let ay2 = 0
    let by2 = 0
    let behind = false
    let lx = Number.POSITIVE_INFINITY
    let hx = Number.NEGATIVE_INFINITY
    let ly = Number.POSITIVE_INFINITY
    let hy = Number.NEGATIVE_INFINITY
    for (let j = 0; j < 8; j++) {
      const x = j & 1 ? x1 : x0
      const y = j & 2 ? y1 : y0
      const z = j & 4 ? z1 : z0
      const cx = m[0] * x + m[4] * y + m[8] * z + m[12]
      const cy = m[1] * x + m[5] * y + m[9] * z + m[13]
      const cz = m[2] * x + m[6] * y + m[10] * z + m[14]
      const ww = m[3] * x + m[7] * y + m[11] * z + m[15]
      if (cx < -ww) ax++
      if (cx > ww) bx++
      if (cy < -ww) ay++
      if (cy > ww) by++
      if (cz < -ww) az++
      if (cx < -1.5 * ww) ax2++
      if (cx > 1.5 * ww) bx2++
      if (cy < -1.5 * ww) ay2++
      if (cy > 1.5 * ww) by2++
      if (ww <= 0) behind = true
      else {
        lx = Math.min(lx, cx / ww)
        hx = Math.max(hx, cx / ww)
        ly = Math.min(ly, cy / ww)
        hy = Math.max(hy, cy / ww)
      }
    }
    c.vis = !(ax === 8 || bx === 8 || ay === 8 || by === 8 || az === 8)
    c.near = c.vis || !(ax2 === 8 || bx2 === 8 || ay2 === 8 || by2 === 8 || az === 8)
    c.cd = behind ? 0 : Math.hypot(Math.max(0, lx, -hx), Math.max(0, ly, -hy))
    const nx = Math.max(x0, Math.min(x1, cam[0]))
    const ny = Math.max(y0, Math.min(y1, cam[1]))
    const nz = Math.max(z0, Math.min(z1, cam[2]))
    const lat = Math.max(-85, Math.min(85, (c.box.n + c.box.s) / 2))
    const s = 1 / (C * Math.cos(lat * DEG))
    const d = Math.max(1, Math.hypot(nx - cam[0], ny - cam[1], nz - cam[2]) / s)
    const mpt = c.bulk.metersPerTexel?.[c.i] || ((c.box.n - c.box.s) * 111320) / 256
    c.err = c.vis ? (mpt / d) * k : 0
  }
  const leaves: Cand[] = []
  const around: Cand[] = []
  const tree: [string, number, number][] = []
  const heap: Cand[] = []
  const push = (c: Cand) => {
    let i = heap.push(c) - 1
    while (i > 0) {
      const up = (i - 1) >> 1
      if (heap[up].err >= c.err) break
      heap[i] = heap[up]
      i = up
    }
    heap[i] = c
  }
  const pop = () => {
    const top = heap[0]
    const end = heap.pop() as Cand
    if (!heap.length) return top
    let i = 0
    for (;;) {
      let j = 2 * i + 1
      if (j >= heap.length) break
      if (j + 1 < heap.length && heap[j + 1].err > heap[j].err) j++
      if (heap[j].err <= end.err) break
      heap[i] = heap[j]
      i = j
    }
    heap[i] = end
    return top
  }
  for (const [p, [n, s, w, e]] of Object.entries(TOP)) {
    const i = indexOf(r, p)
    if (i < 0) continue
    const c: Cand = { p, box: { n, s, w, e }, bulk: r, i, err: 0, pe: Number.POSITIVE_INFINITY, cd: 0, vis: false }
    measure(c)
    if (c.vis) push(c)
  }
  let count = heap.length
  while (heap.length) {
    const c = pop()
    const canSplit = c.p.length < v.maxLevel && c.err > 1 && count + 7 <= v.budget
    let kids: Cand[] = []
    let present = 0
    let waiting = false
    if (canSplit) {
      let cb: Bulk | null | undefined = c.bulk
      if (c.p.length % 4 === 0) cb = c.bulk.flags[c.i] & 4 ? null : bulkNow(c.p, c.bulk.bulkMetadataEpoch[c.i])
      waiting = cb === undefined
      if (cb) {
        for (let d = 0; d < 8; d++) {
          const p = c.p + d
          const ci = indexOf(cb, p)
          if (ci < 0 || cb.flags[ci] & 8) continue
          present |= 1 << d
          const kid: Cand = { p, box: childBox(c.box, d), bulk: cb, i: ci, err: 0, pe: c.err, cd: 0, vis: false }
          measure(kid)
          if (kid.vis) kids.push(kid)
          else if (kid.near && p.length <= 17) around.push(kid)
        }
      }
      if (!present) kids = []
    }
    if (waiting) count += 7
    if (kids.length) {
      tree.push([c.p, 1, present])
      count += kids.length - 1
      for (const kid of kids) push(kid)
      if (c.p.length >= MIN_FETCH && c.p.length <= MAX_ANCESTOR) leaves.push(c)
    } else {
      tree.push([c.p, 0, present])
      if (!waiting || c.p.length >= MIN_FETCH) leaves.push(c)
    }
  }
  post({ type: "cut", tree })
  const fresh = (c: Cand) => !sent.has(c.p) && !inflight.has(c.p) && !((bad.get(c.p) ?? 0) > Date.now())
  const score = (c: Cand) => -c.pe / (1 + c.cd)
  queue = leaves
    .filter(fresh)
    .sort((a, b) => score(a) - score(b))
    .concat(
      around
        .filter(fresh)
        .sort((a, b) => a.p.length - b.p.length)
        .slice(0, 48),
    )
  pump()
  if (!inflight.size) post({ type: "idle", ...stats, queued: 0 })
}

const toRgb565 = (dxt: Uint8Array, w: number, h: number) => {
  const out = new Uint16Array(w * h)
  const bw = w >> 2
  const bh = h >> 2
  const pal = new Uint16Array(4)
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      const o = (by * bw + bx) * 8
      const c0 = dxt[o] | (dxt[o + 1] << 8)
      const c1 = dxt[o + 2] | (dxt[o + 3] << 8)
      const r0 = c0 >> 11
      const g0 = (c0 >> 5) & 63
      const b0 = c0 & 31
      const r1 = c1 >> 11
      const g1 = (c1 >> 5) & 63
      const b1 = c1 & 31
      pal[0] = c0
      pal[1] = c1
      if (c0 > c1) {
        pal[2] = (((2 * r0 + r1) / 3) << 11) | (((2 * g0 + g1) / 3) << 5) | ((2 * b0 + b1) / 3)
        pal[3] = (((r0 + 2 * r1) / 3) << 11) | (((g0 + 2 * g1) / 3) << 5) | ((b0 + 2 * b1) / 3)
      } else {
        pal[2] = (((r0 + r1) >> 1) << 11) | (((g0 + g1) >> 1) << 5) | ((b0 + b1) >> 1)
        pal[3] = 0
      }
      const bits = dxt[o + 4] | (dxt[o + 5] << 8) | (dxt[o + 6] << 16) | (dxt[o + 7] << 24)
      for (let j = 0; j < 16; j++) out[(by * 4 + (j >> 2)) * w + bx * 4 + (j & 3)] = pal[(bits >>> (2 * j)) & 3]
    }
  return out
}

const build = async (p: string, bytes: Uint8Array) => {
  const t0 = performance.now()
  const node = await decodeAs<{ matrixGlobeFromMesh: Float64Array; meshes: RawMesh[] }>(3, bytes)
  const M = node.matrixGlobeFromMesh
  const { x: ox, y: oy, s: s0 } = origin
  const meshes: unknown[] = []
  const transfer: Transferable[] = []
  let ground = Number.POSITIVE_INFINITY
  for (const mesh of node.meshes) {
    const t = mesh.texture
    const count = Math.min(mesh.layerBounds?.[3] ?? mesh.indices.length, mesh.indices.length)
    if (!t || !count) continue
    const v = mesh.vertices
    const nv = v.length / 8
    const pos = new Float32Array(nv * 3)
    const uv = new Uint16Array(nv * 2)
    const oct = new Uint8Array(nv)
    for (let j = 0; j < nv; j++) {
      const a = v[j * 8]
      const b = v[j * 8 + 1]
      const c = v[j * 8 + 2]
      const ex = M[0] * a + M[4] * b + M[8] * c + M[12]
      const ey = M[1] * a + M[5] * b + M[9] * c + M[13]
      const ez = M[2] * a + M[6] * b + M[10] * c + M[14]
      const rr = Math.hypot(ex, ey, ez)
      const lat = Math.asin(ez / rr)
      const x = ((Math.atan2(ey, ex) / DEG + 180) / 360 - ox) / s0
      const y = (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI) - oy) / s0
      const z = rr - R0
      pos[j * 3] = x
      pos[j * 3 + 1] = y
      pos[j * 3 + 2] = z
      uv[j * 2] = v[j * 8 + 4] | (v[j * 8 + 5] << 8)
      uv[j * 2 + 1] = v[j * 8 + 6] | (v[j * 8 + 7] << 8)
      oct[j] = v[j * 8 + 3] & 7
      if (x * x + y * y < 400 && z < ground) ground = z
    }
    const idx = new Uint16Array(mesh.indices.subarray(0, count))
    let tex: { kind: string; w: number; h: number; data: ArrayBufferView | ImageBitmap }
    if (t.textureFormat === 6) {
      tex = s3tc
        ? { kind: "dxt1", w: t.width, h: t.height, data: new Uint8Array(t.bytes) }
        : { kind: "565", w: t.width, h: t.height, data: toRgb565(t.bytes, t.width, t.height) }
    } else {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(t.bytes)], { type: "image/jpeg" }), { imageOrientation: "flipY" })
      tex = { kind: "bitmap", w: bmp.width, h: bmp.height, data: bmp }
    }
    transfer.push(pos.buffer, uv.buffer, oct.buffer, idx.buffer)
    transfer.push(tex.data instanceof ImageBitmap ? tex.data : ((tex.data as ArrayBufferView).buffer as ArrayBuffer))
    meshes.push({ pos, uv, oct, idx, uvos: Array.from(mesh.uvOffsetAndScale), tex })
  }
  stats.decodeMs += performance.now() - t0
  stats.decoded++
  post({ type: "node", p, meshes, ground: Number.isFinite(ground) ? ground : null, level: p.length }, transfer)
}

const pump = () => {
  while (inflight.size < CONC && queue.length) {
    const c = queue.shift() as Cand
    if (sent.has(c.p) || inflight.has(c.p)) continue
    inflight.add(c.p)
    get(nodeUrl(c))
      .then((bytes) => build(c.p, bytes))
      .then(() => sent.add(c.p))
      .catch(() => {
        bad.set(c.p, Date.now() + 4000)
        setTimeout(() => {
          pending ??= last
          run()
        }, 4100)
      })
      .finally(() => {
        inflight.delete(c.p)
        post({ type: inflight.size || queue.length ? "progress" : "idle", ...stats, queued: queue.length })
        pump()
      })
  }
}

const warm = async (r: Bulk) => {
  const { lat, lon } = origin
  const top = Object.entries(TOP).find(([, [n, s, w, e]]) => lat <= n && lat >= s && lon >= w && lon <= e)
  if (!top) return
  let level: { p: string; box: Box; bulk: Bulk; i: number }[] = [
    { p: top[0], box: { n: top[1][0], s: top[1][1], w: top[1][2], e: top[1][3] }, bulk: r, i: indexOf(r, top[0]) },
  ]
  while (level.length && level[0].p.length < 20) {
    const next: typeof level = []
    for (const c of level) {
      if (c.i < 0) continue
      let cb: Bulk | null = c.bulk
      if (c.p.length % 4 === 0) cb = c.bulk.flags[c.i] & 4 ? null : await bulkAt(c.p, c.bulk.bulkMetadataEpoch[c.i])
      if (!cb) continue
      for (let d = 0; d < 8; d++) {
        const box = childBox(c.box, d)
        if (lat > box.n || lat < box.s || lon < box.w || lon > box.e) continue
        const p = c.p + d
        const i = indexOf(cb, p)
        if (i >= 0 && !(cb.flags[i] & 8)) next.push({ p, box, bulk: cb, i })
      }
    }
    level = next
  }
}

const run = async () => {
  if (busy) return
  busy = true
  try {
    while (pending) {
      const v = pending
      pending = null
      await traverse(v)
    }
  } catch (e) {
    post({ type: "error", message: String((e as Error)?.message ?? e) })
  } finally {
    busy = false
  }
}

self.onmessage = (ev: MessageEvent) => {
  const d = ev.data
  if (d.type === "init") {
    s3tc = d.s3tc
    origin = { ...d.origin, x: mercX(d.origin.lon), y: mercY(d.origin.lat), s: 1 / (C * Math.cos(d.origin.lat * DEG)) }
    root = get("PlanetoidMetadata")
      .then((b) => decodeAs<{ bulkMetadataEpoch: Uint32Array }>(0, b))
      .then((pl) => bulkAt("", pl.bulkMetadataEpoch[0]))
      .then((b) => {
        if (!b) throw new Error("no root bulk")
        return b
      })
    root.then(warm, (e) => post({ type: "error", message: String(e?.message ?? e) }))
    return
  }
  if (d.type === "view") {
    pending = d.view
    run()
    return
  }
  if (d.type === "evict") for (const p of d.paths as string[]) sent.delete(p)
}
