// Core data model. All musical time is measured in beats = quarter notes from the start of the song.

export type Hand = 'R' | 'L'
export type HandChoice = Hand | 'both'
export type Role = 'melody' | 'harmony' | 'bass'
export type SourceKind = 'midi' | 'audio' | 'open-score' | 'demo'

/** A raw note as imported, before any cleaning or analysis. */
export interface SourceNote {
  pitch: number
  start: number
  duration: number
  /** 0–1 */
  velocity: number
  track: number
  channel: number
}

export interface SourceTrack {
  index: number
  name: string
  channel: number
  /** General MIDI program (0–127), -1 when unknown. */
  program: number
  percussion: boolean
}

export interface TempoPoint { beat: number; bpm: number }
export interface MeterPoint { beat: number; numerator: number; denominator: number }

export interface SourceSong {
  notes: SourceNote[]
  tracks: SourceTrack[]
  tempos: TempoPoint[]
  meters: MeterPoint[]
  /** Length of an incomplete first measure (anacrusis), 0 if none. */
  pickupBeats: number
  /** 'metric' when beats come from MIDI ticks / a score; 'estimated' when inferred from seconds. */
  timing: 'metric' | 'estimated'
}

/** A cleaned, quantized, analyzed note. */
export interface NoteEvent {
  id: number
  pitch: number
  start: number
  duration: number
  velocity: number
  hand: Hand
  role: Role
  track: number
  measure: number
  groupId: number
  finger: number
}

/** Notes of one hand that start together. */
export interface OnsetGroup {
  id: number
  hand: Hand
  start: number
  noteIds: number[]
  pitches: number[]
}

export interface Measure {
  index: number
  start: number
  length: number
  numerator: number
  denominator: number
  difficulty: { R: number; L: number; both: number }
  factors: string[]
  noteCount: { R: number; L: number }
}

export interface Phrase {
  id: string
  index: number
  /** Inclusive start, exclusive end (0-based measure indices). */
  startMeasure: number
  endMeasure: number
  label: string
  /** Phrase whose material this one repeats exactly. */
  repeatOf: string | null
  /** Phrase this one varies (same base letter, some measures differ). */
  variantOf: string | null
  /** Measures (absolute indices) that differ from the phrase this one varies. */
  changedMeasures: number[]
  difficulty: { R: number; L: number; both: number }
  boundaryStrength: number
}

export interface Section {
  id: string
  index: number
  name: string
  phraseIds: string[]
  startMeasure: number
  endMeasure: number
}

export interface Motif {
  id: string
  /** Melodic intervals (semitones) between consecutive notes. */
  intervals: number[]
  occurrences: { measure: number; start: number }[]
}

export interface HarmonySpan {
  start: number
  end: number
  /** Chord symbol only when the sounding notes match a chord template completely. */
  label: string | null
  pitches: number[]
}

export interface KeyEstimate { tonic: number; mode: 'major' | 'minor'; name: string; confidence: number }

export interface HandSplitInfo {
  method: 'track-names' | 'tracks' | 'channels' | 'register'
  detail: string
  ranges: { R: [number, number] | null; L: [number, number] | null }
}

export interface SongAnalysis {
  version: number
  bpm: number
  meterLabel: string
  pickupBeats: number
  durationBeats: number
  grid: { step: number; label: string; meanError: number }
  notes: NoteEvent[]
  groups: OnsetGroup[]
  measures: Measure[]
  phrases: Phrase[]
  sections: Section[]
  motifs: Motif[]
  harmony: HarmonySpan[]
  key: KeyEstimate
  hands: HandSplitInfo
  difficulty: { overall: number; R: number; L: number; label: string }
  warnings: string[]
}
