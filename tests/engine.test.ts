import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { build } from '../src/engine'
import { fingerHand } from '../src/music/fingering'
import { identifyChord } from '../src/music/theory'

describe('fingering', () => {
  const run = (pitches: number[], hand: 'R' | 'L') => fingerHand(pitches.map((p, i) => ({ start: i, end: i + 0.9, pitches: [p] })), hand).map(f => f[0])
  it('uses a five-finger position for C–G', () => {
    expect(run([60, 62, 64, 65, 67], 'R')).toEqual([1, 2, 3, 4, 5])
    expect(run([48, 50, 52, 53, 55], 'L')).toEqual([5, 4, 3, 2, 1])
  })
  it('passes the thumb under for a C major scale', () => {
    expect(run([60, 62, 64, 65, 67, 69, 71, 72], 'R')).toEqual([1, 2, 3, 1, 2, 3, 4, 5])
  })
})

it('names complete chords only', () => {
  expect(identifyChord([57, 60, 64])).toBe('Am')
  expect(identifyChord([48, 55])).toBeNull()
})

const { songs } = JSON.parse(readFileSync('songs/songs.json', 'utf8'))
describe.each(songs as any[])('$title', ({ file, ...cfg }) => {
  const s = build(new Uint8Array(readFileSync(file)), cfg)
  it.each(['easy', 'medium', 'full'])('%s level is playable on a 61-key piano', level => {
    const { notes, parts } = s.levels[level]
    expect(notes.length).toBeGreaterThan(10)
    expect(parts.length).toBeGreaterThan(1)
    for (const [n, , d, , finger] of notes) {
      expect(n).toBeGreaterThanOrEqual(36)
      expect(n).toBeLessThanOrEqual(96)
      expect(d).toBeGreaterThan(0)
      expect(finger).toBeGreaterThanOrEqual(1)
      expect(finger).toBeLessThanOrEqual(5)
    }
  })
  it('is read the same way when a user adds the file without settings', () => {
    expect(build(new Uint8Array(readFileSync(file))).levels.easy.notes.length).toBe(s.levels.easy.notes.length)
  })
})
it('keeps the Ode to Joy tune intact', () => {
  const s = build(new Uint8Array(readFileSync('songs/Ode to Joy.mid')), { right: [0], left: [1] })
  expect(s.levels.easy.notes.slice(0, 8).map((n: number[]) => n[0])).toEqual([64, 64, 65, 67, 67, 65, 64, 62])
  expect(s.bpm).toBe(100)
})
