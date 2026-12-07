import type { BackupData, Child, Measurement } from './types'
import { ALGORITHM, STANDARD, localDate, makeMeasurement, parseDate } from './domain'
const ITERATIONS = 310_000
const MAX_BYTES = 10 * 1024 * 1024
const encoder = new TextEncoder()
const fail = () => { throw new Error('备份格式无效、版本不支持或数据不完整') }
function object(v: unknown): Record<string, unknown> { if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(); return v as Record<string, unknown> }
function text(v: unknown, max: number): string { if (typeof v !== 'string' || v.length > max) return fail(); return v }
function b64(bytes: Uint8Array): string { let str = ''; for (const b of bytes) str += String.fromCharCode(b); return btoa(str) }
function bytes(value: unknown, max: number): Uint8Array<ArrayBuffer> { const str = text(value, max); if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str)) return fail(); try { return Uint8Array.from(atob(str), c => c.charCodeAt(0)) } catch { return fail() } }
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 12 || password.length > 256) throw new Error('备份口令需12–256个字符，请独立保存；无法找回')
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export function validateBackup(value: unknown): BackupData {
  const data = object(value)
  if (data.schema !== 1 || !Number.isSafeInteger(data.revision) || Number(data.revision) < 0 || Number(data.revision) >= 1_000_000_000 || !Array.isArray(data.children) || data.children.length > 2 || !Array.isArray(data.measurements) || data.measurements.length > 2000) return fail()
  const exportedAt = text(data.exportedAt, 40)
  if (!Number.isFinite(Date.parse(exportedAt))) return fail()
  const childIds = new Set<string>(), monthKeys = new Set<string>(), ids = new Set<string>()
  const children: Child[] = data.children.map(item => {
    const c = object(item)
    const id = text(c.id, 100), name = text(c.name, 24), birthDate = text(c.birthDate, 10), createdAt = text(c.createdAt, 40)
    parseDate(birthDate)
    if (!id || !name.trim() || childIds.has(id) || !['boy', 'girl'].includes(String(c.sex)) || !Number.isFinite(Date.parse(createdAt)) || birthDate > localDate() || birthDate > exportedAt.slice(0, 10)) return fail()
    childIds.add(id)
    return { id, name, birthDate, sex: c.sex as Child['sex'], createdAt }
  })
  const measurements: Measurement[] = data.measurements.map(item => {
    const m = object(item), child = children.find(c => c.id === m.childId)
    if (!child || m.standardId !== STANDARD || m.algorithm !== ALGORITHM || !Array.isArray(m.trials) || m.trials.length !== 3) return fail()
    const trials = m.trials.map(item => { const t = object(item); if (typeof t.height !== 'number' || typeof t.weight !== 'number') return fail(); return { height: t.height, weight: t.weight } })
    const record = makeMeasurement(child, { date: text(m.date, 10), time: text(m.time, 5), device: text(m.device, 100), posture: m.posture as Measurement['posture'], trials, notes: text(m.notes, 1000) })
    const id = text(m.id, 100), createdAt = text(m.createdAt, 40)
    if (!id || ids.has(id) || monthKeys.has(record.monthKey) || m.monthKey !== record.monthKey || !Number.isFinite(Date.parse(createdAt)) || m.height !== record.height || m.weight !== record.weight || Math.abs(Number(m.bmi) - record.bmi) > 1e-9 || !Number.isFinite(Number(m.bmi))) return fail()
    for (const metric of ['height', 'weight', 'bmi'] as const) {
      const score = object(object(m.scores)[metric])
      for (const [k, v] of Object.entries(record.scores[metric])) if (score[k] !== v) return fail()
    }
    ids.add(id); monthKeys.add(record.monthKey)
    return { ...record, id, createdAt }
  })
  return { schema: 1, exportedAt, revision: Number(data.revision), children, measurements }
}
export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  validateBackup(data)
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('growup:1') }, await key(password, salt), encoder.encode(JSON.stringify(data)))
  return JSON.stringify({ format: 'growup', version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, cipher: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(encrypted)) })
}
export async function decryptBackup(file: string, password: string): Promise<BackupData> {
  if (file.length > MAX_BYTES) throw new Error('备份不能超过10MB')
  let e: Record<string, unknown>
  try { e = object(JSON.parse(file)) } catch { return fail() }
  if (e.format !== 'growup' || e.version !== 1 || e.kdf !== 'PBKDF2-SHA256' || e.iterations !== ITERATIONS || e.cipher !== 'AES-256-GCM') return fail()
  const salt = bytes(e.salt, 24), iv = bytes(e.iv, 16), cipher = bytes(e.data, MAX_BYTES)
  if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) return fail()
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
