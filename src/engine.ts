// Turns a MIDI file into short practice parts at three levels. The analysis itself lives in ./music.
import * as M from '@tonejs/midi'
import { fromMidi } from './music/import'
import { analyzeSong } from './music/analysis'
import { fingerHand } from './music/fingering'

type N = { n: number; t: number; d: number; h: 'R' | 'L'; f: number }
export interface Cfg { right?: number[]; left?: number[]; split?: number; easy?: 'L' }
const Midi = (M as any).Midi ?? (M as any).default.Midi
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
const fold = (p: number, lo: number, hi: number) => { while (p < lo) p += 12; while (p > hi) p -= 12; return p }

function shiftHand(notes: N[], lo: number, hi: number, min: number, max: number) {
  if (!notes.length) return notes
  const m = median(notes.map(x => x.n)), by = fold(m, lo, hi) - m
  return notes.map(x => ({ ...x, n: fold(x.n + by, min, max) }))
}
function finger(notes: N[]) {
  for (const h of ['R', 'L'] as const) {
    const by = new Map<number, N[]>()
    for (const x of notes) if (x.h === h) by.set(x.t, [...(by.get(x.t) ?? []), x])
    const gs = [...by.entries()].sort((a, b) => a[0] - b[0]).map(([t, l]) => ({ t, l: l.sort((a, b) => a.n - b.n) }))
    if (!gs.length) continue
    const res = fingerHand(gs.map(g => ({ start: g.t, end: g.t + Math.max(...g.l.map(x => x.d)), pitches: g.l.map(x => x.n) })), h)
    gs.forEach((g, i) => g.l.forEach((x, j) => { x.f = res[i]?.[j] ?? 0 }))
  }
  return notes
}
function dedupe(notes: N[]) {
  const seen = new Set<string>()
  return notes.sort((a, b) => a.t - b.t || a.n - b.n).filter(x => { const k = x.t.toFixed(3) + '/' + x.n; if (seen.has(k)) return false; seen.add(k); return true })
}
function line(notes: N[], top: boolean) {           // one note at a time
  const by = new Map<number, N>()
  for (const x of notes) { const o = by.get(x.t); if (!o || (top ? x.n > o.n : x.n < o.n)) by.set(x.t, x) }
  const l = [...by.values()].sort((a, b) => a.t - b.t).map(x => ({ ...x }))
  l.forEach((x, i) => { if (l[i + 1]) x.d = Math.min(x.d, l[i + 1].t - x.t) })
  return l
}

// Makes the full version fit two real hands: no crossing, no stretch over an octave, five notes at most.
function playable(notes: N[]) {
  const R = notes.filter(x => x.h === 'R'), L = notes.filter(x => x.h === 'L')
  const around = (l: N[], t: number) => l.filter(x => x.t > t - 1 && x.t <= t + 1)
  const crossings = () => R.filter(x => around(L, x.t).some(y => y.n >= x.n)).length
  if (R.length && L.length && crossings() > R.length * 0.03 && Math.max(...R.map(x => x.n)) <= 84) R.forEach(x => { x.n += 12 })
  for (let pass = 0; pass < 3; pass++) {
    for (const x of L) { const r = around(R, x.t); while (r.length && x.n >= Math.min(...r.map(y => y.n)) && x.n - 12 >= 36) x.n -= 12 }
    for (const x of R) { const l = around(L, x.t); while (l.length && x.n <= Math.max(...l.map(y => y.n)) && x.n + 12 <= 96) x.n += 12 }
    for (const [hand, l] of [['R', R], ['L', L]] as const) for (const t of new Set(l.map(x => x.t))) {
      const c = l.filter(x => x.t === t), edge = hand === 'R' ? Math.max(...c.map(x => x.n)) : Math.min(...c.map(x => x.n))
      for (const x of c) { if (hand === 'R') while (edge - x.n > 12) x.n += 12; else while (x.n - edge > 12) x.n -= 12 }
    }
  }
  const out: N[] = []
  for (const l of [R, L]) for (const t of [...new Set(l.map(x => x.t))]) {
    let c = l.filter(x => x.t === t).sort((a, b) => a.n - b.n).filter((x, i, a) => !i || a[i - 1].n !== x.n)
    while (c.length > 4) { const twin = c.findIndex((x, i) => i > 0 && i < c.length - 1 && c.some((y, j) => j !== i && y.n % 12 === x.n % 12)); c.splice(twin > 0 ? twin : Math.floor(c.length / 2), 1) }
    out.push(...c)
  }
  return out
}

export function build(bytes: Uint8Array | ArrayBuffer, cfg: Cfg = {}) {
  const src = fromMidi(new Midi(bytes))
  if (cfg.right || cfg.split) {
    const pick: any[] = []
    for (const x of src.notes) {
      const right = cfg.split ? x.pitch >= cfg.split || !!cfg.right?.includes(x.track) : cfg.right!.includes(x.track)
      if (!right && cfg.left && !cfg.left.includes(x.track)) continue
      pick.push({ ...x, track: right ? 0 : 1, channel: right ? 0 : 1 })
    }
    src.notes = pick
    src.tracks = ['Right hand', 'Left hand'].map((name, index) => ({ index, name, channel: index, program: 0, percussion: false }))
  }
  const a = analyzeSong(src)
  const all: (N & { role: string })[] = a.notes.map(x => ({ n: x.pitch, t: x.start, d: x.duration, h: x.hand, f: 0, role: x.role }))
  const R = all.filter(x => x.h === 'R'), L = all.filter(x => x.h === 'L')
  const mel = R.filter(x => x.role === 'melody')
  let tune: N[] = cfg.easy === 'L' || !R.length ? line(L, true) : line(mel.length >= R.length * 0.25 ? mel : R, true)
  tune = shiftHand(tune, 60, 79, 55, 96).map(x => ({ ...x, h: 'R' as const }))

  // Medium: the same tune plus one held bass note per half bar (only when it changes).
  const bass: N[] = []
  for (const m of a.measures) {
    const half = m.length >= 4 ? m.length / 2 : m.length
    for (let s = m.start; s < m.start + m.length - 1e-6; s += half) {
      const inside = L.filter(x => x.t >= s - 1e-6 && x.t < s + half - 1e-6)
      if (!inside.length) continue
      const low = inside.reduce((p, x) => (x.n < p.n ? x : p))
      const last = bass.at(-1)
      if (s > m.start && last && last.t >= m.start && last.n % 12 === low.n % 12) { last.d = m.length; continue }
      bass.push({ n: low.n, t: s, d: half, h: 'L', f: 0 })
    }
  }
  const lowBass = shiftHand(bass, 41, 52, 36, 54)
  const strip = ({ n, t, d, h, f }: N): N => ({ n, t, d, h, f })
  const full = [...shiftHand(R.map(strip), 55, 84, 48, 96), ...shiftHand(L.map(strip), 38, 59, 36, 83)]
  const levels = { easy: dedupe(tune.map(strip)), medium: dedupe([...tune.map(strip), ...lowBass]), full: dedupe(playable(full)) }
  for (const l of Object.values(levels)) finger(l)

  // Part size: the most bars that stay under ~14 tune notes and ~14 seconds.
  const bar = a.measures[0]?.length ?? 4
  let size = 1
  for (const s of [2, 4, 8]) {
    const counts: number[] = []
    for (let i = 0; i < a.measures.length; i += s) {
      const s0 = a.measures[i].start, e0 = s0 + bar * s, c = levels.easy.filter(x => x.t >= s0 && x.t < e0).length
      if (c) counts.push(c)
    }
    if (counts.length && counts.reduce((p, c) => p + c, 0) / counts.length <= 14 && bar * s * 60 / a.bpm <= 14.5) size = s
  }
  const r = (x: number) => Math.round(x * 1000) / 1000
  const out: any = {}
  for (const [k, notes] of Object.entries(levels)) {
    const parts: any[] = [], sigs = new Map<string, number>()
    for (let i = 0; i < a.measures.length; i += size) {
      const s0 = a.measures[i].start, last = a.measures[Math.min(i + size, a.measures.length) - 1], e0 = last.start + last.length
      const ns = notes.filter(x => x.t >= s0 - 1e-6 && x.t < e0 - 1e-6)
      if (!ns.length) continue
      const sig = ns.map(x => r(x.t - s0) + '.' + x.n + x.h).join()
      const same = sigs.get(sig) ?? -1
      if (same < 0) sigs.set(sig, parts.length)
      parts.push({ s: r(s0), e: r(e0), same })
    }
    out[k] = { parts, notes: notes.map(x => [x.n, r(x.t), r(x.d), x.h === 'R' ? 0 : 1, x.f]) }
  }
  return { bpm: Math.round(a.bpm), bar, key: a.key.name, levels: out }
}
