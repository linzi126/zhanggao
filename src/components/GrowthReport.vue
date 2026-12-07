<script setup lang="ts">
import { computed } from 'vue'
import { ageMonthsExact, ageText, displayValue, metricLabels, valueOf, velocity, type UnitPrefs } from '../domain'
import { getStandard, score, type AdultEstimate, type LineMode, type StandardId, type TargetHeight } from '../standards'
import { wfhScore } from '../standards/wfh'
import type { Child, Measurement, Metric } from '../types'
import GrowthChart, { type ChartSeries } from './GrowthChart.vue'
import WeightHeightChart from './WeightHeightChart.vue'

/**
 * 打印 / PDF 报告：只在打印时挂载。版式按 A4 纵向，图表用 SVG 渲染（矢量，放大不发虚）。
 * 内容：档案、最近一次测量、各指标曲线、身高别体重、成年身高估计、全部记录表、方法说明。
 */
const props = defineProps<{
  child: Child
  records: Measurement[]
  series: ChartSeries[]
  standard: StandardId
  compareWith?: StandardId
  lineMode: LineMode
  unitPrefs: UnitPrefs
  today: string
  showProjection: boolean
  projectionMonths: number
  final: { byStandard: { id: StandardId; est: AdultEstimate }[]; target?: TargetHeight; parents: { label: string; value: number; rank: string }[] }
}>()

const ids = computed<StandardId[]>(() => props.compareWith && props.compareWith !== props.standard ? [props.standard, props.compareWith] : [props.standard])
const sorted = computed(() => [...props.records].sort((a, b) => a.date.localeCompare(b.date)))
const latest = computed(() => sorted.value.at(-1))
const hasHead = computed(() => props.records.some(r => r.head !== undefined))
const tableMetrics = computed<Metric[]>(() => hasHead.value ? ['height', 'weight', 'head', 'bmi'] : ['height', 'weight', 'bmi'])
const chartMetrics = computed<Metric[]>(() => hasHead.value ? ['height', 'weight', 'head', 'bmi'] : ['height', 'weight', 'bmi'])
const speed = computed(() => velocity(props.records, 'height'))
const fv = (m: Metric, v: number | undefined) => displayValue(m, v, props.unitPrefs)
const short = (id: StandardId) => getStandard(id).name.replace('标准', '')

function rank(r: Measurement, m: Metric, id: StandardId) {
  const v = valueOf(r, m)
  if (v === undefined) return { text: '—', warn: false }
  const sc = score(id, props.child.sex, m, ageMonthsExact(props.child.birthDate, r.date), v)
  if (sc.z === null) return { text: '—', warn: false, reason: sc.reason }
  return { text: props.lineMode === 'percentile' ? `${sc.percentileLabel} · Z ${sc.zLabel}` : `Z ${sc.zLabel} · ${sc.percentileLabel}`, warn: sc.warning }
}
function wfhText(r: Measurement, id: StandardId) {
  const s = wfhScore(id, props.child.sex, ageMonthsExact(props.child.birthDate, r.date), r.height, r.weight)
  return s.kind === 'lms' ? `${s.percentileLabel} · Z ${s.zLabel}` : s.kind === 'obesity' ? `肥満度 ${s.percent >= 0 ? '+' : ''}${s.percent.toFixed(1)}%（${s.label}）` : '—'
}
const sexText = computed(() => props.child.sex === 'boy' ? '男' : '女')
const ageAt = (date: string) => ageText(props.child.birthDate, date)
const sources = computed(() => ids.value.flatMap(id => getStandard(id).segments.filter(s => s.status === 'ready').map(s => `${getStandard(id).name}：${s.title}（${s.publisher}）`)))
</script>

<template>
  <article class="growth-report" :aria-label="`${child.name}的成长报告`">
    <header class="report-head">
      <img v-if="child.avatar" :src="child.avatar" alt="" class="report-avatar">
      <div>
        <p class="report-kicker">佐佐佑佑长高记 · 成长报告</p>
        <h1>{{ child.name }}</h1>
        <p>{{ sexText }} · {{ child.birthDate }} 出生 · 报告日 {{ today }}（{{ ageAt(today) }}）</p>
        <p>参考标准：{{ ids.map(id => getStandard(id).name).join(' ＋ ') }} · {{ lineMode === 'percentile' ? '百分位' : 'Z 值' }} · 共 {{ records.length }} 条记录</p>
      </div>
    </header>

    <section v-if="latest" class="report-block">
      <h2>最近一次测量 <small>{{ latest.date }} · {{ ageAt(latest.date) }} · {{ latest.source === 'clinic' ? '体检记录' : '家庭测量（三次取中位数）' }}</small></h2>
      <table class="report-table">
        <thead><tr><th>指标</th><th>数值</th><th v-for="id in ids" :key="id">{{ getStandard(id).name }}</th></tr></thead>
        <tbody>
          <tr v-for="m in tableMetrics.filter(x => valueOf(latest!, x) !== undefined)" :key="m"><td>{{ metricLabels[m] }}</td><td>{{ fv(m, valueOf(latest, m)) }}</td><td v-for="id in ids" :key="id" :class="{ warn: rank(latest, m, id).warn }">{{ rank(latest, m, id).text }}<small v-if="rank(latest, m, id).reason">{{ rank(latest, m, id).reason }}</small></td></tr>
          <tr><td>身高别体重</td><td>{{ fv('height', latest.height) }} / {{ fv('weight', latest.weight) }}</td><td v-for="id in ids" :key="id">{{ wfhText(latest, id) }}</td></tr>
        </tbody>
      </table>
      <p v-if="speed" class="report-note">身高增长速度：约 {{ fv('height', speed.perYear) }}/年（与 {{ speed.months.toFixed(1) }} 个月前的记录相比）。</p>
    </section>

    <section class="report-charts">
      <div v-for="m in chartMetrics" :key="m" class="report-chart">
        <GrowthChart :series="series" :metric="m" :dark="false" :standard="standard" :compare-with="compareWith" :line-mode="lineMode" :show-projection="showProjection && m !== 'head'" :projection-months="projectionMonths" :target="m === 'height' && projectionMonths > 100 && final.target ? final.target : undefined" :unit-prefs="unitPrefs" :today="today" :zoomable="false" renderer="svg" :height="430" />
      </div>
      <div v-for="id in ids" :key="`wfh-${id}`" class="report-chart">
        <WeightHeightChart :series="series" :dark="false" :standard="id" :line-mode="lineMode" :unit-prefs="unitPrefs" :today="today" renderer="svg" :height="430" />
      </div>
    </section>

    <section class="report-block">
      <h2>成年身高参考</h2>
      <ul class="report-list">
        <li v-for="row in final.byStandard" :key="row.id">按当前百分位延伸（{{ getStandard(row.id).name }}）：<b v-if="row.est.ok">{{ fv('height', row.est.value) }}</b><span v-else>— {{ row.est.reason }}</span><small v-if="row.est.ok">　近12个月平均 Z {{ row.est.z >= 0 ? '+' : '−' }}{{ Math.abs(row.est.z).toFixed(2) }}，延伸到 {{ Math.floor(row.est.atMonths / 12) }}岁{{ row.est.atMonths % 12 ? `${row.est.atMonths % 12}个月` : '' }}</small></li>
        <li v-if="final.target">遗传靶身高：<b>{{ fv('height', final.target.mid) }}</b>（{{ fv('height', final.target.low) }}–{{ fv('height', final.target.high) }}）<small>　{{ final.target.method }}；{{ final.target.source }}</small></li>
        <li v-else>遗传靶身高：未填写父母身高。</li>
        <li v-for="p in final.parents" :key="p.label">{{ p.label }}身高 {{ fv('height', p.value) }} · {{ p.rank }}</li>
      </ul>
      <p class="report-note">“按当前百分位延伸”只表示保持现在的位置会到哪里，不是医学预测；青春期早晚会显著改变走向。</p>
    </section>

    <section class="report-block report-records">
      <h2>全部记录</h2>
      <table class="report-table">
        <thead><tr><th>日期 / 年龄</th><th v-for="m in tableMetrics" :key="m">{{ metricLabels[m] }}</th></tr></thead>
        <tbody>
          <tr v-for="r in sorted" :key="r.id">
            <td>{{ r.date }}<small>{{ ageAt(r.date) }}{{ r.source === 'clinic' ? ' · 体检' : '' }}</small></td>
            <td v-for="m in tableMetrics" :key="m">{{ fv(m, valueOf(r, m)) }}<small v-for="id in valueOf(r, m) === undefined ? [] : ids" :key="id" :class="{ warn: rank(r, m, id).warn }">{{ ids.length > 1 ? `${short(id)} ` : '' }}{{ rank(r, m, id).text }}</small></td>
          </tr>
        </tbody>
      </table>
    </section>

    <footer class="report-block report-method">
      <h2>方法与说明</h2>
      <p v-for="s in sources" :key="s">{{ s }}</p>
      <p>百分位与 Z 值由各标准的 LMS 参数（或由原文百分位/标准差表拟合）计算，按测量日的实际月龄评分。曲线上的连线只连接实测点，不代表期间的实际变化。</p>
      <p>本报告由家长在家庭记录中生成，用于与医生沟通，不是诊断。单次异常请先规范复测；持续偏离请咨询儿科或儿童保健科。</p>
    </footer>
  </article>
</template>

<style scoped>
.growth-report { width: 186mm; margin: 0 auto; color: #111; background: #fff; font-size: 12px; line-height: 1.55; }
.report-head { display: flex; gap: 16px; align-items: center; border-bottom: 2px solid #11693a; padding-bottom: 10px; margin-bottom: 12px; }
.report-head h1 { margin: 0; font-size: 24px; }
.report-head p { margin: 2px 0; color: #333; }
.report-kicker { font-size: 11px; letter-spacing: .08em; color: #11693a !important; font-weight: 700; }
.report-avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; }
.report-block { margin: 12px 0; break-inside: avoid; }
.report-block h2 { font-size: 15px; margin: 0 0 6px; }
.report-block h2 small { font-weight: 400; color: #555; font-size: 11px; margin-left: 6px; }
.report-table { width: 100%; border-collapse: collapse; font-size: 11px; white-space: normal; }
.report-table th, .report-table td { border-bottom: 1px solid #ddd; padding: 4px 6px; text-align: left; vertical-align: top; }
.report-table th { background: #f3f6f4; font-weight: 600; }
.report-table small { display: block; color: #555; font-size: 10px; }
.report-table .warn { color: #a50f2a; font-weight: 600; }
.report-records tr { break-inside: avoid; }
.report-records { break-inside: auto; }
.report-note { color: #555; font-size: 10.5px; margin: 6px 0 0; }
.report-list { margin: 0; padding-left: 18px; }
.report-list small { color: #555; }
.report-chart { break-inside: avoid; margin: 8px 0; border: 1px solid #e4e3ea; border-radius: 6px; }
.report-chart :deep(.growth-chart-wrap) { background: #fff; padding: 8px 4px 4px; }
.report-chart :deep(.chart-footnote) { font-size: 10px; color: #555; margin: 0; }
.report-method p { margin: 2px 0; font-size: 10.5px; color: #333; }
</style>
