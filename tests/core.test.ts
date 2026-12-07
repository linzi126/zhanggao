import { describe, expect, it } from 'vitest'
import { cnWfhRows, jpStandardWeight, wfhScore } from '../src/standards/wfh'
import { displayValue, toMetric } from '../src/domain'
import { adultHeight, targetHeight } from '../src/standards'
import { validateParentHeight } from '../src/domain'
import reference from '../src/data/wst423-2022.json'
import jp from '../src/data/jspe2000.json'
import w612 from '../src/data/wst612-2018.json'
import { jspeLms } from '../src/standards/jp-jspe2000'
import { ageMonths, ageMonthsExact, makeMeasurement, median3, parseDate, rangeStart, validateAvatar, validateChild, velocity } from '../src/domain'
import { decryptBackup, encryptBackup, sameData, validateBackup } from '../src/backup'
import { reminderICS } from '../src/reminder'
import { fitLms, normalCdf, valueFromLms, zFromLms } from '../src/standards/lms'
import { deriveRows, wst423 } from '../src/standards/cn-wst423'
import { curve, getStandard, isUsable, lmsAt, percentileZ, projection, score, segmentAt, valueAt } from '../src/standards'
import type { BackupData, Child } from '../src/types'

// 虚构测试数据；不包含任何真实家庭信息
const child: Child = { id: 'a', name: '小禾', sex: 'boy', birthDate: '2023-06-15', createdAt: '2026-12-07T00:00:00.000Z' }
const input = { date: '2026-06-15', time: '08:00', source: 'home' as const, device: 'height ruler + scale', posture: 'height' as const, trials: [{ height: 97.5, weight: 14.6 }, { height: 97.6, weight: 14.5 }, { height: 97.4, weight: 14.7 }], notes: '' }
const data = (): BackupData => ({ schema: 2, exportedAt: '2026-12-07T00:00:00.000Z', revision: 2, children: [child], measurements: [makeMeasurement(child, input)] })
type Row = { month: number; values: number[] }
const allTables = reference.tables as unknown as Record<string, Row[]>
// 年龄别表（体重、身长/身高、BMI）；身高别体重与头围另有测试
const tables = Object.fromEntries(Object.entries(allTables).filter(([k]) => ['1', '2', '3', '4', '9', '10'].includes(k.split('.')[1]))) as Record<string, Row[]>

describe('日期、中位数与记录', () => {
  it('中位数排序，不修改原输入', () => { const raw = [102, 100, 101]; expect(median3(raw)).toBe(101); expect(raw).toEqual([102, 100, 101]) })
  it.each([[[1, 2]], [[1, NaN, 2]], [[Infinity, 2, 3]], [[]]])('拒绝无效三次读数 %j', values => expect(() => median3(values)).toThrow())
  it('生日整月边界、月末与闰年', () => { expect(ageMonths('2023-06-15', '2026-06-14')).toBe(35); expect(ageMonths('2023-06-15', '2026-06-15')).toBe(36); expect(ageMonths('2024-01-31', '2024-02-29')).toBe(1); expect(ageMonths('2024-02-29', '2025-02-28')).toBe(12) })
  it('实际月龄：整数部分=已满日历月，小数=本月进度', () => { expect(ageMonthsExact('2023-01-01', '2024-01-01')).toBe(12); expect(ageMonthsExact('2020-05-20', '2024-03-04')).toBeCloseTo(45 + 13 / 29, 9); expect(Math.floor(ageMonthsExact('2023-01-31', '2023-02-27'))).toBe(ageMonths('2023-01-31', '2023-02-27')) })
  it('非法日期/反向日期拒绝', () => { expect(() => parseDate('2026-02-30')).toThrow(); expect(() => ageMonths('2026-01-02', '2026-01-01')).toThrow() })
  it('范围滤镜使用自然月', () => expect(rangeStart('2024-05-31', 3)).toBe('2024-02-29'))
  it('家庭测量：三次原始值、中位数、BMI；不保存评分快照', () => { const r = makeMeasurement(child, input); expect(r.height).toBe(97.5); expect(r.weight).toBe(14.6); expect(r.bmi).toBe(14.6 / 0.975 ** 2); expect(r.trials).toHaveLength(3); expect(r.dayKey).toBe('a:2026-06-15'); expect(r).not.toHaveProperty('scores') })
  it('体检记录：单次数值，不做三次质控', () => { const r = makeMeasurement(child, { ...input, source: 'clinic', device: '3歳児健診', trials: [{ height: 98.2, weight: 15.1 }] }); expect(r.height).toBe(98.2); expect(() => makeMeasurement(child, { ...input, source: 'clinic', trials: input.trials })).toThrow() })
  it('三次差异超过质控阈值拒绝', () => expect(() => makeMeasurement(child, { ...input, trials: [{ height: 97, weight: 14 }, { height: 98, weight: 14 }, { height: 97, weight: 14 }] })).toThrow('三次差异'))
  it('未来日期、出生前、体位不匹配拒绝', () => { expect(() => makeMeasurement(child, { ...input, date: '2099-01-01' })).toThrow(); expect(() => makeMeasurement(child, { ...input, date: '2023-01-01' })).toThrow(); expect(() => makeMeasurement(child, { ...input, posture: 'length' })).toThrow() })
  it('建档：未满18岁可建，超龄与未知性别拒绝；编辑时不受年龄限制', () => { expect(() => validateChild({ ...child, birthDate: '2015-01-01' }, '2026-12-07')).not.toThrow(); expect(() => validateChild({ ...child, birthDate: '2008-01-01' }, '2026-12-07')).toThrow(); expect(() => validateChild({ ...child, birthDate: '2008-01-01' }, '2026-12-07', false)).not.toThrow(); expect(() => validateChild({ ...child, sex: 'other' as never })).toThrow() })
  it('头像只接受小尺寸图片 data URL', () => { expect(validateAvatar('data:image/webp;base64,AAAA')).toBeTruthy(); expect(() => validateAvatar('data:text/html;base64,AAAA')).toThrow(); expect(() => validateAvatar(`data:image/png;base64,${'A'.repeat(80_000)}`)).toThrow(); expect(validateAvatar(undefined)).toBeUndefined() })
  it('生长速度取最接近12个月的记录换算为每年', () => { const rs = [makeMeasurement(child, { ...input, date: '2025-06-15', trials: input.trials.map(t => ({ ...t, height: t.height - 7 })) }), makeMeasurement(child, input)]; expect(velocity(rs, 'height')!.perYear).toBeCloseTo(7 * 12 / ((parseDate('2026-06-15').getTime() - parseDate('2025-06-15').getTime()) / 86_400_000 / 30.4375), 6) })
})

describe('LMS 数学', () => {
  it('Z ↔ 数值往返，L=0 时使用对数形式', () => { for (const lms of [{ L: 1, M: 100, S: 0.04 }, { L: -1.2, M: 15.5, S: 0.08 }, { L: 0, M: 15, S: 0.1 }]) for (const z of [-2.5, -1, 0, 1.3, 3]) expect(zFromLms(valueFromLms(z, lms)!, lms)).toBeCloseTo(z, 9) })
  it('Φ(z) 精度足够换算百分位', () => { expect(normalCdf(0)).toBeCloseTo(0.5, 7); expect(normalCdf(percentileZ[97])).toBeCloseTo(0.97, 5); expect(normalCdf(percentileZ[3])).toBeCloseTo(0.03, 5); expect(normalCdf(-2)).toBeCloseTo(0.0227501, 6) })
  it('拟合能还原已知 LMS 生成的节点', () => { const truth = { L: -0.7, M: 16.2, S: 0.085 }; const fit = fitLms([-3, -2, -1, 0, 1, 2, 3].map(z => ({ z, value: valueFromLms(z, truth)! }))); expect(fit.L).toBeCloseTo(truth.L, 3); expect(fit.M).toBeCloseTo(truth.M, 6); expect(fit.S).toBeCloseTo(truth.S, 5) })
})

describe('WS/T 423-2022 数据与反推 LMS', () => {
  it('12张表每表44行、升序、0–81月、A/B 中位数一致', () => {
    expect(Object.keys(tables)).toHaveLength(12)
    for (const [k, rows] of Object.entries(tables)) {
      expect(rows).toHaveLength(44); expect(rows[0].month).toBe(0); expect(rows.at(-1)!.month).toBe(81)
      rows.forEach((r, i) => { expect(r.values).toHaveLength(7); expect(r.values.every((v, j) => j === 0 || v > r.values[j - 1])).toBe(true); if (i) expect(r.month).toBeGreaterThan(rows[i - 1].month) })
      if (k.startsWith('A')) rows.forEach((r, i) => expect(r.values[3]).toBe(tables[k.replace('A', 'B')][i].values[3]))
    }
  })
  it('每个年龄行的 LMS 还原原表14个节点，最大偏差 < 0.08（原表精度0.1）', () => {
    for (const sex of ['boy', 'girl'] as const) for (const metric of ['height', 'weight', 'bmi'] as const) for (const row of deriveRows(sex, metric)) expect(row.maxResidual!).toBeLessThan(0.08)
  })
  it('官方锚点：36月男童身高 P50=97.5、女童 P50=96.2', () => { expect(score('cn', 'boy', 'height', 36, 97.5).z!).toBeCloseTo(0, 1); expect(Math.abs(score('cn', 'boy', 'height', 36, 97.5).percentile! - 50)).toBeLessThan(2); expect(Math.abs(score('cn', 'girl', 'height', 36, 96.2).z!)).toBeLessThan(0.05) })
  it('官方锚点：出生男童体重 −2SD=2.7kg；36月女童身高 −2SD=89.3cm（按数值比较，偏差 < 0.08）', () => { expect(Math.abs(valueAt('cn', 'boy', 'weight', 0, -2)! - 2.7)).toBeLessThan(0.08); expect(Math.abs(valueAt('cn', 'girl', 'height', 36, -2)! - 89.3)).toBeLessThan(0.08) })
  it('每张表每行：曲线在 ±2SD、P3、P97 处的数值与原表偏差 < 0.08（原表精度0.1）', () => {
    for (const sex of ['boy', 'girl'] as const) for (const metric of ['height', 'weight', 'bmi'] as const) {
      const i = (metric === 'weight' ? 1 : metric === 'height' ? 3 : 9) + (sex === 'girl' ? 1 : 0)
      tables[`B.${i}`].forEach((row, k) => {
        expect(Math.abs(valueAt('cn', sex, metric, row.month, -2)! - row.values[1])).toBeLessThan(0.08)
        expect(Math.abs(valueAt('cn', sex, metric, row.month, 2)! - row.values[5])).toBeLessThan(0.08)
        const a = tables[`A.${i}`][k]
        expect(Math.abs(valueAt('cn', sex, metric, a.month, percentileZ[3])! - a.values[0])).toBeLessThan(0.08)
        expect(Math.abs(valueAt('cn', sex, metric, a.month, percentileZ[97])! - a.values[6])).toBeLessThan(0.08)
      })
    }
  })
  it('2岁后每3个月一行：中间月龄线性插值，而不是取下一行', () => {
    const lo = lmsAt(wst423, 'boy', 'height', 45)!, hi = lmsAt(wst423, 'boy', 'height', 48)!, mid = lmsAt(wst423, 'boy', 'height', 46.5)!
    expect(mid.M).toBeCloseTo((lo.M + hi.M) / 2, 9); expect(mid.M).toBeGreaterThan(lo.M)
  })
  it('24月体位切换处不跨越插值；81–84月沿用81月行', () => { expect(lmsAt(wst423, 'boy', 'height', 23.9)!.M).toBe(lmsAt(wst423, 'boy', 'height', 23)!.M); expect(lmsAt(wst423, 'boy', 'height', 83.5)!.M).toBe(lmsAt(wst423, 'boy', 'height', 81)!.M) })
  it('预警：身高 Z<−2 或 ≥+2；BMI ≥+1', () => { expect(score('cn', 'boy', 'height', 36, 87).warning).toBe(true); expect(score('cn', 'boy', 'height', 36, 97.5).warning).toBe(false); expect(score('cn', 'boy', 'bmi', 36, tables['B.9'].find(r => r.month === 36)!.values[4] + 0.05).warning).toBe(true) })
})

describe('标准包与分段', () => {
  it('中国：0–7岁 WS/T 423；7–18岁 WS/T 612-2018 只评身高，体重/BMI 不评分', () => {
    expect(segmentAt('cn', 46)!.id).toBe('cn-wst423-2022'); expect(segmentAt('cn', 100)!.id).toBe('cn-wst612-2018')
    expect(score('cn', 'boy', 'weight', 100, 25).z).toBeNull(); expect(score('cn', 'boy', 'weight', 100, 25).reason).toContain('不含体重')
    expect(score('cn', 'boy', 'height', 228, 170).z).toBeNull()
  })
  it('WS/T 612 原文附录A：按周岁查表，中位数 Z=0，界值 Z=±1/±2', () => {
    for (const sex of ['boy', 'girl'] as const) for (const row of w612.tables[sex]) {
      const age = row.age * 12 + 11.9
      row.values.forEach((v, j) => expect(score('cn', sex, 'height', age, v).z!).toBeCloseTo(j - 2, 2))
    }
    expect(score('cn', 'boy', 'height', 7 * 12, 125.48).z).toBeCloseTo(0, 9); expect(score('cn', 'boy', 'height', 7 * 12 + 11.9, 125.48).z).toBeCloseTo(0, 9)
    expect(w612.tables.boy.find(r => r.age === 18)!.values).toEqual([158.81, 165.12, 171.42, 177.73, 184.03])
  })
  it('日本：JSPE 2000 一段式已启用，适用至17岁6个月', () => {
    expect(getStandard('jp').segments).toHaveLength(1); expect(isUsable('jp')).toBe(true)
    expect(score('jp', 'boy', 'height', 210.9, 170).z).not.toBeNull(); expect(score('jp', 'boy', 'height', 211, 170).z).toBeNull()
  })
  it('日本身高：按已满月龄查学会“平均值±SD”表（3岁10个月男 99.15±3.82）', () => {
    const h = jp.height.boy, mean = h.mean[46], sd = h.sd[46]
    expect(mean).toBeCloseTo(99.1499, 3); expect(sd).toBeCloseTo(3.8165, 3)
    expect(score('jp', 'boy', 'height', 46, mean).z).toBeCloseTo(0, 9)
    expect(score('jp', 'boy', 'height', 46.95, mean + 2 * sd).z).toBeCloseTo(2, 9)
    expect(jp.height.boy.mean[17 * 12]).toBeCloseTo(170.45, 2); expect(jp.height.girl.mean[17 * 12]).toBeCloseTo(157.9, 2)
  })
  it('日本体重 LMS 与学会计算文件缓存值逐项一致', () => {
    for (const sex of ['boy', 'girl'] as const) for (const [month, L, M, S] of jp.checks.weight[sex]) {
      if (sex === 'girl' && month === 123 && M > 32.3) continue // 该行为文件内演示分段的边界值，正式公式在123月用 logistic 段
      const lms = jspeLms(sex, 'weight', month)!
      expect(lms.L).toBeCloseTo(L, 9); expect(lms.M).toBeCloseTo(M, 9); expect(lms.S).toBeCloseTo(S, 9)
    }
  })
  it('日本 BMI LMS：女0月 L=0.7958 M=12.569 S=0.08897（学会文件缓存值）', () => {
    const lms = jspeLms('girl', 'bmi', 0)!; expect(lms.L).toBeCloseTo(0.795846301, 9); expect(lms.M).toBeCloseTo(12.56896799, 8); expect(lms.S).toBeCloseTo(0.08896935, 9)
  })
  it('参考曲线在标准不覆盖处为 null（中国体重7岁后、身高19岁后）', () => { const w = curve('cn', 'boy', 'weight', 0, 80, 90); expect(w.find(p => p[0] === 82)![1]).not.toBeNull(); expect(w.find(p => p[0] === 86)![1]).toBeNull(); expect(curve('cn', 'boy', 'height', 0, 226, 230).find(p => p[0] === 229)![1]).toBeNull() })
  it('延续参考：沿近12个月平均Z延伸，不跨入核实中的年龄段', () => {
    const z = 0.5, pts = [40, 43, 46].map(age => ({ age, value: valueFromLms(z, lmsAt(wst423, 'boy', 'height', age)!)! }))
    const p = projection('cn', 'boy', 'height', pts)!; expect(p.z).toBeCloseTo(0.5, 6); expect(p.points.at(-1)!.age).toBeCloseTo(58, 6)
    expect(projection('cn', 'boy', 'weight', [{ age: 80, value: 22 }])!.points.at(-1)!.age).toBeLessThan(84)
  })
})

describe('加密备份', () => {
  it('加密往返，文件无明文姓名/生日', async () => { const original = data(); const file = await encryptBackup(original, 'passphrase12345'); expect(file.includes(child.name)).toBe(false); expect(file.includes(child.birthDate)).toBe(false); expect(sameData(original, await decryptBackup(file, 'passphrase12345'))).toBe(true) })
  it('每次加密使用新的盐与IV；错误口令、篡改、弱口令、超大迭代拒绝', async () => {
    expect(await encryptBackup(data(), 'passphrase12345')).not.toBe(await encryptBackup(data(), 'passphrase12345'))
    const file = await encryptBackup(data(), 'passphrase12345')
    await expect(decryptBackup(file, 'wrongpass123456')).rejects.toThrow()
    const tampered = JSON.parse(file); tampered.data = (tampered.data[0] === 'A' ? 'B' : 'A') + tampered.data.slice(1); await expect(decryptBackup(JSON.stringify(tampered), 'passphrase12345')).rejects.toThrow()
    await expect(encryptBackup(data(), 'short')).rejects.toThrow()
    const slow = JSON.parse(file); slow.iterations = 999999999; await expect(decryptBackup(JSON.stringify(slow), 'passphrase12345')).rejects.toThrow()
  })
  it('结构校验：孤儿记录、同日重复、篡改中位数拒绝', () => {
    const orphan = data(); orphan.measurements[0].childId = 'missing'; expect(() => validateBackup(orphan)).toThrow()
    const repeated = data(); repeated.measurements.push({ ...repeated.measurements[0], id: 'b' }); expect(() => validateBackup(repeated)).toThrow()
    const changed = data(); changed.measurements[0].height = 99; expect(() => validateBackup(changed)).toThrow()
  })
  it('多孩与头像：超过12个档案或非法头像拒绝；合法头像保留', () => {
    expect(() => validateBackup({ ...data(), children: Array.from({ length: 13 }, (_, i) => ({ ...child, id: `c${i}` })), measurements: [] })).toThrow()
    expect(() => validateBackup({ ...data(), children: [{ ...child, avatar: 'javascript:alert(1)' }] })).toThrow()
    expect(validateBackup({ ...data(), children: [{ ...child, avatar: 'data:image/webp;base64,AAAA' }] }).children[0].avatar).toBe('data:image/webp;base64,AAAA')
  })
  it('可导入 v0.1（schema 1）备份：丢弃旧评分快照，转为原始记录', () => {
    const r = makeMeasurement(child, input)
    const { dayKey: _dayKey, source: _source, ...rest } = r
    const legacy = { schema: 1, exportedAt: '2026-12-07T00:00:00.000Z', revision: 3, children: [child], measurements: [{ ...rest, monthKey: 'a:2026-06', standardId: 'WS/T 423-2022', algorithm: 'cn-table-bands-v1', scores: { height: { z: 0 } } }] }
    const out = validateBackup(legacy)
    expect(out.schema).toBe(2); expect(out.measurements[0].source).toBe('home'); expect(out.measurements[0].dayKey).toBe('a:2026-06-15'); expect(out.measurements[0]).not.toHaveProperty('scores')
  })
  it('备份内容比较不依赖字段顺序，revision 不同则不同', () => { const a = data(), b = structuredClone(a); b.exportedAt = new Date().toISOString(); b.measurements = b.measurements.map(m => Object.fromEntries(Object.entries(m).reverse()) as never); expect(sameData(a, b)).toBe(true); b.revision++; expect(sameData(a, b)).toBe(false) })
})

describe('ICS 提醒', () => {
  it('不含孩子个人资料、本地时间、12次月提醒', () => { const file = reminderICS('2026-12-15', '08:00'); expect(file).toContain('DTSTART:20261215T080000\r\n'); expect(file).toContain('RRULE:FREQ=MONTHLY;COUNT=12'); expect(file.includes(child.name)).toBe(false) })
})

describe('成年身高与遗传靶身高', () => {
  it('遗传靶身高：日本 Ogata 2007 男±9 女±8；父170 母160 → 男171.5 女158.5', () => {
    const b = targetHeight('jp', 'boy', 170, 160), g = targetHeight('jp', 'girl', 170, 160)
    expect(b.mid).toBe(171.5); expect(b.high - b.mid).toBe(9); expect(g.mid).toBe(158.5); expect(g.mid - g.low).toBe(8)
    expect(targetHeight('cn', 'boy', 170, 160).high).toBe(180)
  })
  it('父母身高可空；填写须在120–220cm', () => { expect(validateParentHeight(undefined)).toBeUndefined(); expect(validateParentHeight(172.34)).toBe(172.3); expect(() => validateParentHeight(90)).toThrow() })
  it('成年身高：日本延伸到17岁6个月；中国经 WS/T 612 延伸到18岁', () => {
    const z = 0.5, pts = [40, 43, 46].map(age => ({ age, value: valueAt('jp', 'boy', 'height', age, z)! }))
    const est = adultHeight('jp', 'boy', pts)
    expect(est.ok).toBe(true); if (est.ok) { expect(est.z).toBeCloseTo(0.5, 2); expect(est.atMonths).toBe(210) }
    const cn = adultHeight('cn', 'boy', pts); expect(cn.ok).toBe(true); if (cn.ok) { expect(cn.atMonths).toBe(227); expect(cn.value).toBeCloseTo(171.42 + cn.z * (184.03 - 158.81) / 4, 1) }
  })
})

describe('显示单位', () => {
  it('英制显示与录入换算；BMI 不变', () => {
    const imp = { height: 'in', weight: 'lb' } as const
    expect(displayValue('height', 100, imp)).toBe('39.4 in'); expect(displayValue('weight', 15, imp)).toBe('33.1 lb'); expect(displayValue('bmi', 15.4321, imp)).toBe('15.43')
    expect(toMetric('height', 39.37, imp)).toBe(100); expect(toMetric('weight', 33.07, imp)).toBe(15)
    expect(displayValue('height', 100, { height: 'cm', weight: 'lb' })).toBe('100.0 cm')
  })
})

describe('身高别体重', () => {
  it('WS/T 423 A.5–A.8/B.5–B.8：每个整厘米行拟合残差 < 0.08', () => {
    for (const sex of ['boy', 'girl'] as const) for (const posture of ['length', 'height'] as const) {
      const rows = cnWfhRows(sex, posture); expect(rows).toHaveLength(56)
      const n = (posture === 'length' ? 5 : 7) + (sex === 'girl' ? 1 : 0)
      for (const [k, row] of (allTables[`A.${n}`] as unknown as { x: number; values: number[] }[]).entries()) {
        const lms = rows[k].lms
        for (const [j, p] of [3, 10, 25, 50, 75, 90, 97].entries()) expect(Math.abs(valueFromLms(percentileZ[p], lms)! - row.values[j])).toBeLessThan(0.08)
      }
    }
  })
  it('中国：2岁起用身高别体重；P50 时百分位≈50', () => {
    const row = (allTables['A.7'] as unknown as { x: number; values: number[] }[]).find(r => r.x === 100)!
    const s = wfhScore('cn', 'boy', 46, 100, row.values[3]); expect(s.kind).toBe('lms'); if (s.kind === 'lms') expect(Math.abs(s.z)).toBeLessThan(0.05)
    expect(wfhScore('cn', 'boy', 90, 120, 22).kind).toBe('none')
  })
  it('日本肥満度：幼児二次式与村田式（学会计算文件系数）', () => {
    expect(jpStandardWeight('boy', 46, 100)!.weight).toBeCloseTo(0.00206 * 10000 - 11.66 + 6.5273, 9)
    expect(jpStandardWeight('boy', 84, 120)!.weight).toBeCloseTo(0.513 * 120 - 38.878, 9)
    const s = wfhScore('jp', 'boy', 46, 100, jpStandardWeight('boy', 46, 100)!.weight * 1.2); expect(s.kind).toBe('obesity'); if (s.kind === 'obesity') { expect(s.percent).toBeCloseTo(20, 9); expect(s.label).toContain('やや太りすぎ') }
    expect(wfhScore('jp', 'boy', 6, 65, 7).kind).toBe('none')
  })
})

describe('头围（WS/T 423-2022 附录A.11/A.12、B.11/B.12，0–3岁）', () => {
  const tbl = reference.tables as unknown as Record<string, { month: number; values: number[] }[]>
  it('各年龄行：P50 处 Z≈0，与 SD 表中位数一致；36月仍评分，37月起不评分', () => {
    for (const [sex, a] of [['boy', 'A.11'], ['girl', 'A.12']] as const) for (const row of tbl[a]) expect(Math.abs(score('cn', sex, 'head', row.month, row.values[3]).z!)).toBeLessThan(0.08)
    expect(score('cn', 'boy', 'head', 36.9, 49.9).z).not.toBeNull()
    const late = score('cn', 'boy', 'head', 37, 50); expect(late.z).toBeNull(); expect(late.reason).toContain('头围')
    expect(curve('cn', 'boy', 'head', 0, 30, 40).find(p => p[0] === 38)![1]).toBeNull()
    expect(score('cn', 'boy', 'head', 12, 46.4).tableRef).toBe('附录A.11 / B.11')
  })
  it('日本2000年数据不含头围；身高/体重不受影响', () => {
    const s = score('jp', 'boy', 'head', 12, 46); expect(s.z).toBeNull(); expect(s.reason).toContain('不含头围')
    expect(score('jp', 'boy', 'height', 12, 75).z).not.toBeNull()
    expect(score('cn', 'boy', 'head', 100, 50).reason).toContain('不含头围')
  })
  it('头围可选：留空不保存，超范围被拒绝，英寸换算', () => {
    expect(makeMeasurement(child, input).head).toBeUndefined()
    expect(makeMeasurement(child, { ...input, head: 49.35 }).head).toBe(49.35)
    expect(() => makeMeasurement(child, { ...input, head: 80 })).toThrow('头围')
    expect(toMetric('head', 19.5, { height: 'in', weight: 'kg' })).toBeCloseTo(49.53, 2)
    expect(displayValue('head', 49.53, { height: 'in', weight: 'kg' })).toBe('19.5 in')
    expect(displayValue('head', undefined, { height: 'cm', weight: 'kg' })).toBe('—')
  })
  it('备份携带头围', () => {
    const m = { ...makeMeasurement(child, { ...input, head: 49 }), createdAt: '2026-06-15T00:00:00.000Z' }
    const data: BackupData = { schema: 2, exportedAt: '2026-12-07T00:00:00.000Z', revision: 1, children: [child], measurements: [m] }
    expect(validateBackup(data).measurements[0].head).toBe(49)
    expect(() => validateBackup({ ...data, measurements: [{ ...m, head: 99 }] })).toThrow()
  })
})
