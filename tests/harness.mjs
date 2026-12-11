// 加载序列筛选提交范围修复 —— 逻辑回归验证（不依赖浏览器，用 localStorage 垫片跑本地服务）。
import { build } from '/workspace/frontend/node_modules/esbuild/lib/main.js'
import path from 'node:path'

const root = '/workspace/frontend'

// ---- 浏览器环境垫片 ----
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
}
globalThis.window = {
  localStorage: globalThis.localStorage,
  addEventListener: () => {},
  removeEventListener: () => {},
}
// node 22 自带全局 crypto.randomUUID，local-store 直接用。

const result = await build({
  entryPoints: [path.join(root, 'src/api/local-service.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  alias: { '@': path.join(root, 'src') },
})
const code = result.outputFiles[0].text
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
const svc = await import(dataUrl)

let failures = 0
function assert(cond, label) {
  if (cond) {
    console.log(`  ✓ ${label}`)
  } else {
    failures++
    console.error(`  ✗ ${label}`)
  }
}

// 凑足 60 条加载序列：种子 5 条 + 新登记 55 条。
svc.resetModule('timeline')
for (let i = 6; i <= 60; i++) {
  const r = svc.createEntry('timeline', {
    页面路径: `/p-${String(i).padStart(3, '0')}`,
    起始时刻: '0',
    就绪时刻: String(1000 + i),
    登记编号: `TIME-${String(i).padStart(4, '0')}`,
    负责人: '测试',
    生效版本: 'v9.9.9',
    附注: '',
  })
  assert(r.ok, `登记第 ${i} 条加载序列成功`)
}
const before = svc.listEntries('timeline')
assert(before.total === 60, `加载序列共 60 条（实际 ${before.total}）`)
const statusSnapshot = new Map(before.items.map((r) => [r.rowUid, r.status]))

console.log('\n[场景1] 60 条筛到 1 条后批量提交确认，范围只含可见的 1 条')
const filter = { 页面路径: '/dashboard' } // 仅种子 id=1 命中
const filtered = svc.listEntries('timeline', filter)
assert(filtered.total === 1, `筛选后列表只剩 1 条（实际 ${filtered.total}）`)
const targetUid = filtered.items[0].rowUid

const batch = svc.batchRunAction('timeline', '提交确认', filter)
assert(batch.receipt.scope.length === 1, `回执范围登记 1 条（实际 ${batch.receipt.scope.length}）`)
assert(batch.success === 1 && batch.failed === 0, `实际受理 1 条、未受理 0 条`)
assert(batch.receipt.accepted[0].rowUid === targetUid, '受理身份就是筛选可见的那条 rowUid')

const after = svc.listEntries('timeline')
let changedOthers = 0
for (const row of after.items) {
  if (row.rowUid === targetUid) continue
  if (statusSnapshot.get(row.rowUid) !== row.status) changedOthers++
}
assert(changedOthers === 0, `其余 59 条状态全部维持原样（被误改 ${changedOthers} 条）`)
const targetRow = after.items.find((r) => r.rowUid === targetUid)
assert(targetRow.status === '待确认', '范围内那条已变为待确认')

console.log('\n[场景2] 只剩 1 条可见时，导出 CSV 只含该条且带实例身份列')
const csv = svc.exportEntries('timeline', filter)
const csvLines = csv.content.split('\n')
assert(csvLines.length === 2, `CSV 只有表头 + 1 行数据（实际 ${csvLines.length - 1} 行数据）`)
assert(csvLines[0].includes('rowUid'), 'CSV 表头包含 rowUid 实例身份列')
assert(csvLines[1].includes(targetUid), 'CSV 数据行携带正确的 rowUid')

console.log('\n[场景3] 重置后同编号出现另一条实际观测，新实例不能承接旧回执')
const oldRef = targetRow['登记编号']
svc.resetModule('timeline')
const reseeded = svc.listEntries('timeline')
const successor = reseeded.items.find((r) => r['登记编号'] === oldRef)
assert(successor && successor.rowUid !== targetUid, '重置后同编号记录换发了新 rowUid')
const recon = svc.reconcileReceipt(batch.receipt.receiptId, {})
assert(recon.consistent === false, '回执核对判定为不一致')
assert(recon.replaced.length === 1 && recon.replaced[0].refNo === oldRef, '识别出同编号被新实例顶替')
assert(recon.replaced[0].currentRowUid === successor.rowUid, '顶替者身份指向重置后的新观测')

const checkOld = svc.checkAcceptance('timeline', oldRef, targetUid)
assert(checkOld.accepted === false, '按旧 rowUid 核对：原选择未受理')
assert(checkOld.current === undefined, '旧实例在当前存储中已查无此记录')
assert(checkOld.message.includes('不能承接'), '提示同编号新观测不能承接旧次提交')

const checkNew = svc.checkAcceptance('timeline', oldRef)
assert(checkNew.current && checkNew.current.rowUid === successor.rowUid, '不带旧身份核对时定位到新实例')
assert(checkNew.sameRefOthers.length === 0, '同编号当前只有新实例一条')

console.log('\n[场景4] 发布试跑：源观测未受理时挂起，受理后才放行；重置后再次挂起')
svc.resetModule('timeline')
svc.resetModule('summary')
const created = svc.createEntry('summary', {
  页面路径: '/profile',
  采样次数: '12',
  中位耗时: '2100',
  登记编号: 'SUMM-9001',
  负责人: '测试',
  生效版本: 'v9.9.9',
  来源实例: '',
  附注: '',
})
assert(created.ok, '登记一条 /profile 聚合分析')
const summaryId = svc.listEntries('summary', { 页面路径: '/profile' }).items[0].id

const blocked = svc.runAction('summary', summaryId, '发布汇总')
assert(blocked.ok === false, 'timeline /profile 仍为待确认时，发布汇总被挂起')
assert(blocked.message.includes('挂起'), `挂起原因已说明（${blocked.message}）`)

const confirmSrc = svc.runAction('timeline', 4, '记录序列')
assert(confirmSrc.ok && svc.listEntries('timeline', { 页面路径: '/profile' }).items[0].status === '已确认',
  '先把原选择真正办结为已确认')
const published = svc.runAction('summary', summaryId, '发布汇总')
assert(published.ok, '原选择受理后，发布汇总放行')

const acceptedNow = svc.checkAcceptance('timeline', 'TIME-0004')
assert(acceptedNow.accepted === true, '工作台可说明原选择已经受理')

const confirmedUid = acceptedNow.current.rowUid
svc.resetModule('timeline') // 另一标签重置：同编号新观测回到待确认
const blockedAfterReset = svc.runAction('summary', summaryId, '发布汇总')
assert(blockedAfterReset.ok === false, '重置后新观测未受理，发布再次被挂起（不会错位放行）')

// 即便新观测被受理，钉住旧实例身份时仍不能承接。
svc.runAction('timeline', 4, '记录序列')
const pinned = svc.createEntry('summary', {
  页面路径: '/profile',
  采样次数: '3',
  中位耗时: '900',
  登记编号: 'SUMM-9002',
  负责人: '测试',
  生效版本: 'v9.9.9',
  来源实例: confirmedUid,
  附注: '',
})
assert(pinned.ok, '登记钉住旧实例身份的聚合分析')
const pinnedId = svc.listEntries('summary', { 登记编号: 'SUMM-9002' }).items[0].id
const pinnedBlocked = svc.runAction('summary', pinnedId, '发布汇总')
assert(pinnedBlocked.ok === false, '同编号新观测已确认但 rowUid 不匹配，旧身份提交仍挂起')

console.log('\n[场景5] 切换到另一组筛选独立浏览，历史回执仍可查')
const otherFilter = { 页面路径: '/search' }
svc.batchRunAction('timeline', '提交确认', otherFilter)
const receipts = svc.listBatchReceipts('timeline')
assert(receipts.length >= 2, `不同筛选下产生的回执都保留（实际 ${receipts.length} 条）`)
const receiptFilters = receipts.map((r) => JSON.stringify(r.filters))
assert(receiptFilters.some((f) => f.includes('/dashboard')) && receiptFilters.some((f) => f.includes('/search')),
  '回执各自固化了当时的筛选条件')

console.log('\n[场景6] 聚合分析只统计实际受理（已确认）的观测，遗漏不会错位放行')
svc.resetModule('timeline')
const agg1 = svc.aggregateByPagePath()
const totalCounted1 = agg1.reduce((s, a) => s + a.timelineCount, 0)
assert(totalCounted1 === 3, `重置后仅 3 条已确认进入聚合（实际计入 ${totalCounted1}）`)
svc.runAction('timeline', 4, '记录序列')
const agg2 = svc.aggregateByPagePath()
const totalCounted2 = agg2.reduce((s, a) => s + a.timelineCount, 0)
assert(totalCounted2 === 4, `原选择办结后聚合计入 4 条（实际 ${totalCounted2}）`)

console.log('\n[场景7] 回执 CSV 只导出当次实际受理的记录')
const rcpt = svc.listBatchReceipts('timeline')[0]
const receiptCsv = svc.exportReceiptCsv(rcpt.receiptId)
const receiptLines = receiptCsv.content.split('\n')
assert(receiptLines.length === 1 + rcpt.accepted.length,
  `回执 CSV 行数与受理数一致（${receiptLines.length - 1} vs ${rcpt.accepted.length}）`)
assert(receiptLines.slice(1).every((line) => rcpt.accepted.some((a) => line.includes(a.rowUid))),
  '回执 CSV 每行都能对上受理实例的 rowUid')

console.log('\n[场景8] 旧提交先被撤回结束：试跑保持未获样本，聚合不再计入')
svc.resetModule('timeline')
const withdraw = svc.runAction('timeline', 1, '撤回记录')
assert(withdraw.ok, '旧提交可被撤回结束')
assert(withdraw.message.includes('已撤回'), '撤回回执写明终态')
const agg3 = svc.aggregateByPagePath()
assert(agg3.every((a) => a.pagePath !== '/dashboard'), '被撤回的原观测退出聚合，发布结果不错位')
const checkWithdrawn = svc.checkAcceptance('timeline', 'TIME-0001')
assert(checkWithdrawn.accepted === false, '撤回后原选择不再算受理，试跑保持未获样本')

console.log('\n[场景9] 两个页面分别核对实际身份：当前筛选内外要区分清楚')
svc.resetModule('timeline')
const scoped = svc.batchRunAction('timeline', '提交确认', { 页面路径: '/checkout' })
assert(scoped.receipt.scope.length === 1, '新回执范围只有 /checkout 一条')
const reconSameFilter = svc.reconcileReceipt(scoped.receipt.receiptId, { 页面路径: '/checkout' })
assert(reconSameFilter.matched.length === 1 && reconSameFilter.matched[0].inCurrentFilter === true,
  '同一筛选下核对：受理实例在册且在当前筛选内')
const reconOtherFilter = svc.reconcileReceipt(scoped.receipt.receiptId, { 页面路径: '/dashboard' })
assert(reconOtherFilter.matched.length === 1 && reconOtherFilter.matched[0].inCurrentFilter === false,
  '切到另一组筛选核对：受理实例仍在册但标注不在当前筛选内，两个页面各看各的实际身份')
assert(reconOtherFilter.consistent === true, '身份仍一致，只是不属于当前筛选范围')

console.log('\n[场景10] 导入按实例身份去重，同 id 不同 rowUid 的跨版本观测并存不覆盖')
svc.resetModule('timeline')
const live = svc.listEntries('timeline').items[0]
const foreign = [{
  id: live.id,
  rowUid: `timeline:${live.id}:imported-foreign`,
  status: '草稿', pending: true, abnormal: false,
  页面路径: '/imported-other-version', 起始时刻: '0', 就绪时刻: '900',
  登记编号: live['登记编号'], 负责人: '导入', 生效版本: 'v0.0.1', 附注: '另一版本同编号',
}]
const importRes = svc.importFromJson(JSON.stringify({ modules: { timeline: foreign } }))
assert(importRes.ok && importRes.importedEntries === 1, `跨版本同编号观测被导入（${importRes.importedEntries} 条）`)
const both = svc.listEntries('timeline', { 登记编号: live['登记编号'] }).items
assert(both.length === 2, `同编号两条不同版本观测并存（实际 ${both.length} 条）`)
assert(new Set(both.map((r) => r.rowUid)).size === 2, '两条 rowUid 互不相同，身份可区分')
const importAgain = svc.importFromJson(JSON.stringify({ modules: { timeline: foreign } }))
assert(importAgain.importedEntries === 0, '相同 rowUid 重复导入被去重')

console.log(`\n${failures === 0 ? '全部通过 ✅' : `存在 ${failures} 个失败 ❌`}`)
process.exit(failures === 0 ? 0 : 1)
