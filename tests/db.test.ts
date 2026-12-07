import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { addChild, createDatabase, exportData, restoreBackup, saveMeasurement, saveMeasurements, state, updateChild, verifyBackup } from '../src/db'
import { makeMeasurement } from '../src/domain'
import type { Child } from '../src/types'
const opened: Dexie[] = []
function database(name = `growup-test-${crypto.randomUUID()}`) { const db = createDatabase(name); opened.push(db); return db }
// 虚构的双胞胎测试档案
const child: Child = { id: 'a', name: 'test-a', sex: 'boy', birthDate: '2023-06-15', createdAt: new Date().toISOString() }
const twin: Child = { ...child, id: 'b', name: 'test-b' }
const record = (c: Child = child, date = '2026-06-15', h = 97.5) => makeMeasurement(c, { date, time: '08:00', source: 'home', device: 'test', posture: 'height', trials: [{ height: h, weight: 14.6 }, { height: h + 0.1, weight: 14.5 }, { height: h - 0.1, weight: 14.7 }], notes: '' })
afterEach(async () => { for (const db of opened.splice(0)) { db.close(); await Dexie.delete(db.name) } })

describe('IndexedDB 原子持久化与备份门槛', () => {
  it('不再限制两个档案（上限12）', async () => { const db = database(); for (const id of ['a', 'b', 'c']) await addChild({ ...child, id }, db); expect(await db.children.count()).toBe(3) })
  it('三次读数持久化，关闭重开仍在', async () => { const db = database(); await addChild(child, db); const r = record(); await saveMeasurement(r, db); db.close(); await db.open(); expect(await db.measurements.get(r.id)).toEqual(r) })
  it('双胞胎同次测量一起保存；一条失败整批不写入', async () => {
    const db = database(); await addChild(child, db); await addChild(twin, db)
    await saveMeasurements([record(child), record(twin, '2026-06-15', 96.4)], db)
    expect(await db.measurements.count()).toBe(2)
    await verifyBackup(await exportData(db), db)
    const before = (await state(db)).revision
    await expect(saveMeasurements([record(child, '2026-07-15'), record(twin, '2026-06-15')], db)).rejects.toThrow('已有记录')
    expect(await db.measurements.count()).toBe(2); expect((await state(db)).revision).toBe(before)
  })
  it('未验证备份阻止下一次录入，验证后解锁', async () => { const db = database(); await addChild(child, db); await saveMeasurement(record(), db); await expect(saveMeasurement(record(child, '2026-07-15'), db)).rejects.toThrow('备份'); await verifyBackup(await exportData(db), db); await saveMeasurement(record(child, '2026-07-15'), db); expect(await db.measurements.count()).toBe(2) })
  it('同月可以有多条（如家庭测量+体检），同一天不可重复', async () => {
    const db = database(); await addChild(child, db); await saveMeasurement(record(), db); await verifyBackup(await exportData(db), db)
    await saveMeasurement(makeMeasurement(child, { date: '2026-06-20', time: '10:00', source: 'clinic', device: '健診', posture: 'height', trials: [{ height: 97.8, weight: 14.8 }], notes: '' }), db)
    await verifyBackup(await exportData(db), db)
    await expect(saveMeasurement(record(), db)).rejects.toThrow('已有记录')
    expect(await db.measurements.count()).toBe(2)
  })
  it('编辑档案（头像）增加revision；生日改到测量之后被拒绝', async () => {
    const db = database(); await addChild(child, db); await saveMeasurement(record(), db)
    const rev = (await state(db)).revision
    await updateChild({ ...child, avatar: 'data:image/webp;base64,AAAA' }, db)
    expect((await db.children.get('a'))!.avatar).toBeTruthy(); expect((await state(db)).revision).toBe(rev + 1)
    await expect(updateChild({ ...child, birthDate: '2026-07-01' }, db)).rejects.toThrow()
  })
  it('旧备份不能标记最新版本已验证', async () => { const db = database(); await addChild(child, db); const old = await exportData(db); await saveMeasurement(record(), db); await expect(verifyBackup(old, db)).rejects.toThrow('最新') })
  it('空数据库可恢复；错误备份不会损坏已有记录', async () => { const a = database(), b = database(); await addChild(child, a); await saveMeasurement(record(), a); const data = await exportData(a); await restoreBackup(data, b); expect((await state(b)).measurements[0]).toEqual(data.measurements[0]); await expect(restoreBackup({ ...data, schema: 9 } as never, b)).rejects.toThrow(); expect(await b.measurements.count()).toBe(1) })
  it('新生儿的当地出生日期可以晚于 UTC 导出日', async () => {
    const { encryptBackup, decryptBackup } = await import('../src/backup')
    const db = database()
    const exportedAt = '2024-05-01T15:15:00.000Z'
    const newborn = { ...child, birthDate: '2024-05-02', createdAt: exportedAt }
    await addChild(newborn, db)
    const data = { ...await exportData(db), exportedAt }
    const passphrase = 'test-backup-passphrase'
    await verifyBackup(await decryptBackup(await encryptBackup(data, passphrase), passphrase), db)
    expect((await state(db)).verified).toBe(data.revision)
    await expect(encryptBackup({ ...data, exportedAt: '2024-05-01T00:00:00.000Z' }, passphrase)).rejects.toThrow('备份格式无效')
  })
  it('覆盖本机前必须备份，整批原子恢复', async () => { const db = database(); await addChild(child, db); const empty = { schema: 2 as const, revision: 0, exportedAt: new Date().toISOString(), children: [], measurements: [] }; await expect(restoreBackup(empty, db)).rejects.toThrow('备份'); expect(await db.children.count()).toBe(1); await verifyBackup(await exportData(db), db); await restoreBackup(empty, db); expect(await db.children.count()).toBe(0) })
  it('v1 数据库升级到 v2：去掉评分快照，月唯一改为日唯一', async () => {
    const name = `growup-test-${crypto.randomUUID()}`
    const v1 = new Dexie(name); v1.version(1).stores({ children: 'id,birthDate', measurements: 'id,childId,date,&monthKey', settings: 'key' })
    const r = record()
    const { dayKey: _d, source: _s, ...rest } = r
    await v1.table('children').add(child); await v1.table('measurements').add({ ...rest, monthKey: 'a:2026-06', standardId: 'WS/T 423-2022', algorithm: 'cn-table-bands-v1', scores: {} }); v1.close()
    const db = database(name); const m = await db.measurements.get(r.id)
    expect(m!.dayKey).toBe('a:2026-06-15'); expect(m!.source).toBe('home'); expect(m).not.toHaveProperty('scores'); expect(m).not.toHaveProperty('monthKey')
  })
})

describe('CSV 导入导出', () => {
  it('导出再导入到空库：档案与测量一致；重复导入跳过', async () => {
    const { toCsv, importCsv } = await import('../src/csv')
    const { importRecords } = await import('../src/db')
    const a = database(); await addChild({ ...child, fatherHeight: 172 }, a); await addChild(twin, a)
    await saveMeasurements([record(child), record(twin, '2026-06-15', 96.4)], a)
    const s = await state(a), csv = toCsv(s.children, s.measurements)
    expect(csv.startsWith('﻿child,sex,birth_date')).toBe(true)
    const b = database(); const parsed = importCsv(csv, [], new Set())
    expect(parsed.children.map(c => c.name).sort()).toEqual(['test-a', 'test-b']); expect(parsed.measurements).toHaveLength(2)
    await importRecords(parsed.children, parsed.measurements, b)
    const sb = await state(b); expect(sb.measurements.map(m => m.height).sort()).toEqual(s.measurements.map(m => m.height).sort())
    expect(sb.measurements.every(m => m.source === 'home' && m.trials.length === 3)).toBe(true)
    const again = importCsv(csv, sb.children, new Set(sb.measurements.map(m => m.dayKey))); expect(again.skipped).toBe(2); expect(again.measurements).toHaveLength(0)
  })
  it('英制与体检单次；错误行整体拒绝并给出行号', async () => {
    const { importCsv } = await import('../src/csv')
    const text = 'child,sex,birth_date,date,height_in,weight_lb,notes\n"Kid, A",girl,2023-06-15,2026-06-15,39.37,33.07,"he said ""hi"""\n'
    const r = importCsv(text, [], new Set())
    expect(r.measurements[0].source).toBe('clinic'); expect(r.measurements[0].height).toBeCloseTo(100, 1); expect(r.measurements[0].weight).toBeCloseTo(15, 1); expect(r.measurements[0].notes).toBe('he said "hi"'); expect(r.children[0].name).toBe('Kid, A')
    expect(() => importCsv(text + 'Kid B,,2023-01-01,2026-06-15,39,33,\n', [], new Set())).toThrow('第3行')
  })
  it('同名同生日同一性别档案导出再导入后仍独立', async () => {
    const { toCsv, importCsv } = await import('../src/csv')
    const second = { ...twin, name: child.name }
    const csv = toCsv([child, second], [record(child), record(second, '2026-06-15', 96.4)])
    const first = importCsv(csv, [], new Set())
    expect(first.children.map(c => c.id)).toEqual([child.id, second.id])
    expect(first.measurements.map(m => [m.childId, m.height])).toEqual([[child.id, 97.5], [second.id, 96.4]])
    const repeated = importCsv(csv, first.children, new Set(first.measurements.map(m => m.dayKey)))
    expect(repeated.skipped).toBe(2)
    expect(repeated.measurements).toHaveLength(0)
  })
  it('旧 CSV 按已填写的性别与出生日期匹配同名档案，无法区分时报错', async () => {
    const { importCsv } = await import('../src/csv')
    const second: Child = { ...twin, name: child.name, sex: 'girl' }
    const known = [child, second]
    const legacy = `child,sex,birth_date,date,height_cm,weight_kg\n${child.name},girl,${child.birthDate},2026-06-15,98,15`
    expect(importCsv(legacy, known, new Set()).measurements[0].childId).toBe(second.id)
    const noDetails = `child,date,height_cm,weight_kg\n${child.name},2026-06-15,98,15`
    expect(importCsv(noDetails, [child], new Set()).measurements[0].childId).toBe(child.id)
    expect(() => importCsv(noDetails, known, new Set())).toThrow('对应多个档案')
  })
  it('头围列 head_cm / head_in：导出、导入、留空', async () => {
    const { toCsv, importCsv } = await import('../src/csv')
    const r = importCsv('child,sex,birth_date,date,height_cm,weight_kg,head_cm\nK,boy,2023-06-15,2025-06-15,88,12.5,48.2\nK,boy,2023-06-15,2025-07-15,89,12.7,\n', [], new Set())
    expect(r.measurements.map(m => m.head)).toEqual([48.2, undefined])
    const out = toCsv(r.children, r.measurements); expect(out.split('\r\n')[0]).toContain('head_cm'); expect(importCsv(out, [], new Set()).measurements[0].head).toBe(48.2)
    expect(importCsv('child,sex,birth_date,date,height_cm,weight_kg,head_in\nK,boy,2023-06-15,2025-06-15,88,12.5,19\n', [], new Set()).measurements[0].head).toBeCloseTo(48.26, 2)
  })
  it('多次合法 CSV 导入产生的大型备份可回读、验证并恢复', async () => {
    const { encryptBackup, decryptBackup } = await import('../src/backup')
    const { importCsv } = await import('../src/csv')
    const { importRecords } = await import('../src/db')
    const db = database(), restored = database(), passphrase = 'test-backup-passphrase'
    const notes = '测'.repeat(500)
    const csvBatch = (start: number, count: number) => [
      'child,sex,birth_date,date,height_cm,weight_kg,notes',
      ...Array.from({ length: count }, (_, i) => {
        const date = new Date(Date.UTC(2010, 0, start + i + 1)).toISOString().slice(0, 10)
        return `Kid,boy,2010-01-01,${date},100,15,${notes}`
      }),
    ].join('\n')
    for (const [start, count] of [[0, 2500], [2500, 2501]]) {
      const csv = csvBatch(start, count)
      expect(new TextEncoder().encode(csv).byteLength).toBeLessThan(5 * 1024 * 1024)
      const current = await state(db)
      const parsed = importCsv(csv, current.children, new Set(current.measurements.map(m => m.dayKey)))
      await importRecords(parsed.children, parsed.measurements, db)
      if (!start) await verifyBackup(await exportData(db), db)
    }
    const data = await exportData(db)
    expect(data.measurements).toHaveLength(5001)
    const file = await encryptBackup(data, passphrase)
    expect(file.length).toBeGreaterThan(10 * 1024 * 1024)
    const decoded = await decryptBackup(file, passphrase)
    await verifyBackup(decoded, db)
    await restoreBackup(decoded, restored)
    expect(await restored.measurements.count()).toBe(5001)
    expect((await state(db)).verified).toBe(data.revision)
  }, 20_000)
})
