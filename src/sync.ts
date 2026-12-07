import { decryptBackup, encryptBackup, sameData } from './backup'
import { applySynced, db, exportData, verifyBackup, type Database } from './db'
import type { BackupData, Child, Measurement } from './types'

/**
 * GitHub 云同步：全家数据加密后存成私有仓库里的一个文件，多部手机读写同一个文件。
 *
 * - 文件内容 = 本应用的加密备份（AES-256-GCM，口令由家人自定，GitHub 上只能看到密文）+ 已删除记录的 ID 列表。
 * - 同步 = 拉取云端 → 与本机合并 → 写回云端（带 sha，若期间别的手机写过则重试）→ 合并结果写入本机。
 * - 合并规则：测量按 ID 取并集，已删除的 ID 不再出现；同一孩子同一天两边都记了，保留先记的那条。
 *   档案按 ID 合并，取最后修改时间较新的；两部手机各自新建的同名同生日同性别档案视为同一个孩子（用云端的 ID）。
 */
export interface SyncConfig { owner: string; repo: string; path: string; token: string; passphrase: string }
export interface SyncResult { pulled: number; pushed: boolean; at: string }
interface RemoteFile { format: 'growup-sync'; version: 1; deleted: string[]; backup: string }

const CONFIG_KEY = 'growup-sync', DELETED_KEY = 'growup-sync-deleted', LAST_KEY = 'growup-sync-last'
export const DEFAULT_PATH = 'growup-data.json'

export function loadConfig(): SyncConfig | null {
  try { const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null'); return c && c.owner && c.repo && c.token && c.passphrase ? { path: DEFAULT_PATH, ...c } : null } catch { return null }
}
export function saveConfig(c: SyncConfig | null) { if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c)); else { localStorage.removeItem(CONFIG_KEY); localStorage.removeItem(LAST_KEY) } }
export function lastSynced(): string | null { return localStorage.getItem(LAST_KEY) }
export function validateConfig(c: SyncConfig): SyncConfig {
  const owner = c.owner.trim(), repo = c.repo.trim(), token = c.token.trim(), path = (c.path || DEFAULT_PATH).trim()
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) throw new Error('请填写 GitHub 用户名和仓库名，例如 linzi126 / zhanggao-data')
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('令牌格式不对：应以 github_pat_ 或 ghp_ 开头')
  if (!/^[A-Za-z0-9._/-]{1,200}\.json$/.test(path)) throw new Error('文件名需以 .json 结尾')
  if (c.passphrase.length < 12) throw new Error('家庭口令至少12个字符；每部手机要填同一个')
  return { owner, repo, token, path, passphrase: c.passphrase }
}

/** 本机删除的记录 ID（墓碑），同步时并入云端，防止被别的手机“合并回来” */
export function rememberDeleted(id: string) {
  const ids = new Set<string>(JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]')); ids.add(id)
  localStorage.setItem(DELETED_KEY, JSON.stringify([...ids]))
}
function localDeleted(): string[] { try { return JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]') } catch { return [] } }

const newer = (a: Child, b: Child) => (a.updatedAt ?? a.createdAt) >= (b.updatedAt ?? b.createdAt) ? a : b
const sameKid = (a: Child, b: Child) => a.name === b.name && a.birthDate === b.birthDate && a.sex === b.sex

/** 合并本机与云端数据（纯函数，便于测试） */
export function mergeData(local: BackupData, remote: BackupData | null, deleted: Iterable<string>): BackupData {
  if (!remote) return { ...local, revision: local.revision + 1, exportedAt: new Date().toISOString() }
  const gone = new Set(deleted)
  const children = new Map<string, Child>(remote.children.map(c => [c.id, c]))
  const remap = new Map<string, string>()
  for (const c of local.children) {
    const same = children.get(c.id)
    if (same) { children.set(c.id, newer(c, same)); continue }
    const twin = remote.children.find(r => sameKid(r, c))
    if (twin) { remap.set(c.id, twin.id); children.set(twin.id, { ...newer(c, twin), id: twin.id }) }
    else children.set(c.id, c)
  }
  const fix = (m: Measurement): Measurement => { const id = remap.get(m.childId); return id ? { ...m, childId: id, dayKey: `${id}:${m.date}` } : m }
  const byId = new Map<string, Measurement>()
  for (const m of [...remote.measurements, ...local.measurements.map(fix)]) if (!gone.has(m.id) && !byId.has(m.id)) byId.set(m.id, m)
  const byDay = new Map<string, Measurement>()
  for (const m of [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) if (!byDay.has(m.dayKey) && children.has(m.childId)) byDay.set(m.dayKey, m)
  return { schema: 2, exportedAt: new Date().toISOString(), revision: Math.max(local.revision, remote.revision) + 1, children: [...children.values()], measurements: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)) }
}

function api(c: SyncConfig) {
  const url = `https://api.github.com/repos/${c.owner}/${c.repo}/contents/${c.path.split('/').map(encodeURIComponent).join('/')}`
  const headers = { Authorization: `Bearer ${c.token}`, 'X-GitHub-Api-Version': '2022-11-28' }
  const explain = (status: number) => status === 401 ? '令牌无效或已过期，请在 GitHub 重新生成' : status === 403 ? '令牌没有这个仓库的读写权限（Contents: Read and write）' : status === 404 ? '找不到仓库，或令牌无权访问它' : `GitHub 返回错误 ${status}`
  return {
    async get(): Promise<{ file: RemoteFile; sha: string } | null> {
      const r = await fetch(url, { headers: { ...headers, Accept: 'application/vnd.github+json' }, cache: 'no-store' })
      if (r.status === 404) {
        const repo = await fetch(`https://api.github.com/repos/${c.owner}/${c.repo}`, { headers, cache: 'no-store' })
        if (!repo.ok) throw new Error(explain(repo.status))
        return null
      }
      if (!r.ok) throw new Error(explain(r.status))
      const meta = await r.json() as { sha: string; content?: string; encoding?: string }
      let text: string
      if (meta.encoding === 'base64' && meta.content) text = new TextDecoder().decode(Uint8Array.from(atob(meta.content.replace(/\s/g, '')), ch => ch.charCodeAt(0)))
      else { const raw = await fetch(url, { headers: { ...headers, Accept: 'application/vnd.github.raw' }, cache: 'no-store' }); if (!raw.ok) throw new Error(explain(raw.status)); text = await raw.text() }
      const file = JSON.parse(text) as RemoteFile
      if (file.format !== 'growup-sync' || file.version !== 1 || typeof file.backup !== 'string' || !Array.isArray(file.deleted)) throw new Error('云端文件不是本应用的同步文件')
      return { file, sha: meta.sha }
    },
    /** 返回 false 表示期间被其他设备改过（sha 冲突），需要重新拉取合并 */
    async put(file: RemoteFile, sha?: string): Promise<boolean> {
      const bytes = new TextEncoder().encode(JSON.stringify(file))
      let bin = ''; for (const b of bytes) bin += String.fromCharCode(b)
      const r = await fetch(url, { method: 'PUT', headers: { ...headers, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `sync ${new Date().toISOString()}`, content: btoa(bin), ...(sha ? { sha } : {}) }) })
      if (r.status === 409 || r.status === 422) return false
      if (!r.ok) throw new Error(explain(r.status))
      return true
    },
  }
}

/** 执行一次同步。并发调用会合并为同一次。 */
let running: Promise<SyncResult> | null = null
export function syncNow(config = loadConfig(), database: Database = db): Promise<SyncResult> {
  if (!config) return Promise.reject(new Error('尚未设置云同步'))
  running ??= run(config, database).finally(() => { running = null })
  return running
}
async function run(config: SyncConfig, database: Database): Promise<SyncResult> {
  const remoteApi = api(config)
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await remoteApi.get()
    const remote = got ? await decryptBackup(got.file.backup, config.passphrase).catch(() => { throw new Error('家庭口令和云端数据不匹配：请在每部手机填写同一个口令') }) : null
    const deleted = [...new Set([...(got?.file.deleted ?? []), ...localDeleted()])]
    const local = await exportData(database)
    const merged = mergeData(local, remote, deleted)
    const remoteSame = remote && sameData({ ...merged, revision: remote.revision }, remote) && deleted.length === got!.file.deleted.length
    const final = remoteSame ? remote! : merged
    if (!remoteSame && !await remoteApi.put({ format: 'growup-sync', version: 1, deleted, backup: await encryptBackup(final, config.passphrase) }, got?.sha)) continue
    // 写回本机：与本机不同则替换；相同则只把当前版本记为已备份
    if (sameData({ ...final, revision: local.revision }, local)) await verifyBackup(local, database)
    else await applySynced(final, database)
    const at = new Date().toISOString(); localStorage.setItem(LAST_KEY, at)
    return { pulled: Math.max(0, final.measurements.length - local.measurements.length), pushed: !remoteSame, at }
  }
  throw new Error('同步冲突重试过多，请稍后再试')
}

/**
 * 一次性设置链接：把同步设置放在网址 # 之后（浏览器不会把 # 之后的内容发给任何服务器）。
 * 家人点开即自动设置好同步；链接等同钥匙，只发给家人。
 */
const JOIN = '#join='
function b64url(text: string) { let bin = ''; for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') }
function unb64url(s: string) { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0))) }
export function makeJoinLink(c: SyncConfig, appUrl: string): string {
  return `${appUrl.split('#')[0]}${JOIN}${b64url(JSON.stringify({ o: c.owner, r: c.repo, f: c.path, t: c.token, p: c.passphrase }))}`
}
/** 解析设置链接；不是设置链接返回 null，内容无效则抛错 */
export function parseJoinHash(hash: string): SyncConfig | null {
  if (!hash.startsWith(JOIN)) return null
  let v: { o: string; r: string; f?: string; t: string; p: string }
  try { v = JSON.parse(unb64url(hash.slice(JOIN.length))) } catch { throw new Error('设置链接不完整，请让家人重新复制发送') }
  return validateConfig({ owner: String(v.o ?? ''), repo: String(v.r ?? ''), path: String(v.f ?? DEFAULT_PATH), token: String(v.t ?? ''), passphrase: String(v.p ?? '') })
}
