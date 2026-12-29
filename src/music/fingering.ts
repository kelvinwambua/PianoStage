import { isBlack } from './theory'
import type { Hand } from './types'

/**
 * Deterministic fingering via dynamic programming (Viterbi) over onset groups, using
 * Parncutt-style span tables. Left hand is solved as a mirrored right hand.
 */

// [minPractical, minComfortable, minRelaxed, maxRelaxed, maxComfortable, maxPractical]
// in semitones from the lower-numbered finger to the higher-numbered finger (right hand).
const SPANS: Record<string, number[]> = {
  '12': [-5, -3, 1, 5, 8, 10], '13': [-4, -2, 3, 7, 10, 12], '14': [-3, -1, 5, 9, 12, 14], '15': [-1, 1, 7, 10, 13, 15],
  '23': [1, 1, 1, 2, 3, 5], '24': [1, 1, 3, 4, 5, 7], '25': [2, 2, 5, 6, 8, 10],
  '34': [1, 1, 1, 2, 2, 4], '35': [1, 1, 3, 4, 5, 7], '45': [1, 1, 1, 2, 3, 5],
}
// Typical semitone distance of each finger from the thumb in a relaxed five-finger position.
const OFFSET = [0, 0, 2, 4, 5, 7]

export function pairCost(f1: number, f2: number, d: number) {
  if (f1 === f2) return d === 0 ? 0 : 5 + Math.abs(d) * 0.5
  const lo = Math.min(f1, f2), hi = Math.max(f1, f2)
  const span = f1 < f2 ? d : -d
  const [minP, minC, minR, maxR, maxC, maxP] = SPANS[`${lo}${hi}`]
  const thumb = lo === 1
  let cost = 0
  if (span < minP) cost += 10 * (minP - span)
  if (span > maxP) cost += 10 * (span - maxP)
  if (span < minC) cost += 2 * (minC - span)
  if (span > maxC) cost += 2 * (span - maxC)
  if (thumb && span < 0) cost += 1.5 + 0.5 * -span // thumb passes under / finger crosses over
  else if (span < minR) cost += (minR - span) * (thumb ? 0.6 : 1)
  if (span > maxR) cost += (span - maxR) * (thumb ? 1 : 2)
  return cost
}

function noteCost(finger: number, pitch: number, mirrored: boolean) {
  const black = isBlack(mirrored ? -pitch : pitch)
  let cost = finger === 4 ? 0.6 : finger === 5 ? 0.3 : 0
  if (black && finger === 1) cost += 1.5
  if (black && finger === 5) cost += 0.8
  return cost
}

export interface FingerGroup { start: number; end: number; pitches: number[] }

function combinations(n: number): number[][] {
  const result: number[][] = []
  const walk = (from: number, chosen: number[]) => {
    if (chosen.length === n) { result.push([...chosen]); return }
    for (let f = from; f <= 5; f++) walk(f + 1, [...chosen, f])
  }
  walk(1, [])
  return result
}
const COMBOS = [[], ...[1, 2, 3, 4, 5].map(combinations)]

/** Returns one finger (1–5, or 0 when a hand has more than five notes) per pitch, per group. */
export function fingerHand(groups: FingerGroup[], hand: Hand): number[][] {
  const mirrored = hand === 'L'
  // Mirror the left hand so ascending pitch always means "towards the little finger" is reversed.
  const ps = groups.map(g => [...g.pitches].sort((a, b) => a - b).map(p => (mirrored ? -p : p)).sort((a, b) => a - b))
  const states = ps.map(p => COMBOS[Math.min(5, p.length)] ?? [])
  const inner = ps.map((pitches, gi) => states[gi].map(fingers => {
    let cost = 0
    for (let i = 0; i < fingers.length; i++) cost += noteCost(fingers[i], pitches[i], mirrored)
    for (let i = 1; i < fingers.length; i++) {
      const span = pitches[i] - pitches[i - 1]
      cost += pairCost(fingers[i - 1], fingers[i], span) * 0.6
      // Chord shapes: use the fingers whose natural spacing matches the interval (a 5th → 1–5).
      cost += Math.abs(OFFSET[fingers[i]] - OFFSET[fingers[i - 1]] - span) * 0.6
    }
    return cost
  }))
  // Where the thumb sits: exact when the thumb plays, otherwise estimated from each finger's reach.
  const anchor = (pitches: number[], fingers: number[]) => {
    const thumb = fingers.indexOf(1)
    if (thumb >= 0) return pitches[thumb]
    return fingers.reduce((s, f, i) => s + pitches[i] - OFFSET[f], 0) / Math.max(1, fingers.length)
  }
  const transition = (a: number, sa: number, b: number, sb: number) => {
    const fa = states[a][sa], fb = states[b][sb]
    let cost: number
    if (fa.length === 1 && fb.length === 1) cost = pairCost(fa[0], fb[0], ps[b][0] - ps[a][0])
    else {
      cost = 0.5 * Math.abs(anchor(ps[a], fa) - anchor(ps[b], fb))
      // A finger that must leap to a new key without time to release is awkward —
      // unless the whole hand moves as a block keeping its shape (parallel chords).
      const sameShape = fa.length === fb.length && fa.every((f, i) => f === fb[i])
      for (let i = 0; i < fa.length && !sameShape; i++) {
        const j = fb.indexOf(fa[i])
        if (j >= 0 && ps[b][j] !== ps[a][i]) cost += 1
      }
    }
    const gap = groups[b].start - groups[a].end
    if (gap >= 2) cost *= 0.1
    else if (gap >= 0.5) cost *= 0.35
    return cost
  }
  const n = groups.length
  if (!n) return []
  const score: number[][] = [inner[0].slice()]
  const back: number[][] = [inner[0].map(() => -1)]
  for (let g = 1; g < n; g++) {
    score.push([]); back.push([])
    for (let s = 0; s < states[g].length; s++) {
      let best = Infinity, arg = 0
      for (let t = 0; t < states[g - 1].length; t++) {
        const value = score[g - 1][t] + transition(g - 1, t, g, s)
        if (value < best) { best = value; arg = t }
      }
      score[g][s] = best + inner[g][s]
      back[g][s] = arg
    }
  }
  const choice = new Array<number>(n)
  choice[n - 1] = score[n - 1].indexOf(Math.min(...score[n - 1]))
  for (let g = n - 1; g > 0; g--) choice[g - 1] = back[g][choice[g]]
  return groups.map((group, g) => {
    const sorted = [...group.pitches].sort((a, b) => a - b)
    const fingers = states[g][choice[g]] ?? []
    // Map back from the mirrored order to the original pitch order.
    const byPitch = new Map<number, number>()
    const ordered = mirrored ? [...sorted].reverse() : sorted
    ordered.slice(0, 5).forEach((p, i) => byPitch.set(p, fingers[i] ?? 0))
    return group.pitches.map(p => byPitch.get(p) ?? 0)
  })
}
