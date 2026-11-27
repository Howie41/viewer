<script setup lang="ts">
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { themePreferenceStorageKey } from '@/plugins/vuetify'
import { maximumHistoryDurationMs, minimumHistoryDurationMs, useViewerStore } from '@/stores/viewer'
import {
  isValidViewerYAxisRange,
  useViewerMonitorPreferencesStore,
} from '@/stores/viewerMonitorPreferences'
import type { ViewerMonitorLayout, ViewerYAxisMode } from '@/stores/viewerMonitorPreferences'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  modelValue: boolean
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const viewerStore = useViewerStore()
const monitorPreferences = useViewerMonitorPreferencesStore()
const toast = useToastStore()
const theme = useTheme()
const themeOptions = [
  { title: '浅色', value: 'light' },
  { title: '深色', value: 'dark' },
  { title: '跟随系统', value: 'system' },
] as const
type ThemePreference = (typeof themeOptions)[number]['value']
const themePreference = ref<ThemePreference>('system')
const monitorLayoutOptions = [
  { title: '分通道视图', value: 'split' },
  { title: '混合视图', value: 'combined' },
] as const
const monitorLayout = ref<ViewerMonitorLayout>(monitorPreferences.layout)
const yAxisModeOptions = [
  { title: '实时自适应', value: 'auto' },
  { title: '固定范围', value: 'fixed' },
] as const
const yAxisMode = ref<ViewerYAxisMode>(monitorPreferences.yAxis.mode)
const yAxisMin = ref(String(monitorPreferences.yAxis.min))
const yAxisMax = ref(String(monitorPreferences.yAxis.max))
const yAxisError = ref('')
const historyDurationSeconds = ref(viewerStore.historyDurationMs / 1000)
const testModeEnabled = ref(viewerStore.testMode)
const errorMessage = ref('')

const minimumHistorySeconds = minimumHistoryDurationMs / 1000
const maximumHistorySeconds = maximumHistoryDurationMs / 1000

function closeDialog() {
  emit('update:modelValue', false)
}

function saveSettings() {
  const duration = Number(historyDurationSeconds.value)
  if (!Number.isFinite(duration) || duration < minimumHistorySeconds) {
    errorMessage.value = `历史时长不能小于 ${minimumHistorySeconds} 秒`
    return
  }
  if (duration > maximumHistorySeconds) {
    errorMessage.value = `历史时长不能超过 ${maximumHistorySeconds / 60} 分钟`
    return
  }

  let { min, max } = monitorPreferences.yAxis
  if (yAxisMode.value === 'fixed') {
    min = Number(yAxisMin.value.trim() || NaN)
    max = Number(yAxisMax.value.trim() || NaN)
    if (!isValidViewerYAxisRange(min, max)) {
      yAxisError.value = '请输入有效数值，且纵轴最小值必须小于最大值。'
      return
    }
  }

  if (!viewerStore.setTestMode(testModeEnabled.value)) {
    toast.show('连接或读取串口期间不能启用测试模式', 'warning')
    return
  }
  viewerStore.setHistoryDurationMs(duration * 1000)
  monitorPreferences.setLayout(monitorLayout.value)
  monitorPreferences.setYAxis({ mode: yAxisMode.value, min, max })
  theme.change(themePreference.value)
  localStorage.setItem(themePreferenceStorageKey, themePreference.value)
  closeDialog()
  toast.show('设置已保存', 'success')
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    const activeTheme = theme.global.current.value.dark ? 'dark' : 'light'
    themePreference.value = theme.isSystem.value ? 'system' : activeTheme
    historyDurationSeconds.value = viewerStore.historyDurationMs / 1000
    monitorLayout.value = monitorPreferences.layout
    yAxisMode.value = monitorPreferences.yAxis.mode
    yAxisMin.value = String(monitorPreferences.yAxis.min)
    yAxisMax.value = String(monitorPreferences.yAxis.max)
    yAxisError.value = ''
    testModeEnabled.value = viewerStore.testMode
    errorMessage.value = ''
  },
)
watch([yAxisMode, yAxisMin, yAxisMax], () => {
  yAxisError.value = ''
})
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    max-width="520"
    scrollable
    @update:model-value="emit('update:modelValue', $event)"
  >
    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>Viewer 设置</span>
        <v-spacer />
        <v-btn
          icon="mdi-close"
          aria-label="关闭设置"
          size="small"
          variant="text"
          @click="closeDialog"
        />
      </DraggableDialogTitle>

      <v-card-text>
        <v-alert v-if="errorMessage" class="mb-4" type="error" variant="tonal">
          {{ errorMessage }}
        </v-alert>

        <h2 class="text-subtitle-1 font-weight-medium mb-2">通用</h2>
        <v-select
          v-model="themePreference"
          :items="themeOptions"
          label="外观主题"
          class="mb-4"
          hide-details
        />

        <v-divider class="my-4" />
        <h2 class="text-subtitle-1 font-weight-medium mb-2">Viewer 监视</h2>
        <v-select
          v-model="monitorLayout"
          :items="monitorLayoutOptions"
          label="图表视图"
          class="mb-4"
          hide-details
        />
        <v-select
          v-model="yAxisMode"
          :items="yAxisModeOptions"
          label="纵轴数值范围"
          class="mb-4"
          hide-details
        />
        <v-row v-if="yAxisMode === 'fixed'" dense class="mb-2">
          <v-col cols="6">
            <v-text-field
              v-model="yAxisMin"
              label="纵轴最小值"
              type="number"
              step="any"
              :error="Boolean(yAxisError)"
              hide-details
            />
          </v-col>
          <v-col cols="6">
            <v-text-field
              v-model="yAxisMax"
              label="纵轴最大值"
              type="number"
              step="any"
              :error="Boolean(yAxisError)"
              hide-details
            />
          </v-col>
          <v-col v-if="yAxisError" cols="12">
            <div class="text-error text-caption" role="alert">{{ yAxisError }}</div>
          </v-col>
        </v-row>
        <v-text-field
          v-model.number="historyDurationSeconds"
          label="图表历史保留时长"
          type="number"
          suffix="秒"
          :min="minimumHistorySeconds"
          :max="maximumHistorySeconds"
          :step="1"
          hint="超出时长的数据会被自动丢弃；允许设置 1 秒至 60 分钟。"
          persistent-hint
        />

        <v-switch
          v-model="testModeEnabled"
          color="primary"
          label="测试模式"
          :disabled="viewerStore.connected || viewerStore.busy"
          hide-details="auto"
        />
        <div class="text-body-2 text-medium-emphasis ml-1 mt-1">
          未连接时，以 100 Hz 向通道 0 输出独立生成的阶跃测试数据，不经过串口传输层。
        </div>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="closeDialog">取消</v-btn>
        <v-btn color="primary" variant="flat" @click="saveSettings">保存</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
