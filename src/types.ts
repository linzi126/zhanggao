export type Sex = 'boy' | 'girl'
export type Metric = 'height' | 'weight' | 'bmi'
export interface Child { id: string; name: string; sex: Sex; birthDate: string; createdAt: string }
export interface Trial { height: number; weight: number }
export interface Estimate { z: number | null; zLabel: string; percentile: number | null; percentileLabel: string; referenceMonth: number; tableA: string; tableB: string; warning: boolean }
export interface Measurement { id: string; childId: string; date: string; time: string; monthKey: string; device: string; posture: 'length' | 'height'; trials: Trial[]; height: number; weight: number; bmi: number; notes: string; standardId: string; algorithm: string; scores: Record<Metric, Estimate>; createdAt: string }
export interface BackupData { schema: 1; exportedAt: string; revision: number; children: Child[]; measurements: Measurement[] }
