/** 设置格式变化且不兼容旧值时递增；与应用发布版本独立。 */
export const settingsVersion = '2'
const versionKey = 'pid-viewer.settings-version'
const retainedDataKeys = new Set([
  'pid-viewer.debug-log-rows',
  'pid-viewer.pid-parameter-history-by-name',
])

// 此模块须在主题、页面和 store 读取持久化设置之前加载。
if (typeof localStorage !== 'undefined') {
  try {
    if (localStorage.getItem(versionKey) !== settingsVersion) {
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const key = localStorage.key(index)
        if (key?.startsWith('pid-viewer.') && !retainedDataKeys.has(key)) {
          localStorage.removeItem(key)
        }
      }
      localStorage.setItem(versionKey, settingsVersion)
    }
  } catch {
    // 本地存储不可用时，不阻止应用启动。
  }
}
