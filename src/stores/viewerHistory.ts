import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ParameterHistoryRecord = {
  name: string
  parameterNames: string[]
  parameters: number[]
}

const storageKey = 'pid-viewer.pid-parameter-history-by-name'

function normalizeRecord(value: unknown): ParameterHistoryRecord | undefined {
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string') return
  const { parameterNames, parameters } = record
  const finiteParameter = (parameter: unknown): parameter is number =>
    typeof parameter === 'number' && Number.isFinite(Math.fround(parameter))
  if (
    Array.isArray(parameterNames) &&
    parameterNames.every((name) => typeof name === 'string') &&
    Array.isArray(parameters) &&
    parameters.every(finiteParameter) &&
    parameterNames.length === parameters.length &&
    (parameters.length === 3 || parameters.length === 5)
  ) {
    return {
      name: record.name,
      parameterNames: [...parameterNames],
      parameters: parameters.map(Math.fround),
    }
  }
  const legacyParameters = [record.kp, record.ki, record.kd]
  if (legacyParameters.every(finiteParameter)) {
    return {
      name: record.name,
      parameterNames: ['kp', 'ki', 'kd'],
      parameters: legacyParameters.map(Math.fround),
    }
  }
}

export const useViewerHistoryStore = defineStore('pidHistory', () => {
  const records = ref<ParameterHistoryRecord[]>([])
  const errorMessage = ref('')
  try {
    const stored = localStorage.getItem(storageKey)
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored)
      if (!Array.isArray(parsed)) throw new Error('Invalid parameter history')
      const unique = new Map<string, ParameterHistoryRecord>()
      for (const value of parsed) {
        const record = normalizeRecord(value)
        if (record && !unique.has(record.name)) unique.set(record.name, record)
      }
      records.value = [...unique.values()]
    }
  } catch {
    errorMessage.value = '无法读取浏览器中的参数历史记录'
  }

  function persist(next: ParameterHistoryRecord[]) {
    records.value = next
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      errorMessage.value = ''
    } catch {
      errorMessage.value = '无法保存参数历史记录，当前改动仅在本次页面打开期间有效'
    }
  }

  function record(name: string, parameterNames: readonly string[], parameters: readonly number[]) {
    persist([
      { name, parameterNames: [...parameterNames], parameters: parameters.map(Math.fround) },
      ...records.value.filter((item) => item.name !== name),
    ])
  }

  function remove(name: string) {
    const index = records.value.findIndex((item) => item.name === name)
    const removed = records.value[index]
    if (!removed) return
    persist(records.value.filter((item) => item.name !== name))
    return () => {
      if (records.value.some((item) => item.name === name)) return false
      const next = records.value.slice()
      next.splice(index, 0, removed)
      persist(next)
      return true
    }
  }

  function clear() {
    const cleared = records.value
    if (!cleared.length) return
    persist([])
    return () => {
      const currentNames = new Set(records.value.map((item) => item.name))
      const restorable = cleared.filter((item) => !currentNames.has(item.name))
      if (restorable.length) persist([...records.value, ...restorable])
      return restorable.length
    }
  }

  return { records, errorMessage, record, remove, clear }
})
