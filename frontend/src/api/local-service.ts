import { MODULE_BY_KEY } from '@/data/modules'
import {
  allRows,
  listRows,
  listReceipts,
  mintRowUid,
  resetRows,
  saveReceipt,
  saveRows,
} from '@/data/local-store'
import type {
  ActionResult,
  BatchReceipt,
  EntryRow,
  ModuleMeta,
  OverviewResult,
  PageResult,
} from '@/data/types'
import { domainFor } from '@/domain'

// 会写进数据的「往回走」动作：命中就把这条记录标成异常态，看板上能一眼看出来。
const NEGATIVE_ACTIONS = ['撤回', '撤销', '作废', '拒绝', '驳回', '停用', '忽略', '下线', '回滚']

// 各模块用来做跨模块核对的业务编号字段。
const REF_FIELD = '登记编号'

export function moduleMeta(key: string): ModuleMeta {
  const meta = MODULE_BY_KEY.get(key)
  if (!meta) {
    throw new Error(`没有登记名为 ${key} 的业务模块`)
  }
  return meta
}

export function filterRows(rows: EntryRow[], filters: Record<string, string>): EntryRow[] {
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  if (pairs.length === 0) {
    return rows
  }
  return rows.filter((row) =>
    pairs.every(([field, value]) => String(row[field] ?? '').includes(value.trim())),
  )
}

export function listEntries(key: string, filters: Record<string, string> = {}): PageResult {
  const matched = filterRows(listRows(key), filters)
  return { items: matched, total: matched.length, page: 1, size: matched.length }
}

export function createEntry(key: string, values: Record<string, string>): ActionResult {
  const meta = moduleMeta(key)
  const missing = domainFor(key).validate(values)
  if (missing.length) {
    return { ok: false, message: `校验未通过：${missing.join('、')}` }
  }
  const rows = listRows(key)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const entry: EntryRow = {
    id,
    rowUid: mintRowUid(key, id),
    ...Object.fromEntries(meta.fields.map((field) => [field, values[field]?.trim() ?? ''])),
    status: meta.statuses[0],
    pending: true,
    abnormal: false,
  }
  saveRows(key, [...rows, entry])
  return { ok: true, message: `${meta.entity}已登记` }
}

export function runAction(key: string, id: number, action: string): ActionResult {
  const meta = moduleMeta(key)
  const target = domainFor(key).actionTarget(action)
  if (!target) {
    return { ok: false, message: `${meta.entity}没有登记「${action}」这个动作` }
  }
  const rows = listRows(key)
  const index = rows.findIndex((row) => Number(row.id) === id)
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${id} 的${meta.entity}` }
  }
  const hold = meta.hold
  if (hold && action === hold.action) {
    const link = rows[index][hold.match_field]
    const wantedUid = hold.source_uid_field ? rows[index][hold.source_uid_field] : undefined
    // 挂起规则：源模块里必须存在同编号且达到源状态的观测；配置了实例字段时还要身份一致。
    // 旧提交被撤回、或重置后只剩同编号的新观测，都视为未受理，动作挂起。
    const qualified = listRows(hold.source).some(
      (row) =>
        row[hold.match_field] === link &&
        row.status === hold.source_status &&
        (!hold.source_uid_field || !wantedUid || row.rowUid === wantedUid),
    )
    if (!link || !qualified) {
      return { ok: false, message: hold.message }
    }
  }
  const lastStatus = meta.statuses[meta.statuses.length - 1]
  const updated: EntryRow = {
    ...rows[index],
    status: target,
    pending: target !== lastStatus && target !== '已确认',
    abnormal: NEGATIVE_ACTIONS.some((verb) => action.startsWith(verb)),
  }
  const next = [...rows]
  next[index] = updated
  saveRows(key, next)
  return { ok: true, message: `${meta.entity}已${action}，当前状态「${target}」` }
}

export function resetModule(key: string): PageResult {
  resetRows(key)
  return listEntries(key)
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

export function exportEntries(
  key: string,
  filters: Record<string, string> = {},
): { filename: string; content: string } {
  const meta = moduleMeta(key)
  // rowUid 作为实例身份列写进 CSV：同编号的跨版本观测可凭它区分，回执核对的也是这一列。
  const header = ['id', 'rowUid', ...meta.fields, 'status']
  const lines = [header.map(csvCell).join(',')]
  for (const row of filterRows(listRows(key), filters)) {
    lines.push(
      [row.id, row.rowUid, ...meta.fields.map((field) => row[field] ?? ''), row.status]
        .map(csvCell)
        .join(','),
    )
  }
  return { filename: `${meta.key}.csv`, content: `\uFEFF${lines.join('\n')}` }
}

export function downloadEntries(key: string, filters: Record<string, string> = {}): void {
  const { filename, content } = exportEntries(key, filters)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 跨模块操作 ==========

export interface CrossModuleReport {
  generatedAt: string
  totalModules: number
  totalEntries: number
  moduleSummaries: {
    key: string
    name: string
    total: number
    pending: number
    confirmed: number
    abnormal: number
  }[]
}

export function generateCrossModuleReport(): CrossModuleReport {
  const data = allRows()
  const summaries = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = data[meta.key] ?? []
    return {
      key: meta.key,
      name: meta.name,
      total: entries.length,
      pending: entries.filter((r) => r.pending).length,
      confirmed: entries.filter((r) => r.status === '已确认').length,
      abnormal: entries.filter((r) => r.abnormal).length,
    }
  })
  return {
    generatedAt: new Date().toISOString(),
    totalModules: summaries.length,
    totalEntries: summaries.reduce((s, m) => s + m.total, 0),
    moduleSummaries: summaries,
  }
}

export function downloadCrossModuleReport(): void {
  const report = generateCrossModuleReport()
  const json = JSON.stringify(report, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `cross-module-report-${Date.now()}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== JSON 批量导出 ==========

export interface FullExportData {
  exportVersion: number
  exportedAt: string
  repo: string
  modules: Record<string, EntryRow[]>
  meta: { key: string; name: string; entity: string }[]
}

export function exportAllJson(): FullExportData {
  const data = allRows()
  return {
    exportVersion: 1,
    exportedAt: new Date().toISOString(),
    repo: 'load-timeline',
    modules: data,
    meta: [...MODULE_BY_KEY.values()].map((m) => ({ key: m.key, name: m.name, entity: m.entity })),
  }
}

export function downloadAllJson(): void {
  const exportData = exportAllJson()
  const json = JSON.stringify(exportData, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `full-export-load-timeline-${Date.now()}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 数据导入与校验 ==========

export interface ImportResult {
  ok: boolean
  importedModules: number
  importedEntries: number
  skippedEntries: number
  errors: string[]
}

function validateImportModule(key: string, rows: unknown[]): string[] {
  const errors: string[] = []
  if (!MODULE_BY_KEY.has(key)) {
    errors.push(`模块 ${key} 未在系统中登记`)
    return errors
  }
  if (!Array.isArray(rows)) {
    errors.push(`模块 ${key} 的数据格式无效，需要数组`)
    return errors
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as Record<string, unknown>
    if (!row || typeof row !== 'object') {
      errors.push(`模块 ${key} 第${i + 1}条数据格式无效`)
      continue
    }
    if (typeof row.id !== 'number') {
      errors.push(`模块 ${key} 第${i + 1}条缺少有效id`)
    }
  }
  return errors
}

function sanitizeRow(moduleKey: string, row: Record<string, unknown>): EntryRow {
  const id = typeof row.id === 'number' ? row.id : 0
  const rowUid =
    typeof row.rowUid === 'string' && row.rowUid ? row.rowUid : mintRowUid(moduleKey, id)
  return {
    ...(row as EntryRow),
    id,
    rowUid,
    status: typeof row.status === 'string' ? row.status : '草稿',
    pending: typeof row.pending === 'boolean' ? row.pending : true,
    abnormal: typeof row.abnormal === 'boolean' ? row.abnormal : false,
  }
}

export function importFromJson(jsonStr: string): ImportResult {
  const result: ImportResult = {
    ok: false,
    importedModules: 0,
    importedEntries: 0,
    skippedEntries: 0,
    errors: [],
  }
  try {
    const parsed = JSON.parse(jsonStr)
    if (!parsed || typeof parsed !== 'object') {
      result.errors.push('JSON数据格式无效')
      return result
    }
    const modules = (parsed.modules ?? parsed) as Record<string, unknown>
    const existingData = allRows()

    for (const [key, rows] of Object.entries(modules)) {
      const validationErrors = validateImportModule(key, rows as unknown[])
      if (validationErrors.length > 0) {
        result.errors.push(...validationErrors)
        result.skippedEntries += Array.isArray(rows) ? (rows as unknown[]).length : 0
        continue
      }
      const existing = existingData[key] ?? []
      // 以实例身份去重：同 id 但 rowUid 不同的是不同版本的观测，不能互相覆盖。
      const existingUids = new Set(existing.map((r) => r.rowUid))
      const sanitizedRows = (rows as Record<string, unknown>[]).map((row) => sanitizeRow(key, row))
      const newRows = sanitizedRows.filter((r) => !existingUids.has(r.rowUid))
      saveRows(key, [...existing, ...newRows])
      result.importedModules++
      result.importedEntries += newRows.length
    }
    result.ok = result.errors.length === 0
  } catch (err) {
    result.errors.push(`JSON解析异常: ${err instanceof Error ? err.message : String(err)}`)
  }
  return result
}

// ========== 批量操作 ==========

export interface BatchActionResult {
  success: number
  failed: number
  message: string
  receipt: BatchReceipt
}

function refNoOf(row: EntryRow): string {
  return String(row[REF_FIELD] ?? '')
}

/**
 * 批量动作严格限定在「当前筛选范围」内执行，不再扫全模块。
 * 回执固化当次筛选条件、范围内全部记录的实例身份，以及实际受理成功/未受理的明细：
 * 列表只剩一条时，批量提交确认与下载都只作用于这一条，其余 59 条维持原状态。
 */
export function batchRunAction(
  key: string,
  action: string,
  filters: Record<string, string> = {},
): BatchActionResult {
  const meta = moduleMeta(key)
  // 先按筛选快照圈定范围，逐条执行时重新从存储定位，避免动作间相互影响范围本身。
  const scopeRows = filterRows(listRows(key), filters)
  const accepted: BatchReceipt['accepted'] = []
  const rejected: BatchReceipt['rejected'] = []

  for (const row of scopeRows) {
    const result = runAction(key, Number(row.id), action)
    if (result.ok) {
      const latest = listRows(key).find((candidate) => candidate.rowUid === row.rowUid)
      accepted.push({
        rowUid: row.rowUid,
        id: Number(row.id),
        refNo: refNoOf(row),
        targetStatus: latest ? String(latest.status) : action,
      })
    } else {
      rejected.push({
        rowUid: row.rowUid,
        id: Number(row.id),
        refNo: refNoOf(row),
        reason: result.message,
      })
    }
  }

  const receipt: BatchReceipt = {
    receiptId: `RCPT-${key}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    moduleKey: key,
    moduleName: meta.name,
    action,
    filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v.trim() !== '')),
    scope: scopeRows.map((row) => ({
      rowUid: row.rowUid,
      id: Number(row.id),
      refNo: refNoOf(row),
    })),
    accepted,
    rejected,
    success: accepted.length,
    failed: rejected.length,
    createdAt: new Date().toISOString(),
  }
  saveReceipt(receipt)

  return {
    success: accepted.length,
    failed: rejected.length,
    message:
      rejected.length > 0
        ? `批量${action}: 受理${accepted.length}条, 挂起/失败${rejected.length}条（详见回执）`
        : `批量${action}: 成功${accepted.length}条, 失败0条`,
    receipt,
  }
}

export function batchConfirmAll(): { results: { key: string; name: string; confirmed: number; failed: number }[] } {
  const results: { key: string; name: string; confirmed: number; failed: number }[] = []
  for (const meta of MODULE_BY_KEY.values()) {
    const batch = batchRunAction(meta.key, '提交确认')
    results.push({
      key: meta.key,
      name: meta.name,
      confirmed: batch.success,
      failed: batch.failed,
    })
  }
  return { results }
}

export function batchResetAll(): void {
  for (const meta of MODULE_BY_KEY.values()) {
    resetRows(meta.key)
  }
}

// ========== 回执查询与核对 ==========

/** 取本模块（或全部）历史批量动作回执，按时间倒序。切到别的筛选后仍可回看。 */
export function listBatchReceipts(moduleKey?: string): BatchReceipt[] {
  return listReceipts(moduleKey)
}

export type ReceiptReconcile = {
  receiptId: string
  /** 回执登记的受理身份，在当前存储里仍能按 rowUid 找到且状态对得上的记录。 */
  matched: { rowUid: string; id: number; refNo: string; status: string; inCurrentFilter: boolean }[]
  /** 回执里有、当前存储已找不到的身份（典型：模块被重置，旧观测消失）。 */
  missing: { rowUid: string; id: number; refNo: string }[]
  /** 同编号但 rowUid 已变的新观测：不能承接旧次提交，单独标出。 */
  replaced: { receiptRowUid: string; id: number; refNo: string; currentRowUid: string; status: string }[]
  consistent: boolean
}

/**
 * 回执范围与当前实际 CSV/存储对不上时的核对：
 * 以 rowUid 为实际身份比对，区分「仍存在」「已缺失（旧观测被重置覆盖）」「同编号换了新实例」。
 */
export function reconcileReceipt(
  receiptId: string,
  filters: Record<string, string> = {},
): ReceiptReconcile {
  const receipt = listReceipts().find((item) => item.receiptId === receiptId)
  if (!receipt) {
    throw new Error(`没有找到回执 ${receiptId}`)
  }
  const currentRows = listRows(receipt.moduleKey)
  const byUid = new Map(currentRows.map((row) => [row.rowUid, row]))
  const currentFilterUids = new Set(filterRows(currentRows, filters).map((row) => row.rowUid))

  const matched: ReceiptReconcile['matched'] = []
  const missing: ReceiptReconcile['missing'] = []
  const replaced: ReceiptReconcile['replaced'] = []

  for (const item of receipt.accepted) {
    const live = byUid.get(item.rowUid)
    if (live) {
      matched.push({
        rowUid: item.rowUid,
        id: item.id,
        refNo: item.refNo,
        status: String(live.status),
        inCurrentFilter: currentFilterUids.has(item.rowUid),
      })
      continue
    }
    // 身份没了：看看是不是同编号被新版本观测顶替。
    const successor = currentRows.find((row) => refNoOf(row) === item.refNo && row.rowUid !== item.rowUid)
    if (successor) {
      replaced.push({
        receiptRowUid: item.rowUid,
        id: item.id,
        refNo: item.refNo,
        currentRowUid: successor.rowUid,
        status: String(successor.status),
      })
    } else {
      missing.push({ rowUid: item.rowUid, id: item.id, refNo: item.refNo })
    }
  }

  return {
    receiptId,
    matched,
    missing,
    replaced,
    consistent: missing.length === 0 && replaced.length === 0,
  }
}

/** 回执 CSV：只导出当次范围内「实际受理」的记录身份，与列表可见范围保持一致。 */
export function exportReceiptCsv(receiptId: string): { filename: string; content: string } {
  const receipt = listReceipts().find((item) => item.receiptId === receiptId)
  if (!receipt) {
    throw new Error(`没有找到回执 ${receiptId}`)
  }
  const header = ['receiptId', 'rowUid', 'id', '登记编号', '动作', '受理后状态', '受理时刻']
  const lines = [header.map(csvCell).join(',')]
  for (const item of receipt.accepted) {
    lines.push(
      [receipt.receiptId, item.rowUid, item.id, item.refNo, receipt.action, item.targetStatus, receipt.createdAt]
        .map(csvCell)
        .join(','),
    )
  }
  return {
    filename: `${receipt.moduleKey}-receipt-${receipt.receiptId}.csv`,
    content: `\uFEFF${lines.join('\n')}`,
  }
}

export function downloadReceiptCsv(receiptId: string): void {
  const { filename, content } = exportReceiptCsv(receiptId)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

/** 供试跑/发布前查询：原选择（按业务编号，必要时按实例身份）当前是否已实际受理。 */
export function checkAcceptance(
  key: string,
  refNo: string,
  rowUid?: string,
): { accepted: boolean; current: EntryRow | undefined; sameRefOthers: EntryRow[]; message: string } {
  const rows = listRows(key)
  const sameRef = rows.filter((row) => refNoOf(row) === refNo)
  const current = rowUid ? rows.find((row) => row.rowUid === rowUid) : sameRef[0]
  const accepted = Boolean(current && current.status === '已确认')
  const sameRefOthers = sameRef.filter((row) => row.rowUid !== (rowUid ?? current?.rowUid))
  const message = accepted
    ? `原选择「${refNo}」已实际受理（已确认），可凭回执供试跑核查`
    : current
      ? `原选择「${refNo}」当前状态为「${current.status}」，尚未受理，试跑保持未获样本`
      : `原选择「${refNo}」的实例已不存在（可能已重置），同编号的新观测不能承接旧次提交`
  return { accepted, current, sameRefOthers, message }
}

// ========== 增强导出 ==========

export function downloadCrossModuleCsv(): void {
  const data = allRows()
  const header = ['模块', 'ID', '实例身份', '状态', '待处理', '异常']
  const lines = [header.map(csvCell).join(',')]
  for (const [key, rows] of Object.entries(data)) {
    const meta = MODULE_BY_KEY.get(key)
    const name = meta?.name ?? key
    for (const row of rows) {
      lines.push([
        name,
        row.id,
        row.rowUid,
        String(row.status),
        row.pending ? '是' : '否',
        row.abnormal ? '是' : '否',
      ].map(csvCell).join(','))
    }
  }
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `all-modules-summary-${Date.now()}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

// ========== 跨模块统计 ==========

export interface PageLoadAggregation {
  pagePath: string
  timelineCount: number
  dnsCount: number
  tcpCount: number
  sslCount: number
  ttfbAvg: number
  fcpAvg: number
  lcpAvg: number
  ttiAvg: number
}

export function aggregateByPagePath(): PageLoadAggregation[] {
  const data = allRows()
  const map = new Map<string, {
    timelineCount: number; dnsCount: number; tcpCount: number; sslCount: number
    ttfbSum: number; ttfbCount: number; fcpSum: number; fcpCount: number
    lcpSum: number; lcpCount: number; ttiSum: number; ttiCount: number
  }>()

  const getOrCreate = (key: string) => {
    if (!map.has(key)) {
      map.set(key, {
        timelineCount: 0, dnsCount: 0, tcpCount: 0, sslCount: 0,
        ttfbSum: 0, ttfbCount: 0, fcpSum: 0, fcpCount: 0,
        lcpSum: 0, lcpCount: 0, ttiSum: 0, ttiCount: 0,
      })
    }
    return map.get(key)!
  }

  // 聚合只统计实际受理（已确认）的观测：遗漏/未受理的草稿不能让发布结果错位后再次放行。
  for (const row of (data.timeline ?? []).filter((r) => r.status === '已确认')) {
    const path = String(row['页面路径'] ?? '未知')
    getOrCreate(path).timelineCount++
  }
  for (const row of (data.ttfb ?? []).filter((r) => r.status === '已确认')) {
    const path = String(row['请求URL'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.ttfbSum += Number(row['TTFB毫秒']) || 0
    bucket.ttfbCount++
  }
  for (const row of (data.fcp ?? []).filter((r) => r.status === '已确认')) {
    const path = String(row['绘制元素'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.fcpSum += Number(row['绘制时刻']) || 0
    bucket.fcpCount++
  }
  for (const row of (data.lcp ?? []).filter((r) => r.status === '已确认')) {
    const path = String(row['元素标签'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.lcpSum += Number(row['呈现时刻']) || 0
    bucket.lcpCount++
  }
  for (const row of (data.tti ?? []).filter((r) => r.status === '已确认')) {
    const path = String(row['就绪时刻'] ?? '').split('/').slice(0, 3).join('/') || '未知'
    const bucket = getOrCreate(path)
    bucket.ttiSum += Number(row['就绪时刻']) || 0
    bucket.ttiCount++
  }

  return Array.from(map.entries())
    .map(([path, d]) => ({
      pagePath: path,
      timelineCount: d.timelineCount,
      dnsCount: d.dnsCount,
      tcpCount: d.tcpCount,
      sslCount: d.sslCount,
      ttfbAvg: d.ttfbCount > 0 ? Math.round(d.ttfbSum / d.ttfbCount) : 0,
      fcpAvg: d.fcpCount > 0 ? Math.round(d.fcpSum / d.fcpCount) : 0,
      lcpAvg: d.lcpCount > 0 ? Math.round(d.lcpSum / d.lcpCount) : 0,
      ttiAvg: d.ttiCount > 0 ? Math.round(d.ttiSum / d.ttiCount) : 0,
    }))
    .sort((a, b) => b.timelineCount - a.timelineCount)
}

export function loadOverview(): OverviewResult {
  const rows = allRows()
  const modules = [...MODULE_BY_KEY.values()].map((meta) => {
    const entries = rows[meta.key] ?? []
    return {
      name: meta.name,
      created: entries.length,
      pending: entries.filter((row) => row.pending).length,
      abnormal: entries.filter((row) => row.abnormal).length,
    }
  })
  const cards = [
    { label: '业务模块', value: modules.length },
    { label: '登记总量', value: modules.reduce((sum, item) => sum + item.created, 0) },
    { label: '待处理', value: modules.reduce((sum, item) => sum + item.pending, 0) },
    { label: '异常量', value: modules.reduce((sum, item) => sum + item.abnormal, 0) },
  ]
  return { cards, modules }
}
