import Dexie, { type EntityTable } from 'dexie'
import { sameData, validateBackup } from './backup'
import { makeMeasurement, validateChild } from './domain'
import type { BackupData, Child, Measurement } from './types'
export interface Setting { key: string; value: number | string }
export function createDatabase(name = 'growup-zzz') {
  const db = new Dexie(name) as Dexie & { children: EntityTable<Child, 'id'>; measurements: EntityTable<Measurement, 'id'>; settings: EntityTable<Setting, 'key'> }
  db.version(1).stores({ children: 'id,birthDate', measurements: 'id,childId,date,&monthKey', settings: 'key' })
  return db
}
export const db = createDatabase()
export type Database = ReturnType<typeof createDatabase>
export async function state(database = db) {
  return database.transaction('r', database.children, database.measurements, database.settings, async () => ({ children: await database.children.orderBy('birthDate').toArray(), measurements: await database.measurements.orderBy('date').toArray(), revision: Number((await database.settings.get('revision'))?.value || 0), verified: Number((await database.settings.get('verifiedRevision'))?.value ?? -1) }))
}
export async function exportData(database = db): Promise<BackupData> {
  const s = await state(database)
  return { schema: 1, exportedAt: new Date().toISOString(), revision: s.revision, children: s.children, measurements: s.measurements }
}
async function bump(database: Database) { const revision = Number((await database.settings.get('revision'))?.value || 0); await database.settings.put({ key: 'revision', value: revision + 1 }) }
export async function addChild(child: Child, database = db) {
  validateChild(child)
  await database.transaction('rw', database.children, database.settings, async () => {
    if (await database.children.count() >= 2) throw new Error('家庭版最多建立两个孩子的档案')
    await database.children.add(child); await bump(database)
  })
}
export async function saveMeasurement(record: Measurement, database = db) {
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const child = await database.children.get(record.childId)
    if (!child) throw new Error('孩子档案不存在')
    const s = await state(database)
    if (s.measurements.length && s.verified !== s.revision) throw new Error('请先导出并验证最新加密备份，再继续录入')
    const checked = makeMeasurement(child, record)
    if (record.height !== checked.height || record.weight !== checked.weight || record.standardId !== checked.standardId) throw new Error('记录校验失败，请重新录入')
    if (await database.measurements.where('monthKey').equals(checked.monthKey).count()) throw new Error('这个孩子当月已有记录，请从历史记录中更正')
    await database.measurements.add({ ...checked, id: record.id, createdAt: record.createdAt }); await bump(database)
  })
}
export async function verifyBackup(data: BackupData, database = db) {
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    if (!sameData(data, await exportData(database))) throw new Error('此备份不包含本机全部最新记录，请重新导出并验证')
    await database.settings.put({ key: 'verifiedRevision', value: data.revision }); await database.settings.put({ key: 'verifiedAt', value: new Date().toISOString() })
  })
}
export async function restoreBackup(data: BackupData, database = db) {
  const checked = validateBackup(data)
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const s = await state(database)
    if ((s.children.length || s.measurements.length) && s.verified !== s.revision) throw new Error('覆盖前请先导出并验证本机当前数据的备份')
    await database.children.clear(); await database.measurements.clear()
    await database.children.bulkAdd(checked.children); await database.measurements.bulkAdd(checked.measurements)
    const revision = Math.max(s.revision, checked.revision) + 1
    await database.settings.put({ key: 'revision', value: revision }); await database.settings.put({ key: 'verifiedRevision', value: revision }); await database.settings.put({ key: 'verifiedAt', value: new Date().toISOString() })
  })
}
export async function removeMeasurement(id: string, database = db) {
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const s = await state(database)
    if (s.verified !== s.revision) throw new Error('更正前请先导出并验证最新备份')
    if (!await database.measurements.get(id)) throw new Error('记录不存在')
    await database.measurements.delete(id); await bump(database)
  })
}
