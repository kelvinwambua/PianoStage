import type { Midi } from '@tonejs/midi'
import type { MeterPoint, SourceNote, SourceSong, SourceTrack } from './types'

/** Exact import: beats come from MIDI ticks, so rhythm is never inferred from seconds. */
export function fromMidi(midi: Midi): SourceSong {
  const ppq = midi.header.ppq || 480
  const tracks: SourceTrack[] = midi.tracks.map((track, index) => ({
    index,
    name: (track.name || '').trim() || track.instrument.name || `Track ${index + 1}`,
    channel: track.channel,
    program: track.instrument.number ?? -1,
    percussion: track.instrument.percussion || track.channel === 9,
  }))
  const notes: SourceNote[] = midi.tracks.flatMap((track, index) => track.notes.map(note => ({
    pitch: note.midi,
    start: note.ticks / ppq,
    duration: note.durationTicks / ppq,
    velocity: note.velocity,
    track: index,
    channel: track.channel,
  })))
  return {
    notes,
    tracks,
    tempos: midi.header.tempos.map(t => ({ beat: t.ticks / ppq, bpm: t.bpm })),
    meters: midi.header.timeSignatures.map(t => ({ beat: t.ticks / ppq, numerator: t.timeSignature[0], denominator: t.timeSignature[1] })),
    pickupBeats: 0,
    timing: 'metric',
  }
}

export interface ScorePayload {
  notes: { midi: number; start?: number; duration?: number; beat?: number; beats?: number; velocity?: number; part?: number }[]
  bpm?: number
  parts?: { index: number; name: string }[]
  meters?: MeterPoint[]
  pickupBeats?: number
}

/** Open-score (music21) payloads carry metric offsets and one part per staff. */
export function fromScore(payload: ScorePayload): SourceSong {
  const bpm = payload.bpm || 100
  if (!payload.notes.length || payload.notes[0].beat === undefined) return fromTimedNotes(payload.notes.map(n => ({ midi: n.midi, start: n.start ?? 0, duration: n.duration ?? 0.25, velocity: n.velocity })), bpm)
  const partCount = Math.max(1, ...payload.notes.map(n => (n.part ?? 0) + 1))
  const tracks: SourceTrack[] = Array.from({ length: partCount }, (_, index) => ({
    index, name: payload.parts?.[index]?.name || `Staff ${index + 1}`, channel: 0, program: 0, percussion: false,
  }))
  return {
    notes: payload.notes.map(n => ({ pitch: n.midi, start: n.beat ?? 0, duration: n.beats ?? 1, velocity: (n.velocity ?? 80) / 127, track: n.part ?? 0, channel: 0 })),
    tracks,
    tempos: [{ beat: 0, bpm }],
    meters: payload.meters?.length ? payload.meters : [{ beat: 0, numerator: 4, denominator: 4 }],
    pickupBeats: payload.pickupBeats ?? 0,
    timing: 'metric',
  }
}

export interface TimedNote { midi: number; start: number; duration: number; velocity?: number }

/**
 * Audio transcriptions arrive in seconds. Estimate the beat period, phase, downbeat and meter
 * from the onsets, then express every note in beats.
 */
export function fromTimedNotes(input: TimedNote[], hintBpm?: number): SourceSong {
  const notes = input.filter(n => Number.isFinite(n.start) && n.duration > 0)
  const grid = estimateBeatGrid(notes, hintBpm)
  const period = 60 / grid.bpm
  return {
    notes: notes.map(n => ({
      pitch: n.midi,
      start: (n.start - grid.offset) / period,
      duration: n.duration / period,
      velocity: Math.max(0.05, Math.min(1, (n.velocity ?? 80) / 127)),
      track: 0,
      channel: 0,
    })),
    tracks: [{ index: 0, name: 'Transcription', channel: 0, program: 0, percussion: false }],
    tempos: [{ beat: 0, bpm: grid.bpm }],
    meters: [{ beat: 0, numerator: grid.numerator, denominator: 4 }],
    pickupBeats: 0,
    timing: 'estimated',
  }
}

/** Circular resultant: how strongly onsets line up with a period (0–1). */
function periodicity(onsets: { t: number; w: number }[], period: number) {
  let x = 0, y = 0, total = 0
  for (const { t, w } of onsets) {
    const angle = (2 * Math.PI * t) / period
    x += w * Math.cos(angle)
    y += w * Math.sin(angle)
    total += w
  }
  return { strength: total ? Math.hypot(x, y) / total : 0, phase: ((Math.atan2(y, x) / (2 * Math.PI)) * period + period) % period }
}

export function estimateBeatGrid(notes: TimedNote[], hintBpm?: number) {
  const sorted = [...notes].sort((a, b) => a.start - b.start)
  const onsets: { t: number; w: number }[] = []
  for (const note of sorted) {
    const weight = ((note.velocity ?? 80) / 127) * (0.5 + Math.min(note.duration, 1))
    const last = onsets.at(-1)
    if (last && note.start - last.t < 0.035) last.w += weight
    else onsets.push({ t: note.start, w: weight })
  }
  if (onsets.length < 4) return { bpm: hintBpm || 100, offset: sorted[0]?.start ?? 0, numerator: 4 }
  let best = { bpm: hintBpm || 100, score: -1, phase: 0 }
  for (let bpm = 50; bpm <= 190; bpm += 0.5) {
    const period = 60 / bpm
    const beat = periodicity(onsets, period)
    const half = periodicity(onsets, period / 2)
    // Log-Gaussian tempo prior centred near 105 BPM resolves half/double-time ambiguity.
    const prior = Math.exp(-((Math.log2(bpm / 105)) ** 2) / (2 * 0.45 ** 2))
    const hint = hintBpm ? Math.exp(-((Math.log2(bpm / hintBpm)) ** 2) / (2 * 0.15 ** 2)) : 1
    const score = (beat.strength + 0.35 * half.strength) * prior * (hintBpm ? 0.5 + hint : 1)
    if (score > best.score) best = { bpm, score, phase: beat.phase }
  }
  // Refine finely: a 0.5 BPM error drifts a full beat over a few minutes.
  let refined = { bpm: best.bpm, strength: -1, phase: best.phase }
  for (let bpm = best.bpm - 0.6; bpm <= best.bpm + 0.6; bpm += 0.01) {
    const beat = periodicity(onsets, 60 / bpm)
    if (beat.strength > refined.strength) refined = { bpm, strength: beat.strength, phase: beat.phase }
  }
  best = { ...best, bpm: refined.bpm, phase: refined.phase }
  const period = 60 / best.bpm
  const first = onsets[0].t
  let offset = best.phase
  while (offset > first + period * 0.25) offset -= period
  while (offset + period <= first - period * 0.25) offset += period
  // Downbeat & meter: which beat rotation carries the most accented onsets?
  const accent = (numerator: number) => {
    const bins = new Array(numerator).fill(0)
    for (const { t, w } of onsets) {
      const beat = (t - offset) / period
      if (Math.abs(beat - Math.round(beat)) < 0.2) bins[((Math.round(beat) % numerator) + numerator) % numerator] += w
    }
    const total = bins.reduce((s, v) => s + v, 0) || 1
    const peak = Math.max(...bins)
    return { rotation: bins.indexOf(peak), contrast: peak / total - 1 / numerator }
  }
  const four = accent(4), three = accent(3)
  const meter = three.contrast > four.contrast * 1.35 && three.contrast > 0.12 ? { numerator: 3, ...three } : { numerator: 4, ...four }
  offset += meter.rotation * period
  // Keep notes before the chosen downbeat as a pickup rather than shifting the song.
  while (offset - period * meter.numerator > first - 0.05) offset -= period * meter.numerator
  if (offset > first + 0.05) offset -= period * meter.numerator
  return { bpm: best.bpm, offset, numerator: meter.numerator }
}
