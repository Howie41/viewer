import { defineStore } from 'pinia'
import { ref } from 'vue'

export type PidMonitorLayout = 'split' | 'combined'
export type PidYAxisMode = 'auto' | 'fixed'
export type PidYAxisRange = { min: number; max: number }
type PidYAxisPreference = PidYAxisRange & { mode: PidYAxisMode }

const layoutStorageKey = 'pid-viewer.monitor-layout'
const yAxisStorageKey = 'pid-viewer.monitor-y-axis'

export function isValidPidYAxisRange(min: number, max: number) {
  return Number.isFinite(min) && Number.isFinite(max) && min < max && Number.isFinite(max - min)
}

function loadYAxis(): PidYAxisPreference {
  const saved = localStorage.getItem(yAxisStorageKey)
  if (saved !== null) {
    try {
      const value: Partial<PidYAxisPreference> | null = JSON.parse(saved)
      if (
        value &&
        (value.mode === 'auto' || value.mode === 'fixed') &&
        typeof value.min === 'number' &&
        typeof value.max === 'number' &&
        isValidPidYAxisRange(value.min, value.max)
      ) {
        return { mode: value.mode, min: value.min, max: value.max }
      }
    } catch {
      // Ignore malformed saved preferences.
    }
  }
  return { mode: 'auto', min: -100, max: 100 }
}

export const usePidMonitorPreferencesStore = defineStore('pid-monitor-preferences', () => {
  const layout = ref<PidMonitorLayout>(
    localStorage.getItem(layoutStorageKey) === 'combined' ? 'combined' : 'split',
  )
  const yAxis = ref(loadYAxis())

  function setLayout(value: PidMonitorLayout) {
    layout.value = value
    localStorage.setItem(layoutStorageKey, value)
  }

  function setYAxis(value: PidYAxisPreference) {
    yAxis.value = value
    localStorage.setItem(yAxisStorageKey, JSON.stringify(value))
  }

  return { layout, setLayout, yAxis, setYAxis }
})
