import { describe, expect, it } from 'vitest'
import { makeMeasurement } from '../src/domain'
import { lastDays, slopePerMonth, trendSummary } from '../src/trend'
import type { Child } from '../src/types'

// 虚构测试数据
const kid: Child = { id: 'k', name: 'test', sex: 'boy', birthDate: '2023-01-09', createdAt: '2026-01-01T00:00:00.000Z' }
const rec = (date: string, height: number, weight = 16) => makeMeasurement(kid, { date, time: '08:00', source: 'clinic', device: 't', posture: 'height', trials: [{ height, weight }], notes: '' }, '2026-12-31')
const day = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 86_400_000).toISOString().slice(0, 10)

describe('近期趋势', () => {
  it('比上次、近7天、近30天、每月速度', () => {
    const rs = Array.from({ length: 46 }, (_, i) => rec(day(i), 100 + i * 0.02))
    const t = trendSummary(rs, 'height')!
    expect(t.latest.date).toBe(day(45))
    expect(t.sinceLast!.days).toBe(1); expect(t.sinceLast!.delta).toBeCloseTo(0.02)
    expect(t.week!.days).toBe(7); expect(t.week!.delta).toBeCloseTo(0.14)
    expect(t.month!.days).toBe(30); expect(t.month!.delta).toBeCloseTo(0.6)
    expect(t.perMonth!).toBeCloseTo(0.02 * 30.4375, 3)
    expect(t.direction).toBe('up')
  })
  it('记录少或跨度不足两周时不估算趋势', () => {
    const t = trendSummary([rec(day(0), 100), rec(day(3), 100.1)], 'height')!
    expect(t.perMonth).toBeUndefined(); expect(t.direction).toBe('unknown'); expect(t.month).toBeUndefined()
    expect(slopePerMonth([{ date: day(0), value: 1 }, { date: day(5), value: 2 }, { date: day(10), value: 3 }])).toBeUndefined()
  })
  it('平稳与下降', () => {
    expect(trendSummary(Array.from({ length: 30 }, (_, i) => rec(day(i), 100, 16 - i * 0.01)), 'weight')!.direction).toBe('down')
    expect(trendSummary(Array.from({ length: 30 }, (_, i) => rec(day(i), 100)), 'height')!.direction).toBe('flat')
  })
  it('按天数截取', () => {
    const rs = Array.from({ length: 20 }, (_, i) => rec(day(i), 100))
    expect(lastDays(rs, 7, day(19))).toHaveLength(7)
    expect(lastDays(rs, 0, day(19))).toHaveLength(20)
  })
})
