import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ViewerMonitorLayout = 'split' | 'combined'
export type ViewerYAxisMode = 'auto' | 'fixed'
export type ViewerYAxisRange = { min: number; max: number }
type ViewerYAxisPreference = ViewerYAxisRange & { mode: ViewerYAxisMode }

const layoutStorageKey = 'pid-viewer.monitor-layout'
const yAxisStorageKey = 'pid-viewer.monitor-y-axis'

export function isValidViewerYAxisRange(min: number, max: number) {
  return Number.isFinite(min) && Number.isFinite(max) && min < max && Number.isFinite(max - min)
}

function loadYAxis(): ViewerYAxisPreference {
  const saved = localStorage.getItem(yAxisStorageKey)
  if (saved !== null) {
    try {
      const value: Partial<ViewerYAxisPreference> | null = JSON.parse(saved)
      if (
        value &&
        (value.mode === 'auto' || value.mode === 'fixed') &&
        typeof value.min === 'number' &&
        typeof value.max === 'number' &&
        isValidViewerYAxisRange(value.min, value.max)
      ) {
        return { mode: value.mode, min: value.min, max: value.max }
      }
    } catch {
      // Ignore malformed saved preferences.
    }
  }
  return { mode: 'auto', min: -100, max: 100 }
}

export const useViewerMonitorPreferencesStore = defineStore('pid-monitor-preferences', () => {
  const layout = ref<ViewerMonitorLayout>(
    localStorage.getItem(layoutStorageKey) === 'combined' ? 'combined' : 'split',
  )
  const yAxis = ref(loadYAxis())

  function setLayout(value: ViewerMonitorLayout) {
    layout.value = value
    localStorage.setItem(layoutStorageKey, value)
  }

  function setYAxis(value: ViewerYAxisPreference) {
    yAxis.value = value
    localStorage.setItem(yAxisStorageKey, JSON.stringify(value))
  }

  return { layout, setLayout, yAxis, setYAxis }
})
