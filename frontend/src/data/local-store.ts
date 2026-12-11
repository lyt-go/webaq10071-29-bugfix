import { SEED_ROWS } from './seed'
import type { BatchReceipt, EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'load-timeline:entries'
const RECEIPT_KEY = 'load-timeline:receipts'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

// 记录实例身份：模块 + 行号 + 随机nonce。重置后同编号重新播种会换一枚新身份，
// 这样旧标签里持有的 rowUid 不可能命中重置后同编号的新观测。
export function mintRowUid(moduleKey: string, id: number | string): string {
  const nonce =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `${moduleKey}:${id}:${nonce}`
}

// 给历史数据补身份：只在 rowUid 缺失时补，已持久化的身份保持稳定。
export function ensureIdentity(moduleKey: string, rows: EntryRow[]): EntryRow[] {
  for (const row of rows) {
    if (typeof row.rowUid !== 'string' || !row.rowUid) {
      row.rowUid = mintRowUid(moduleKey, row.id)
    }
  }
  return rows
}

function readStorage(): Record<string, EntryRow[]> {
  // 播种数据尚未带 rowUid，由下面的 ensureIdentity 统一补换发后再作为 EntryRow 使用。
  const fallback = clone(SEED_ROWS) as unknown as Record<string, EntryRow[]>
  if (typeof window === 'undefined' || !window.localStorage) {
    for (const [key, rows] of Object.entries(fallback)) {
      ensureIdentity(key, rows)
    }
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    for (const [key, rows] of Object.entries(fallback)) {
      ensureIdentity(key, rows)
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    const merged = { ...fallback, ...parsed }
    let mutated = false
    for (const [key, rows] of Object.entries(merged)) {
      for (const row of rows) {
        if (typeof row.rowUid !== 'string' || !row.rowUid) {
          row.rowUid = mintRowUid(key, row.id)
          mutated = true
        }
      }
    }
    if (mutated) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
    }
    return merged
  } catch {
    for (const [key, rows] of Object.entries(fallback)) {
      ensureIdentity(key, rows)
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null
let receiptCache: BatchReceipt[] | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  ensureIdentity(key, rows)
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  // 重置是重新播种：编号可能与旧数据相同，但实例身份全部换新，
  // 旧标签持有的 rowUid 与回执无法再落到这批新观测上。
  const rows = (clone(SEED_ROWS[key] ?? []) as unknown as EntryRow[]).map((row) => ({
    ...row,
    rowUid: mintRowUid(key, row.id),
  }))
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

// ========== 批量动作回执持久化 ==========

function readReceipts(): BatchReceipt[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return []
  }
  const raw = window.localStorage.getItem(RECEIPT_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as BatchReceipt[]) : []
  } catch {
    return []
  }
}

export function listReceipts(moduleKey?: string): BatchReceipt[] {
  if (receiptCache === null) {
    receiptCache = readReceipts()
  }
  const all = receiptCache
  return moduleKey ? all.filter((receipt) => receipt.moduleKey === moduleKey) : all
}

export function saveReceipt(receipt: BatchReceipt): void {
  const next = [receipt, ...listReceipts()]
  receiptCache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RECEIPT_KEY, JSON.stringify(next))
  }
}

export function clearReceipts(moduleKey?: string): void {
  const next = moduleKey ? listReceipts().filter((receipt) => receipt.moduleKey !== moduleKey) : []
  receiptCache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(RECEIPT_KEY, JSON.stringify(next))
  }
}

// 跨标签同步：另一个标签重置/落盘后，本标签的内存缓存作废，强制重读 localStorage。
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cache = null
    } else if (event.key === RECEIPT_KEY) {
      receiptCache = null
    }
  })
}
