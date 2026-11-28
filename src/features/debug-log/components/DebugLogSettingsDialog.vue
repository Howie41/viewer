<script setup lang="ts">
import { ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { themePreferenceStorageKey } from '@/plugins/vuetify'
import {
  isValidLogLimit,
  maximumLogLimit,
  minimumLogLimit,
  useDebugLogStore,
} from '@/stores/debugLog'
import { useToastStore } from '@/stores/toast'

const open = defineModel<boolean>({ required: true })
const log = useDebugLogStore()
const toast = useToastStore()
const theme = useTheme()
const themeOptions = [
  { title: '浅色', value: 'light' },
  { title: '深色', value: 'dark' },
  { title: '跟随系统', value: 'system' },
] as const
const themePreference = ref<(typeof themeOptions)[number]['value']>('system')
const logLimit = ref(log.limit)
const logLimitError = ref('')

watch(open, (value) => {
  if (!value) return
  themePreference.value = theme.isSystem.value
    ? 'system'
    : theme.global.current.value.dark
      ? 'dark'
      : 'light'
  logLimit.value = log.limit
  logLimitError.value = ''
})

function saveSettings() {
  const limit = Number(logLimit.value)
  if (!isValidLogLimit(limit)) {
    logLimitError.value = `请输入 ${minimumLogLimit} 至 ${maximumLogLimit} 之间的整数`
    return
  }
  log.setLimit(limit)
  theme.change(themePreference.value)
  localStorage.setItem(themePreferenceStorageKey, themePreference.value)
  open.value = false
  toast.show('设置已保存', 'success')
}
</script>

<template>
  <v-dialog v-model="open" max-width="520" scrollable>
    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>日志设置</span>
        <v-spacer />
        <v-btn
          icon="mdi-close"
          aria-label="关闭设置"
          size="small"
          variant="text"
          @click="open = false"
        />
      </DraggableDialogTitle>
      <v-card-text>
        <h2 class="text-subtitle-1 font-weight-medium mb-2">通用</h2>
        <v-select
          v-model="themePreference"
          :items="themeOptions"
          label="外观主题"
          class="mb-4"
          hide-details
        />
        <v-divider class="my-4" />
        <h2 class="text-subtitle-1 font-weight-medium mb-2">调试日志</h2>
        <v-text-field
          v-model.number="logLimit"
          label="最大记录数"
          type="number"
          suffix="条"
          :min="minimumLogLimit"
          :max="maximumLogLimit"
          :step="1"
          :error-messages="logLimitError"
          :hint="`允许设置 ${minimumLogLimit} 至 ${maximumLogLimit} 条。达到上限后，新日志会替换最旧的记录。`"
          persistent-hint
          @update:model-value="logLimitError = ''"
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="open = false">取消</v-btn>
        <v-btn color="primary" variant="flat" @click="saveSettings">保存</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
