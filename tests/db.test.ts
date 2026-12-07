import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { addChild, createDatabase, exportData, restoreBackup, saveMeasurement, state, verifyBackup } from '../src/db'
import { makeMeasurement } from '../src/domain'
const opened: ReturnType<typeof createDatabase>[] = []
function database() { const db = createDatabase(`growup-test-${crypto.randomUUID()}`); opened.push(db); return db }
const child = { id: 'a', name: 'test', sex: 'boy' as const, birthDate: '2023-06-15', createdAt: new Date().toISOString() }
const record = (date = '2026-06-15') => makeMeasurement(child, { date, time: '08:00', device: 'test', posture: 'height', trials: [{ height: 97.5, weight: 14.6 }, { height: 97.6, weight: 14.5 }, { height: 97.4, weight: 14.7 }], notes: '' })
afterEach(async () => { for (const db of opened.splice(0)) await db.delete() })
describe('IndexedDB 原子持久化与备份门槛', () => {
  it('最多两个档案，第三个被拒绝', async () => { const db = database(); await addChild(child, db); await addChild({ ...child, id: 'b' }, db); await expect(addChild({ ...child, id: 'c' }, db)).rejects.toThrow('两个'); expect(await db.children.count()).toBe(2) })
  it('三次读数持久化，关闭重开仍在', async () => { const db = database(); await addChild(child, db); const r = record(); await saveMeasurement(r, db); db.close(); await db.open(); expect(await db.measurements.get(r.id)).toEqual(r) })
  it('未验证备份阻止下一条，验证后解锁', async () => { const db = database(); await addChild(child, db); await saveMeasurement(record(), db); await expect(saveMeasurement(record('2026-07-15'), db)).rejects.toThrow('备份'); await verifyBackup(await exportData(db), db); await saveMeasurement(record('2026-07-15'), db); expect(await db.measurements.count()).toBe(2) })
  it('同月重复不会覆盖，失败不增加revision', async () => { const db = database(); await addChild(child, db); await saveMeasurement(record(), db); await verifyBackup(await exportData(db), db); const before = await state(db); await expect(saveMeasurement(record('2026-06-20'), db)).rejects.toThrow('当月'); expect((await state(db)).revision).toBe(before.revision); expect(await db.measurements.count()).toBe(1) })
  it('旧备份不能标记最新版本已验证', async () => { const db = database(); await addChild(child, db); const old = await exportData(db); await saveMeasurement(record(), db); await expect(verifyBackup(old, db)).rejects.toThrow('最新') })
  it('空数据库可恢复；错误备份不会损坏已有记录', async () => { const a = database(), b = database(); await addChild(child, a); await saveMeasurement(record(), a); const data = await exportData(a); await restoreBackup(data, b); expect((await state(b)).measurements[0]).toEqual(data.measurements[0]); await expect(restoreBackup({ ...data, schema: 2 } as never, b)).rejects.toThrow(); expect(await b.measurements.count()).toBe(1) })
  it('覆盖本机前必须备份，整批原子恢复', async () => { const db = database(); await addChild(child, db); const empty = { schema: 1 as const, revision: 0, exportedAt: new Date().toISOString(), children: [], measurements: [] }; await expect(restoreBackup(empty, db)).rejects.toThrow('备份'); expect(await db.children.count()).toBe(1); await verifyBackup(await exportData(db), db); await restoreBackup(empty, db); expect(await db.children.count()).toBe(0) })
})
