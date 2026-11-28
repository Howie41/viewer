import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ViewerMonitorLayout = 'split' | 'combined'
const layoutStorageKey = 'pid-viewer.monitor-layout'

export const useViewerMonitorPreferencesStore = defineStore('pid-monitor-preferences', () => {
  const layout = ref<ViewerMonitorLayout>(
    localStorage.getItem(layoutStorageKey) === 'combined' ? 'combined' : 'split',
  )
  function setLayout(value: ViewerMonitorLayout) {
    layout.value = value
    localStorage.setItem(layoutStorageKey, value)
  }
  return { layout, setLayout }
})
