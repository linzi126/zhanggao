import { localDate, makeMeasurement, MAX_CHILDREN, parseDate, postureFor, validateChild } from './domain'
import type { Child, Measurement, MeasurementSource, Trial } from './types'

/**
 * 开放 CSV 格式（UTF-8，首行表头）。每行一次测量，导出的 child_id 用于区分同名档案。
 * 旧 CSV 按昵称及已填写的性别、出生日期匹配，新档案需填写性别和出生日期。
 * 长度单位可用 height_cm 或 height_in，体重可用 weight_kg 或 weight_lb（可混用）；三次读数列可选；头围 head_cm / head_in 可选。
 */
export const CSV_HEADER = ['child', 'sex', 'birth_date', 'date', 'time', 'source', 'device', 'height_cm', 'weight_kg', 'bmi', 'head_cm', 'h1_cm', 'w1_kg', 'h2_cm', 'w2_kg', 'h3_cm', 'w3_kg', 'notes', 'child_id'] as const
const IN = 2.54, LB = 0.45359237

function quote(v: string | number) {
  const s = String(v)
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(children: Child[], measurements: Measurement[]): string {
  const rows: (string | number)[][] = [[...CSV_HEADER]]
  const byId = new Map(children.map(c => [c.id, c]))
  for (const m of [...measurements].sort((a, b) => a.date.localeCompare(b.date))) {
    const c = byId.get(m.childId)
    if (!c) continue
    const t = m.trials.length === 3 ? m.trials.flatMap(x => [x.height, x.weight]) : ['', '', '', '', '', '']
    rows.push([c.name, c.sex, c.birthDate, m.date, m.time, m.source, m.device, m.height, m.weight, m.bmi.toFixed(2), m.head ?? '', ...t, m.notes, c.id])
  }
  // 以 BOM 开头，方便 Excel 正确识别 UTF-8 中文
  return '﻿' + rows.map(r => r.map(quote).join(',')).join('\r\n') + '\r\n'
}

/** RFC 4180：支持引号、转义引号、字段内换行 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some(f => f.trim() !== '')) rows.push(row)
      row = []
    } else field += ch
  }
  if (quoted) throw new Error('CSV 引号未闭合')
  row.push(field)
  if (row.some(f => f.trim() !== '')) rows.push(row)
  return rows
}

export interface CsvImport { children: Child[]; measurements: Measurement[]; skipped: number }

/**
 * 把 CSV 转成待保存的新档案与测量。任一行有误即整体报错（带行号），不做部分导入。
 * 已存在的同孩同日记录跳过并计数（便于重复导入同一文件）。
 */
export function importCsv(text: string, existing: Child[], existingDayKeys: Set<string>, today = localDate()): CsvImport {
  const rows = parseCsv(text)
  if (rows.length < 2) throw new Error('CSV 没有数据行')
  const head = rows[0].map(h => h.trim().toLowerCase())
  const col = (...names: string[]) => names.map(n => head.indexOf(n)).find(i => i >= 0) ?? -1
  const ci = { child: col('child', 'name', '孩子'), id: col('child_id'), sex: col('sex', '性别'), birth: col('birth_date', '出生日期'), date: col('date', '日期'), time: col('time', '时间'), source: col('source', '来源'), device: col('device', '设备'), notes: col('notes', '备注') }
  const hCm = col('height_cm', '身高cm'), hIn = col('height_in'), wKg = col('weight_kg', '体重kg'), wLb = col('weight_lb'), headCm = col('head_cm', '头围cm'), headIn = col('head_in')
  if (ci.child < 0 || ci.date < 0 || (hCm < 0 && hIn < 0) || (wKg < 0 && wLb < 0)) throw new Error('CSV 表头至少需要 child、date、height_cm（或 height_in）、weight_kg（或 weight_lb）')
  const num = (row: string[], i: number, factor = 1) => { if (i < 0 || row[i] === undefined || row[i].trim() === '') return undefined; const v = Number(row[i].trim()); if (!Number.isFinite(v)) throw new Error(`“${row[i]}”不是数字`); return Math.round(v * factor * 100) / 100 }
  const height = (row: string[], cm: number, inch: number) => num(row, cm) ?? num(row, inch, IN)
  const weight = (row: string[], kg: number, lb: number) => num(row, kg) ?? num(row, lb, LB)
  const trialCols = [1, 2, 3].map(n => ({ h: col(`h${n}_cm`), hi: col(`h${n}_in`), w: col(`w${n}_kg`), wl: col(`w${n}_lb`) }))

  const knownById = new Map(existing.map(c => [c.id, c]))
  const known = [...existing]
  const created: Child[] = [], out: Measurement[] = [], seen = new Set<string>()
  let skipped = 0
  rows.slice(1).forEach((row, k) => {
    const line = k + 2
    try {
      const name = row[ci.child]?.trim()
      if (!name) throw new Error('缺少孩子昵称')
      const id = row[ci.id]
      if (id && (id.length > 100 || Object.hasOwn(Object.prototype, id))) throw new Error('child_id 无效')
      const sexText = (row[ci.sex] ?? '').trim().toLowerCase()
      const sex = ['boy', 'm', 'male', '男', '男孩'].includes(sexText) ? 'boy' : ['girl', 'f', 'female', '女', '女孩'].includes(sexText) ? 'girl' : undefined
      if (sexText && !sex) throw new Error('sex 无效')
      const birthDate = (row[ci.birth] ?? '').trim()
      if (birthDate) parseDate(birthDate)
      const matches = id ? [] : known.filter(c => c.name === name && (!sex || c.sex === sex) && (!birthDate || c.birthDate === birthDate))
      if (matches.length > 1) throw new Error(`“${name}”对应多个档案，请填写性别和出生日期，或使用包含 child_id 的 CSV`)
      let child = id ? knownById.get(id) : matches[0]
      if (child && id && (child.name !== name || (sex && child.sex !== sex) || (birthDate && child.birthDate !== birthDate))) {
        throw new Error(`“${name}”的资料与 child_id 对应档案不一致`)
      }
      if (!child) {
        if (!sex || !birthDate) throw new Error(`新孩子“${name}”需要填写 sex 和 birth_date`)
        child = { id: id || crypto.randomUUID(), name, sex, birthDate, createdAt: new Date().toISOString() }
        validateChild(child, today, false)
        if (existing.length + created.length >= MAX_CHILDREN) throw new Error(`最多${MAX_CHILDREN}个孩子`)
        created.push(child); known.push(child); knownById.set(child.id, child)
      }
      const date = row[ci.date].trim(); parseDate(date)
      const trials: Trial[] = []
      for (const t of trialCols) { const h = height(row, t.h, t.hi), w = weight(row, t.w, t.wl); if (h !== undefined && w !== undefined) trials.push({ height: h, weight: w }) }
      const h = height(row, hCm, hIn), w = weight(row, wKg, wLb)
      const wanted = (row[ci.source] ?? '').trim() as MeasurementSource
      const source: MeasurementSource = trials.length === 3 && wanted !== 'clinic' ? 'home' : 'clinic'
      if (source === 'clinic') { if (h === undefined || w === undefined) throw new Error('缺少身高或体重'); trials.splice(0, trials.length, { height: h, weight: w }) }
      const record = makeMeasurement(child, { date, time: (row[ci.time] ?? '').trim() || '08:00', source, device: (row[ci.device] ?? '').trim().slice(0, 100) || 'CSV导入', posture: postureFor(child.birthDate, date), trials, notes: (row[ci.notes] ?? '').slice(0, 1000), head: height(row, headCm, headIn) }, today)
      if (existingDayKeys.has(record.dayKey)) { skipped++; return }
      if (seen.has(record.dayKey)) throw new Error(`${name} 在 ${date} 有重复行`)
      seen.add(record.dayKey); out.push(record)
    } catch (e) { throw new Error(`第${line}行：${e instanceof Error ? e.message : '数据无效'}`) }
  })
  return { children: created, measurements: out, skipped }
}
