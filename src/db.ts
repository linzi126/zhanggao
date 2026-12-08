import Dexie, { type EntityTable } from 'dexie'
import { sameData, validateBackup } from './backup'
import { MAX_CHILDREN, makeMeasurement, validateChild } from './domain'
import type { BackupData, Child, Measurement } from './types'
export interface Setting { key: string; value: number | string }
export function createDatabase(name = 'growup-zzz') {
  const db = new Dexie(name) as Dexie & { children: EntityTable<Child, 'id'>; measurements: EntityTable<Measurement, 'id'>; settings: EntityTable<Setting, 'key'> }
  db.version(1).stores({ children: 'id,birthDate', measurements: 'id,childId,date,&monthKey', settings: 'key' })
  // v2：只保存原始测量（评分改为实时计算）；每孩每月一条 → 每孩每天一条；新增记录来源
  db.version(2).stores({ measurements: 'id,childId,date,&dayKey' }).upgrade(tx => tx.table('measurements').toCollection().modify((m: Record<string, unknown>) => {
    m.dayKey = `${m.childId}:${m.date}`
    m.source = 'home'
    delete m.monthKey; delete m.scores; delete m.standardId; delete m.algorithm
  }))
  return db
}
export const db = createDatabase()
export type Database = ReturnType<typeof createDatabase>
export async function state(database = db) {
  return database.transaction('r', database.children, database.measurements, database.settings, async () => ({ children: await database.children.orderBy('birthDate').toArray(), measurements: await database.measurements.orderBy('date').toArray(), revision: Number((await database.settings.get('revision'))?.value || 0), verified: Number((await database.settings.get('verifiedRevision'))?.value ?? -1) }))
}
export async function exportData(database = db): Promise<BackupData> {
  const s = await state(database)
  return { schema: 2, exportedAt: new Date().toISOString(), revision: s.revision, children: s.children, measurements: s.measurements }
}
async function bump(database: Database) { const revision = Number((await database.settings.get('revision'))?.value || 0); await database.settings.put({ key: 'revision', value: revision + 1 }) }
export async function addChild(child: Child, database = db) {
  validateChild(child)
  await database.transaction('rw', database.children, database.settings, async () => {
    if (await database.children.count() >= MAX_CHILDREN) throw new Error(`最多建立${MAX_CHILDREN}个孩子的档案`)
    await database.children.add(child); await bump(database)
  })
}
/** 修改昵称、头像、性别或生日。评分实时计算，历史测量无需改写；但生日改动后需与已有测量日期相容。 */
export async function updateChild(child: Child, database = db) {
  validateChild(child, undefined, false)
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    if (!await database.children.get(child.id)) throw new Error('孩子档案不存在')
    const records = await database.measurements.where('childId').equals(child.id).toArray()
    for (const r of records) makeMeasurement(child, r)
    await database.children.put({ ...child, updatedAt: new Date().toISOString() }); await bump(database)
  })
}
/**
 * 原子保存一批测量（双胞胎同次测量一起保存）：任何一条失败，整批不写入。
 * 已有测量时，必须先验证最新加密备份才能继续录入。
 */
export async function saveMeasurements(batch: Measurement[], database = db) {
  if (!batch.length) throw new Error('没有要保存的测量')
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const s = await state(database)
    if (s.measurements.length && s.verified !== s.revision) throw new Error('请先导出并验证最新加密备份，再继续录入')
    const seen = new Set<string>()
    const checkedBatch: Measurement[] = []
    for (const record of batch) {
      const child = await database.children.get(record.childId)
      if (!child) throw new Error('孩子档案不存在')
      const checked = makeMeasurement(child, record)
      if (record.height !== checked.height || record.weight !== checked.weight || record.dayKey !== checked.dayKey) throw new Error('记录校验失败，请重新录入')
      if (seen.has(checked.dayKey) || await database.measurements.where('dayKey').equals(checked.dayKey).count()) throw new Error(`${child.name}在${checked.date}已有记录，请从历史记录中更正`)
      seen.add(checked.dayKey)
      checkedBatch.push({ ...checked, id: record.id, createdAt: record.createdAt })
    }
    await database.measurements.bulkAdd(checkedBatch); await bump(database)
  })
}
export async function saveMeasurement(record: Measurement, database = db) { await saveMeasurements([record], database) }
/** CSV 导入：新档案和测量在同一事务中写入；同样遵守“已有测量须先验证备份”的门槛 */
export async function importRecords(children: Child[], measurements: Measurement[], database = db) {
  if (!children.length && !measurements.length) throw new Error('没有新的记录需要导入')
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const s = await state(database)
    if (s.measurements.length && s.verified !== s.revision) throw new Error('请先导出并验证最新加密备份，再导入')
    if (s.children.length + children.length > MAX_CHILDREN) throw new Error(`最多建立${MAX_CHILDREN}个孩子的档案`)
    for (const c of children) { validateChild(c, undefined, false); await database.children.add(c) }
    for (const m of measurements) {
      const child = children.find(c => c.id === m.childId) ?? await database.children.get(m.childId)
      if (!child) throw new Error('孩子档案不存在')
      const checked = makeMeasurement(child, m)
      if (checked.dayKey !== m.dayKey || await database.measurements.where('dayKey').equals(m.dayKey).count()) throw new Error(`${child.name}在${m.date}已有记录`)
    }
    await database.measurements.bulkAdd(measurements); await bump(database)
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
/**
 * 写入云同步合并后的完整数据（本机记录已包含在合并结果中）。
 * 云端已保存同一份加密数据，因此同时把它记为“已验证备份”。
 * 传入 expectedRevision 时：若同步期间本机又有修改（版本号变了，例如刚换了头像），什么都不写并返回 false，
 * 由同步重新合并，避免用同步开始时的旧数据覆盖刚做的修改。
 */
export async function applySynced(data: BackupData, database = db, expectedRevision?: number): Promise<boolean> {
  const checked = validateBackup(data)
  return database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    const current = await exportData(database)
    if (expectedRevision !== undefined && current.revision !== expectedRevision) return false
    const now = new Date().toISOString()
    if (sameData({ ...checked, revision: current.revision }, current)) {
      await database.settings.put({ key: 'verifiedRevision', value: current.revision }); await database.settings.put({ key: 'verifiedAt', value: now })
      return true
    }
    await database.children.clear(); await database.measurements.clear()
    await database.children.bulkAdd(checked.children); await database.measurements.bulkAdd(checked.measurements)
    await database.settings.put({ key: 'revision', value: checked.revision }); await database.settings.put({ key: 'verifiedRevision', value: checked.revision }); await database.settings.put({ key: 'verifiedAt', value: now })
    return true
  })
}
/**
 * 修改一条测量：删除旧记录，写入按新数值重新生成的记录（新 ID）。
 * 用新 ID 是为了多设备同步：旧 ID 记为已删除，其他手机不会把旧版本合并回来。
 */
export async function replaceMeasurement(oldId: string, record: Measurement, database = db) {
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    if (!await database.measurements.get(oldId)) throw new Error('记录不存在')
    const clash = await database.measurements.where('dayKey').equals(record.dayKey).first()
    if (clash && clash.id !== oldId) throw new Error(`${record.date} 已有另一条记录，请换一个日期`)
    await database.measurements.delete(oldId); await database.measurements.add(record); await bump(database)
  })
}
export async function removeMeasurement(id: string, database = db) {
  await database.transaction('rw', database.children, database.measurements, database.settings, async () => {
    if (!await database.measurements.get(id)) throw new Error('记录不存在')
    await database.measurements.delete(id); await bump(database)
  })
}
