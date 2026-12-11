import type { EntryRow } from '@/data/types'

export const MODULE = 'summary'
export const ENTITY = '聚合分析'
export const NAME = '聚合分析'
export const OPERATION_TERM = "发布汇总"
export const FIELDS = ["页面路径", "采样次数", "中位耗时", "登记编号", "负责人", "生效版本", "来源实例", "附注"]
export const REQUIRED_FIELDS = ["页面路径", "采样次数", "中位耗时"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"发布汇总": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const path = values['页面路径']?.trim()
  if (path && !path.startsWith('/')) {
    errors.push('页面路径必须以"/"开头')
  }
  const samplesStr = values['采样次数']?.trim()
  if (samplesStr && (isNaN(Number(samplesStr)) || Number(samplesStr) < 1 || !Number.isInteger(Number(samplesStr)))) {
    errors.push('采样次数必须为正整数')
  }
  const medianStr = values['中位耗时']?.trim()
  if (medianStr && (isNaN(Number(medianStr)) || Number(medianStr) < 0)) {
    errors.push('中位耗时必须为非负整数(毫秒)')
  }
  return errors
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export interface SummaryStats {
  totalPages: number
  totalSamples: number
  avgMedianTime: number
  overallMedianTime: number
  bestPage: string
  bestPageTime: number
  worstPage: string
  worstPageTime: number
  pagesNeedingAttention: number
}

export function calculateStats(rows: EntryRow[]): SummaryStats {
  const medians = rows
    .map((row) => Number(row['中位耗时']))
    .filter((t) => !isNaN(t) && t >= 0)
    .sort((a, b) => a - b)

  const samples = rows
    .map((row) => Number(row['采样次数']))
    .filter((s) => !isNaN(s) && s > 0)

  const pageData = rows.map((row) => ({
    path: String(row['页面路径'] ?? ''),
    median: Number(row['中位耗时']) || 0,
    samples: Number(row['采样次数']) || 1,
  })).filter((p) => p.median > 0)

  const best = pageData.reduce((best, p) => p.median < best.median ? p : best, { path: '', median: Infinity, samples: 0 })
  const worst = pageData.reduce((worst, p) => p.median > worst.median ? p : worst, { path: '', median: -1, samples: 0 })

  return {
    totalPages: rows.length,
    totalSamples: samples.reduce((s, v) => s + v, 0),
    avgMedianTime: medians.length > 0 ? Math.round(medians.reduce((s, v) => s + v, 0) / medians.length) : 0,
    overallMedianTime: medians.length > 0 ? medians[Math.floor(medians.length / 2)] : 0,
    bestPage: best.path,
    bestPageTime: best.median,
    worstPage: worst.path,
    worstPageTime: worst.median,
    pagesNeedingAttention: rows.filter((row) => (Number(row['中位耗时']) || 0) > 3000).length,
  }
}

export function getPageSummary(rows: EntryRow[]): { path: string; median: number; samples: number; status: string }[] {
  return rows
    .map((row) => ({
      path: String(row['页面路径'] ?? ''),
      median: Number(row['中位耗时']) || 0,
      samples: Number(row['采样次数']) || 0,
      status: String(row.status),
    }))
    .sort((a, b) => a.median - b.median)
}

export function comparePages(a: EntryRow, b: EntryRow): number {
  const aTime = Number(a['中位耗时']) || 0
  const bTime = Number(b['中位耗时']) || 0
  const diff = aTime - bTime
  if (diff !== 0) return diff
  return (Number(a['采样次数']) || 0) - (Number(b['采样次数']) || 0)
}