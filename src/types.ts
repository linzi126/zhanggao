export type Sex = 'boy' | 'girl'
export type Metric = 'height' | 'weight' | 'bmi' | 'head'
/** home：家庭测量，连续三次取中位数；clinic：体检/医院记录，单次数值 */
export type MeasurementSource = 'home' | 'clinic'
export interface Child { id: string; name: string; sex: Sex; birthDate: string; createdAt: string; /** 128px 小图 data URL，可选 */ avatar?: string; /** 父母成年身高（cm，可选），用于遗传靶身高 */ fatherHeight?: number; motherHeight?: number; /** 最后修改时间（ISO），多设备同步时用于取较新的档案 */ updatedAt?: string }
export interface Trial { height: number; weight: number }
/** 只保存原始测量；百分位/Z按当前所选标准实时计算，切换或升级标准不需要改写记录 */
export interface Measurement { id: string; childId: string; date: string; time: string; dayKey: string; source: MeasurementSource; device: string; posture: 'length' | 'height'; trials: Trial[]; height: number; weight: number; bmi: number; /** 头围（cm，可选，单次读数） */ head?: number; notes: string; createdAt: string }
export interface BackupData { schema: 2; exportedAt: string; revision: number; children: Child[]; measurements: Measurement[] }
