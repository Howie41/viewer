import { defineStore } from 'pinia'
import { onScopeDispose, ref, shallowRef } from 'vue'

type LogRow = Readonly<{ receivedAt: number; text: string }>

const limitStorageKey = 'pid-viewer.debug-log-limit'
const rowsStorageKey = 'pid-viewer.debug-log-rows'
const saveIntervalMs = 2000
export const minimumLogLimit = 100
export const maximumLogLimit = 10_000

export function isValidLogLimit(value: number) {
  return Number.isInteger(value) && value >= minimumLogLimit && value <= maximumLogLimit
}

function isLogRow(value: unknown): value is LogRow {
  if (!value || typeof value !== 'object') return false
  const { receivedAt, text } = value as Partial<LogRow>
  return (
    typeof receivedAt === 'number' && Math.abs(receivedAt) <= 8.64e15 && typeof text === 'string'
  )
}

export const useDebugLogStore = defineStore('debugLog', () => {
  const limit = ref(maximumLogLimit)
  const rows = shallowRef<readonly LogRow[]>([])
  const persistenceWarning = ref('')
  let saveTimer: number | undefined

  try {
    const savedLimit = Number(localStorage.getItem(limitStorageKey))
    if (isValidLogLimit(savedLimit)) limit.value = savedLimit
    const saved = localStorage.getItem(rowsStorageKey)
    if (saved !== null) {
      const parsed: unknown = JSON.parse(saved)
      if (!Array.isArray(parsed)) throw new Error('Invalid debug log cache')
      rows.value = parsed.filter(isLogRow).slice(-limit.value)
    }
  } catch {
    persistenceWarning.value = '无法读取本地日志缓存'
  }

  function saveRows() {
    window.clearTimeout(saveTimer)
    saveTimer = undefined

    let count = rows.value.length
    for (;;) {
      try {
        if (!count) localStorage.removeItem(rowsStorageKey)
        else localStorage.setItem(rowsStorageKey, JSON.stringify(rows.value.slice(-count)))
        persistenceWarning.value =
          count < rows.value.length ? '浏览器存储空间不足，部分日志仅保留在当前页面' : ''
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError' && count > 0) {
          count = Math.floor(count / 2)
          continue
        }
        persistenceWarning.value = '无法更新本地日志缓存，当前改动仅保留在此页面'
        return
      }
    }
  }

  function scheduleSave() {
    saveTimer ??= window.setTimeout(saveRows, saveIntervalMs)
  }

  function flushPendingSave() {
    if (saveTimer !== undefined) saveRows()
  }

  window.addEventListener('pagehide', flushPendingSave)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flushPendingSave)
    flushPendingSave()
  })

  function append(entries: readonly LogRow[]) {
    if (!entries.length) return
    const drop = Math.max(0, rows.value.length + entries.length - limit.value)
    rows.value = [
      ...rows.value.slice(drop),
      ...entries.slice(Math.max(0, drop - rows.value.length)),
    ]
    scheduleSave()
  }

  function setLimit(value: number) {
    if (!isValidLogLimit(value)) return
    localStorage.setItem(limitStorageKey, String(value))
    limit.value = value
    if (rows.value.length > value) {
      rows.value = rows.value.slice(-value)
      saveRows()
    }
  }

  function clear() {
    rows.value = []
    saveRows()
  }

  return { rows, limit, persistenceWarning, append, setLimit, clear }
})
