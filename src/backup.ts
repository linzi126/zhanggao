import type { BackupData, Child, Measurement, MeasurementSource } from './types'
import { MAX_CHILDREN, validateParentHeight, localDate, makeMeasurement, parseDate, validateAvatar } from './domain'
const ITERATIONS = 310_000
// 转换块按 3 字节 / 4 字符对齐，避免大型备份生成整个密文大小的临时二进制字符串。
const BASE64_BLOCK = 24 * 1024
const MAX_CIVIL_OFFSET_MS = 14 * 60 * 60 * 1000
const encoder = new TextEncoder()
const fail = () => { throw new Error('备份格式无效、版本不支持或数据不完整') }
function object(v: unknown): Record<string, unknown> { if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(); return v as Record<string, unknown> }
function text(v: unknown, max: number): string { if (typeof v !== 'string' || v.length > max) return fail(); return v }
function b64(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += BASE64_BLOCK) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + BASE64_BLOCK))))
  }
  return chunks.join('')
}
function bytes(value: unknown, max = Infinity): Uint8Array<ArrayBuffer> {
  const str = text(value, max)
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str)) return fail()
  const padding = str.endsWith('==') ? 2 : str.endsWith('=') ? 1 : 0
  if (str.length % 4 === 1 || (padding && str.length % 4 !== 0)) return fail()
  const encodedBlock = BASE64_BLOCK / 3 * 4
  try {
    const decoded = new Uint8Array(Math.floor((str.length - padding) * 3 / 4))
    let offset = 0
    for (let i = 0; i < str.length; i += encodedBlock) {
      const chunk = atob(str.slice(i, i + encodedBlock))
      for (let j = 0; j < chunk.length; j++) decoded[offset++] = chunk.charCodeAt(j)
    }
    return decoded
  } catch { return fail() }
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 12 || password.length > 256) throw new Error('备份口令需12–256个字符，请独立保存；无法找回')
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
/**
 * 严格校验并规范化备份内容。schema 2 只含原始测量；schema 1（旧版，含当时的评分快照）
 * 导入时丢弃快照、按原始值重算中位数与BMI，评分由当前所选标准实时计算。
 */
export function validateBackup(value: unknown): BackupData {
  const data = object(value)
  if ((data.schema !== 1 && data.schema !== 2) || !Number.isSafeInteger(data.revision) || Number(data.revision) < 0 || Number(data.revision) >= 1_000_000_000 || !Array.isArray(data.children) || data.children.length > MAX_CHILDREN || !Array.isArray(data.measurements)) return fail()
  const legacy = data.schema === 1
  const exportedAt = text(data.exportedAt, 40)
  // 出生日期是当地日历日期，导出时间采用 UTC。UTC+14 已进入的日期也可能是有效生日。
  const latestExportDate = new Date(Date.parse(exportedAt) + MAX_CIVIL_OFFSET_MS)
  if (!Number.isFinite(latestExportDate.getTime())) return fail()
  const latestExportDay = latestExportDate.toISOString().slice(0, 10)
  const childIds = new Set<string>(), dayKeys = new Set<string>(), ids = new Set<string>()
  const children: Child[] = data.children.map(item => {
    const c = object(item)
    const id = text(c.id, 100), name = text(c.name, 24), birthDate = text(c.birthDate, 10), createdAt = text(c.createdAt, 40)
    parseDate(birthDate)
    if (!id || !name.trim() || childIds.has(id) || !['boy', 'girl'].includes(String(c.sex)) || !Number.isFinite(Date.parse(createdAt)) || birthDate > localDate() || birthDate > latestExportDay) return fail()
    let avatar: string | undefined, fatherHeight: number | undefined, motherHeight: number | undefined
    try { avatar = validateAvatar(c.avatar); fatherHeight = validateParentHeight(c.fatherHeight); motherHeight = validateParentHeight(c.motherHeight) } catch { return fail() }
    const updatedAt = typeof c.updatedAt === 'string' && Number.isFinite(Date.parse(c.updatedAt)) ? c.updatedAt.slice(0, 40) : undefined
    childIds.add(id)
    return { id, name, birthDate, sex: c.sex as Child['sex'], createdAt, ...(updatedAt ? { updatedAt } : {}), ...(avatar ? { avatar } : {}), ...(fatherHeight ? { fatherHeight } : {}), ...(motherHeight ? { motherHeight } : {}) }
  })
  const measurements: Measurement[] = data.measurements.map(item => {
    const m = object(item), child = children.find(c => c.id === m.childId)
    const source = (legacy ? 'home' : m.source) as MeasurementSource
    if (!child || !['home', 'clinic'].includes(source) || !Array.isArray(m.trials)) return fail()
    const trials = m.trials.map(item => { const t = object(item); if (typeof t.height !== 'number' || typeof t.weight !== 'number') return fail(); return { height: t.height, weight: t.weight } })
    const record = makeMeasurement(child, { date: text(m.date, 10), time: text(m.time, 5), source, device: text(m.device, 100), posture: m.posture as Measurement['posture'], trials, notes: text(m.notes, 1000), head: m.head as number | undefined })
    const id = text(m.id, 100), createdAt = text(m.createdAt, 40)
    if (!id || ids.has(id) || dayKeys.has(record.dayKey) || (!legacy && m.dayKey !== record.dayKey) || !Number.isFinite(Date.parse(createdAt)) || m.height !== record.height || m.weight !== record.weight || !Number.isFinite(Number(m.bmi)) || Math.abs(Number(m.bmi) - record.bmi) > 1e-9 || (m.head !== undefined && m.head !== record.head)) return fail()
    ids.add(id); dayKeys.add(record.dayKey)
    return { ...record, id, createdAt }
  })
  return { schema: 2, exportedAt, revision: Number(data.revision), children, measurements }
}
export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  validateBackup(data)
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('growup:1') }, await key(password, salt), encoder.encode(JSON.stringify(data)))
  return JSON.stringify({ format: 'growup', version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, cipher: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(encrypted)) })
}
export async function decryptBackup(file: string, password: string): Promise<BackupData> {
  let e: Record<string, unknown>
  try { e = object(JSON.parse(file)) } catch { return fail() }
  if (e.format !== 'growup' || e.version !== 1 || e.kdf !== 'PBKDF2-SHA256' || e.iterations !== ITERATIONS || e.cipher !== 'AES-256-GCM') return fail()
  const salt = bytes(e.salt, 24), iv = bytes(e.iv, 16)
  if (salt.length !== 16 || iv.length !== 12) return fail()
  const cipher = bytes(e.data)
  if (cipher.length < 16) return fail()
  let plain: ArrayBuffer
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('growup:1') }, await key(password, salt), cipher) } catch { throw new Error('口令错误或备份已损坏；现有数据没有改变') }
  try { return validateBackup(JSON.parse(new TextDecoder().decode(plain))) } catch { return fail() }
}
export function sameData(a: BackupData, b: BackupData): boolean {
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => [key, stable(v)])) : value
  const canonical = (d: BackupData) => JSON.stringify(stable({ revision: d.revision, children: [...d.children].sort((x, y) => x.id.localeCompare(y.id)), measurements: [...d.measurements].sort((x, y) => x.id.localeCompare(y.id)) }))
  return canonical(a) === canonical(b)
}
export function download(content: string, filename: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
