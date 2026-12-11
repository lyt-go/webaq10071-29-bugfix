<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button class="btn" data-testid="batch-confirm" type="button" @click="batchConfirm">
          批量提交确认（当前筛选 {{ total }} 条）
        </button>
        <button class="btn" type="button" @click="resetCurrentModule">
          重置本模块
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
      <article v-if="domainStats" class="stat-card">
        <span class="stat-label">性能等级</span>
        <strong class="stat-value" :class="perfClass">{{ perfLabel }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <div v-if="domainStatsText" class="tr-summary" style="padding: 12px 16px; border-radius: 8px; margin-bottom: 12px;">
      <p style="margin: 0; font-size: 13px;">{{ domainStatsText }}</p>
    </div>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div v-if="lastReceipt" class="receipt-banner" data-testid="last-receipt">
      <div>
        <strong>批量回执 {{ lastReceipt.receiptId }}</strong>
        <p style="margin: 4px 0 0; font-size: 13px;">
          筛选范围 {{ lastReceipt.scope.length }} 条，实际受理 {{ lastReceipt.success }} 条，
          挂起/未受理 {{ lastReceipt.failed }} 条。回执只登记范围内记录的实例身份，
          重置后同编号的新观测不会承接本回执。
        </p>
      </div>
      <button class="btn ghost" type="button" @click="bannerVisible = false">知道了</button>
    </div>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th>实例身份</th>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.rowUid)" :data-testid="`row-${row.id}`" :data-status="String(row.status)" :data-uid="String(row.rowUid)">
          <td data-testid="row-uid"><code class="uid-code">{{ shortUid(row.rowUid) }}</code></td>
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 3" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <section class="receipt-panel" data-testid="receipt-panel">
      <header class="receipt-head">
        <h3>本模块批量回执（{{ receipts.length }}）</h3>
        <button class="btn ghost" type="button" @click="loadReceipts">刷新回执</button>
      </header>
      <p class="page-desc">
        切换到其他筛选或重置模块后，历史回执仍保留在此。展开可按实例身份核对回执范围与当前实际 CSV 是否一致。
      </p>
      <article v-for="receipt in receipts" :key="receipt.receiptId" class="receipt-card" :data-testid="`receipt-${receipt.receiptId}`">
        <header class="receipt-card-head" @click="toggleReceipt(receipt.receiptId)">
          <div>
            <strong>{{ receipt.receiptId }}</strong>
            <span class="receipt-meta">
              {{ receipt.action }} ｜ 范围 {{ receipt.scope.length }} 条 ｜ 受理 {{ receipt.success }} 条 ｜
              未受理 {{ receipt.failed }} 条 ｜ {{ formatTime(receipt.createdAt) }}
            </span>
            <span v-if="Object.keys(receipt.filters).length" class="receipt-filters">
              筛选：{{ formatFilters(receipt.filters) }}
            </span>
          </div>
          <span class="link">{{ expandedReceipt === receipt.receiptId ? '收起' : '核对' }}</span>
        </header>
        <div v-if="expandedReceipt === receipt.receiptId" class="receipt-detail">
          <div class="receipt-actions">
            <button class="btn" type="button" :data-testid="`reconcile-${receipt.receiptId}`" @click="reconcile(receipt.receiptId)">
              按当前筛选核对实际身份
            </button>
            <button class="btn" type="button" @click="downloadReceipt(receipt.receiptId)">
              下载受理明细CSV
            </button>
          </div>
          <ul class="receipt-list">
            <li v-for="item in receipt.accepted" :key="item.rowUid" class="receipt-ok">
              受理：{{ item.refNo || `#${item.id}` }}（{{ shortUid(item.rowUid) }}）→ {{ item.targetStatus }}
            </li>
            <li v-for="item in receipt.rejected" :key="item.rowUid" class="receipt-bad">
              未受理：{{ item.refNo || `#${item.id}` }}（{{ shortUid(item.rowUid) }}）— {{ item.reason }}
            </li>
          </ul>
          <div v-if="reconcileResult && reconcileResult.receiptId === receipt.receiptId" class="reconcile-box" data-testid="reconcile-result">
            <p :class="reconcileResult.consistent ? 'receipt-ok' : 'receipt-bad'">
              {{ reconcileResult.consistent
                ? '核对一致：回执受理的实例在当前数据中全部存在。'
                : '核对不一致：回执范围与当前实际数据对不上，禁止按旧回执放行。' }}
            </p>
            <ul class="receipt-list">
              <li v-for="item in reconcileResult.matched" :key="item.rowUid" class="receipt-ok">
                在册：{{ item.refNo || `#${item.id}` }}（{{ shortUid(item.rowUid) }}）当前「{{ item.status }}」
                {{ item.inCurrentFilter ? '· 在当前筛选内' : '· 不在当前筛选内' }}
              </li>
              <li v-for="item in reconcileResult.replaced" :key="item.receiptRowUid" class="receipt-bad">
                同编号新实例：{{ item.refNo || `#${item.id}` }} 旧身份 {{ shortUid(item.receiptRowUid) }}
                已被 {{ shortUid(item.currentRowUid) }}（{{ item.status }}）顶替，新样本不能承接旧次提交
              </li>
              <li v-for="item in reconcileResult.missing" :key="item.rowUid" class="receipt-bad">
                原观测缺失：{{ item.refNo || `#${item.id}` }}（{{ shortUid(item.rowUid) }}）当前已查无此实例
              </li>
            </ul>
          </div>
        </div>
      </article>
      <p v-if="!receipts.length" class="page-desc">暂无批量回执。</p>
    </section>

    <section class="accept-panel" data-testid="accept-panel">
      <h3>原选择受理核对（供发布试跑核查）</h3>
      <form class="filter-bar" @submit.prevent="checkOriginal">
        <label class="filter-item">
          <span>登记编号</span>
          <input v-model="acceptRef" data-testid="accept-ref" placeholder="如 TIME-0001" />
        </label>
        <label class="filter-item">
          <span>实例身份（可选，旧标签回执里的 rowUid）</span>
          <input v-model="acceptUid" data-testid="accept-uid" placeholder="留空则按编号查当前在册记录" />
        </label>
        <button class="btn primary" type="button" data-testid="accept-check" @click="checkOriginal">核对是否已受理</button>
      </form>
      <div v-if="acceptResult" class="reconcile-box" data-testid="accept-result">
        <p :class="acceptResult.accepted ? 'receipt-ok' : 'receipt-bad'">{{ acceptResult.message }}</p>
        <ul v-if="acceptResult.sameRefOthers.length" class="receipt-list">
          <li v-for="other in acceptResult.sameRefOthers" :key="String(other.rowUid)" class="receipt-bad">
            存在同编号的另一条实际观测：{{ shortUid(String(other.rowUid)) }}，状态「{{ other.status }}」，与原选择分属不同版本
          </li>
        </ul>
      </div>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录（批量动作与导出仅作用于当前筛选范围）</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  batchRunAction,
  resetModule,
  listBatchReceipts,
  reconcileReceipt,
  downloadReceiptCsv,
  checkAcceptance,
  type BatchActionResult,
  type ReceiptReconcile,
} from '@/api/local-service'
import type { BatchReceipt, EntryRow } from '@/data/types'
import { domainFor } from '@/domain'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

const receipts = ref<BatchReceipt[]>([])
const expandedReceipt = ref<string | null>(null)
const reconcileResult = ref<ReceiptReconcile | null>(null)
const lastReceipt = ref<BatchReceipt | null>(null)
const bannerVisible = ref(true)

const acceptRef = ref('')
const acceptUid = ref('')
const acceptResult = ref<ReturnType<typeof checkAcceptance> | null>(null)

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])

const domainStats = computed(() => {
  try {
    const domain = domainFor(meta.key)
    if (typeof domain.calculateStats === 'function') {
      return domain.calculateStats(rows.value)
    }
    return null
  } catch {
    return null
  }
})

const domainStatsText = computed(() => {
  const ds = domainStats.value
  if (!ds) return ''
  const lines: string[] = []
  for (const [key, value] of Object.entries(ds)) {
    if (typeof value === 'number') {
      const label = key.replace(/([A-Z])/g, ' $1').trim()
        .replace(/^./, (s: string) => s.toUpperCase())
      lines.push(`${label}: ${Math.round(value)}`)
    } else if (typeof value === 'string' && value) {
      lines.push(`${key}: ${value}`)
    }
  }
  return lines.slice(0, 5).join(' ｜ ')
})

const perfLabel = computed(() => {
  const ds = domainStats.value as Record<string, unknown> | null
  if (!ds) return '—'
  try {
    const domain = domainFor(meta.key) as Record<string, unknown>
    if (typeof domain.classifyPerformance === 'function' && ds.avgLoadTime !== undefined) {
      const level = (domain.classifyPerformance as (v: number) => string)(ds.avgLoadTime as number)
      const labels: Record<string, string> = { excellent: '优秀', good: '良好', needs_improvement: '需改进', poor: '差' }
      return labels[level] ?? level
    }
    if (typeof domain.classifyLcpPerformance === 'function' && ds.avgLcpTime !== undefined) {
      return (domain.classifyLcpPerformance as (v: number) => string)(ds.avgLcpTime as number)
    }
    if (typeof domain.classifyFcpPerformance === 'function' && ds.avgFcpTime !== undefined) {
      return (domain.classifyFcpPerformance as (v: number) => string)(ds.avgFcpTime as number)
    }
  } catch { /* noop */ }
  return '—'
})

const perfClass = computed(() => {
  const label = perfLabel.value
  if (label === '优秀' || label === 'good') return 'pass-tag'
  if (label === '良好' || label === 'normal' || label === 'needs_improvement') return 'warn-tag'
  if (label === '差' || label === 'poor') return 'fail-tag'
  return ''
})

const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function shortUid(uid: string): string {
  if (!uid) return '—'
  const parts = uid.split(':')
  return parts.length >= 3 ? `${parts[0]}#${parts[1]}:${parts[2].slice(0, 6)}` : uid.slice(0, 14)
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

function formatFilters(filtersMap: Record<string, string>): string {
  return Object.entries(filtersMap).map(([k, v]) => `${k} 包含「${v}」`).join('；')
}

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function batchConfirm() {
  errorMessage.value = ''
  try {
    // 关键修复：把当前筛选条件传进去，批量动作只圈定列表可见范围，不再扫全量 60 条。
    const result: BatchActionResult = batchRunAction(meta.key, '提交确认', filters.value)
    lastReceipt.value = result.receipt
    bannerVisible.value = true
    errorMessage.value = result.message
    await reload()
    loadReceipts()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '批量确认失败'
  }
}

function loadReceipts() {
  receipts.value = listBatchReceipts(meta.key)
}

function toggleReceipt(receiptId: string) {
  expandedReceipt.value = expandedReceipt.value === receiptId ? null : receiptId
  reconcileResult.value = null
}

function reconcile(receiptId: string) {
  reconcileResult.value = reconcileReceipt(receiptId, filters.value)
}

function downloadReceipt(receiptId: string) {
  try {
    downloadReceiptCsv(receiptId)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '回执下载失败'
  }
}

function checkOriginal() {
  errorMessage.value = ''
  const refNo = acceptRef.value.trim()
  if (!refNo) {
    errorMessage.value = '请输入要核对的登记编号'
    return
  }
  const uid = acceptUid.value.trim() || undefined
  acceptResult.value = checkAcceptance(meta.key, refNo, uid)
}

async function resetCurrentModule() {
  if (confirm(`确定要重置${meta.name}模块为初始示例数据吗？重置会给每条记录换发新的实例身份，旧回执将无法落到新观测上。`)) {
    resetModule(meta.key)
    await reload()
    loadReceipts()
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

// 另一个浏览器标签重置模块或落盘后，本标签自动重读，避免拿旧缓存当当前数据。
function onStorageChange(event: StorageEvent) {
  if (event.key === 'load-timeline:entries') {
    void reload()
    loadReceipts()
  } else if (event.key === 'load-timeline:receipts') {
    loadReceipts()
  }
}

onMounted(() => {
  void reload()
  loadReceipts()
  window.addEventListener('storage', onStorageChange)
})

onUnmounted(() => {
  window.removeEventListener('storage', onStorageChange)
})
</script>

<style scoped>
.receipt-banner {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  background: #eff8ff;
  border: 1px solid #b6d7f5;
  border-radius: 8px;
  padding: 12px 16px;
  margin-bottom: 12px;
}
.receipt-panel,
.accept-panel {
  margin-top: 20px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
}
.receipt-head,
.receipt-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.receipt-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 10px;
}
.receipt-card-head {
  cursor: pointer;
}
.receipt-meta {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin-top: 2px;
}
.receipt-filters {
  display: block;
  font-size: 12px;
  color: #92400e;
  margin-top: 2px;
}
.receipt-detail {
  margin-top: 10px;
  border-top: 1px dashed var(--border);
  padding-top: 10px;
}
.receipt-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.receipt-list {
  margin: 6px 0 0;
  padding-left: 18px;
  font-size: 13px;
}
.receipt-ok {
  color: #15803d;
}
.receipt-bad {
  color: #b42318;
}
.reconcile-box {
  margin-top: 10px;
  background: #f8fafc;
  border-radius: 6px;
  padding: 10px 12px;
}
.uid-code {
  font-size: 11px;
  color: #475569;
  background: #f1f5f9;
  padding: 2px 6px;
  border-radius: 4px;
}
</style>
