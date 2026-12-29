import type { KeyEstimate } from './types'

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const BLACK = new Set([1, 3, 6, 8, 10])

export const pc = (pitch: number) => ((pitch % 12) + 12) % 12
export const isBlack = (pitch: number) => BLACK.has(pc(pitch))
export const octave = (pitch: number) => Math.floor(pitch / 12) - 1

export function noteName(pitch: number, flats = false) {
  return `${(flats ? FLAT_NAMES : SHARP_NAMES)[pc(pitch)]}${octave(pitch)}`
}
export function pitchClassName(value: number, flats = false) {
  return (flats ? FLAT_NAMES : SHARP_NAMES)[pc(value)]
}
/** Keys whose signatures use flats spell black keys as flats. */
export function prefersFlats(key: Pick<KeyEstimate, 'tonic' | 'mode'>) {
  const major = key.mode === 'major' ? key.tonic : pc(key.tonic + 3)
  return [5, 10, 3, 8, 1, 6].includes(major)
}

export const INTERVAL_NAMES: Record<number, string> = {
  0: 'unison', 1: 'half step', 2: 'whole step', 3: 'minor 3rd', 4: 'major 3rd', 5: '4th', 6: 'tritone',
  7: '5th', 8: 'minor 6th', 9: 'major 6th', 10: 'minor 7th', 11: 'major 7th', 12: 'octave',
}
export function intervalName(semitones: number) {
  const size = Math.abs(semitones)
  return INTERVAL_NAMES[size] ?? `${size} half steps`
}

// Krumhansl–Kessler key profiles.
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function correlation(a: number[], b: number[]) {
  const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length
  const ma = mean(a), mb = mean(b)
  let num = 0, da = 0, db = 0
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb)
    da += (a[i] - ma) ** 2
    db += (b[i] - mb) ** 2
  }
  return da && db ? num / Math.sqrt(da * db) : 0
}

/** Duration-weighted Krumhansl–Schmuckler key finding. */
export function estimateKey(notes: { pitch: number; duration: number; start?: number }[]): KeyEstimate {
  const histogram = new Array(12).fill(0)
  for (const note of notes) histogram[pc(note.pitch)] += Math.min(note.duration, 4)
  // Songs almost always end on the tonic: the lowest note of the final sonority is strong evidence.
  const end = Math.max(...notes.map(n => (n.start ?? 0) + n.duration))
  const final = notes.filter(n => (n.start ?? 0) + n.duration >= end - 0.5).sort((a, b) => a.pitch - b.pitch)[0]
  const scores: { tonic: number; mode: 'major' | 'minor'; r: number }[] = []
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = histogram.map((_, i) => histogram[(i + tonic) % 12])
    const bonus = final && notes[0]?.start !== undefined && pc(final.pitch) === tonic ? 0.12 : 0
    scores.push({ tonic, mode: 'major', r: correlation(rotated, MAJOR_PROFILE) + bonus })
    scores.push({ tonic, mode: 'minor', r: correlation(rotated, MINOR_PROFILE) + bonus })
  }
  scores.sort((a, b) => b.r - a.r)
  const best = scores[0]
  const flats = prefersFlats(best)
  return {
    tonic: best.tonic,
    mode: best.mode,
    name: `${pitchClassName(best.tonic, flats)} ${best.mode}`,
    confidence: Math.max(0, Math.min(1, (best.r - scores[1].r) * 4 + best.r * 0.5)),
  }
}

const CHORD_TEMPLATES: { suffix: string; intervals: number[] }[] = [
  { suffix: '', intervals: [0, 4, 7] },
  { suffix: 'm', intervals: [0, 3, 7] },
  { suffix: 'dim', intervals: [0, 3, 6] },
  { suffix: 'aug', intervals: [0, 4, 8] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'm7b5', intervals: [0, 3, 6, 10] },
  { suffix: 'dim7', intervals: [0, 3, 6, 9] },
  { suffix: '6', intervals: [0, 4, 7, 9] },
  { suffix: 'm6', intervals: [0, 3, 7, 9] },
]

/**
 * Names a chord only when the sounding pitch classes are exactly a known chord
 * (every chord tone present, nothing outside it). Returns null otherwise —
 * Soloist never guesses chord symbols.
 */
export function identifyChord(pitches: number[], flats = false): string | null {
  const classes = [...new Set(pitches.map(pc))]
  if (classes.length < 3) return null
  const bass = pc(Math.min(...pitches))
  const matches: { name: string; rootIsBass: boolean; size: number }[] = []
  for (let root = 0; root < 12; root++) {
    for (const template of CHORD_TEMPLATES) {
      const tones = template.intervals.map(i => (root + i) % 12)
      if (tones.length !== classes.length) continue
      if (!tones.every(t => classes.includes(t))) continue
      const rootName = pitchClassName(root, flats)
      const name = bass === root ? rootName + template.suffix : `${rootName}${template.suffix}/${pitchClassName(bass, flats)}`
      matches.push({ name, rootIsBass: bass === root, size: tones.length })
    }
  }
  if (!matches.length) return null
  // Prefer the reading whose root is in the bass (e.g. C6 vs Am7/C).
  matches.sort((a, b) => Number(b.rootIsBass) - Number(a.rootIsBass))
  return matches[0].name
}

/** General MIDI program families. */
export function programFamily(program: number) {
  if (program < 0) return 'unknown'
  if (program < 8) return 'piano'
  if (program < 16) return 'chromatic'
  if (program < 24) return 'organ'
  if (program < 32) return 'guitar'
  if (program < 40) return 'bass'
  if (program < 56) return 'strings'
  if (program < 64) return 'brass'
  if (program < 80) return 'reed-pipe'
  if (program < 96) return 'synth-lead'
  return 'other'
}
