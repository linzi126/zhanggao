<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { liveQuery } from 'dexie'
import { registerSW } from 'virtual:pwa-register'
import { addChild, db, exportData, importRecords, removeMeasurement, replaceMeasurement, restoreBackup, saveMeasurements, state, updateChild, verifyBackup } from './db'
import { decryptBackup, download, encryptBackup } from './backup'
import { ageMonthsExact, ageText, allMetrics, unitFactor, displayNumber, displayValue, localDate, makeMeasurement, median3, METRIC_UNITS, metricLabels, metrics, postureFor, rangeStart, toMetric, unitOf, valueOf, velocity, type UnitPrefs } from './domain'
import { importCsv, toCsv } from './csv'
import { loadPhoto, type Decoded } from './avatar'
import AvatarCropper from './components/AvatarCropper.vue'
import RecentTrend from './components/RecentTrend.vue'
import { daysBetween, trendSummary, type Change } from './trend'
import { reminderICS } from './reminder'
import { copyText } from './clipboard'
import { DEFAULT_PATH, lastSynced, loadConfig, makeJoinLink, parseJoinHash, rememberDeleted, saveConfig, syncNow, validateConfig } from './sync'
import { adultHeight, DEFAULT_STANDARD, getStandard, isUsable, score, standards, targetHeight, valueAt, type LineMode, type StandardId } from './standards'
import type { BackupData, Child, Measurement, MeasurementSource, Metric } from './types'
const GrowthChart = defineAsyncComponent(() => import('./components/GrowthChart.vue'))
const WeightHeightChart = defineAsyncComponent(() => import('./components/WeightHeightChart.vue'))
const GrowthReport = defineAsyncComponent(() => import('./components/GrowthReport.vue'))
type Tab = 'home' | 'trend' | 'entry' | 'settings'
type Blank = number | ''
const tabs = [{ id: 'home', label: '成长概览', symbol: '◫' }, { id: 'trend', label: '生长曲线', symbol: '⌁' }, { id: 'entry', label: '记录测量', symbol: '＋' }, { id: 'settings', label: '设置与备份', symbol: '⚙' }] as const
const iconUrl = `${import.meta.env.BASE_URL}bread-badge.svg`
const installIconUrl = `${import.meta.env.BASE_URL}bread-icon-192.png`
const breadHeroUrl = `${import.meta.env.BASE_URL}bread-hero.svg`
const printing = ref(false)
/** PDF 报告：挂载打印专用的报告（全部曲线 + 记录表），等 SVG 图表画完再调起打印 */
async function printReport() {
  await import('./components/GrowthReport.vue')
  printing.value = true; document.documentElement.classList.add('report-mode')
  await nextTick(); await new Promise(r => setTimeout(r, 500))
  requestAnimationFrame(() => window.print())
}
function finishPrint() { printing.value = false; document.documentElement.classList.remove('report-mode') }

// ---------- 基础状态 ----------
const tab = ref<Tab>('home'), ready = ref(false), databaseError = ref('')
const children = ref<Child[]>([]), records = ref<Measurement[]>([]), revision = ref(0), verified = ref(-1)
const selectedId = ref(''), metric = ref<Metric>('height'), comparison = ref(true), demo = ref(false)
const lineMode = ref<LineMode>('percentile'), projectionMode = ref<'off' | '12' | 'adult'>('off')
const showProjection = computed(() => projectionMode.value !== 'off'), projectionMonths = computed(() => projectionMode.value === 'adult' ? 240 : 12)
const today = ref(localDate()), online = ref(navigator.onLine), offlineReady = ref(false), updateAvailable = ref(false)
function stored(key: string, fallback: string) { try { return localStorage.getItem(key) || fallback } catch { return fallback } }
function store(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* 浏览器存储不可用时由数据库错误提示处理 */ } }
const theme = ref(stored('growup-theme', 'system')), systemDark = matchMedia('(prefers-color-scheme: dark)')
const isSystemDark = ref(systemDark.matches), dark = computed(() => theme.value === 'dark' || (theme.value === 'system' && isSystemDark.value))
const savedStandard = stored('growup-standard', DEFAULT_STANDARD) as StandardId
const standardId = ref<StandardId>(standards.some(s => s.id === savedStandard) && isUsable(savedStandard) ? savedStandard : DEFAULT_STANDARD)
const standard = computed(() => getStandard(standardId.value))
const unitPrefs = ref<UnitPrefs>((() => { try { const u = JSON.parse(stored('growup-units', '{}')); return { height: u.height === 'in' ? 'in' : 'cm', weight: u.weight === 'lb' ? 'lb' : 'kg' } } catch { return { ...METRIC_UNITS } } })())
const fv = (m: Metric, v: number | undefined) => displayValue(m, v, unitPrefs.value), fn = (m: Metric, v: number | undefined) => displayNumber(m, v, unitPrefs.value), uo = (m: Metric) => unitOf(m, unitPrefs.value)
const busy = ref(false), message = ref(''), error = ref(''), saved = ref(false), highlighted = ref('')
/** GitHub 云同步：本机数据有变化、打开应用、恢复联网时自动同步 */
const syncOn = ref(!!loadConfig()), syncing = ref(false), syncError = ref(''), syncAt = ref(lastSynced() ?? '')
const syncForm = reactive({ owner: loadConfig()?.owner ?? 'linzi126', repo: loadConfig()?.repo ?? 'zhanggao-data', token: '', passphrase: '' })
const syncLabel = computed(() => syncing.value ? '同步中…' : syncError.value ? '同步失败' : syncAt.value ? `已同步 ${new Date(syncAt.value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}` : '未同步')
let syncTimer: ReturnType<typeof setTimeout> | undefined
/** 安装到手机桌面：安卓/电脑 Chrome 用浏览器的安装弹窗；iPhone/iPad 只能在 Safari 里“添加到主屏幕”，显示步骤说明 */
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const ua = navigator.userAgent
const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isAndroid = /android/i.test(ua), inWeChat = /micromessenger/i.test(ua), iosNotSafari = isIOS && /crios|fxios|edgios|micromessenger|qq\//i.test(ua)
const installed = ref(matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
const installEvent = ref<InstallPrompt>()
const installHidden = ref(localStorage.getItem('growup-install-hidden') === '1')
const showInstall = computed(() => !installed.value && !installHidden.value && !demo.value && (!!installEvent.value || isIOS || isAndroid))
const installHelp = computed(() => inWeChat ? '微信里不能安装：点右上角「···」，选「在浏览器打开」，再按提示添加到桌面。'
  : iosNotSafari ? 'iPhone 只能用 Safari 添加：请复制网址，用 Safari 打开，再点底部「分享」按钮，选「添加到主屏幕」。'
  : isIOS ? '在 Safari 里点底部的「分享」按钮（方框带向上箭头），往下找到「添加到主屏幕」，点「添加」。'
  : installEvent.value ? '点「安装到桌面」，以后在手机桌面上一点就能打开，和普通App一样全屏使用。'
  : '点浏览器右上角菜单「⋮」，选「添加到主屏幕」或「安装应用」。')
async function installApp() {
  const e = installEvent.value; if (!e) return
  await e.prompt(); const { outcome } = await e.userChoice
  installEvent.value = undefined
  if (outcome === 'accepted') message.value = '已添加到桌面，以后点桌面图标就能打开。'
}
function hideInstall() { installHidden.value = true; localStorage.setItem('growup-install-hidden', '1') }
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent.value = e as InstallPrompt })
window.addEventListener('appinstalled', () => { installed.value = true; installEvent.value = undefined })
async function doSync() {
  if (!syncOn.value || demo.value || !navigator.onLine) return
  syncing.value = true
  try { const r = await syncNow(); syncAt.value = r.at; syncError.value = ''; await refresh() } catch (e) { syncError.value = e instanceof Error ? e.message : '同步失败' } finally { syncing.value = false }
}
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(doSync, 800) }
async function enableSync() {
  await run(async () => {
    const config = validateConfig({ ...syncForm, path: DEFAULT_PATH })
    saveConfig(config); syncOn.value = true
    await doSync()
    if (syncError.value) { saveConfig(null); syncOn.value = false; throw new Error(syncError.value) }
    syncForm.token = ''; syncForm.passphrase = ''
    message.value = '云同步已开启。这部手机的记录会自动加密保存到 GitHub；在其他手机填写同样的信息即可共享。'
  })
}
/** 家人点开设置链接：自动保存同步设置并拉取数据，然后把链接内容从地址栏清掉 */
async function joinFromLink() {
  let config
  try { config = parseJoinHash(location.hash) } catch (e) { history.replaceState(null, '', location.pathname + location.search + '#home'); error.value = e instanceof Error ? e.message : '设置链接无效'; return }
  if (!config) return
  history.replaceState(null, '', location.pathname + location.search + '#home')
  saveConfig(config); syncOn.value = true
  await doSync()
  if (syncError.value) error.value = `已保存同步设置，但这次同步失败：${syncError.value}`
  else message.value = '已加入家庭同步，数据已更新。以后打开会自动同步，不需要再做任何设置。'
}
/** 复制给家人的链接：点一下直接复制；复制不了就把链接显示出来，并可用系统分享发给家人 */
const joinLink = ref(''), joinCopied = ref(false), canShare = typeof navigator.share === 'function'
let joinCopiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyJoinLink() {
  const config = loadConfig(); if (!config) return
  joinLink.value = makeJoinLink(config, location.href)
  joinCopied.value = await copyText(joinLink.value)
  clearTimeout(joinCopiedTimer)
  if (joinCopied.value) joinCopiedTimer = setTimeout(() => { joinCopied.value = false }, 3000)
}
async function shareJoinLink() {
  const config = loadConfig(); if (!config) return
  joinLink.value ||= makeJoinLink(config, location.href)
  try { await navigator.share({ title: '家庭同步链接', text: '点开这个链接，手机就会自动加入家庭同步：', url: joinLink.value }) } catch { /* 用户取消分享 */ }
}
function selectAll(e: Event) { const el = e.target as HTMLTextAreaElement; el.select(); el.setSelectionRange(0, el.value.length) }
function disableSync() { if (!confirm('断开后这部手机不再自动同步（本机数据和云端数据都会保留）。确定吗？')) return; joinLink.value = ''; joinCopied.value = false; saveConfig(null); syncOn.value = false; syncAt.value = ''; syncError.value = '' }
const childDialog = ref<HTMLDialogElement>(), restoreDialog = ref<HTMLDialogElement>()
const trendChart = ref<{ saveImage: (filename: string) => void }>()
const trendView = ref<'chart' | 'recent' | 'table'>('recent'), tableTab = ref<'summary' | Metric>('summary'), wfhTab = ref(false)
const chartTabLabels: Record<Metric, string> = { weight: '体重', height: '身高', head: '头围', bmi: 'BMI' }
/** 汇总表的列：头围只在有记录时出现 */
const summaryMetrics = computed<Metric[]>(() => selectedRecords.value.some(r => r.head !== undefined) ? ['height', 'weight', 'head', 'bmi'] : metrics)
/** 曲线页的标准视图：中国 / 日本 / 中日对比（对比时以设置中的标准为主，另一标准为虚线） */
const standardView = computed<'cn' | 'jp' | 'both'>({ get: () => compareBoth.value ? 'both' : standardId.value, set: v => { compareBoth.value = v === 'both'; if (v !== 'both') standardId.value = v } })
const compareBoth = ref(false)
const compareWith = computed<StandardId | undefined>(() => compareBoth.value ? (standardId.value === 'cn' ? 'jp' : 'cn') : undefined)
const viewStandards = computed<StandardId[]>(() => compareWith.value ? [standardId.value, compareWith.value] : [standardId.value])

// ---------- 建档 / 编辑档案 ----------
const childForm = reactive({ id: '', name: '', sex: 'boy' as Child['sex'], birthDate: '', avatar: '', fatherHeight: '' as Blank, motherHeight: '' as Blank, shareParents: true })
const editing = computed(() => !!childForm.id)

// ---------- 录入（支持多孩同次测量） ----------
const blankTrials = (n: number) => Array.from({ length: n }, () => ({ height: '' as Blank, weight: '' as Blank }))
/** 头围录入框只对3岁以下默认展开（中国标准头围表0–3岁） */
const headOpen = reactive<Record<string, boolean>>({})
const entry = reactive({ date: today.value, time: '08:00', source: 'home' as MeasurementSource, device: '', notes: '' })
const blankReadings = (source: MeasurementSource) => ({
  trials: blankTrials(source === 'home' ? 3 : 1),
  head: '' as Blank,
})
const entryKids = reactive<Record<string, { include: boolean; readings: Record<MeasurementSource, ReturnType<typeof blankReadings>> }>>({})
const readingsFor = (id: string) => entryKids[id].readings[entry.source]
const draftUnits = ref<UnitPrefs>()
const entryUnits = computed(() => draftUnits.value ?? unitPrefs.value)
const hasDraftReadings = computed(() => children.value.some(child => {
  const kid = entryKids[child.id]
  return kid && Object.values(kid.readings).some(draft =>
    draft.head !== '' || draft.trials.some(t => t.height !== '' || t.weight !== ''),
  )
}))
const draftUsesPreviousUnits = computed(() => entryUnits.value.height !== unitPrefs.value.height || entryUnits.value.weight !== unitPrefs.value.weight)
const entryDateEdited = ref(false)
const conditions = ref(false), password = ref(''), passwordConfirm = ref(''), pendingBackup = ref<BackupData>(), replaceText = ref(''), fileInput = ref<HTMLInputElement>(), fileName = ref('')
const storageState = ref('尚未申请'), reminderDate = ref(today.value), reminderTime = ref('08:00')

const selected = computed(() => children.value.find(c => c.id === selectedId.value) || children.value[0])
const recordsOf = (child?: Child) => records.value.filter(r => r.childId === child?.id).sort((a, b) => a.date.localeCompare(b.date))
const selectedRecords = computed(() => recordsOf(selected.value))
const latest = computed(() => selectedRecords.value.at(-1))
const others = computed(() => children.value.filter(c => c.id !== selected.value?.id))
/** 其他孩子里，当前图表指标有记录的（没有记录的勾选了也画不出点，所以勾选框不可用并说明原因） */
const othersMeasured = computed(() => others.value.filter(c => recordsOf(c).some(r => wfhTab.value || valueOf(r, metric.value) !== undefined)))
const trendSeries = computed(() => selected.value ? [{ child: selected.value, records: selectedRecords.value }, ...(comparison.value ? others.value.map(child => ({ child, records: recordsOf(child) })) : [])] : [])
const homeSeries = computed(() => selected.value ? [{ child: selected.value, records: selectedRecords.value }] : [])
const needsBackup = computed(() => revision.value !== verified.value && children.value.length > 0)
const entryBlocked = computed(() => !demo.value && records.value.length > 0 && needsBackup.value)
const entryChildren = computed(() => children.value.filter(c => entryKids[c.id]?.include))
const pageTitle = computed(() => tabs.find(t => t.id === tab.value)?.label)
const prettyDate = computed(() => new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()))

function scoreOf(record: Measurement, m: Metric) {
  const child = children.value.find(c => c.id === record.childId)
  return scoreWith(record, m, standardId.value)
}
function scoreWith(record: Measurement, m: Metric, id: StandardId) {
  const child = children.value.find(c => c.id === record.childId)
  const v = valueOf(record, m)
  if (!child || v === undefined) return { ...score(id, 'boy', m, -1, 1), reason: child ? '本次未测量' : '找不到孩子档案' }
  return score(id, child.sex, m, ageMonthsExact(child.birthDate, record.date), v)
}
function rankText(record: Measurement, m: Metric, id: StandardId) { const sc = scoreWith(record, m, id); return sc.z === null ? '—' : lineMode.value === 'percentile' ? `${sc.percentileLabel.replace(/^P/, '')} %` : `Z ${sc.zLabel}` }
/** 汇总表按年份分组，新记录在后（与参考应用一致：从出生起顺序阅读） */
const yearGroups = computed(() => {
  const groups: { year: string; records: Measurement[] }[] = []
  for (const r of selectedRecords.value) { const y = r.date.slice(0, 4); if (groups.at(-1)?.year !== y) groups.push({ year: y, records: [] }); groups.at(-1)!.records.push(r) }
  return groups
})
/** 最终身高：按当前百分位延伸（每个所选标准各一行）+ 遗传靶身高 + 父母在成年人群中的位置 */
const finalHeight = computed(() => {
  const child = selected.value
  if (!child) return { byStandard: [], target: undefined, parents: [] }
  const pts = selectedRecords.value.map(r => ({ age: ageMonthsExact(child.birthDate, r.date), value: r.height }))
  const byStandard = viewStandards.value.map(id => ({ id, est: adultHeight(id, child.sex, pts) }))
  const target = child.fatherHeight && child.motherHeight ? targetHeight(standardId.value, child.sex, child.fatherHeight, child.motherHeight) : undefined
  const rank = (sex: Child['sex'], v: number) => { const sc = score('jp', sex, 'height', 210, v); return sc.z === null ? '—' : `${sc.percentileLabel} · Z ${sc.zLabel}` }
  const parents = [...(child.fatherHeight ? [{ label: '父亲', value: child.fatherHeight, rank: rank('boy', child.fatherHeight) }] : []), ...(child.motherHeight ? [{ label: '母亲', value: child.motherHeight, rank: rank('girl', child.motherHeight) }] : [])]
  return { byStandard, target, parents }
})
function ageLabel(child: Child) { try { return ageText(child.birthDate, today.value) } catch { return '日期待核对' } }
/** 首页大卡片：身高/体重在同龄孩子中的位置 */
function heroRank(m: Metric) { if (!latest.value) return ''; const sc = scoreWith(latest.value, m, standardId.value); return sc.z === null ? '' : `百分位 ${sc.percentileLabel}` }
function latestFor(child: Child) { return recordsOf(child).at(-1) }
function isUnderThree(child: Child) { try { return ageMonthsExact(child.birthDate, entry.date) < 37 } catch { return false } }
function postureLabel(child: Child) { try { return postureFor(child.birthDate, entry.date) === 'length' ? '卧位身长' : '站立身高' } catch { return '—' } }
function medianFor(id: string) {
  const kid = entryKids[id] && readingsFor(id)
  if (!kid || kid.trials.some(t => t.height === '' || t.weight === '')) return null
  try {
    const hs = kid.trials.map(t => toMetric('height', Number(t.height), entryUnits.value)), ws = kid.trials.map(t => toMetric('weight', Number(t.weight), entryUnits.value))
    const height = hs.length === 3 ? median3(hs) : hs[0], weight = ws.length === 3 ? median3(ws) : ws[0]
    return { height, weight, bmi: weight / (height / 100) ** 2 }
  } catch { return null }
}

/** 兄弟/姐妹对比卡：每个孩子最新记录、当前标准下的身高百分位和近一年生长速度 */
const familyCompare = computed(() => children.value.map(child => {
  const rs = recordsOf(child), last = rs.at(-1)
  return { child, last, height: last ? scoreOf(last, 'height') : undefined, weight: last ? scoreOf(last, 'weight') : undefined, speed: velocity(rs, 'height') }
}).filter(row => row.last))
const pairDiff = computed(() => {
  const [a, b] = familyCompare.value
  if (familyCompare.value.length !== 2 || !a.last || !b.last || a.last.date !== b.last.date) return null
  return { height: a.last.height - b.last.height, weight: a.last.weight - b.last.weight, a: a.child.name, b: b.child.name, date: a.last.date }
})
// ---------- 近期变化：按日期看最近一段，比上次 / 7天 / 30天 / 每月速度 ----------
const recentDays = ref(Number(stored('growup-recent-days', '30')) || 0)
watch(recentDays, v => store('growup-recent-days', String(v)))
const recentRanges = [{ days: 7, label: '7天' }, { days: 30, label: '30天' }, { days: 90, label: '90天' }, { days: 0, label: '全部' }] as const
const recentMetric = ref<'height' | 'weight' | 'bmi'>('height')
const recentAll = ref(false)
const recentSeries = computed(() => selected.value ? [{ child: selected.value, records: selectedRecords.value }, ...(recentAll.value ? others.value.map(child => ({ child, records: recordsOf(child) })) : [])] : [])
const recentSummary = computed(() => trendSummary(selectedRecords.value, recentMetric.value))
const digitsOf = (m: Metric) => m === 'weight' || m === 'bmi' ? 2 : 1
/** 变化量按显示单位输出，例如 “+0.3 cm” */
function changeText(m: Metric, c?: Change) { if (!c) return '—'; const k = unitFactor(m, unitPrefs.value); return `${signed(c.delta * k, digitsOf(m))} ${m === 'bmi' ? '' : uo(m)}`.trim() }
function perMonthText(m: Metric, v?: number) { if (v === undefined) return '—'; return `${signed(v * unitFactor(m, unitPrefs.value), digitsOf(m))} ${m === 'bmi' ? '' : uo(m)}/月`.trim() }
const directionLabel = { up: '↗ 在长', flat: '→ 平稳', down: '↘ 下降', unknown: '记录还不够' } as const
/** 首页大卡片：比上次的变化 */
function heroDelta(m: 'height' | 'weight') { const t = trendSummary(selectedRecords.value, m); return t?.sinceLast ? `比上次 ${changeText(m, t.sinceLast)}` : '' }

// ---------- 每次记录：按日期列出全部孩子的每一次测量 ----------
const historyOpen = ref(''), historyLimit = ref(14)
const measuredKids = computed(() => children.value.filter(c => recordsOf(c).length))
const historyRows = computed(() => {
  const dates = [...new Set(records.value.map(r => r.date))].sort((a, b) => b.localeCompare(a))
  return dates.map(date => ({ date, cells: measuredKids.value.map(child => {
    const rs = recordsOf(child), i = rs.findIndex(r => r.date === date)
    return { child, record: i >= 0 ? rs[i] : undefined, prev: i > 0 ? rs[i - 1] : undefined }
  }) }))
})
/** 变化量着色：增加绿色，减少橙色，不变灰色 */
function signClass(v?: number) { return v === undefined || Math.abs(v) < 1e-9 ? 'delta-zero' : v > 0 ? 'delta-up' : 'delta-down' }
function cellDelta(m: 'height' | 'weight', r?: Measurement, prev?: Measurement) { if (!r || !prev) return ''; return changeText(m, { delta: r[m] - prev[m], days: daysBetween(prev.date, r.date), from: prev }) }
function signed(v: number, digits = 1) { return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(digits)}` }

function navigate(value: Tab) { tab.value = value; error.value = ''; saved.value = false; location.hash = value }
function readHash() { const hash = location.hash.slice(1); if (tabs.some(t => t.id === hash)) tab.value = hash as Tab }
async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true; error.value = ''; message.value = ''
  try { await action() } catch (e) { error.value = e instanceof Error ? e.message : '操作未完成，请重试；原有记录仍保留' } finally { busy.value = false }
}
async function refresh() { const s = await state(); children.value = s.children; records.value = s.measurements; revision.value = s.revision; verified.value = s.verified; if (!children.value.some(c => c.id === selectedId.value)) selectedId.value = children.value[0]?.id || ''; ready.value = true }

function openChildDialog(child?: Child) {
  if (demo.value) return
  const parents = child ?? children.value.find(c => c.fatherHeight || c.motherHeight)
  Object.assign(childForm, child ? { id: child.id, name: child.name, sex: child.sex, birthDate: child.birthDate, avatar: child.avatar ?? '' } : { id: '', name: '', sex: 'boy', birthDate: '', avatar: '' }, { fatherHeight: parents?.fatherHeight ?? '', motherHeight: parents?.motherHeight ?? '', shareParents: true })
  error.value = ''; avatarError.value = ''; avatarSaved.value = false; cropImage.value = undefined
  childDialog.value?.showModal()
  // 编辑时不自动弹出键盘（键盘会挡住页面，点“选择头像”时容易点空）
  if (child) (document.activeElement as HTMLElement | null)?.blur?.()
}
/** 选头像：编辑已有档案时选好就立即保存（不必再点“保存修改”，直接关窗口也不会丢） */
/** 版本号取打包文件名里的哈希，用来确认手机上是不是最新版 */
const appVersion = (new URL(import.meta.url).pathname.match(/-([\w-]{6,})\.js$/)?.[1] ?? 'dev').slice(0, 8)
const avatarError = ref(''), avatarSaved = ref(false), avatarBusy = ref(false), cropImage = shallowRef<Decoded>()
/**
 * 有些手机浏览器（国产浏览器的“添加到桌面”、App 内置浏览器）根本打不开相册，点了没反应。
 * 点按后 2.5 秒内页面没有切到相册（没变成后台/失焦）也没选到文件，就提示换浏览器。
 */
let pickerTimer: ReturnType<typeof setTimeout> | undefined
function watchPicker() {
  avatarError.value = ''; avatarSaved.value = false
  clearTimeout(pickerTimer)
  let left = false
  const away = () => { left = true }
  document.addEventListener('visibilitychange', away, { once: true }); window.addEventListener('blur', away, { once: true })
  pickerTimer = setTimeout(() => {
    document.removeEventListener('visibilitychange', away); window.removeEventListener('blur', away)
    if (!left && !avatarBusy.value && !avatarSaved.value && !cropImage.value) avatarError.value = inWeChat
      ? '如果相册没有打开：微信里不能选照片，点右上角「···」选「在浏览器打开」，再来换头像。'
      : `如果相册没有打开：这个浏览器不支持选照片，请用 Chrome 或手机自带浏览器打开本网址再换头像${syncOn.value ? '（换好会自动同步到这部手机）' : ''}。`
  }, 2500)
}
async function pickAvatar(event: Event) {
  clearTimeout(pickerTimer)
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''
  if (!file) return
  avatarError.value = ''; avatarSaved.value = false
  avatarBusy.value = true
  try { cropImage.value = await loadPhoto(file) } catch (e) { avatarError.value = e instanceof Error ? e.message : '头像处理失败' } finally { avatarBusy.value = false }
}
/** 裁剪完成：显示并（编辑已有档案时）立即保存 */
async function useCropped(avatar: string) {
  cropImage.value = undefined; childForm.avatar = avatar
  await saveAvatarNow()
}
async function removeAvatar() { childForm.avatar = ''; avatarError.value = ''; await saveAvatarNow() }
async function saveAvatarNow() {
  const existing = children.value.find(c => c.id === childForm.id); if (!existing) return
  const { avatar: _old, ...rest } = existing
  try { await updateChild({ ...rest, ...(childForm.avatar ? { avatar: childForm.avatar } : {}) }); await refresh(); avatarSaved.value = true }
  catch (e) { avatarError.value = `头像没有保存：${e instanceof Error ? e.message : '请重试'}` }
}
async function submitChild() {
  await run(async () => {
    const existing = children.value.find(c => c.id === childForm.id)
    const parents = { ...(childForm.fatherHeight !== '' ? { fatherHeight: Number(childForm.fatherHeight) } : {}), ...(childForm.motherHeight !== '' ? { motherHeight: Number(childForm.motherHeight) } : {}) }
    const child: Child = { id: childForm.id || crypto.randomUUID(), name: childForm.name.trim(), sex: childForm.sex, birthDate: childForm.birthDate, createdAt: existing?.createdAt ?? new Date().toISOString(), ...(childForm.avatar ? { avatar: childForm.avatar } : {}), ...parents }
    if (existing) await updateChild(child); else await addChild(child)
    // 兄弟姐妹共用父母身高：同步到其他档案
    if (childForm.shareParents) for (const other of children.value.filter(c => c.id !== child.id && (c.fatherHeight !== parents.fatherHeight || c.motherHeight !== parents.motherHeight))) { const { fatherHeight: _f, motherHeight: _m, ...rest } = other; await updateChild({ ...rest, ...parents }) }
    await refresh(); selectedId.value = child.id; childDialog.value?.close()
    message.value = existing ? '档案已更新。评分会按新的信息重新计算。' : '档案已保存在本机。可以继续为其他孩子建档，或开始首次测量。'
  })
}

async function submitMeasurement() {
  await run(async () => {
    if (demo.value) throw new Error('示例模式不会保存数据，请退出示例后建档')
    if (!entryChildren.value.length) throw new Error('请至少选择一个孩子')
    if (entry.source === 'home' && !conditions.value) throw new Error('请先确认同一设备、同时段和规范体位')
    const batch = entryChildren.value.map(child => {
      const kid = readingsFor(child.id)
      try { return makeMeasurement(child, { ...entry, posture: postureFor(child.birthDate, entry.date), trials: kid.trials.map(t => ({ height: toMetric('height', Number(t.height), entryUnits.value), weight: toMetric('weight', Number(t.weight), entryUnits.value) })), head: kid.head === '' ? undefined : toMetric('head', Number(kid.head), entryUnits.value) }) } catch (e) { throw new Error(`${child.name}：${e instanceof Error ? e.message : '数据无效'}`) }
    })
    await saveMeasurements(batch); await refresh(); saved.value = true
    for (const child of entryChildren.value) entryKids[child.id].readings[entry.source] = blankReadings(entry.source)
    conditions.value = false; entry.notes = ''
    message.value = syncOn.value ? `已保存 ${batch.length} 个孩子的测量，正在同步到云端。` : `已保存 ${batch.length} 个孩子的测量。下一步：导出并验证加密备份。`
  })
}
async function exportBackup() { await run(async () => { if (demo.value) throw new Error('请退出示例后备份真实档案'); if (password.value !== passwordConfirm.value) throw new Error('两次口令不一致'); const data = await exportData(); const encrypted = await encryptBackup(data, password.value); download(encrypted, `growup-${today.value}-r${data.revision}.growup`); message.value = '已发起下载。请确认文件已保存，再选回该文件进行验证。尚未标记备份完成。' }) }
async function readBackup(event: Event) { const input = event.target as HTMLInputElement; const file = input.files?.[0]; if (!file) return; await run(async () => { pendingBackup.value = undefined; const data = await decryptBackup(await file.text(), password.value); pendingBackup.value = data; fileName.value = file.name; replaceText.value = ''; restoreDialog.value?.showModal() }); input.value = '' }
async function verifyCurrent() { await run(async () => { if (!pendingBackup.value) return; await verifyBackup(pendingBackup.value); restoreDialog.value?.close(); pendingBackup.value = undefined; password.value = ''; passwordConfirm.value = ''; await refresh(); message.value = '备份已解密核对，包含本机全部最新档案与记录。请将文件另存一份。' }) }
async function replaceData() { await run(async () => { if (!pendingBackup.value || replaceText.value !== '替换') throw new Error('请输入“替换”确认覆盖本机数据'); await restoreBackup(pendingBackup.value); restoreDialog.value?.close(); pendingBackup.value = undefined; password.value = ''; passwordConfirm.value = ''; await refresh(); message.value = '已原子恢复全部数据；孩子档案和原始测量已核对，评分按当前标准重新计算。' }) }
async function requestStorage() { await run(async () => { if (!navigator.storage?.persist) { storageState.value = '此浏览器不支持申请，仍须备份'; return } storageState.value = await navigator.storage.persist() ? '已获准持久化存储' : '浏览器未批准，仍可本地使用；请务必备份' }) }
function reminder() { try { download(reminderICS(reminderDate.value, reminderTime.value), 'growup-monthly.ics', 'text/calendar;charset=utf-8'); message.value = '已导出12次月度日历事件，请导入系统日历并确认提醒。日期29–31日在缺少该日的月份可能跳过，建议选1–28日。' } catch (e) { error.value = String(e) } }
/** 修改记录：在弹窗里改日期、时间、读数、头围、备注 */
const editDialog = ref<HTMLDialogElement>()
const editForm = reactive({ id: '', date: '', time: '', notes: '', head: '' as Blank, trials: [] as { height: Blank; weight: Blank }[] })
const editing2 = computed(() => records.value.find(r => r.id === editForm.id))
const shown = (m: 'height' | 'weight' | 'head', v: number) => Number((v * unitFactor(m, unitPrefs.value)).toFixed(2))
function changedReading(metric: 'height' | 'weight' | 'head', value: Blank, original?: number) {
  return original !== undefined && value === shown(metric, original) ? original : toMetric(metric, Number(value), unitPrefs.value)
}
function openEdit(record: Measurement) {
  if (demo.value) return
  Object.assign(editForm, { id: record.id, date: record.date, time: record.time, notes: record.notes, head: record.head === undefined ? '' : shown('head', record.head), trials: record.trials.map(t => ({ height: shown('height', t.height), weight: shown('weight', t.weight) })) })
  error.value = ''; editDialog.value?.showModal()
}
async function saveEdit() {
  const old = editing2.value, child = old && children.value.find(c => c.id === old.childId)
  if (!old || !child) return
  await run(async () => {
    if (editForm.trials.some(t => t.height === '' || t.weight === '')) throw new Error('请填写身高和体重')
    const record = makeMeasurement(child, { date: editForm.date, time: editForm.time, source: old.source, device: old.device, posture: postureFor(child.birthDate, editForm.date), notes: editForm.notes, trials: editForm.trials.map((t, i) => ({ height: changedReading('height', t.height, old.trials[i]?.height), weight: changedReading('weight', t.weight, old.trials[i]?.weight) })), head: editForm.head === '' ? undefined : changedReading('head', editForm.head, old.head) })
    if (syncOn.value && revision.value !== verified.value) await doSync()
    await replaceMeasurement(old.id, record); rememberDeleted(old.id)
    editDialog.value?.close(); await refresh(); highlighted.value = record.id
    message.value = syncOn.value ? '记录已修改，正在同步到其他手机。' : '记录已修改。'
  })
}
async function deleteFromEdit() { const old = editing2.value; if (!old) return; editDialog.value?.close(); await deleteRecord(old) }
async function deleteRecord(record: Measurement) {
  if (demo.value) return
  const name = children.value.find(c => c.id === record.childId)?.name ?? ''
  if (!confirm(`确认删除${name} ${record.date} 的记录？${syncOn.value ? '所有同步的手机上都会删除。' : ''}删除后可重新录入。`)) return
  await run(async () => {
    if (syncOn.value && revision.value !== verified.value) await doSync()
    await removeMeasurement(record.id); rememberDeleted(record.id); await refresh(); highlighted.value = ''
    message.value = syncOn.value ? '记录已删除，正在同步到其他手机。' : '记录已删除。'
  })
}
async function showRecord(id: string) {
  const record = records.value.find(r => r.id === id)
  if (!record) return
  selectedId.value = record.childId
  tableTab.value = wfhTab.value ? 'weight' : metric.value
  trendView.value = 'table'
  highlighted.value = id
  await nextTick()
  const row = document.getElementById(`record-${id}`)
  row?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'center' })
}
const csvInput = ref<HTMLInputElement>()
function exportCsv() { if (demo.value) { error.value = '示例模式不导出'; return } download(toCsv(children.value, records.value), `growup-${today.value}.csv`, 'text/csv;charset=utf-8'); message.value = 'CSV 已导出（未加密）。请妥善保管。' }
async function readCsv(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  if (!file) return
  await run(async () => {
    if (file.size > 5 * 1024 * 1024) throw new Error('CSV 不能超过5MB')
    const result = importCsv(await file.text(), children.value, new Set(records.value.map(r => r.dayKey)))
    if (!result.children.length && !result.measurements.length) { message.value = `没有新记录：${result.skipped} 行与已有记录重复，已跳过。`; return }
    await importRecords(result.children, result.measurements); await refresh()
    message.value = `已导入 ${result.measurements.length} 条测量${result.children.length ? `，新建 ${result.children.length} 个档案` : ''}${result.skipped ? `；跳过重复 ${result.skipped} 行` : ''}。请导出并验证加密备份。`
  })
  input.value = ''
}
const wfhChart = ref<{ saveImage: (filename: string) => void }>()
function saveChartImage() { if (!selected.value) return; if (wfhTab.value) wfhChart.value?.saveImage(`growup-weight-for-height-${today.value}.png`); else trendChart.value?.saveImage(`growup-${metric.value}-${today.value}.png`) }

function loadDemo() {
  demo.value = true
  const birth = rangeStart(today.value, 46)
  const demoChildren: Child[] = [{ id: 'demo-a', name: '小禾', sex: 'boy', birthDate: birth, createdAt: new Date().toISOString(), fatherHeight: 172, motherHeight: 160 }, { id: 'demo-b', name: '小苗', sex: 'boy', birthDate: birth, createdAt: new Date().toISOString(), fatherHeight: 172, motherHeight: 160 }]
  children.value = demoChildren
  records.value = demoChildren.flatMap((child, j) => Array.from({ length: 7 }, (_, i) => {
    const date = rangeStart(today.value, 6 - i), months = ageMonthsExact(child.birthDate, date)
    const height = 100 + (months - 40) * 0.6 - j * 1.4, weight = 15.4 + (months - 40) * 0.15 - j * 0.5
    return makeMeasurement(child, { date, time: '08:00', source: 'home', device: '示例身高尺 + 体重秤', posture: 'height', trials: [{ height, weight }, { height: height + 0.1, weight: weight + 0.1 }, { height: height - 0.1, weight: weight - 0.1 }], notes: '虚构示例，仅用于体验。' })
  })).concat(demoChildren.flatMap((child, j) => [[12, 76, 10, 46.3], [18, 82, 11.1, 47.4], [24, 87.6, 12.3, 48.2], [36, 96.2, 14.2, 49.4]].map(([m, h, w, head]) => {
    // 虚构的婴幼儿体检记录（含头围），仅用于体验
    const date = rangeStart(today.value, 46 - m)
    return makeMeasurement(child, { date, time: '10:00', source: 'clinic', device: '示例体检', posture: postureFor(child.birthDate, date), trials: [{ height: h - j * 1.2, weight: w - j * 0.4 }], head: head - j * 0.5, notes: '虚构示例，仅用于体验。' })
  }))).sort((a, b) => a.date.localeCompare(b.date))
  selectedId.value = 'demo-a'; navigate('home')
}
async function exitDemo() { demo.value = false; navigate('home'); await run(refresh) }
function updateConnection() { online.value = navigator.onLine }
function updateSystemTheme(e: MediaQueryListEvent) { isSystemDark.value = e.matches }
watch([theme, dark], () => { document.documentElement.dataset.theme = dark.value ? 'dark' : 'light'; store('growup-theme', theme.value) }, { immediate: true })
watch(standardId, value => store('growup-standard', value))
watch([revision, verified], ([r, v]) => { if (syncOn.value && r !== v) scheduleSync() })
watch(unitPrefs, value => store('growup-units', JSON.stringify(value)), { deep: true })
watch(hasDraftReadings, hasReadings => {
  draftUnits.value = hasReadings ? { ...unitPrefs.value } : undefined
  if (!hasReadings && !entryDateEdited.value) entry.date = today.value
}, { flush: 'sync' })
watch(children, list => {
  for (const c of list) {
    if (!entryKids[c.id]) entryKids[c.id] = { include: true, readings: { home: blankReadings('home'), clinic: blankReadings('clinic') } }
  }
}, { immediate: true })
watch(() => entry.source, () => { conditions.value = false })
watch(latest, last => { if (!entry.device && last && last.source === 'home') { entry.device = last.device; entry.time = last.time } })
let dayTimer: number | undefined
function syncToday() {
  window.clearTimeout(dayTimer)
  const now = new Date()
  const date = localDate(now)
  if (date !== today.value) {
    if (!entryDateEdited.value && !hasDraftReadings.value) entry.date = date
    if (reminderDate.value === today.value) reminderDate.value = date
    today.value = date
  }
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  dayTimer = window.setTimeout(syncToday, midnight.getTime() - now.getTime())
}
let unsubscribe: (() => void) | undefined
/**
 * 新版本：没有正在填写的内容时自动更新（页面会刷新一下），有草稿或弹窗打开时才显示“更新应用”按钮。
 * 手机上应用常驻后台不会重新加载，所以回到前台时和每30分钟检查一次新版本。
 */
let swRegistration: ServiceWorkerRegistration | undefined
const checkingUpdate = ref(false)
/** 手动升级：向服务器检查新版本，有就立即安装并刷新；没有就提示已是最新 */
async function manualUpdate() {
  if (checkingUpdate.value) return
  if (!navigator.onLine) { error.value = '现在没有网络，联网后再点升级。'; return }
  checkingUpdate.value = true
  try {
    const r = swRegistration
    if (!r) { location.reload(); return }
    await r.update()
    const installing = r.installing
    if (installing) await new Promise<void>(done => { const t = setTimeout(done, 20000); installing.addEventListener('statechange', () => { if (installing.state === 'installed' || installing.state === 'redundant') { clearTimeout(t); done() } }) })
    if (r.waiting || updateAvailable.value) { message.value = '正在升级到新版本…'; await updateSW(true); return }
    message.value = `已经是最新版本（${appVersion}）。`
  } catch { error.value = '检查更新失败，请稍后再试。' } finally { checkingUpdate.value = false }
}
function idleForUpdate() { return !hasDraftReadings.value && !document.querySelector('dialog[open]') && !busy.value }
const updateSW = registerSW({ onOfflineReady() { offlineReady.value = true }, onNeedRefresh() { if (idleForUpdate()) void updateSW(true); else updateAvailable.value = true },
  onRegisteredSW(_url, registration) {
    if (!registration) return
    swRegistration = registration
    const check = () => { if (navigator.onLine) void registration.update().catch(() => undefined) }
    setInterval(check, 30 * 60 * 1000)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
  },
  onRegisterError() { message.value = '离线缓存未就绪，请联网重新打开。记录仍保存在本机。' } })
onMounted(async () => {
  syncToday()
  window.addEventListener('focus', syncToday)
  document.addEventListener('visibilitychange', syncToday)
  if (location.hash.startsWith('#join=')) void joinFromLink(); else scheduleSync()
  readHash(); window.addEventListener('afterprint', finishPrint); window.addEventListener('hashchange', readHash); window.addEventListener('online', updateConnection); window.addEventListener('online', scheduleSync); window.addEventListener('offline', updateConnection); systemDark.addEventListener('change', updateSystemTheme)
  try { await refresh(); const subscription = liveQuery(() => state()).subscribe({ next(s) { if (!demo.value) { children.value = s.children; records.value = s.measurements; revision.value = s.revision; verified.value = s.verified } }, error() { databaseError.value = '本机数据库无法访问，请关闭隐私模式或检查浏览器存储设置。' } }); unsubscribe = () => subscription.unsubscribe() } catch { ready.value = true; databaseError.value = '本机数据库无法访问。请使用正常浏览模式，并允许网站存储；目前无法保存记录。' }
  try { if (navigator.storage?.persisted) storageState.value = await navigator.storage.persisted() ? '已获准持久化存储' : '尚未获准，建议申请' } catch { storageState.value = '无法查询持久化状态，请保留独立备份' }
  if ('serviceWorker' in navigator) navigator.serviceWorker.ready.then(() => { offlineReady.value = true }).catch(() => {})
})
onBeforeUnmount(() => {
  window.clearTimeout(dayTimer)
  window.removeEventListener('focus', syncToday)
  document.removeEventListener('visibilitychange', syncToday)
  unsubscribe?.(); db.close(); window.removeEventListener('afterprint', finishPrint); window.removeEventListener('hashchange', readHash); window.removeEventListener('online', updateConnection); window.removeEventListener('online', scheduleSync); window.removeEventListener('offline', updateConnection); systemDark.removeEventListener('change', updateSystemTheme) })
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar no-print">
      <a class="brand" href="#home" @click="navigate('home')"><img :src="iconUrl" alt="" class="brand-icon"><span>佐佐佑佑长高记<small>HAPPY LITTLE GROWTH</small></span></a>
      <div class="family-label">林的乖宝长高高！🚀</div>
      <nav aria-label="主导航"><button v-for="item in tabs" :key="item.id" :class="['nav-item', { active: tab === item.id }]" :aria-current="tab === item.id ? 'page' : undefined" @click="navigate(item.id)"><span class="nav-symbol" aria-hidden="true">{{ item.symbol }}</span>{{ item.label }}<span v-if="item.id === 'settings' && needsBackup && !demo" class="nav-dot"></span></button></nav>
      <div class="sidebar-note"><img :src="breadHeroUrl" class="sidebar-mascot" alt="" aria-hidden="true"><p>把成长的小惊喜，<br>一口一口，装进口袋里。</p></div>
      <div class="local-card"><span class="status-dot"></span><strong>只留在这台设备</strong><p>无需账号 · 无云端上传</p><button @click="navigate('settings')">{{ needsBackup && !demo ? '有新数据，去备份 ↗' : '管理本地数据 ↗' }}</button></div>
      <div class="sidebar-footer">佐佐佑佑长高记 v0.2 <span>为家人而做</span></div>
    </aside>

    <div class="main-shell">
      <header class="topbar no-print"><div class="breadcrumb">林的乖宝长高高！🚀<template v-if="tab !== 'home'"> <span>/</span> {{ pageTitle }}</template></div><div class="top-actions"><span class="standard-chip" :title="standard.summary">{{ standard.name }}</span><span v-if="!online" class="connection"><i class="status-dot muted"></i>当前离线</span><button v-if="syncOn" :class="['sync-chip', { failed: syncError }]" :title="syncError || '点此立即同步'" @click="doSync" :aria-label="syncLabel">☁<span class="sync-text"> {{ syncLabel }}</span></button><button :class="['update-chip', { ready: updateAvailable }]" :disabled="checkingUpdate" :title="`当前版本 ${appVersion}`" @click="manualUpdate">{{ checkingUpdate ? '⟳' : updateAvailable ? '⬆' : '⟳' }}<span class="update-text"> {{ checkingUpdate ? '检查中…' : updateAvailable ? '有新版本，点此升级' : '检查更新' }}</span><span class="update-short"> {{ checkingUpdate ? '检查中' : '升级' }}</span></button><button class="icon-button" aria-label="切换深色模式" @click="theme = dark ? 'light' : 'dark'">{{ dark ? '☀' : '☾' }}</button><span class="family-avatar" aria-label="家庭本地模式">家</span></div></header>
      <main>
        <div v-if="demo" class="banner demo-banner no-print"><span>正在查看虚构示例 · 不会写入你的档案</span><button @click="exitDemo">退出示例 →</button></div>
        <div v-if="databaseError" class="banner error-banner" role="alert">{{ databaseError }}</div>
        <div v-if="updateAvailable" class="banner no-print"><span>新版本已准备好。请先保存当前输入并完成备份。</span><button @click="updateSW(true)">更新应用</button></div>
        <div v-if="error && !childDialog?.open" class="banner error-banner" role="alert">{{ error }}<button aria-label="关闭错误提示" @click="error = ''">×</button></div>
        <div v-if="showInstall && ready" class="install-card no-print"><img :src="installIconUrl" alt=""><div><strong>放到手机桌面，一点就打开</strong><small>{{ installHelp }}</small></div><span class="install-actions"><button v-if="installEvent" class="button primary-button" @click="installApp">安装到桌面</button><button class="text-button" @click="hideInstall">{{ installEvent ? '以后再说' : '知道了' }}</button></span></div>
        <div v-if="message" class="banner success-banner no-print" role="status">{{ message }}<button aria-label="关闭提示" @click="message = ''">×</button></div>

        <template v-if="!ready"><div class="empty-state">正在打开本机成长手账…</div></template>
        <template v-else-if="children.length === 0 && tab !== 'settings'">
          <div class="page-heading"><div><p class="eyebrow">HAPPY GROWTH CLUB · 成长小分队</p><h1>陪伴成长，从今天开始<span>。</span></h1><p class="muted-text">每个孩子，各有自己的生长节奏。</p></div><span class="date-label">{{ prettyDate }}</span></div>
          <section class="welcome-hero"><div><span class="pill light-pill">★ 和面包英雄一起长大</span><h2>留下每一次长高，<br>看见慢慢长大的力量。</h2><p>每月一次，同样的设备、同样的时段。<br>剩下的，交给这本只属于你们的成长手账。</p><button class="button cream-button" :disabled="!!databaseError" @click="openChildDialog()">＋ 创建第一个档案</button><button class="text-button hero-demo" @click="loadDemo">先看看示例 ↗</button></div><div class="bread-scene" aria-hidden="true"><span class="hero-sticker">今日份元气已送达 ★</span><img :src="breadHeroUrl" class="hero-illustration" alt=""><span class="hero-caption">A LITTLE BIGGER, A LITTLE BRAVER.</span></div></section>
          <div class="onboarding-grid"><section class="panel"><div class="section-kicker">01 / 建立小档案</div><h3>每个孩子，独立记录</h3><p>昵称、生理性别、出生日期，可加一张小头像。默认使用中国标准，可在设置里切换日本标准。</p></section><section class="panel"><div class="section-kicker">02 / 一个月，三次测量</div><h3>把测量做得更可靠</h3><p>在家测量时连续读三组数据，分别取中位数；双胞胎可以同一页一起录入。体检结果可单次录入。</p></section><section class="panel"><div class="section-kicker">03 / 给记忆留个备份</div><h3>保存、加密，再验证</h3><p>记录只在本机。每次录入后导出加密文件并验证，换设备时靠备份恢复。</p></section></div>
          <div class="subtle-disclaimer">家庭记录工具。百分位、Z值与预警仅供复测和就医沟通参考，不用于诊断。</div>
        </template>

        <template v-else-if="tab === 'home'">
          <section v-if="selected" class="kid-hero">
            <button class="kid-hero-photo" :aria-label="`给${selected.name}换照片`" @click="openChildDialog(selected)">
              <img v-if="selected.avatar" :src="selected.avatar" alt="" class="kid-hero-img"><span v-else class="kid-hero-initial">{{ selected.name.slice(0, 1) }}</span>
              <span class="kid-hero-photo-hint no-print">{{ selected.avatar ? '换照片' : '＋ 添加照片' }}</span>
            </button>
            <div class="kid-hero-info">
              <p class="eyebrow">{{ prettyDate }} · 今天也在好好长大</p>
              <h1 class="kid-hero-name">{{ selected.name }}<span class="kid-hero-sex">{{ selected.sex === 'boy' ? '男孩' : '女孩' }}</span></h1>
              <p class="kid-hero-age">{{ ageLabel(selected) }} · {{ selected.birthDate }} 出生</p>
              <div v-if="latest" class="kid-hero-stats">
                <div v-for="m in (['height', 'weight'] as const)" :key="m" class="kid-hero-stat"><small>{{ metricLabels[m] }}</small><strong>{{ fn(m, latest[m]) }}<em>{{ uo(m) }}</em></strong><span v-if="heroDelta(m)" :class="['kid-hero-delta', signClass(trendSummary(selectedRecords, m)?.sinceLast?.delta)]">{{ heroDelta(m) }}</span><span>{{ heroRank(m) }}</span></div>
                <div class="kid-hero-stat"><small>最近测量</small><strong class="kid-hero-date">{{ latest.date.slice(5).replace('-', '月') }}日</strong><span>{{ latest.date.slice(0, 4) }}年</span></div>
              </div>
              <p v-else class="kid-hero-empty">还没有测量记录，量一次身高体重就能看到成长曲线。</p>
              <div class="kid-hero-actions no-print"><button class="button primary-button" @click="navigate('entry')">＋ 记录本月测量</button><button class="button secondary-button" :aria-label="`编辑${selected.name}的档案`" @click="openChildDialog(selected)">编辑档案</button></div>
            </div>
          </section>
          <nav class="kid-switcher no-print" aria-label="选择孩子">
            <button v-for="(child, i) in children" :key="child.id" :class="['kid-chip', { active: selected?.id === child.id }]" :aria-pressed="selected?.id === child.id" @click="selectedId = child.id">
              <img v-if="child.avatar" :src="child.avatar" alt="" class="kid-chip-img"><span v-else :class="['kid-chip-img', 'kid-chip-initial', { peach: i % 2 === 1 }]">{{ child.name.slice(0, 1) }}</span>
              <span class="kid-chip-text"><strong>{{ child.name }}</strong><small>{{ ageLabel(child) }}</small></span>
            </button>
            <button class="kid-chip kid-chip-add" @click="openChildDialog()"><span class="kid-chip-img kid-chip-initial">＋</span><span class="kid-chip-text"><strong>添加孩子</strong><small>最多12个</small></span></button>
          </nav>
          <div v-if="needsBackup && !demo" class="backup-strip"><span>◈</span><p><strong>给成长记录，多一份安心</strong><small>有新数据尚未验证备份。下次录入前，请保存并核对加密文件。</small></p><button @click="navigate('settings')">去备份 →</button></div>

          <section v-if="familyCompare.length >= 2" class="panel twin-card">
            <div class="section-heading"><div><p class="eyebrow">SIDE BY SIDE</p><h2>一起长大</h2></div><span>{{ standard.name }}</span></div>
            <div class="table-scroll"><table><caption class="sr-only">孩子们最近一次测量对比</caption><thead><tr><th>孩子</th><th>最近测量</th><th>身高</th><th>身高百分位</th><th>体重</th><th>近一年身高增长</th></tr></thead><tbody><tr v-for="row in familyCompare" :key="row.child.id"><td><strong>{{ row.child.name }}</strong></td><td>{{ row.last!.date }}</td><td>{{ fv('height', row.last!.height) }}</td><td><span :class="['score-pill', { caution: row.height?.warning }]">{{ row.height?.z === null ? '—' : row.height?.percentileLabel }}</span></td><td>{{ fv('weight', row.last!.weight) }}</td><td>{{ row.speed ? `${fv('height', row.speed.perYear)}/年` : '记录满3个月后显示' }}</td></tr></tbody></table></div>
            <p v-if="pairDiff" class="form-hint">{{ pairDiff.date }} 同日测量：{{ pairDiff.a }} 比 {{ pairDiff.b }} 身高 {{ signed(pairDiff.height) }} cm，体重 {{ signed(pairDiff.weight) }} kg。</p>
          </section>

          <div class="section-heading"><h2>{{ selected?.name }}的成长一览</h2><span>{{ latest ? `最近一次 · ${latest.date}` : '等待第一次测量' }}</span></div>
          <section class="metric-grid"><button v-for="m in metrics" :key="m" :class="['metric-card', `metric-${m}`]" @click="metric = m; navigate('trend')"><div class="metric-heading"><span>{{ metricLabels[m] }}</span><span class="metric-symbol" aria-hidden="true">{{ m === 'height' ? '↟' : m === 'weight' ? '◒' : '◉' }}</span></div><div class="metric-value">{{ latest ? fn(m, latest[m]) : '—' }}<small>{{ uo(m) }}</small></div><div class="metric-bottom"><span :class="['score-pill', { caution: latest && scoreOf(latest, m).warning }]">{{ latest ? (scoreOf(latest, m).z === null ? '暂无评分' : scoreOf(latest, m).percentileLabel) : '尚无记录' }}</span><span>{{ latest ? (scoreOf(latest, m).z === null ? scoreOf(latest, m).reason : `Z ${scoreOf(latest, m).zLabel}`) : '开始记录，慢慢看见变化' }}</span></div></button></section>
          <section v-if="selected && selectedRecords.length" class="panel recent-panel">
            <div class="section-heading"><div><p class="eyebrow">RECENT CHANGE</p><h2>最近变化</h2></div><span>{{ recentSummary ? `最近一次 ${recentSummary.latest.date}` : '' }}</span></div>
            <div class="recent-controls">
              <div class="segmented" aria-label="指标"><button v-for="m in (['height', 'weight', 'bmi'] as const)" :key="m" :class="{ active: recentMetric === m }" @click="recentMetric = m">{{ m === 'height' ? '身高' : metricLabels[m] }}</button></div>
              <div class="segmented" aria-label="时间范围"><button v-for="r in recentRanges" :key="r.days" :class="{ active: recentDays === r.days }" @click="recentDays = r.days">{{ r.label }}</button></div>
            </div>
            <div v-if="recentSummary" class="recent-stats">
              <div class="recent-stat"><small>比上次<template v-if="recentSummary.sinceLast">（{{ recentSummary.sinceLast.days }}天前）</template></small><strong :class="signClass(recentSummary.sinceLast?.delta)">{{ changeText(recentMetric, recentSummary.sinceLast) }}</strong></div>
              <div class="recent-stat"><small>近7天</small><strong :class="signClass(recentSummary.week?.delta)">{{ changeText(recentMetric, recentSummary.week) }}</strong></div>
              <div class="recent-stat"><small>近30天</small><strong :class="signClass(recentSummary.month?.delta)">{{ changeText(recentMetric, recentSummary.month) }}</strong></div>
              <div :class="['recent-stat', 'recent-trend-dir', recentSummary.direction]"><small>趋势 · 按近90天估算</small><strong>{{ directionLabel[recentSummary.direction] }}</strong><span>{{ perMonthText(recentMetric, recentSummary.perMonth) }}</span></div>
            </div>
            <RecentTrend :series="recentSeries" :metric="recentMetric" :days="recentDays" :dark="dark && !printing" :unit-prefs="unitPrefs" :today="today" @select="showRecord" />
            <div class="recent-foot"><label v-if="others.length" class="checkbox-label"><input v-model="recentAll" type="checkbox">同时显示{{ others.map(c => c.name).join('、') }}</label><p class="form-hint">横轴是日期，纵轴按数据自动放大；虚线是7天平均，能看出去掉每天小抖动后的走向。每天读数相差零点几厘米属于正常测量误差。</p></div>
          </section>
          <div class="overview-grid"><section class="panel chart-panel"><div class="section-heading"><div><p class="eyebrow">THE GROWTH STORY</p><h2>长大，看得见</h2></div><button class="text-button" @click="navigate('trend')">查看详情 ↗</button></div><div class="chart-controls"><div class="segmented"><button v-for="m in metrics" :key="m" :class="{ active: metric === m }" @click="metric = m">{{ m === 'height' ? '身高' : metricLabels[m] }}</button></div><span class="chart-caption">从出生至今 · {{ standard.name }}</span></div><GrowthChart v-if="selected" :zoomable="false" :series="homeSeries" :metric="metric" :unit-prefs="unitPrefs" :dark="dark && !printing" :standard="standardId" :today="today" /><p v-if="!latest" class="chart-empty-note">参考线已就绪，录入后会叠加孩子的实测点。</p><p class="chart-footnote">参考线由标准的LMS参数生成；实线连接实测点，不代表期间的实际变化。</p></section><aside class="panel monthly-panel"><span class="pill">每月的小约定</span><h3>今天的记录，<br>是明天的回忆。</h3><p>固定设备、固定时段，<br>让每次测量更有可比性。</p><div class="checklist"><span><b>1</b> 脱鞋，轻衣，保持正确体位</span><span><b>2</b> 连续测量三次，系统取中位数</span><span><b>3</b> 保存后，导出并验证备份</span></div><button class="button secondary-button" @click="navigate('entry')">开始本月测量 →</button><small>一次异常先复测，持续偏离再咨询儿科。</small></aside></div>
          <section v-if="historyRows.length" class="panel history-panel">
            <div class="section-heading"><div><p class="eyebrow">EVERY RECORD</p><h2>每次记录</h2></div><span>共 {{ historyRows.length }} 天 · 点一行看详细数据</span></div>
            <div class="table-scroll"><table class="history-table"><caption class="sr-only">按日期列出每个孩子的每次测量</caption>
              <thead><tr><th>日期</th><th v-for="k in measuredKids" :key="k.id"><span class="history-kid"><img v-if="k.avatar" :src="k.avatar" alt="" class="history-avatar">{{ k.name }}</span><small>身高 · 体重</small></th></tr></thead>
              <tbody><template v-for="row in historyRows.slice(0, historyLimit)" :key="row.date">
                <tr :class="['history-row', { open: historyOpen === row.date }]" tabindex="0" @click="historyOpen = historyOpen === row.date ? '' : row.date" @keydown.enter="historyOpen = historyOpen === row.date ? '' : row.date">
                  <td><strong>{{ row.date.slice(5).replace('-', '/') }}</strong><small>{{ row.date.slice(0, 4) }} · {{ ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(row.date + 'T00:00:00').getDay()] }}</small></td>
                  <td v-for="c in row.cells" :key="c.child.id"><template v-if="c.record"><strong>{{ fn('height', c.record.height) }}</strong> <small class="inline-unit">{{ uo('height') }}</small> · <strong>{{ fn('weight', c.record.weight) }}</strong> <small class="inline-unit">{{ uo('weight') }}</small><small class="history-delta"><template v-if="c.prev"><span :class="signClass(c.record.height - c.prev.height)">{{ cellDelta('height', c.record, c.prev) }}</span> · <span :class="signClass(c.record.weight - c.prev.weight)">{{ cellDelta('weight', c.record, c.prev) }}</span></template><template v-else>第一次记录</template></small></template><span v-else class="muted-text">—</span></td>
                </tr>
                <tr v-if="historyOpen === row.date" class="history-detail-row"><td :colspan="1 + measuredKids.length"><div class="history-details">
                  <div v-for="c in row.cells.filter(x => x.record)" :key="c.child.id" class="history-detail">
                    <strong>{{ c.child.name }} · {{ ageText(c.child.birthDate, row.date) }}</strong>
                    <p>{{ c.record!.source === 'clinic' ? '体检' : '在家测量' }} · {{ c.record!.time }} · {{ c.record!.device }} · {{ c.record!.posture === 'length' ? '卧位身长' : '站立身高' }}</p>
                    <p>身高 {{ fv('height', c.record!.height) }}（{{ scoreOf(c.record!, 'height').percentileLabel }}）· 体重 {{ fv('weight', c.record!.weight) }}（{{ scoreOf(c.record!, 'weight').percentileLabel }}）· BMI {{ fn('bmi', c.record!.bmi) }}<template v-if="c.record!.head !== undefined"> · 头围 {{ fv('head', c.record!.head) }}</template></p>
                    <p v-if="c.record!.source === 'home'">三次读数：{{ c.record!.trials.map(t => `${fv('height', t.height)} / ${fv('weight', t.weight)}`).join('；') }}</p>
                    <p v-if="c.prev">比上次（{{ c.prev.date }}，{{ daysBetween(c.prev.date, row.date) }}天前）：身高 {{ cellDelta('height', c.record, c.prev) }}，体重 {{ cellDelta('weight', c.record, c.prev) }}</p>
                    <p v-if="c.record!.notes">备注：{{ c.record!.notes }}</p>
                    <button v-if="!demo" class="text-button no-print" :disabled="busy" @click.stop="openEdit(c.record!)">修改这条记录</button>
                  </div>
                </div></td></tr>
              </template></tbody>
            </table></div>
            <button v-if="historyRows.length > historyLimit" class="button secondary-button history-more" @click="historyLimit += 30">再显示 {{ Math.min(30, historyRows.length - historyLimit) }} 天（还有 {{ historyRows.length - historyLimit }} 天）</button>
          </section>
        </template>

        <template v-else-if="tab === 'trend' && selected">
          <div class="page-heading"><div><p class="eyebrow">EVERY CHILD, THEIR OWN CURVE</p><h1>{{ selected.name }}的生长曲线<span>。</span></h1><p class="muted-text">{{ ageLabel(selected) }} · {{ standardView === 'both' ? '中日双标准对比' : standard.name }}</p></div><div class="heading-actions no-print"><button class="button secondary-button" @click="saveChartImage">保存图片 ↓</button><button class="button secondary-button" title="生成包含全部曲线和记录表的报告；在打印对话框选择“另存为 PDF”" @click="printReport">PDF 报告 ↗</button></div></div>
          <div class="toolbar no-print">
            <label>孩子 <select v-model="selectedId"><option v-for="c in children" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
            <div class="segmented" aria-label="显示方式"><button :class="{ active: trendView === 'recent' }" @click="trendView = 'recent'">近期变化</button><button :class="{ active: trendView === 'chart' }" @click="trendView = 'chart'">生长曲线</button><button :class="{ active: trendView === 'table' }" @click="trendView = 'table'">表格</button></div>
            <div class="segmented" aria-label="生长标准"><button :class="{ active: standardView === 'cn' }" @click="standardView = 'cn'">中国标准</button><button :class="{ active: standardView === 'jp' }" @click="standardView = 'jp'">日本标准</button><button :class="{ active: standardView === 'both' }" @click="standardView = 'both'">中日对比</button></div>
            <div class="segmented" aria-label="参考线类型"><button :class="{ active: lineMode === 'percentile' }" @click="lineMode = 'percentile'">百分位</button><button :class="{ active: lineMode === 'z' }" @click="lineMode = 'z'">Z值</button></div>
          </div>
          <section v-if="trendView === 'recent'" class="panel recent-panel">
            <div class="recent-controls">
              <div class="segmented" aria-label="指标"><button v-for="m in (['height', 'weight', 'bmi'] as const)" :key="m" :class="{ active: recentMetric === m }" @click="recentMetric = m">{{ m === 'height' ? '身高' : metricLabels[m] }}</button></div>
              <div class="segmented" aria-label="时间范围"><button v-for="r in recentRanges" :key="r.days" :class="{ active: recentDays === r.days }" @click="recentDays = r.days">{{ r.label }}</button></div>
            </div>
            <div v-if="recentSummary" class="recent-stats">
              <div class="recent-stat"><small>比上次<template v-if="recentSummary.sinceLast">（{{ recentSummary.sinceLast.days }}天前）</template></small><strong :class="signClass(recentSummary.sinceLast?.delta)">{{ changeText(recentMetric, recentSummary.sinceLast) }}</strong></div>
              <div class="recent-stat"><small>近7天</small><strong :class="signClass(recentSummary.week?.delta)">{{ changeText(recentMetric, recentSummary.week) }}</strong></div>
              <div class="recent-stat"><small>近30天</small><strong :class="signClass(recentSummary.month?.delta)">{{ changeText(recentMetric, recentSummary.month) }}</strong></div>
              <div :class="['recent-stat', 'recent-trend-dir', recentSummary.direction]"><small>趋势 · 按近90天估算</small><strong>{{ directionLabel[recentSummary.direction] }}</strong><span>{{ perMonthText(recentMetric, recentSummary.perMonth) }}</span></div>
            </div>
            <RecentTrend :series="trendSeries" :metric="recentMetric" :days="recentDays" :dark="dark && !printing" :unit-prefs="unitPrefs" :today="today" :height="380" @select="showRecord" />
            <div class="recent-foot"><label v-if="others.length" class="checkbox-label"><input v-model="comparison" type="checkbox">同时显示{{ others.map(c => c.name).join('、') }}</label><p class="form-hint">横轴是日期，纵轴按数据自动放大；虚线是7天平均。要看与同龄标准的比较，切到「生长曲线」。</p></div>
          </section>
          <template v-else-if="trendView === 'chart'">
            <nav class="ref-tabs no-print" aria-label="图表类型"><button v-for="m in allMetrics" :key="m" :class="{ active: !wfhTab && metric === m }" @click="metric = m; wfhTab = false">{{ chartTabLabels[m] }}</button><button :class="{ active: wfhTab }" @click="wfhTab = true">身高别体重</button></nav>
            <section class="panel">
              <div class="chart-options no-print"><label v-if="others.length" :class="['checkbox-label', { 'is-disabled': !othersMeasured.length }]"><input :checked="comparison && othersMeasured.length > 0" type="checkbox" :disabled="!othersMeasured.length" @change="comparison = ($event.target as HTMLInputElement).checked">同时显示{{ (othersMeasured.length ? othersMeasured : others).map(c => c.name).join('、') }}<small v-if="!othersMeasured.length">（还没有{{ wfhTab ? '' : metric === 'height' ? '身高' : metricLabels[metric] }}记录，录入后才能一起看）</small></label><label class="inline-select">生长预测 <select v-model="projectionMode" aria-label="生长预测"><option value="off">关</option><option value="12">未来12个月</option><option value="adult">至成年</option></select></label></div>
              <WeightHeightChart v-if="wfhTab" ref="wfhChart" :series="trendSeries" :dark="dark && !printing" :standard="standardId" :line-mode="lineMode" :unit-prefs="unitPrefs" :today="today" @select="showRecord" />
              <GrowthChart v-else ref="trendChart" :series="trendSeries" :metric="metric" :dark="dark && !printing" :standard="standardId" :compare-with="compareWith" :line-mode="lineMode" :show-projection="showProjection" :unit-prefs="unitPrefs" :projection-months="projectionMonths" :target="metric === 'height' && projectionMode === 'adult' && finalHeight.target ? finalHeight.target : undefined" :today="today" @select="showRecord" />
              <p v-if="!selectedRecords.length" class="chart-empty-note">还没有记录。添加测量后会出现在曲线上。</p>
              <p class="chart-footnote">点击实测点打开记录详情。<template v-if="!wfhTab">用下方滑杆调整缩放。</template><template v-if="showProjection && !wfhTab">灰色粗线“生长预测”按近12个月平均Z值沿标准曲线延伸，表示“如果保持现在的位置”，不是诊断。</template><template v-if="standardView === 'both' && !wfhTab">实线为{{ standard.name }}，虚线为{{ getStandard(compareWith!).name }}。</template></p>
            </section>
            <section class="panel final-height">
              <div class="section-heading"><h2>最终身高预测</h2><button class="text-button no-print" @click="openChildDialog(selected)">{{ selected.fatherHeight || selected.motherHeight ? '修改父母身高' : '填写父母身高' }}</button></div>
              <div class="final-grid">
                <div v-for="row in finalHeight.byStandard" :key="row.id" class="final-item"><span>按当前百分位延伸 · {{ getStandard(row.id).name }}</span><strong v-if="row.est.ok">{{ fn('height', row.est.value) }} <small>{{ uo('height') }}</small></strong><strong v-else class="muted">—</strong><small>{{ row.est.ok ? `近12个月平均 Z ${row.est.z >= 0 ? '+' : '−'}${Math.abs(row.est.z).toFixed(2)}，延伸到 ${Math.floor(row.est.atMonths / 12)}岁${row.est.atMonths % 12 ? `${row.est.atMonths % 12}个月` : ''}` : row.est.reason }}</small></div>
                <div class="final-item"><span>遗传靶身高 · {{ standard.name }}</span><template v-if="finalHeight.target"><strong>{{ fn('height', finalHeight.target.mid) }} <small>{{ uo('height') }}</small></strong><small>范围 {{ fn('height', finalHeight.target.low) }}–{{ fv('height', finalHeight.target.high) }} · {{ finalHeight.target.method }}<br>{{ finalHeight.target.source }}</small></template><template v-else><strong class="muted">—</strong><small>填写父亲和母亲的身高后计算。</small></template></div>
                <div v-if="finalHeight.parents.length" class="final-item"><span>父母身高在成年人群中的位置</span><p v-for="p in finalHeight.parents" :key="p.label">{{ p.label }} {{ fv('height', p.value) }} · {{ p.rank }}</p><small>参照{{ getStandard('jp').name }}17岁6个月（学会标准的成年端）。</small></div>
              </div>
              <p class="chart-footnote">两种估算都只是参考：百分位延伸假设孩子一直保持现在的位置，青春期早晚会明显改变结果；遗传靶身高只依据父母身高。选择“生长预测：至成年”可在曲线上看到延伸线和靶身高范围。</p>
            </section>
          </template>
          <template v-else>
            <nav class="ref-tabs no-print" aria-label="表格类型"><button :class="{ active: tableTab === 'summary' }" @click="tableTab = 'summary'">汇总</button><button v-for="m in allMetrics" :key="m" :class="{ active: tableTab === m }" @click="tableTab = m; metric = m">{{ metricLabels[m] }}</button></nav>
            <section class="panel record-panel summary-panel">
              <h2 class="summary-title">{{ selected.name }} · {{ standardView === 'both' ? '中日对比' : standard.name }}{{ tableTab === 'summary' ? '汇总表' : `${metricLabels[tableTab]}表` }}</h2>
              <div v-if="!selectedRecords.length" class="empty-inline">成长故事还没写下第一页。</div>
              <div v-else-if="tableTab === 'summary'" class="table-scroll"><table class="summary-table"><caption class="sr-only">{{ selected.name }}的测量汇总及百分位</caption><thead><tr><th>日期</th><th v-for="m in summaryMetrics" :key="m">{{ metricLabels[m] }}</th><th v-if="!demo" class="no-print"><span class="sr-only">操作</span></th></tr></thead><tbody><template v-for="group in yearGroups" :key="group.year"><tr class="year-row"><td :colspan="summaryMetrics.length + 2">{{ group.year }}</td></tr><tr v-for="record in group.records" :id="`record-${record.id}`" :key="record.id" :class="{ highlighted: highlighted === record.id }"><td>{{ Number(record.date.slice(5, 7)) }}月{{ Number(record.date.slice(8)) }}日<small>{{ ageText(selected.birthDate, record.date) }}{{ record.source === 'clinic' ? ' · 体检' : '' }}</small></td><td v-for="m in summaryMetrics" :key="m">{{ fv(m, valueOf(record, m)) }}<small v-for="id in viewStandards" :key="id">{{ viewStandards.length > 1 ? getStandard(id).name.replace('标准', '') + ' ' : '' }}{{ rankText(record, m, id) }}</small></td><td v-if="!demo" class="no-print"><div class="button-row"><button class="text-button" :disabled="busy" :aria-label="`修改 ${record.date} 的记录`" @click="openEdit(record)">修改</button><button class="text-button danger-text" :disabled="busy" :aria-label="`删除 ${record.date} 的记录`" @click="deleteRecord(record)">删除</button></div></td></tr></template></tbody></table></div>
              <div v-else class="table-scroll"><table><caption class="sr-only">{{ selected.name }}的{{ metricLabels[tableTab] }}及标准分数</caption><thead><tr><th>测量日期</th><th>年龄</th><th>{{ metricLabels[tableTab] }}</th><th v-for="id in viewStandards" :key="id">{{ getStandard(id).name }}<br><small>百分位 · Z</small></th><th>提示</th><th class="no-print">操作</th></tr></thead><tbody><template v-for="record in [...selectedRecords].reverse()" :key="record.id"><tr :id="`record-${record.id}`" :class="{ highlighted: highlighted === record.id }" tabindex="0" @click="highlighted = highlighted === record.id ? '' : record.id" @keydown.enter="highlighted = highlighted === record.id ? '' : record.id"><td>{{ record.date }}<small>{{ record.source === 'clinic' ? '体检' : record.time }}</small></td><td>{{ ageText(selected.birthDate, record.date) }}</td><td><strong>{{ fn(tableTab, valueOf(record, tableTab)) }}</strong> {{ valueOf(record, tableTab) === undefined ? '' : uo(tableTab) }}</td><td v-for="id in viewStandards" :key="id">{{ scoreWith(record, tableTab, id).percentileLabel }}<small>Z {{ scoreWith(record, tableTab, id).zLabel }} · {{ scoreWith(record, tableTab, id).segment?.label ?? '—' }}</small></td><td><span :class="['score-pill', { caution: scoreWith(record, tableTab, standardId).warning }]">{{ scoreWith(record, tableTab, standardId).z === null ? scoreWith(record, tableTab, standardId).reason : scoreWith(record, tableTab, standardId).warning ? '建议规范复测' : '继续定期记录' }}</span></td><td class="no-print"><button class="text-button" @click.stop="highlighted = highlighted === record.id ? '' : record.id">详情</button></td></tr><tr v-if="highlighted === record.id"><td :colspan="5 + viewStandards.length" class="record-detail"><p>{{ record.source === 'home' ? '三次原始值' : '体检数值' }}：{{ record.trials.map(t => `${fv('height', t.height)} / ${fv('weight', t.weight)}`).join('；') }}</p><p>{{ record.source === 'home' ? '设备' : '机构/场合' }}：{{ record.device }} · {{ record.posture === 'length' ? '卧位身长' : '站立身高' }} · {{ record.time }}</p><p v-for="id in viewStandards" :key="id">{{ getStandard(id).name }}：{{ scoreWith(record, tableTab, id).segment?.title ?? '—' }} · {{ scoreWith(record, tableTab, id).tableRef ?? '' }}</p><p v-if="record.head !== undefined">头围：{{ fv('head', record.head) }}</p><p v-if="record.notes">备注：{{ record.notes }}</p><span v-if="!demo" class="button-row no-print"><button class="text-button" :disabled="busy" @click="openEdit(record)">修改这条记录</button><button class="text-button danger-text" :disabled="busy" @click="deleteRecord(record)">删除这条记录</button></span></td></tr></template></tbody></table></div>
            </section>
          </template>
          <section class="method-note"><h3>这些数字怎么来的？</h3><p>按孩子的生理性别和月龄，从所选标准取 L、M、S 三个参数，计算 Z = ((X/M)<sup>L</sup> − 1)/(L·S)，百分位 = Φ(Z)。中国标准 0–7 岁用 WS/T 423-2022（原文只公布百分位表和标准差表，本应用逐行拟合 LMS，与原表偏差 &lt; 0.08），7–18 岁身高用 WS/T 612-2018（按周岁，正态分布；该标准不含体重和BMI）；日本标准用日本小儿内分泌学会・日本成长学会 2000 年度数据，数值和算法取自学会公开的计算文件，按“已满月龄”计算，与日本体检常用工具一致。</p><p>身高/体重 Z&lt;−2 或 ≥+2、BMI Z&lt;−2 或 ≥+1 时提示规范复测；只作家庭关注提醒，不能诊断。两国标准来自不同人群，同一测量的百分位不同是正常的。</p></section>
        </template>

        <template v-else-if="tab === 'entry' && selected">
          <div class="page-heading"><div><p class="eyebrow">A SMALL MONTHLY RITUAL</p><h1>记下今天的成长<span>。</span></h1><p class="muted-text">{{ entry.source === 'home' ? '一次测量，三次读数。系统分别保留身高、体重的中位数。' : '录入体检或医院测得的数值，单次即可。' }}</p></div></div>
          <div v-if="entryBlocked" class="banner backup-strip"><p><strong>请先完成上次记录的备份</strong><small>导出并选回文件，确认可以解密恢复后继续。</small></p><button @click="navigate('settings')">去备份 →</button></div>
          <div v-if="saved" class="panel saved-panel"><span class="success-mark">✓</span><h2>这一步，记下来了。</h2><p>现在给它留一份可以恢复的备份。</p><button class="button primary-button" @click="navigate('settings')">导出并验证备份 →</button></div>
          <form v-else class="entry-layout" @submit.prevent="submitMeasurement">
            <fieldset class="panel entry-panel" :disabled="busy || entryBlocked || demo || !!databaseError">
              <legend class="sr-only">录入测量</legend>
              <div class="section-heading"><h2>本次测量</h2><div class="segmented" role="radiogroup" aria-label="记录来源"><button type="button" role="radio" :aria-checked="entry.source === 'home'" :class="{ active: entry.source === 'home' }" @click="entry.source = 'home'">在家测量 · 三次</button><button type="button" role="radio" :aria-checked="entry.source === 'clinic'" :class="{ active: entry.source === 'clinic' }" @click="entry.source = 'clinic'">体检记录 · 单次</button></div></div>
              <div v-if="children.length > 1" class="kid-picker"><span>这次测量谁？</span><label v-for="c in children" :key="c.id" class="checkbox-label"><input v-model="entryKids[c.id].include" type="checkbox">{{ c.name }}</label></div>
              <div class="form-grid">
                <label>测量日期<input v-model="entry.date" @input="entryDateEdited = true" type="date" :max="today" required></label>
                <label>测量时间<input v-model="entry.time" type="time" required></label>
                <label class="full-width">{{ entry.source === 'home' ? '设备标识' : '机构 / 场合' }}<input v-model="entry.device" maxlength="100" :placeholder="entry.source === 'home' ? '例如：客厅身高尺 + 白色电子秤' : '例如：3歳児健診 / 保育园体检'" required></label>
              </div>
              <p v-if="latest && entry.source === 'home'" class="form-hint">上次使用：{{ latest.device }} · {{ latest.time }}。尽量保持一致。</p>
              <p v-if="draftUsesPreviousUnits" class="form-hint">当前草稿沿用填写时的单位（{{ entryUnits.height }} / {{ entryUnits.weight }}）。读数保存或清空后，新单位会用于下一份草稿。</p>
              <div v-for="child in entryChildren" :key="child.id" class="trial-table kid-block">
                <div class="kid-block-title"><img v-if="child.avatar" :src="child.avatar" alt="" class="mini-avatar"><strong>{{ child.name }}</strong><span>{{ ageLabel(child) }} · {{ postureLabel(child) }}</span></div>
                <div class="trial-header"><span>{{ entry.source === 'home' ? '连续三次' : '体检数值' }}</span><span>身长 / 身高 <small>{{ entryUnits.height }}</small></span><span>体重 <small>{{ entryUnits.weight }}</small></span></div>
                <div v-for="(trial, i) in readingsFor(child.id).trials" :key="i" class="trial-row"><span><b>0{{ i + 1 }}</b> {{ entry.source === 'home' ? `第${['一', '二', '三'][i]}次` : '数值' }}</span><input v-model.number="trial.height" :aria-label="`${child.name} 第${i + 1}次身高${entryUnits.height === 'cm' ? '厘米' : '英寸'}`" type="number" inputmode="decimal" step="0.1" :min="entryUnits.height === 'cm' ? 30 : 11.8" :max="entryUnits.height === 'cm' ? 200 : 78.8" placeholder="0.0" required><input v-model.number="trial.weight" :aria-label="`${child.name} 第${i + 1}次体重${entryUnits.weight === 'kg' ? '千克' : '磅'}`" type="number" inputmode="decimal" step="0.01" :min="entryUnits.weight === 'kg' ? 1 : 2.2" :max="entryUnits.weight === 'kg' ? 150 : 330" placeholder="0.0" required></div>
                <div class="head-row"><button v-if="!headOpen[child.id] && readingsFor(child.id).head === '' && !isUnderThree(child)" type="button" class="text-button" @click="headOpen[child.id] = true">＋ 头围（选填）</button><label v-else>头围 <span class="optional">选填 · {{ entryUnits.height }}</span><input v-model.number="readingsFor(child.id).head" :aria-label="`${child.name} 头围${entryUnits.height === 'cm' ? '厘米' : '英寸'}`" type="number" inputmode="decimal" step="0.1" :min="entryUnits.height === 'cm' ? 25 : 9.9" :max="entryUnits.height === 'cm' ? 65 : 25.6" placeholder="软尺经眉弓上缘、枕骨最突处绕头一周"></label></div>
                <div v-if="entry.source === 'home'" class="trial-summary"><span>中位数</span><strong>{{ displayNumber('height', medianFor(child.id)?.height, entryUnits) }} <small>{{ entryUnits.height }}</small></strong><strong>{{ displayNumber('weight', medianFor(child.id)?.weight, entryUnits) }} <small>{{ entryUnits.weight }}</small></strong></div>
              </div>
              <p v-if="!entryChildren.length" class="danger-text">请至少选择一个孩子。</p>
              <p v-if="entry.source === 'home'" class="form-hint">本应用质控：三次身高最大差≤0.5cm，体重最大差≤0.2kg（英制按换算后判断）。超出时先调整姿势或设备，再重测。</p>
              <label>给这次成长写句话 <span class="optional">可选</span><textarea v-model="entry.notes" maxlength="1000" rows="3" placeholder="例如：早饭前测量，最近学会了骑滑步车。"></textarea></label>
              <label v-if="entry.source === 'home'" class="checkbox-label conditions"><input v-model="conditions" type="checkbox" required>我确认三次使用同一设备、同一时段和规范体位，读数已核对。</label>
              <button class="button primary-button save-button" type="submit">{{ busy ? '正在保存…' : entry.source === 'home' ? '保存三次读数与中位数' : '保存体检记录' }}</button>
            </fieldset>
            <aside class="panel measuring-guide"><span class="pill">测量前的30秒</span><h3>把小事，<br>做得认真一点。</h3><ol><li><strong>固定时间</strong><p>尽量选每月相近日期、同一时段，避免餐后或剧烈运动后。</p></li><li><strong>固定设备</strong><p>秤放在坚硬平整地面，测前归零。身高尺固定垂直。</p></li><li><strong>摆好体位</strong><p>2岁以下用卧位量床；2岁起脱鞋站立、头位端正。</p></li><li><strong>读三次，取中位数</strong><p>每次重新摆好体位再读数。中位数不能消除设备偏差。</p></li><li><strong>双胞胎一起测</strong><p>同一时段、同一设备轮流测量，一起保存，对比才有意义。</p></li></ol></aside>
          </form>
        </template>

        <template v-else-if="tab === 'settings'">
          <div class="page-heading"><div><p class="eyebrow">KEEP THE LITTLE THINGS SAFE</p><h1>安心保存，慢慢长大<span>。</span></h1><p class="muted-text">数据在本机，备份在你手里。</p></div></div>
          <section class="panel standard-panel">
            <p class="eyebrow">TRACEABLE BY DESIGN</p><h2>生长标准</h2>
            <div class="standard-options" role="radiogroup" aria-label="选择生长标准">
              <label v-for="pack in standards" :key="pack.id" :class="['standard-option', { active: standardId === pack.id, disabled: !isUsable(pack.id) }]"><input v-model="standardId" type="radio" name="standard" :value="pack.id" :disabled="!isUsable(pack.id)"><span><strong>{{ pack.name }}</strong><small>{{ pack.summary }}</small></span></label>
            </div>
            <dl class="segment-list"><div v-for="seg in standard.segments" :key="seg.id"><dt>{{ Math.floor(seg.fromMonth / 12) }}–{{ seg.toMonth / 12 }}岁</dt><dd><strong>{{ seg.title }}</strong> <span :class="['pill', { 'warning-pill': seg.status !== 'ready' }]">{{ seg.status === 'ready' ? '已启用' : '数据核实中' }}</span><br><small>{{ seg.publisher }} · {{ seg.lmsOrigin === 'derived' ? 'LMS由原文表格拟合' : 'LMS采用原文公布值' }}。{{ seg.note }}</small><a v-if="seg.source" :href="seg.source" target="_blank" rel="noopener noreferrer"> 原文 ↗</a></dd></div></dl>
            <p class="form-hint">切换标准不会改动任何记录：只保存原始测量，百分位和Z值按所选标准实时计算。“核实中”的标准在原文数值录入并逐项核对前不参与评分。</p>
          </section>
          <div class="settings-grid"><section class="panel"><div class="section-heading"><h2>加密备份与恢复</h2><span :class="['pill', { 'warning-pill': needsBackup && !demo }]">{{ needsBackup && !demo ? '有新数据待备份' : '已验证 / 尚无数据' }}</span></div><p class="muted-text">设置至少12个字符的口令。文件使用 AES-256-GCM 加密，口令不会保存，也无法找回。</p><fieldset :disabled="busy || demo || !!databaseError"><label>备份口令<input v-model="password" type="password" minlength="12" maxlength="256" autocomplete="new-password" placeholder="至少12个字符，建议使用长口令"></label><label>再次输入口令（导出时必填）<input v-model="passwordConfirm" type="password" minlength="12" maxlength="256" autocomplete="new-password" placeholder="确认你的备份口令"></label><button class="button primary-button full-width" :disabled="!children.length" @click="exportBackup">1. 导出加密备份</button><p class="form-hint">确认文件已下载后，把刚导出的文件选回来验证。仅点击下载不会解除备份提醒。</p><input ref="fileInput" class="sr-only" type="file" aria-label="选择加密备份文件" @change="readBackup"><button class="button secondary-button full-width" @click="fileInput?.click()">2. 选择文件，验证或恢复</button></fieldset><p class="form-hint">恢复会替换本机全部档案和记录；有现有数据时，须先验证现有数据的备份。可导入旧版（v0.1）备份。建议加密文件在另一设备保留一份。</p><div class="security-note">备份文件加密（含头像）；IndexedDB中的本机记录未额外加密。请使用自己的设备和浏览器账号。</div></section>
          <div class="settings-stack"><section class="panel"><h2>设备存储</h2><div class="storage-summary"><span>{{ children.length }} 个档案</span><span>{{ records.length }} 条记录</span><span>数据版本 r{{ revision }}</span></div><p class="muted-text">{{ storageState }}</p><button class="button secondary-button" :disabled="busy" @click="requestStorage">申请持久化存储</button><p class="form-hint">清除网站数据、卸载或更换浏览器可能丢失本机记录。持久化授权不能代替备份。</p></section><section class="panel"><h2>外观与单位</h2><label>主题<select v-model="theme"><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label><div class="form-grid"><label>身高单位<select v-model="unitPrefs.height" aria-label="身高单位"><option value="cm">厘米 cm</option><option value="in">英寸 in</option></select></label><label>体重单位<select v-model="unitPrefs.weight" aria-label="体重单位"><option value="kg">千克 kg</option><option value="lb">磅 lb</option></select></label></div><p class="form-hint">可混用（例如厘米 + 磅）。记录始终按厘米/千克保存，切换单位不改动数据。</p></section><section class="panel install-panel"><h2>安装到手机桌面</h2><p v-if="installed" class="muted-text">已经是从桌面打开的，无需再安装。</p><template v-else><p class="muted-text">{{ installHelp }}</p><p class="muted-text">安卓：Chrome、Edge、华为/小米/三星自带浏览器都可以。iPhone/iPad：只能用 Safari。安装后数据仍保存在这部手机上，开启云同步可在全家手机间共享。</p><button v-if="installEvent" class="button primary-button" @click="installApp">安装到桌面</button></template></section>
            <section class="panel sync-panel"><h2>云同步（GitHub 私有仓库）</h2>
              <p class="muted-text">多部手机共用同一份数据：每次记录后自动加密，保存到你自己的 GitHub 私有仓库。GitHub 上只有密文，没有家庭口令打不开。每部手机设置一次即可。</p>
              <template v-if="syncOn"><p><strong>{{ syncLabel }}</strong><span v-if="syncAt"> · {{ new Date(syncAt).toLocaleString('zh-CN') }}</span></p><p v-if="syncError" class="danger-text">{{ syncError }}</p><p class="muted-text">打开应用、记录、修改后都会自动同步。让家人的手机也看到：复制下面的链接发给家人，对方点开即可，不用填任何东西。</p><div class="button-row"><button class="button primary-button" :disabled="demo" @click="copyJoinLink">{{ joinCopied ? '已复制 ✓' : '复制给家人的链接' }}</button><button v-if="canShare" class="button secondary-button" :disabled="demo" @click="shareJoinLink">发给家人…</button><button class="text-button danger-text" @click="disableSync">断开这部手机</button></div><p v-if="joinCopied" class="form-hint" role="status">已复制，去微信等粘贴发给家人即可。链接等同钥匙，只发给家人。</p><template v-else-if="joinLink"><p class="form-hint" role="status">这台手机不允许自动复制，请长按下面的链接全选复制{{ canShare ? '，或点「发给家人…」' : '' }}：</p><textarea class="join-link" readonly rows="3" :value="joinLink" aria-label="给家人的链接" @focus="selectAll" @click="selectAll"></textarea></template></template>
              <form v-else class="sync-form" @submit.prevent="enableSync"><div class="form-grid"><label>GitHub 用户名<input v-model="syncForm.owner" autocomplete="off" autocapitalize="off" required></label><label>私有仓库名<input v-model="syncForm.repo" autocomplete="off" autocapitalize="off" required></label></div><label>访问令牌<input v-model="syncForm.token" type="password" autocomplete="off" placeholder="github_pat_…" required></label><label>家庭口令 <span class="optional">至少12个字符，每部手机填同一个，忘记无法找回</span><input v-model="syncForm.passphrase" type="password" autocomplete="new-password" minlength="12" required></label><button class="button primary-button" :disabled="busy || demo">开启并同步</button></form>
            </section>
            <section class="panel"><h2>CSV 导入 / 导出</h2><p class="muted-text">开放的 CSV 格式（UTF-8），可用 Excel 或其他成长记录软件打开。每行一次测量，含三次原始读数。CSV 不加密，请妥善保管。</p><button class="button secondary-button" :disabled="!records.length" @click="exportCsv">导出 CSV ↓</button> <input ref="csvInput" class="sr-only" type="file" accept=".csv,text/csv" aria-label="选择CSV文件" @change="readCsv"><button class="button secondary-button" :disabled="busy || demo" @click="csvInput?.click()">导入 CSV ↑</button><p class="form-hint">表头：child, child_id（可选）, sex, birth_date, date, time, source, device, height_cm（或 height_in）, weight_kg（或 weight_lb）, h1_cm…w3_kg, notes。同昵称档案按 ID 或性别和生日匹配；新档案可自动建立；同一孩子同一天已有记录的行会跳过；任何一行有误则整份不导入。</p></section><section class="panel"><h2>安装</h2><p class="form-hint">使用 HTTPS 打开后，可从浏览器菜单“安装应用”或“添加到主屏幕”。首次联网缓存完成后支持离线。</p></section></div>
          <section class="panel"><div class="section-heading"><h2>每月测量提醒</h2><span class="pill">日历文件</span></div><p class="muted-text">导入系统日历后提醒，不依赖网页后台运行。建议选择每月1–28日。</p><div class="form-grid"><label>首次提醒日期<input v-model="reminderDate" type="date" :min="today"></label><label>本地时间<input v-model="reminderTime" type="time"></label></div><button class="button secondary-button" @click="reminder">导出12个月 ICS 提醒 ↗</button><p class="form-hint">日历事件不包含孩子姓名或测量数据。导入后的提醒权限由日历应用管理。</p></section></div>
        </template>
        <footer class="main-footer"><span>佐佐佑佑长高记 · 每个孩子都有自己的节奏</span><span>家庭记录，非诊断工具 · 版本 {{ appVersion }}</span></footer>
      </main>
    </div>
    <dialog ref="childDialog" class="modal" @close="error = ''"><form @submit.prevent="submitChild"><div class="section-heading"><h2>{{ editing ? '编辑档案' : '认识一棵小树' }}</h2><button class="icon-button" type="button" aria-label="关闭档案窗口" @click="childDialog?.close()">×</button></div><p class="muted-text">使用昵称即可。信息和头像只保存在本机，并随加密备份一起导出。</p>
      <AvatarCropper v-if="cropImage" :image="cropImage" @done="useCropped" @cancel="cropImage = undefined" />
      <div v-else class="avatar-field"><img v-if="childForm.avatar" :src="childForm.avatar" alt="头像预览" class="avatar-preview"><span v-else class="avatar-preview placeholder">{{ childForm.name.slice(0, 1) || '＋' }}</span><div><span :class="['button', 'secondary-button', 'avatar-button', { disabled: avatarBusy }]">{{ avatarBusy ? '正在处理照片…' : childForm.avatar ? '换一张照片' : '选择头像' }}<input class="file-over" type="file" accept="image/*" aria-label="选择头像图片" :disabled="avatarBusy" @click="watchPicker" @change="pickAvatar"></span><button v-if="childForm.avatar" type="button" class="text-button" @click="removeAvatar">移除</button><small>自动裁成128×128小图（约10KB），原图不保存。</small><small v-if="avatarError" class="danger-text" role="alert">{{ avatarError }}</small><small v-else-if="avatarSaved" class="avatar-saved" role="status">✓ 头像已更新</small></div></div>
      <label>孩子昵称<input v-model="childForm.name" maxlength="24" required :autofocus="!editing" placeholder="例如：小禾"></label><div class="form-grid"><label>生理性别<select v-model="childForm.sex" required><option value="boy">男孩</option><option value="girl">女孩</option></select></label><label>出生日期<input v-model="childForm.birthDate" type="date" :max="today" required></label></div><div class="form-grid"><label>父亲身高 <span class="optional">cm，可选</span><input v-model.number="childForm.fatherHeight" type="number" inputmode="decimal" step="0.1" min="120" max="220" placeholder="例如 172"></label><label>母亲身高 <span class="optional">cm，可选</span><input v-model.number="childForm.motherHeight" type="number" inputmode="decimal" step="0.1" min="120" max="220" placeholder="例如 160"></label></div><label v-if="children.length > (editing ? 1 : 0)" class="checkbox-label"><input v-model="childForm.shareParents" type="checkbox">父母身高同时用于其他孩子</label><p class="form-hint">父母身高用于计算遗传靶身高。建档范围为出生至未满18周岁。</p><p v-if="error" class="danger-text" role="alert">{{ error }}</p><button class="button primary-button full-width" :disabled="busy" type="submit">{{ editing ? '保存修改 →' : '创建档案 →' }}</button></form></dialog>
    <dialog ref="editDialog" class="modal" aria-labelledby="edit-record-title" @close="error = ''"><form @submit.prevent="saveEdit"><div class="section-heading"><h2 id="edit-record-title">修改记录</h2><button class="icon-button" type="button" aria-label="关闭" @click="editDialog?.close()">×</button></div>
      <p v-if="editing2" class="muted-text">{{ children.find(c => c.id === editing2!.childId)?.name }} · {{ editing2.source === 'home' ? '家庭测量（三次读数，保存时重新取中位数）' : '体检记录' }}</p>
      <div class="form-grid"><label>测量日期<input v-model="editForm.date" type="date" :max="today" required></label><label>时间<input v-model="editForm.time" type="time" required></label></div>
      <div v-for="(t, i) in editForm.trials" :key="i" class="form-grid"><label>{{ editForm.trials.length > 1 ? `第${i + 1}次 ` : '' }}身高 <small>{{ uo('height') }}</small><input v-model.number="t.height" type="number" inputmode="decimal" step="any" required></label><label>体重 <small>{{ uo('weight') }}</small><input v-model.number="t.weight" type="number" inputmode="decimal" step="any" required></label></div>
      <label>头围 <span class="optional">选填 · {{ uo('head') }}</span><input v-model.number="editForm.head" type="number" inputmode="decimal" step="any"></label>
      <label>备注 <span class="optional">可选</span><textarea v-model="editForm.notes" maxlength="1000" rows="2"></textarea></label>
      <p v-if="error" class="danger-text" role="alert">{{ error }}</p>
      <button class="button primary-button full-width" :disabled="busy" type="submit">保存修改</button>
      <button class="text-button danger-text edit-delete" type="button" :disabled="busy" @click="deleteFromEdit">删除这条记录</button></form></dialog>
    <dialog ref="restoreDialog" class="modal" @close="pendingBackup = undefined"><div class="section-heading"><h2>备份已成功解密</h2><button class="icon-button" aria-label="关闭备份预览" @click="restoreDialog?.close()">×</button></div><template v-if="pendingBackup"><p class="muted-text">{{ fileName }}</p><div class="backup-preview"><strong>{{ pendingBackup.children.map(c => c.name).join('、') || '无档案' }}</strong><p>{{ pendingBackup.measurements.length }} 条测量 · 版本 r{{ pendingBackup.revision }}</p><small>{{ pendingBackup.exportedAt }} · 已校验结构与原始测量</small></div><button class="button primary-button full-width" :disabled="busy || demo" @click="verifyCurrent">验证：确认这是本机最新备份</button><div class="restore-area"><h3>需要从文件恢复？</h3><p>这会覆盖本机全部档案与测量。若有数据，须先验证它们的当前备份。</p><label>输入“替换”确认覆盖<input v-model="replaceText" autocomplete="off" placeholder="替换"></label><button class="button danger-button full-width" :disabled="busy || replaceText !== '替换' || demo" @click="replaceData">替换本机数据并恢复</button></div></template><p v-if="error" class="danger-text" role="alert">{{ error }}</p></dialog>
  </div>
  <Teleport to="body"><div v-if="printing && selected" class="report-root"><GrowthReport :child="selected" :records="selectedRecords" :series="trendSeries" :standard="standardId" :compare-with="compareWith" :line-mode="lineMode" :unit-prefs="unitPrefs" :today="today" :show-projection="showProjection" :projection-months="projectionMonths" :final="finalHeight" /></div></Teleport>
</template>
