<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import ViewerSettingsDialog from '@/features/viewer/components/ViewerSettingsDialog.vue'
import DebugLogSettingsDialog from '@/features/debug-log/components/DebugLogSettingsDialog.vue'
import { useViewerStore } from '@/stores/viewer'
import { useToastStore } from '@/stores/toast'
import DebugLogView from '@/features/debug-log/DebugLogView.vue'
import ViewerMonitorView from '@/features/viewer/ViewerMonitorView.vue'

const viewerStore = useViewerStore()
const toast = useToastStore()
const settingsDialogOpen = ref(false)
const activeTabStorageKey = 'pid-viewer.active-tab'
const activeTab = ref<'monitor' | 'logs'>(
  localStorage.getItem(activeTabStorageKey) === 'logs' ? 'logs' : 'monitor',
)

watch(activeTab, (tab) => localStorage.setItem(activeTabStorageKey, tab))

const statusLabels = {
  unsupported: '浏览器不支持串口',
  disconnected: '未连接',
  connecting: '正在连接',
  discovering: '正在读取监视对象',
  connected: '已连接',
  error: '连接错误',
} as const

async function toggleConnection() {
  if (viewerStore.connected) {
    const disconnected = await viewerStore.disconnect()
    if (disconnected) toast.show('串口已断开')
    else toast.show(viewerStore.errorMessage || '断开串口失败', 'error')
  } else {
    await viewerStore.connect()
    if (viewerStore.connected) toast.show('串口已连接', 'success')
  }
}

watch(
  () => viewerStore.connectionStatus,
  (status) => {
    if (status === 'error') toast.show(viewerStore.errorMessage || '串口连接错误', 'error')
  },
)

onBeforeUnmount(() => {
  viewerStore.setTestMode(false)
  void viewerStore.disconnect()
})
</script>

<template>
  <v-app-bar color="surface-variant">
    <v-chip class="mx-2 d-none d-sm-inline-flex" size="small" variant="outlined">
      {{ viewerStore.testMode ? '测试模式' : statusLabels[viewerStore.connectionStatus] }}
    </v-chip>
    <v-btn
      v-tooltip:bottom="viewerStore.connected ? '断开串口' : '连接串口'"
      :disabled="viewerStore.connectionStatus === 'unsupported'"
      :loading="viewerStore.busy"
      :prepend-icon="viewerStore.connected ? 'mdi-lan-disconnect' : 'mdi-usb-port'"
      :aria-label="viewerStore.connected ? '断开串口' : '连接串口'"
      variant="text"
      @click="toggleConnection"
    >
      <span class="d-none d-sm-inline">{{ viewerStore.connected ? '断开' : '连接串口' }}</span>
    </v-btn>
    <v-btn
      v-tooltip:bottom="'设置'"
      icon="mdi-cog-outline"
      aria-label="打开设置"
      variant="text"
      @click="settingsDialogOpen = true"
    />
    <div id="workspace-tools" class="d-flex align-center" />
    <v-spacer />
    <v-tabs v-model="activeTab" aria-label="工作台页面" density="compact">
      <v-tab value="monitor" aria-controls="pid-monitor-panel">Viewer 监视</v-tab>
      <v-tab value="logs" aria-controls="debug-log-panel">调试日志</v-tab>
    </v-tabs>
  </v-app-bar>

  <v-main>
    <v-tabs-window v-model="activeTab">
      <v-tabs-window-item
        id="pid-monitor-panel"
        value="monitor"
        role="tabpanel"
        aria-label="Viewer 监视"
        :transition="false"
        :reverse-transition="false"
      >
        <ViewerMonitorView :active="activeTab === 'monitor'" />
      </v-tabs-window-item>
      <v-tabs-window-item
        id="debug-log-panel"
        value="logs"
        role="tabpanel"
        aria-label="调试日志"
        :transition="false"
        :reverse-transition="false"
      >
        <DebugLogView :active="activeTab === 'logs'" />
      </v-tabs-window-item>
    </v-tabs-window>
  </v-main>

  <ViewerSettingsDialog v-if="activeTab === 'monitor'" v-model="settingsDialogOpen" />
  <DebugLogSettingsDialog v-else v-model="settingsDialogOpen" />
</template>
