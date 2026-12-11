/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  /** 记录实例身份：同一业务编号在重置后重新登记会得到不同 rowUid，跨版本不能视为同一条观测。 */
  rowUid: string
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: HoldRule | null
  metrics: string[]
}

/**
 * 动作挂起规则：动作执行前，源模块里必须已经存在同编号、且达到源状态的观测，
 * 否则动作挂起（本模块记录保持未受理），避免新样本承接旧次提交。
 * source_uid_field 给出时还会额外比对源观测的实例身份，防止同编号跨版本串用。
 */
export type HoldRule = {
  action: string
  source: string
  match_field: string
  source_status: string
  message: string
  source_uid_field?: string | null
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionResult = {
  ok: boolean
  message: string
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

/** 批量动作回执：固化当次筛选范围与范围内实际受理（动作执行成功）的记录身份。 */
export type BatchReceipt = {
  receiptId: string
  moduleKey: string
  moduleName: string
  action: string
  /** 触发批量动作时使用的筛选条件（空对象表示全量）。 */
  filters: Record<string, string>
  /** 当次筛选范围内的记录实例身份，无论动作成功与否都登记在册。 */
  scope: { rowUid: string; id: number; refNo: string }[]
  /** 范围内动作实际受理成功的记录实例身份，回执与导出只认这部分。 */
  accepted: { rowUid: string; id: number; refNo: string; targetStatus: string }[]
  /** 范围内动作未受理的记录及原因（例如被挂起规则拦下）。 */
  rejected: { rowUid: string; id: number; refNo: string; reason: string }[]
  success: number
  failed: number
  createdAt: string
}
