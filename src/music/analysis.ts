import { fingerHand } from './fingering'
import { estimateKey, identifyChord, isBlack, pc, prefersFlats, programFamily } from './theory'
import type {
  Hand, HandSplitInfo, HarmonySpan, Measure, MeterPoint, Motif, NoteEvent, OnsetGroup, Phrase, Section,
  SongAnalysis, SourceNote, SourceSong,
} from './types'

export const ANALYSIS_VERSION = 1
const EPS = 1e-6

type WorkNote = SourceNote & { hand?: Hand }

// ─── 1. Cleaning ──────────────────────────────────────────────────────────────

interface Cleaned { notes: WorkNote[]; warnings: string[]; melodyTrack: number | null; bassTrack: number | null }

function trackStats(notes: SourceNote[]) {
  const stats = new Map<number, { count: number; mean: number; poly: number }>()
  const byTrack = new Map<number, SourceNote[]>()
  for (const note of notes) byTrack.set(note.track, [...(byTrack.get(note.track) ?? []), note])
  for (const [track, list] of byTrack) {
    const starts = new Map<number, number>()
    for (const note of list) starts.set(Math.round(note.start * 48), (starts.get(Math.round(note.start * 48)) ?? 0) + 1)
    stats.set(track, {
      count: list.length,
      mean: list.reduce((s, n) => s + n.pitch, 0) / list.length,
      poly: list.length / starts.size,
    })
  }
  return stats
}

export function cleanNotes(song: SourceSong): Cleaned {
  const warnings: string[] = []
  const percussion = new Set(song.tracks.filter(t => t.percussion).map(t => t.index))
  let notes: WorkNote[] = song.notes.filter(n => !percussion.has(n.track) && n.channel !== 9)
  if (notes.length < song.notes.length) warnings.push(`Removed ${song.notes.length - notes.length} percussion notes.`)
  const before = notes.length
  notes = notes.filter(n => n.pitch >= 21 && n.pitch <= 108 && n.duration > 0.01 && n.velocity > 0.02)
  // Transcription ghosts: very short and very quiet.
  if (song.timing === 'estimated') notes = notes.filter(n => !(n.duration < 0.12 && n.velocity < 0.25))
  if (notes.length < before) warnings.push(`Ignored ${before - notes.length} out-of-range, silent or ghost notes.`)

  // Ensemble MIDI: reduce to a playable piano texture (melody + bass) unless piano tracks dominate.
  let melodyTrack: number | null = null, bassTrack: number | null = null
  const trackIds = [...new Set(notes.map(n => n.track))]
  if (trackIds.length > 2) {
    const program = (t: number) => song.tracks[t]?.program ?? -1
    const pianoNotes = notes.filter(n => programFamily(program(n.track)) === 'piano').length
    const unknown = trackIds.every(t => program(t) < 0)
    if (!unknown && pianoNotes / notes.length < 0.5) {
      const stats = trackStats(notes)
      const name = (t: number) => song.tracks[t]?.name ?? `Track ${t + 1}`
      const melodic = trackIds
        .map(t => {
          const s = stats.get(t)!
          const register = s.mean >= 55 && s.mean <= 84 ? 1 : 0.35
          const vocal = /vocal|voice|melody|lead|sing/i.test(name(t)) ? 2 : 1
          return { t, score: s.count * register * vocal / Math.max(1, s.poly) ** 2 }
        })
        .sort((a, b) => b.score - a.score)
      melodyTrack = melodic[0].t
      const bassCandidates = trackIds.filter(t => t !== melodyTrack)
        .map(t => ({ t, s: stats.get(t)!, bass: programFamily(program(t)) === 'bass' || /bass/i.test(name(t)) }))
        .sort((a, b) => Number(b.bass) - Number(a.bass) || a.s.mean - b.s.mean)
      bassTrack = bassCandidates[0]?.t ?? null
      const keep = new Set([melodyTrack, bassTrack].filter((t): t is number => t !== null))
      notes = notes.filter(n => keep.has(n.track))
      warnings.push(`This is a ${trackIds.length}-instrument arrangement. Soloist reduced it to a piano part: melody from “${name(melodyTrack)}”${bassTrack !== null ? ` and bass from “${name(bassTrack)}”` : ''}.`)
    } else if (!unknown) {
      const pianoTracks = new Set(trackIds.filter(t => programFamily(program(t)) === 'piano'))
      const dropped = notes.filter(n => !pianoTracks.has(n.track)).length
      if (dropped) {
        notes = notes.filter(n => pianoTracks.has(n.track))
        warnings.push(`Kept the piano tracks and set aside ${dropped} notes from other instruments.`)
      }
    }
  }

  // Doublings (same pitch, same moment) and overlaps of the same key.
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch || b.duration - a.duration)
  const result: WorkNote[] = []
  const lastByPitch = new Map<number, WorkNote>()
  let merged = 0
  for (const note of notes) {
    const previous = lastByPitch.get(note.pitch)
    if (previous && note.start - previous.start < 0.06) {
      previous.duration = Math.max(previous.duration, note.duration)
      previous.velocity = Math.max(previous.velocity, note.velocity)
      if (note.track === melodyTrack) previous.track = note.track
      merged++
      continue
    }
    if (previous && previous.start + previous.duration > note.start) previous.duration = Math.max(0.05, note.start - previous.start)
    const copy = { ...note }
    lastByPitch.set(note.pitch, copy)
    result.push(copy)
  }
  if (merged) warnings.push(`Merged ${merged} doubled notes.`)
  return { notes: result, warnings, melodyTrack, bassTrack }
}

// ─── 2. Time grid ─────────────────────────────────────────────────────────────

const GRIDS: { label: string; points: number[] }[] = [
  { label: 'quarter notes', points: [0] },
  { label: 'eighth notes', points: [0, 1 / 2] },
  { label: 'eighth-note triplets', points: [0, 1 / 3, 2 / 3] },
  { label: 'sixteenth notes', points: [0, 1 / 4, 1 / 2, 3 / 4] },
  { label: 'sixteenths and triplets', points: [0, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4] },
  { label: 'sixteenth-note triplets', points: [0, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4, 5 / 6] },
  { label: 'thirty-second notes', points: [0, 1 / 8, 1 / 6, 1 / 4, 1 / 3, 3 / 8, 1 / 2, 5 / 8, 2 / 3, 3 / 4, 5 / 6, 7 / 8] },
]

function snap(value: number, points: number[]) {
  const whole = Math.floor(value)
  const frac = value - whole
  let best = 0, error = Infinity
  for (const p of [...points, 1]) {
    const e = Math.abs(frac - p)
    if (e < error) { error = e; best = p }
  }
  return { value: whole + best, error }
}

export function chooseGrid(starts: number[], tolerance: number) {
  let chosen = GRIDS[GRIDS.length - 1], chosenError = Infinity
  for (const grid of GRIDS) {
    const errors = starts.map(v => snap(v, grid.points).error)
    const error = errors.reduce((s, v) => s + v, 0) / Math.max(1, starts.length)
    // A grid must fit essentially every onset: a handful of eighths must not vanish into quarters.
    const outliers = errors.filter(e => e > tolerance * 1.5).length / Math.max(1, starts.length)
    if (error <= tolerance && outliers <= 0.005) { chosen = grid; chosenError = error; break }
    if (grid === GRIDS[GRIDS.length - 1]) chosenError = error
  }
  const step = Math.min(...chosen.points.map((p, i, all) => (all[i + 1] ?? 1) - p))
  return { grid: chosen, meanError: chosenError, step }
}

function quantize(notes: WorkNote[], timing: SourceSong['timing']) {
  const starts = notes.map(n => n.start)
  let choice = chooseGrid(starts, timing === 'metric' ? 0.012 : 0.06)
  // Metric files recorded from a live performance are not on any grid: treat them like audio.
  if (choice.meanError > 0.012) choice = chooseGrid(starts, 0.06)
  const { grid, meanError, step } = choice
  for (const note of notes) {
    const end = note.start + note.duration
    note.start = Math.max(0, snap(note.start, grid.points).value)
    note.duration = Math.max(step, snap(end, grid.points).value - note.start)
  }
  return { step, label: grid.label, meanError: Math.round(meanError * 1000) / 1000 }
}

// ─── 3. Measures ──────────────────────────────────────────────────────────────

export function buildMeasures(meters: MeterPoint[], pickupBeats: number, totalBeats: number) {
  const list = (meters.length ? [...meters] : [{ beat: 0, numerator: 4, denominator: 4 }]).sort((a, b) => a.beat - b.beat)
  const measures: Omit<Measure, 'difficulty' | 'factors' | 'noteCount'>[] = []
  const meterAt = (beat: number) => [...list].reverse().find(m => m.beat <= beat + EPS) ?? list[0]
  let beat = 0
  if (pickupBeats > EPS) {
    const m = meterAt(0)
    measures.push({ index: 0, start: 0, length: pickupBeats, numerator: m.numerator, denominator: m.denominator })
    beat = pickupBeats
  }
  while (beat < totalBeats - EPS || measures.length === 0) {
    const m = meterAt(beat)
    let length = (m.numerator * 4) / m.denominator
    const next = list.find(x => x.beat > beat + EPS)
    if (next && next.beat < beat + length - EPS) length = next.beat - beat
    measures.push({ index: measures.length, start: beat, length, numerator: m.numerator, denominator: m.denominator })
    beat += length
    if (measures.length > 5000) break
  }
  return measures
}

function measureIndexOf(measures: { start: number }[], beat: number) {
  let lo = 0, hi = measures.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measures[mid].start <= beat + EPS) lo = mid
    else hi = mid - 1
  }
  return lo
}

// ─── 4. Hands ─────────────────────────────────────────────────────────────────

const RIGHT_NAME = /right|\brh\b|treble|upper|melody|lead|vocal|voice|sopran|primo/i
const LEFT_NAME = /left|\blh\b|bass|lower|accomp|secondo/i

function clusters(notes: WorkNote[]) {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const result: WorkNote[][] = []
  for (const note of sorted) {
    const last = result.at(-1)
    if (last && Math.abs(last[0].start - note.start) < EPS) last.push(note)
    else result.push([note])
  }
  return result
}

/** Register / voice-leading split of one stream into two hands. */
export function splitByRegister(notes: WorkNote[]) {
  const pitches = notes.map(n => n.pitch).sort((a, b) => a - b)
  if (!pitches.length) return
  // Two-means initialisation of the hand centres.
  let lowC = pitches[Math.floor(pitches.length * 0.2)], highC = pitches[Math.floor(pitches.length * 0.8)]
  for (let iteration = 0; iteration < 10; iteration++) {
    const mid = (lowC + highC) / 2
    const low = pitches.filter(p => p < mid), high = pitches.filter(p => p >= mid)
    if (!low.length || !high.length) break
    lowC = low.reduce((s, p) => s + p, 0) / low.length
    highC = high.reduce((s, p) => s + p, 0) / high.length
  }
  // A narrow piece (a melody alone) belongs to one hand.
  if (highC - lowC < 9) {
    const hand: Hand = (lowC + highC) / 2 >= 55 ? 'R' : 'L'
    for (const note of notes) note.hand = hand
    return
  }
  let posR = Math.max(highC, 60), posL = Math.min(lowC, 57)
  let lastR = -Infinity, lastL = -Infinity
  let countR = 1, countL = 1
  const held: WorkNote[] = []
  for (const group of clusters(notes)) {
    const start = group[0].start
    for (let i = held.length - 1; i >= 0; i--) if (held[i].start + held[i].duration <= start + EPS) held.splice(i, 1)
    const heldR = held.filter(n => n.hand === 'R').map(n => n.pitch)
    const heldL = held.filter(n => n.hand === 'L').map(n => n.pitch)
    let bestK = 0, bestCost = Infinity
    for (let k = 0; k <= group.length; k++) {
      const left = group.slice(0, k).map(n => n.pitch), right = group.slice(k).map(n => n.pitch)
      let cost = 0
      for (const [hand, list, heldList, pos, last] of [['L', left, heldL, posL, lastL], ['R', right, heldR, posR, lastR]] as const) {
        if (!list.length) continue
        const all = [...list, ...heldList]
        const span = Math.max(...all) - Math.min(...all)
        const ownSpan = Math.max(...list) - Math.min(...list)
        if (ownSpan > 12) cost += 8 * (ownSpan - 12)
        if (span > 14) cost += 2 * (span - 14)
        if (all.length > 5) cost += 30
        const mean = list.reduce((s, p) => s + p, 0) / list.length
        const recency = Math.exp(-(start - last) / 8)
        // Voice-leading: the right hand follows its top line, the left hand its bass line.
        const edge = hand === 'R' ? Math.max(...list) : Math.min(...list)
        cost += Math.abs(edge - pos) * (0.25 + 0.5 * recency)
        if (hand === 'R' && mean < 53) cost += (53 - mean) * 0.6
        if (hand === 'L' && mean > 69) cost += (mean - 69) * 0.6
      }
      // Leaving a recently active hand idle while the other grabs a whole chord is unlikely.
      if (group.length >= 2 && !left.length) cost += 3 * Math.exp(-(start - lastL) / 4)
      if (group.length >= 2 && !right.length) cost += 3 * Math.exp(-(start - lastR) / 4)
      for (const list of [left, right]) if (list.length >= 3 && Math.max(...list) - Math.min(...list) > 9) cost += (Math.max(...list) - Math.min(...list) - 9) * 0.8
      // Split where the pitch gap is widest.
      if (left.length && right.length) cost += Math.max(0, 12 - (right[0] - left[left.length - 1])) * 0.25
      // Texture continuity: a hand that has been playing single notes (or dyads) tends to keep doing so.
      if (left.length) cost += Math.abs(left.length - countL) * 0.9
      if (right.length) cost += Math.abs(right.length - countR) * 0.9
      // Hands should not cross: the left hand's top may not exceed held right-hand notes.
      if (left.length && heldR.length && Math.max(...left) > Math.min(...heldR)) cost += 6
      if (right.length && heldL.length && Math.min(...right) < Math.max(...heldL)) cost += 6
      if (cost < bestCost) { bestCost = cost; bestK = k }
    }
    group.forEach((note, i) => { note.hand = i < bestK ? 'L' : 'R'; held.push(note) })
    const left = group.slice(0, bestK), right = group.slice(bestK)
    if (left.length) { posL = 0.5 * posL + 0.5 * left[0].pitch; lastL = start; countL = 0.7 * countL + 0.3 * left.length }
    if (right.length) { posR = 0.5 * posR + 0.5 * right[right.length - 1].pitch; lastR = start; countR = 0.7 * countR + 0.3 * right.length }
  }
}

function assignHands(song: SourceSong, cleaned: Cleaned): HandSplitInfo {
  const notes = cleaned.notes
  const byKey = (key: (n: WorkNote) => number) => {
    const map = new Map<number, WorkNote[]>()
    for (const note of notes) map.set(key(note), [...(map.get(key(note)) ?? []), note])
    return map
  }
  let groups = byKey(n => n.track)
  let method: HandSplitInfo['method'] = 'tracks'
  if (groups.size === 1) {
    const channels = byKey(n => n.channel)
    if (channels.size > 1) { groups = channels; method = 'channels' }
  }
  const finish = (detail: string): HandSplitInfo => {
    const range = (hand: Hand): [number, number] | null => {
      const ps = notes.filter(n => n.hand === hand).map(n => n.pitch)
      return ps.length ? [Math.min(...ps), Math.max(...ps)] : null
    }
    return { method, detail, ranges: { R: range('R'), L: range('L') } }
  }
  if (cleaned.melodyTrack !== null) {
    for (const note of notes) note.hand = note.track === cleaned.melodyTrack ? 'R' : 'L'
    return finish('Melody instrument → right hand, bass instrument → left hand.')
  }
  if (groups.size >= 2) {
    const name = (key: number) => (method === 'tracks' ? song.tracks[key]?.name : '') ?? ''
    const entries = [...groups.entries()].map(([key, list]) => ({ key, list, mean: list.reduce((s, n) => s + n.pitch, 0) / list.length }))
    const named = entries.every(e => RIGHT_NAME.test(name(e.key)) !== LEFT_NAME.test(name(e.key)))
      && entries.some(e => RIGHT_NAME.test(name(e.key))) && entries.some(e => LEFT_NAME.test(name(e.key)))
    if (named) {
      for (const e of entries) for (const note of e.list) note.hand = RIGHT_NAME.test(name(e.key)) ? 'R' : 'L'
      method = 'track-names'
    } else {
      // Order parts by register; upper parts → right hand, lower → left (SATB → SA | TB).
      entries.sort((a, b) => b.mean - a.mean)
      const split = Math.ceil(entries.length / 2)
      entries.forEach((e, i) => e.list.forEach(note => { note.hand = i < split ? 'R' : 'L' }))
    }
    // Validate: if the "hands" cross constantly, they are voices, not hands.
    let crossed = 0, compared = 0
    for (const group of clusters(notes)) {
      const r = group.filter(n => n.hand === 'R').map(n => n.pitch), l = group.filter(n => n.hand === 'L').map(n => n.pitch)
      if (r.length && l.length) { compared++; if (Math.min(...r) < Math.max(...l)) crossed++ }
    }
    if (compared > 8 && crossed / compared > 0.25) {
      method = 'register'
      splitByRegister(notes)
      return finish('Parts crossed too often to be hands, so Soloist split by register and voice-leading.')
    }
    return finish(method === 'track-names'
      ? 'Tracks are labelled for each hand.'
      : `${groups.size} ${method === 'channels' ? 'channels' : 'tracks/staves'} assigned to hands by register.`)
  }
  method = 'register'
  splitByRegister(notes)
  return finish('Single part split into hands by register and voice-leading.')
}

// ─── 5. Similarity helpers ────────────────────────────────────────────────────

function measureSignature(notes: NoteEvent[], measure: Measure) {
  const rel = (n: NoteEvent) => Math.round((n.start - measure.start) * 24)
  const full = notes.map(n => `${n.hand}${n.pitch}@${rel(n)}:${Math.round(n.duration * 12)}`).sort().join(' ')
  const melody = notes.filter(n => n.role === 'melody').sort((a, b) => a.start - b.start)
  const mel = melody.map(n => `${n.pitch}@${rel(n)}`).join(' ')
  const contour = melody.map((n, i) => `${i ? n.pitch - melody[i - 1].pitch : 0}@${rel(n)}`).join(' ')
  const set = new Set(notes.map(n => `${n.pitch}@${rel(n)}`))
  return { full, mel, contour, set, empty: notes.length === 0 }
}
type Signature = ReturnType<typeof measureSignature>

function measureSimilarity(a: Signature, b: Signature) {
  if (a.empty && b.empty) return 1
  if (a.empty || b.empty) return 0
  if (a.full === b.full) return 1
  let score = 0
  if (a.mel && a.mel === b.mel) score = 0.8
  else if (a.contour && a.contour === b.contour) score = 0.6
  let shared = 0
  for (const x of a.set) if (b.set.has(x)) shared++
  const jaccard = shared / (a.set.size + b.set.size - shared)
  return Math.max(score, jaccard * 0.9)
}

// ─── 6. Main analysis ─────────────────────────────────────────────────────────

export function analyzeSong(song: SourceSong): SongAnalysis {
  const cleaned = cleanNotes(song)
  const warnings = [...cleaned.warnings]
  if (!cleaned.notes.length) throw new Error('No playable piano notes were found in this file.')
  const work = cleaned.notes
  const grid = quantize(work, song.timing)
  if (song.timing === 'estimated') warnings.push('Tempo, meter and rhythm were estimated from audio. Listen first and expect some rhythmic approximations.')

  // Tempo: duration-weighted dominant tempo.
  const tempos = song.tempos.length ? [...song.tempos].sort((a, b) => a.beat - b.beat) : [{ beat: 0, bpm: 100 }]
  const lastBeat = Math.max(...work.map(n => n.start + n.duration))
  const weights = new Map<number, number>()
  tempos.forEach((t, i) => {
    const span = Math.max(0, (tempos[i + 1]?.beat ?? lastBeat) - t.beat)
    const key = Math.round(t.bpm)
    weights.set(key, (weights.get(key) ?? 0) + span)
  })
  const bpm = Math.max(30, Math.min(240, [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0]))
  if (weights.size > 2) warnings.push('The file changes tempo; lessons use its main tempo.')

  // Measures, with leading empty measures trimmed.
  let meters = song.meters
  let pickup = song.pickupBeats
  let measures = buildMeasures(meters, pickup, lastBeat)
  const firstOnset = Math.min(...work.map(n => n.start))
  const firstMeasure = measureIndexOf(measures, firstOnset)
  if (firstMeasure > 0) {
    const shift = measures[firstMeasure].start
    for (const note of work) note.start -= shift
    meters = meters.map(m => ({ ...m, beat: Math.max(0, m.beat - shift) }))
    pickup = 0
    measures = buildMeasures(meters, pickup, lastBeat - shift)
  }
  const totalBeats = Math.max(...work.map(n => n.start + n.duration))
  measures = buildMeasures(meters, pickup, totalBeats)

  const hands = assignHands(song, cleaned)

  // Notes, onset groups, roles.
  work.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const notes: NoteEvent[] = work.map((n, id) => ({
    id, pitch: n.pitch, start: n.start, duration: n.duration, velocity: n.velocity, hand: n.hand ?? 'R',
    role: 'harmony', track: n.track, measure: measureIndexOf(measures, n.start), groupId: -1, finger: 0,
  }))
  const indexOf = new Map(work.map((n, i) => [n, i]))
  const groups: OnsetGroup[] = []
  for (const hand of ['R', 'L'] as const) {
    for (const cluster of clusters(work.filter(n => n.hand === hand) as WorkNote[])) {
      const events = cluster.map(c => notes[indexOf.get(c)!])
      const group: OnsetGroup = { id: groups.length, hand, start: events[0].start, noteIds: events.map(e => e.id), pitches: events.map(e => e.pitch) }
      events.forEach(e => { e.groupId = group.id })
      groups.push(group)
    }
  }
  groups.sort((a, b) => a.start - b.start || (a.hand === 'L' ? -1 : 1))
  const remap = new Map(groups.map((g, i) => [g.id, i]))
  groups.forEach((g, i) => { g.id = i })
  notes.forEach(n => { n.groupId = remap.get(n.groupId) ?? -1 })

  let melodyHolder: NoteEvent | null = null
  let bassHolder: NoteEvent | null = null
  for (const group of groups) {
    const events = group.noteIds.map(id => notes[id]).sort((a, b) => a.pitch - b.pitch)
    if (group.hand === 'L') {
      // A note entering above a still-held bass note is an inner voice.
      if (bassHolder && bassHolder.start + bassHolder.duration > group.start + EPS && bassHolder.pitch < events[0].pitch) continue
      events[0].role = 'bass'
      bassHolder = events[0]
      continue
    }
    const top = events[events.length - 1]
    // An inner voice under a still-sounding higher melody note is harmony, not melody.
    if (melodyHolder && melodyHolder.start + melodyHolder.duration > group.start + EPS && melodyHolder.pitch > top.pitch + 2) continue
    top.role = 'melody'
    melodyHolder = top
  }
  const rightCount = notes.filter(n => n.hand === 'R').length
  if (rightCount < notes.length * 0.1) {
    for (const group of groups.filter(g => g.hand === 'L')) {
      const top = group.noteIds.map(id => notes[id]).sort((a, b) => b.pitch - a.pitch)[0]
      top.role = 'melody'
    }
  }

  // Fingering per hand.
  for (const hand of ['R', 'L'] as const) {
    const handGroups = groups.filter(g => g.hand === hand)
    const fingers = fingerHand(handGroups.map(g => ({
      start: g.start, pitches: g.pitches,
      end: Math.max(...g.noteIds.map(id => notes[id].start + notes[id].duration)),
    })), hand)
    handGroups.forEach((g, gi) => g.noteIds.forEach((id, i) => { notes[id].finger = fingers[gi][i] }))
  }

  const key = estimateKey(notes)
  const flats = prefersFlats(key)

  // Difficulty per measure.
  const notesByMeasure: NoteEvent[][] = measures.map(() => [])
  for (const note of notes) notesByMeasure[note.measure]?.push(note)
  const groupsByMeasure: OnsetGroup[][] = measures.map(() => [])
  for (const group of groups) groupsByMeasure[measureIndexOf(measures, group.start)]?.push(group)
  const fullMeasures: Measure[] = measures.map(m => {
    const factors = new Set<string>()
    const handScore = (hand: Hand) => {
      const gs = groupsByMeasure[m.index].filter(g => g.hand === hand)
      const ns = notesByMeasure[m.index].filter(n => n.hand === hand)
      if (!gs.length) return 0
      const seconds = (m.length * 60) / bpm
      const rate = gs.length / seconds
      const poly = Math.max(...gs.map(g => g.pitches.length))
      const range = Math.max(...ns.map(n => n.pitch)) - Math.min(...ns.map(n => n.pitch))
      const line = gs.map(g => (hand === 'R' ? Math.max(...g.pitches) : Math.min(...g.pitches)))
      let leaps = 0
      for (let i = 1; i < line.length; i++) if (Math.abs(line[i] - line[i - 1]) >= 7) leaps++
      const offbeat = gs.filter(g => Math.abs((g.start - m.start) * 2 - Math.round((g.start - m.start) * 2)) > 0.01).length / gs.length
      const black = ns.filter(n => isBlack(n.pitch)).length / ns.length
      let crossings = 0
      const singles = gs.filter(g => g.pitches.length === 1).map(g => notes[g.noteIds[0]])
      for (let i = 1; i < singles.length; i++) {
        const a = singles[i - 1], b = singles[i], up = (b.pitch - a.pitch) * (hand === 'R' ? 1 : -1)
        if ((b.finger === 1 && a.finger > 1 && up > 0) || (a.finger === 1 && b.finger > 1 && up < 0)) crossings++
      }
      if (rate > 3) factors.add('fast notes')
      if (poly >= 3) factors.add('chords')
      if (range > 9) factors.add('position shifts')
      if (leaps >= 2) factors.add('leaps')
      if (offbeat > 0.3) factors.add('syncopation / sixteenths')
      if (black > 0.4) factors.add('black keys')
      if (crossings) factors.add('thumb crossings')
      const s = Math.min(1, Math.max(0, (rate - 1) / 3)) * 3
        + Math.min(1, (poly - 1) / 3) * 1.5
        + Math.min(1, Math.max(0, (range - 7) / 10)) * 1.5
        + Math.min(1, leaps / 3)
        + Math.min(1, offbeat * 2) * 1.2
        + Math.min(1, black * 2) * 0.6
        + Math.min(1, crossings / 3) * 0.7
      return Math.min(10, Math.round((1 + s) * 10) / 10)
    }
    const R = handScore('R'), L = handScore('L')
    const starts = (hand: Hand) => new Set(groupsByMeasure[m.index].filter(g => g.hand === hand).map(g => Math.round(g.start * 48)))
    const rs = starts('R'), ls = starts('L')
    let independent = 0
    for (const s of rs) if (!ls.has(s)) independent++
    for (const s of ls) if (!rs.has(s)) independent++
    const independence = rs.size && ls.size ? independent / (rs.size + ls.size) : 0
    if (independence > 0.4) factors.add('hand independence')
    const both = Math.min(10, Math.round((Math.max(R, L) + 0.3 * Math.min(R, L) + 1.5 * independence) * 10) / 10)
    return {
      ...m, difficulty: { R, L, both }, factors: [...factors],
      noteCount: { R: notesByMeasure[m.index].filter(n => n.hand === 'R').length, L: notesByMeasure[m.index].filter(n => n.hand === 'L').length },
    }
  })

  const phrases = findPhrases(fullMeasures, notesByMeasure, notes, key.tonic)
  const sections = findSections(phrases, fullMeasures, notesByMeasure)
  const motifs = findMotifs(notes, fullMeasures)
  const harmony = findHarmony(notes, fullMeasures, flats)

  const summarize = (values: number[]) => {
    const sorted = values.filter(v => v > 0).sort((a, b) => a - b)
    if (!sorted.length) return 0
    const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]
    const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length
    return Math.round((0.7 * p90 + 0.3 * mean) * 10) / 10
  }
  const overall = summarize(fullMeasures.map(m => m.difficulty.both))
  const distinctMeters = [...new Set(meters.map(m => `${m.numerator}/${m.denominator}`))]
  if (distinctMeters.length > 1) warnings.push(`The meter changes (${distinctMeters.join(', ')}).`)
  return {
    version: ANALYSIS_VERSION,
    bpm,
    meterLabel: distinctMeters[0] ?? '4/4',
    pickupBeats: pickup,
    durationBeats: totalBeats,
    grid,
    notes,
    groups,
    measures: fullMeasures,
    phrases,
    sections,
    motifs,
    harmony,
    key,
    hands,
    difficulty: {
      overall,
      R: summarize(fullMeasures.map(m => m.difficulty.R)),
      L: summarize(fullMeasures.map(m => m.difficulty.L)),
      label: overall <= 3.5 ? 'Beginner' : overall <= 5.5 ? 'Early intermediate' : overall <= 7.5 ? 'Intermediate' : 'Advanced',
    },
    warnings,
  }
}

// ─── 7. Phrases ───────────────────────────────────────────────────────────────

const LENGTH_COST: Record<number, number> = { 1: 2.6, 2: 1.0, 3: 1.3, 4: 0, 5: 1.5, 6: 1.0, 7: 1.7, 8: 0.35 }

export function findPhrases(measures: Measure[], byMeasure: NoteEvent[][], notes: NoteEvent[], tonic: number): Phrase[] {
  const M = measures.length
  const melody = notes.filter(n => n.role === 'melody').sort((a, b) => a.start - b.start)
  const signatures = measures.map(m => measureSignature(byMeasure[m.index], m))
  const durations = melody.map(n => n.duration).sort((a, b) => a - b)
  const medianDuration = durations[Math.floor(durations.length / 2)] ?? 1
  // Staccato styles (ragtime, funk) have rests everywhere; only unusually long rests mark phrases.
  const gaps = melody.slice(1).map((n, i) => Math.max(0, n.start - melody[i].start - melody[i].duration)).sort((a, b) => a - b)
  const typicalGap = gaps[Math.floor(gaps.length * 0.75)] ?? 0
  const bassAt = (beat: number) => notes.filter(n => n.hand === 'L' && n.start <= beat && n.start + n.duration > beat - 0.5).sort((a, b) => a.pitch - b.pitch)[0]

  const raw = new Array(M + 1).fill(0)
  for (let b = 1; b < M; b++) {
    const boundary = measures[b].start
    const last = [...melody].reverse().find(n => n.start < boundary - EPS)
    const first = melody.find(n => n.start >= boundary - EPS)
    let s = 0
    if (signatures[b - 1].empty || signatures[b].empty) s += 2
    if (last && first) {
      const gap = first.start - (last.start + last.duration)
      if (gap >= 0.5 - EPS && gap > typicalGap * 2 + EPS) s += Math.min(1.5, 0.5 + (gap / measures[b - 1].length) * 2)
      if (last.duration >= Math.max(1.5, medianDuration * 2) - EPS) s += 1
      else {
        const previous = melody[melody.indexOf(last) - 1]
        if (previous && last.duration >= 1 - EPS && last.duration > previous.duration * 1.4) s += 0.5
      }
      const previous = melody[melody.indexOf(last) - 1]
      if (previous && first.start - last.start >= 2 * (last.start - previous.start) - EPS) s += 0.4
      if (Math.abs(first.pitch - last.pitch) >= 7) s += 0.3
      if ([0, 4, 7].includes(pc(last.pitch - tonic)) && last.duration >= 1) s += 0.3
      const bass = bassAt(last.start)
      if (bass && pc(bass.pitch) === pc(tonic)) s += 0.3
    }
    const sounding = byMeasure[b - 1].some(n => n.start + n.duration >= boundary - 0.25)
    if (!sounding && !signatures[b - 1].empty) s += 0.5
    raw[b] = s
  }
  // Parallelism: a boundary is likelier where earlier phrase-opening material returns.
  const strength = [...raw]
  for (let b = 2; b < M; b++) {
    let parallel = 0
    for (let k = 0; k < b - 1; k++) {
      if (k !== 0 && raw[k] < 1) continue
      const s1 = measureSimilarity(signatures[b], signatures[k])
      const s2 = b + 1 < M && k + 1 < b ? measureSimilarity(signatures[b + 1], signatures[k + 1]) : s1
      parallel = Math.max(parallel, (s1 + s2) / 2)
    }
    if (parallel >= 0.75) strength[b] += 0.9 * parallel
  }
  // Hypermeter: phrases in popular and classical music overwhelmingly group bars in 2s and 4s.
  const pickup = measures[0] && measures[1] && measures[0].length < measures[1].length - EPS ? 1 : 0
  for (let b = 1; b < M; b++) {
    const position = b - pickup
    if (position > 0 && position % 4 === 0) strength[b] += 0.8
    else if (position > 0 && position % 2 === 0) strength[b] += 0.25
  }
  strength[M] = 3

  // Dynamic programming over phrase lengths.
  const best = new Array(M + 1).fill(Infinity), from = new Array(M + 1).fill(-1)
  best[0] = 0
  for (let j = 1; j <= M; j++) {
    for (let i = Math.max(0, j - 9); i < j; i++) {
      if (!Number.isFinite(best[i])) continue
      const length = j - i - (i === 0 ? pickup : 0)
      const lengthCost = length <= 0 ? 3 : LENGTH_COST[length] ?? 3
      const cost = best[i] + lengthCost - strength[j]
      if (cost < best[j]) { best[j] = cost; from[j] = i }
    }
  }
  const cuts: [number, number][] = []
  for (let j = M; j > 0; j = from[j]) cuts.unshift([from[j], j])
  // Fold rest-only phrases into their neighbour.
  const ranges: [number, number][] = []
  for (const [a, b] of cuts) {
    const empty = signatures.slice(a, b).every(s => s.empty)
    if (empty && ranges.length) ranges[ranges.length - 1][1] = b
    else if (empty) ranges.push([a, b])
    else if (ranges.length && signatures.slice(ranges[ranges.length - 1][0], ranges[ranges.length - 1][1]).every(s => s.empty)) ranges[ranges.length - 1][1] = b
    else ranges.push([a, b])
  }

  // Labels by similarity.
  const phrases: Phrase[] = []
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let nextLetter = 0
  const baseOf = (label: string) => label.replace(/′+$/, '')
  for (const [a, b] of ranges) {
    const id = `p${phrases.length + 1}`
    let bestMatch: { phrase: Phrase; sim: number; perMeasure: number[] } | null = null
    for (const earlier of phrases) {
      const lenA = b - a, lenB = earlier.endMeasure - earlier.startMeasure
      const shared = Math.min(lenA, lenB)
      const perMeasure: number[] = []
      for (let i = 0; i < shared; i++) perMeasure.push(measureSimilarity(signatures[a + i], signatures[earlier.startMeasure + i]))
      const sim = (perMeasure.reduce((s, v) => s + v, 0) / Math.max(1, shared)) * (shared / Math.max(lenA, lenB))
      if (!bestMatch || sim > bestMatch.sim + EPS) bestMatch = { phrase: earlier, sim, perMeasure }
    }
    const difficulty = { R: 0, L: 0, both: 0 }
    for (const hand of ['R', 'L', 'both'] as const) {
      const values = measures.slice(a, b).map(m => m.difficulty[hand]).filter(v => v > 0)
      difficulty[hand] = values.length ? Math.round((0.6 * Math.max(...values) + 0.4 * values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10 : 0
    }
    const phrase: Phrase = {
      id, index: phrases.length, startMeasure: a, endMeasure: b, label: '', repeatOf: null, variantOf: null,
      changedMeasures: [], difficulty, boundaryStrength: Math.round(strength[b] * 100) / 100,
    }
    if (bestMatch && bestMatch.sim >= 0.999) {
      phrase.label = bestMatch.phrase.label
      phrase.repeatOf = bestMatch.phrase.repeatOf ?? bestMatch.phrase.id
    } else if (bestMatch && bestMatch.sim >= 0.6) {
      const base = baseOf(bestMatch.phrase.label)
      const primes = phrases.filter(p => baseOf(p.label) === base && !p.repeatOf).length
      phrase.label = base + '′'.repeat(primes)
      phrase.variantOf = bestMatch.phrase.repeatOf ?? bestMatch.phrase.id
      const source = phrases.find(p => p.id === phrase.variantOf)!
      for (let i = 0; i < b - a; i++) {
        const other = source.startMeasure + i
        if (other >= source.endMeasure || measureSimilarity(signatures[a + i], signatures[other]) < 0.999) phrase.changedMeasures.push(a + i)
      }
    } else {
      phrase.label = letters[nextLetter % 26] + (nextLetter >= 26 ? String(Math.floor(nextLetter / 26)) : '')
      nextLetter++
    }
    phrases.push(phrase)
  }
  return phrases
}

// ─── 8. Sections ──────────────────────────────────────────────────────────────

export function findSections(phrases: Phrase[], measures: Measure[], byMeasure: NoteEvent[][]): Section[] {
  const base = (p: Phrase) => p.label.replace(/′+$/, '')
  const texture = (p: Phrase) => {
    const ns = byMeasure.slice(p.startMeasure, p.endMeasure).flat()
    const beats = measures.slice(p.startMeasure, p.endMeasure).reduce((s, m) => s + m.length, 0) || 1
    return {
      density: ns.length / beats,
      register: ns.length ? ns.reduce((s, n) => s + n.pitch, 0) / ns.length : 60,
      velocity: ns.length ? ns.reduce((s, n) => s + n.velocity, 0) / ns.length : 0.6,
    }
  }
  const groups: Phrase[][] = []
  for (let i = 0; i < phrases.length; i++) {
    const phrase = phrases[i]
    const current = groups.at(-1)
    if (!current) { groups.push([phrase]); continue }
    const previous = phrases[i - 1]
    const measuresSoFar = current.at(-1)!.endMeasure - current[0].startMeasure
    let score = 0
    if (base(phrase) !== base(previous)) score += 1
    if (groups.some(g => base(g[0]) === base(phrase)) && base(current[0]) !== base(phrase)) score += 1
    const a = texture(previous), b = texture(phrase)
    const novelty = Math.abs(a.density - b.density) / Math.max(a.density, b.density, 0.5) + Math.abs(a.register - b.register) / 12 + Math.abs(a.velocity - b.velocity) * 2
    if (novelty > 0.6) score += 0.5
    if (previous.boundaryStrength >= 2.5) score += 0.5
    const big = measuresSoFar >= 8 || current.length >= 2
    const close = (score >= 1 && big) || measuresSoFar >= 24 || (measuresSoFar >= 16 && score >= 0.5)
    if (close) groups.push([phrase])
    else current.push(phrase)
  }
  // Name sections by their content; recurring sections share a letter.
  const signatures: string[] = []
  const letters: string[] = []
  const sectionLetters = 'ABCDEFGHIJKLMNOP'
  let next = 0
  return groups.map((group, index) => {
    const signature = group.map(base).join('')
    const exact = group.every(p => p.repeatOf)
    let letter: string
    const match = signatures.indexOf(signature)
    if (match >= 0) letter = letters[match] + (exact ? '' : '′')
    else { letter = sectionLetters[next++ % sectionLetters.length]; signatures.push(signature); letters.push(letter) }
    const onlyOnce = (g: Phrase[]) => g.every(p => !phrases.some(q => q !== p && base(q) === base(p)))
    const length = group.at(-1)!.endMeasure - group[0].startMeasure
    let name = `Section ${letter}`
    if (index === 0 && groups.length > 2 && length <= 4 && onlyOnce(group)) name = 'Intro'
    else if (index === groups.length - 1 && groups.length > 2 && length <= 4 && onlyOnce(group)) name = 'Ending'
    if (match >= 0 && exact) name += ' (repeat)'
    return {
      id: `s${index + 1}`, index, name, phraseIds: group.map(p => p.id),
      startMeasure: group[0].startMeasure, endMeasure: group.at(-1)!.endMeasure,
    }
  })
}

// ─── 9. Motifs ────────────────────────────────────────────────────────────────

export function findMotifs(notes: NoteEvent[], measures: Measure[]): Motif[] {
  const melody = notes.filter(n => n.role === 'melody').sort((a, b) => a.start - b.start)
  const tokens = melody.slice(1).map((n, i) => `${n.pitch - melody[i].pitch}:${Math.round((n.start - melody[i].start) * 12)}`)
  const motifs: Motif[] = []
  const covered = new Set<number>()
  for (let length = 8; length >= 3 && motifs.length < 6; length--) {
    const seen = new Map<string, number[]>()
    for (let i = 0; i + length <= tokens.length; i++) {
      const key = tokens.slice(i, i + length).join(' ')
      const list = seen.get(key) ?? []
      if (!list.length || i - list[list.length - 1] >= length) list.push(i)
      seen.set(key, list)
    }
    const candidates = [...seen.entries()].filter(([, at]) => at.length >= 2).sort((a, b) => b[1].length - a[1].length)
    for (const [key, at] of candidates) {
      if (motifs.length >= 6) break
      // Skip figures that only live inside a longer motif already found.
      if (at.every(i => covered.has(i))) continue
      const intervals = key.split(' ').map(t => Number(t.split(':')[0]))
      if (intervals.every(v => v === 0)) continue
      at.forEach(i => { for (let k = i; k <= i + length; k++) covered.add(k) })
      motifs.push({
        id: `m${motifs.length + 1}`,
        intervals,
        occurrences: at.map(i => ({ start: melody[i].start, measure: measureIndexOf(measures, melody[i].start) })),
      })
    }
  }
  return motifs
}

// ─── 10. Harmony ──────────────────────────────────────────────────────────────

function sounding(notes: NoteEvent[], start: number, end: number) {
  const weights = new Map<number, number>()
  const pitches: number[] = []
  for (const n of notes) {
    const overlap = Math.min(end, n.start + n.duration) - Math.max(start, n.start)
    if (overlap <= EPS) continue
    // Count attacks as well as duration so arpeggiated chord tones are not drowned by held bass notes.
    weights.set(pc(n.pitch), (weights.get(pc(n.pitch)) ?? 0) + 0.5 + 0.5 * Math.min(1, overlap))
    pitches.push(n.pitch)
  }
  const total = [...weights.values()].reduce((s, v) => s + v, 0)
  const bass = pitches.length ? Math.min(...pitches) : null
  const kept = pitches.filter(p => (weights.get(pc(p)) ?? 0) >= total * 0.12 || p === bass)
  return kept
}

/** A passing melody note easily fakes a sus/aug chord: those need the accompaniment alone to agree. */
function confirmed(pitches: number[], notes: NoteEvent[], start: number, end: number, flats: boolean) {
  const label = identifyChord(pitches, flats)
  if (!label || !/sus|aug/.test(label)) return label
  return identifyChord(sounding(notes.filter(n => n.role !== 'melody'), start, end), flats) === label ? label : null
}

export function findHarmony(notes: NoteEvent[], measures: Measure[], flats: boolean): HarmonySpan[] {
  const spans: HarmonySpan[] = []
  const near = (m: Measure) => notes.filter(n => n.start < m.start + m.length && n.start + n.duration > m.start)
  for (const m of measures) {
    const local = near(m)
    const whole = sounding(local, m.start, m.start + m.length)
    // One chord per bar only if the bass does not move; otherwise analyse beat by beat.
    const basses = new Set(local.filter(n => n.role === 'bass' && n.start >= m.start - EPS).map(n => pc(n.pitch)))
    const label = basses.size <= 1 ? confirmed(whole, local, m.start, m.start + m.length, flats) : null
    if (label || !whole.length) { spans.push({ start: m.start, end: m.start + m.length, label, pitches: [...new Set(whole)].sort((a, b) => a - b) }); continue }
    const unit = m.denominator === 8 && m.numerator % 3 === 0 ? 1.5 : 4 / m.denominator
    for (let beat = m.start; beat < m.start + m.length - EPS; beat += unit) {
      const end = Math.min(m.start + m.length, beat + unit)
      const ps = sounding(local, beat, end)
      spans.push({ start: beat, end, label: confirmed(ps, local, beat, end, flats), pitches: [...new Set(ps)].sort((a, b) => a - b) })
    }
  }
  // Merge neighbours with the same chord.
  const merged: HarmonySpan[] = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span.label && last.label === span.label) { last.end = span.end; last.pitches = [...new Set([...last.pitches, ...span.pitches])].sort((a, b) => a - b) }
    else merged.push({ ...span })
  }
  return merged
}
