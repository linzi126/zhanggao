import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addChild, createDatabase, exportData, removeMeasurement, replaceMeasurement, saveMeasurements, state, updateChild } from '../src/db'
import { makeMeasurement } from '../src/domain'
import { mergeData, rememberDeleted, syncNow, validateConfig, type SyncConfig } from '../src/sync'
import type { BackupData, Child } from '../src/types'

// 虚构测试数据；不包含任何真实家庭信息
const opened: Dexie[] = []
function database() { const d = createDatabase(`sync-test-${crypto.randomUUID()}`); opened.push(d); return d }
const kid: Child = { id: 'k1', name: 'test-kid', sex: 'boy', birthDate: '2023-06-15', createdAt: '2026-01-01T00:00:00.000Z' }
const rec = (c: Child, date: string, h = 97.5) => makeMeasurement(c, { date, time: '08:00', source: 'clinic', device: 'test', posture: 'height', trials: [{ height: h, weight: 14.6 }], notes: '' })
const config: SyncConfig = { owner: 'fam', repo: 'data', path: 'growup-data.json', token: 'github_pat_' + 'x'.repeat(30), passphrase: 'correct horse battery' }

/** 每部“手机”有自己的 localStorage */
function storage() { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) } } }
function useDevice(s: ReturnType<typeof storage>) { vi.stubGlobal('localStorage', s) }

/** 内存版 GitHub Contents API：支持 sha 冲突检测 */
function fakeGitHub() {
  let file: { text: string; sha: string } | null = null, n = 0
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    expect(String((init?.headers as Record<string, string>).Authorization)).toBe(`Bearer ${config.token}`)
    if (!url.includes('/contents/')) return json(200, { name: 'data' })
    if (!init?.method || init.method === 'GET') return file ? json(200, { sha: file.sha, encoding: 'base64', content: btoa(file.text) }) : json(404, {})
    const body = JSON.parse(String(init.body)) as { content: string; sha?: string }
    if ((file?.sha ?? undefined) !== body.sha) return json(409, {})
    file = { text: atob(body.content), sha: `sha${++n}` }
    return json(200, {})
  })
  vi.stubGlobal('fetch', fetchMock)
  return { get text() { return file?.text ?? '' } }
}

beforeEach(() => { vi.unstubAllGlobals() })
afterEach(async () => { vi.unstubAllGlobals(); for (const d of opened.splice(0)) { d.close(); await Dexie.delete(d.name) } })

describe('云同步：合并规则', () => {
  const base = (over: Partial<BackupData> = {}): BackupData => ({ schema: 2, exportedAt: '2026-12-07T00:00:00.000Z', revision: 1, children: [kid], measurements: [], ...over })
  it('测量取并集；已删除的不再出现；同一天两边都记了保留先记的', () => {
    const a = rec(kid, '2026-06-15'), b = rec(kid, '2026-07-15'), c = { ...rec(kid, '2026-07-15', 98), createdAt: '2099-01-01T00:00:00.000Z' }
    const m = mergeData(base({ measurements: [a, c] }), base({ measurements: [b] }), [])
    expect(m.measurements.map(x => x.id).sort()).toEqual([a.id, b.id].sort())
    expect(mergeData(base({ measurements: [a] }), base({ measurements: [a, b] }), [b.id]).measurements.map(x => x.id)).toEqual([a.id])
  })
  it('两部手机各自建的同一个孩子合并为一个（用云端ID，记录跟着改）', () => {
    const mine: Child = { ...kid, id: 'k2' }, r = rec(mine, '2026-06-15')
    const m = mergeData(base({ children: [mine], measurements: [r] }), base(), [])
    expect(m.children.map(c => c.id)).toEqual(['k1']); expect(m.measurements[0].childId).toBe('k1'); expect(m.measurements[0].dayKey).toBe('k1:2026-06-15')
  })
  it('档案取最后修改时间较新的', () => {
    const edited = { ...kid, name: 'renamed', updatedAt: '2026-12-01T00:00:00.000Z' }
    expect(mergeData(base(), base({ children: [edited] }), []).children[0].name).toBe('renamed')
    expect(mergeData(base({ children: [edited] }), base(), []).children[0].name).toBe('renamed')
  })
  it('配置校验', () => {
    expect(() => validateConfig({ ...config, token: 'abc' })).toThrow('令牌')
    expect(() => validateConfig({ ...config, passphrase: 'short' })).toThrow('口令')
    expect(validateConfig({ ...config, owner: ' fam ' }).owner).toBe('fam')
  })
})

describe('云同步：两部手机', () => {
  it('妈妈记录→上传；爸爸新手机同步后看到；爸爸再记，妈妈同步后也看到；删除也会同步', async () => {
    const gh = fakeGitHub()
    const momStore = storage(), dadStore = storage()
    const mom = database(), dad = database()

    useDevice(momStore)
    await addChild(kid, mom); await saveMeasurements([rec(kid, '2026-06-15')], mom)
    await syncNow(config, mom)
    expect(gh.text).toContain('growup-sync'); expect(gh.text).not.toContain('test-kid') // 云端只有密文
    expect((await state(mom)).verified).toBe((await state(mom)).revision) // 同步即视为已备份，可继续录入

    useDevice(dadStore)
    await syncNow(config, dad)
    expect((await exportData(dad)).measurements.map(m => m.date)).toEqual(['2026-06-15'])
    await saveMeasurements([rec(kid, '2026-07-15')], dad)
    await syncNow(config, dad)

    useDevice(momStore)
    await syncNow(config, mom)
    expect((await exportData(mom)).measurements.map(m => m.date)).toEqual(['2026-06-15', '2026-07-15'])

    const first = (await exportData(mom)).measurements[0]
    await removeMeasurement(first.id, mom); rememberDeleted(first.id); await syncNow(config, mom)
    useDevice(dadStore)
    await syncNow(config, dad)
    expect((await exportData(dad)).measurements.map(m => m.date)).toEqual(['2026-07-15'])
  })
  it('档案修改会同步；口令不一致时拒绝且不改本机', async () => {
    fakeGitHub()
    const a = storage(), b = storage(), pa = database(), pb = database()
    useDevice(a); await addChild(kid, pa); await syncNow(config, pa)
    useDevice(b); await syncNow(config, pb)
    useDevice(a); await updateChild({ ...kid, fatherHeight: 175 }, pa); await syncNow(config, pa)
    useDevice(b); await syncNow(config, pb)
    expect((await exportData(pb)).children[0].fatherHeight).toBe(175)
    const c = storage(), pc = database(); useDevice(c)
    await expect(syncNow({ ...config, passphrase: 'another long phrase' }, pc)).rejects.toThrow('口令')
    expect((await exportData(pc)).children).toHaveLength(0)
  })
  it('同步进行中换了头像：不会被同步结果覆盖，并会一起上传', async () => {
    fakeGitHub()
    const real = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<Response>
    const a = storage(), b = storage(), pa = database(), pb = database()
    useDevice(a); await addChild(kid, pa)
    const avatar = 'data:image/png;base64,AAAA'
    let edited = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT' && !edited) { edited = true; await updateChild({ ...kid, avatar }, pa) }
      return real(url, init)
    })
    await syncNow(config, pa)
    expect(edited).toBe(true)
    expect((await exportData(pa)).children[0].avatar).toBe(avatar)
    const s = await state(pa); expect(s.verified).toBe(s.revision)
    useDevice(b); await syncNow(config, pb)
    expect((await exportData(pb)).children[0].avatar).toBe(avatar)
  })
  it('两部手机各自有新记录时合并成同一份', async () => {
    fakeGitHub()
    const a = storage(), b = storage(), pa = database(), pb = database()
    useDevice(a); await addChild(kid, pa); await syncNow(config, pa)
    useDevice(b); await syncNow(config, pb); await saveMeasurements([rec(kid, '2026-08-15')], pb)
    useDevice(a); await saveMeasurements([rec(kid, '2026-09-15')], pa)
    useDevice(b); await syncNow(config, pb)
    useDevice(a); await syncNow(config, pa)
    expect((await exportData(pa)).measurements.map(m => m.date)).toEqual(['2026-08-15', '2026-09-15'])
  })
})

describe('一次性设置链接', () => {
  it('生成的链接能还原同一份设置；设置在 # 之后；损坏的链接给出提示', async () => {
    const { makeJoinLink, parseJoinHash } = await import('../src/sync')
    const link = makeJoinLink({ ...config, passphrase: '全家口令 with spaces & 符号' }, 'https://example.test/app/#settings')
    expect(link.startsWith('https://example.test/app/#join=')).toBe(true)
    expect(link).not.toContain(config.token) // 不以明文出现
    expect(parseJoinHash(link.slice(link.indexOf('#')))).toEqual({ ...config, passphrase: '全家口令 with spaces & 符号' })
    expect(parseJoinHash('#home')).toBeNull()
    expect(() => parseJoinHash('#join=@@@')).toThrow('设置链接')
  })
})

describe('修改记录', () => {
  it('修改后同步到另一部手机，旧数值不会被合并回来；改到已有记录的日期被拒绝', async () => {
    fakeGitHub()
    const a = storage(), b = storage(), pa = database(), pb = database()
    useDevice(a); await addChild(kid, pa); await saveMeasurements([rec(kid, '2026-06-15', 97.5), rec(kid, '2026-07-15', 98)], pa); await syncNow(config, pa)
    useDevice(b); await syncNow(config, pb)
    useDevice(a)
    const old = (await exportData(pa)).measurements[0]
    const fixed = rec(kid, '2026-06-16', 96.5)
    await replaceMeasurement(old.id, fixed, pa); rememberDeleted(old.id); await syncNow(config, pa)
    await expect(replaceMeasurement(fixed.id, rec(kid, '2026-07-15'), pa)).rejects.toThrow('已有另一条记录')
    useDevice(b); await syncNow(config, pb)
    const got = (await exportData(pb)).measurements
    expect(got.map(m => [m.date, m.height])).toEqual([['2026-06-16', 96.5], ['2026-07-15', 98]])
  })
})
