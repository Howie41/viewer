<script setup lang="ts">
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { computed, ref, watch } from 'vue'
import { usePidStore } from '@/stores/pid'
import { usePidHistoryStore } from '@/stores/pidHistory'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ modelValue: boolean; viewerId?: number }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
const pidStore = usePidStore()
const history = usePidHistoryStore()
const instance = computed(() => pidStore.getInstance(props.viewerId ?? -1))
const fields = [0, 1, 2, 3, 4] as const
const draft = ref(['', '', '', '', ''])
const saving = ref(false)
const loading = ref(false)
const resetting = ref(false)
const processing = computed(() => saving.value || loading.value || resetting.value)
const parametersLoaded = ref(false)
const toast = useToastStore()
const parameterRules = [
  (value: unknown) =>
    (typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Math.fround(Number(value)))) ||
    '请输入有限的 float32 数值',
]
const valid = computed(() =>
  fields.every((index) => parameterRules[0]!(draft.value[index]) === true),
)

function closeDialog(value: boolean) {
  if (!processing.value) emit('update:modelValue', value)
}

async function refreshParameters(notify = false) {
  const viewerId = props.viewerId
  if (viewerId === undefined || processing.value) return
  const label = `「${instance.value?.name || '空名称'}」`
  loading.value = true
  parametersLoaded.value = false
  draft.value = ['', '', '', '', '']
  try {
    const response = await pidStore.refreshViewerParameters(viewerId)
    if (!props.modelValue || props.viewerId !== viewerId) return
    draft.value = response.parameters.map(String)
    parametersLoaded.value = true
    if (notify) toast.show(`已读取 ${label} 的参数`, 'success')
  } catch (error) {
    if (props.modelValue && props.viewerId === viewerId) {
      toast.show(
        `读取 ${label} 参数失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      )
    }
  } finally {
    loading.value = false
    if (props.modelValue && props.viewerId !== viewerId) void refreshParameters()
  }
}

async function saveParameters() {
  const current = instance.value
  if (
    !current ||
    !valid.value ||
    !parametersLoaded.value ||
    processing.value ||
    pidStore.requestPending
  )
    return
  saving.value = true
  const label = `「${current.name || '空名称'}」`
  try {
    const response = await pidStore.setViewer(current.id, draft.value.map(Number))
    history.record(current.name, current.parameterNames, response.parameters)
    draft.value = response.parameters.map(String)
    toast.show(`${label} 的参数已生效`, 'success')
    if (history.errorMessage) toast.show(`${label}：${history.errorMessage}`, 'warning')
  } catch (error) {
    toast.show(
      `应用 ${label} 参数失败：${error instanceof Error ? error.message : String(error)}`,
      'error',
    )
  } finally {
    saving.value = false
  }
}

async function resetInstance() {
  const current = instance.value
  if (!current || processing.value || pidStore.requestPending) return
  resetting.value = true
  const label = `「${current.name || '空名称'}」`
  try {
    const response = await pidStore.resetViewer(current.id)
    draft.value = response.parameters.map(String)
    parametersLoaded.value = true
    toast.show(`${label} 的运行状态已重置`, 'success')
  } catch (error) {
    toast.show(
      `${label}：${error instanceof Error ? error.message : String(error)}`,
      instance.value?.resetState === 'unknown' ? 'warning' : 'error',
    )
  } finally {
    resetting.value = false
  }
}

watch(
  () => [props.modelValue, props.viewerId] as const,
  ([open]) => {
    if (open) void refreshParameters()
  },
  { immediate: true },
)
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    :persistent="processing"
    max-width="480"
    scrollable
    @update:model-value="closeDialog"
  >
    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>调节参数</span>
        <v-spacer />
        <v-btn
          icon="mdi-refresh"
          aria-label="读取参数"
          title="读取参数"
          size="small"
          variant="text"
          :loading="loading"
          :disabled="processing || !pidStore.connected || pidStore.requestPending"
          @click="refreshParameters(true)"
        />
        <v-btn
          icon="mdi-close"
          aria-label="关闭"
          title="关闭"
          size="small"
          variant="text"
          :disabled="processing"
          @click="closeDialog(false)"
        />
      </DraggableDialogTitle>
      <v-progress-linear v-if="loading" color="primary" indeterminate />
      <v-card-text>
        <div class="text-body-1 mb-4 text-break">
          {{ instance?.name || `Viewer ${viewerId}` }} · Viewer ID：{{ viewerId }}
        </div>
        <v-alert v-if="!pidStore.connected" class="mb-4" type="warning" variant="tonal"
          >串口已断开</v-alert
        >
        <v-alert
          v-if="instance?.resetState === 'unknown'"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          重置执行结果未知。再次重置会重新执行该实例的重置操作。
        </v-alert>
        <v-form id="viewer-parameters-form" @submit.prevent="saveParameters">
          <v-text-field
            v-for="index in fields"
            :key="index"
            v-model="draft[index]"
            :label="instance?.parameterNames[index] || `参数 ${index + 1}`"
            :hint="`最近读取：${instance?.parameters[index] ?? '—'}`"
            persistent-hint
            type="number"
            step="any"
            :rules="parameterRules"
            :disabled="processing || !parametersLoaded || !pidStore.connected || !instance"
          />
          <div class="text-body-2 text-medium-emphasis mt-2">参数仅在 RAM 中生效。</div>
        </v-form>
      </v-card-text>
      <v-card-actions class="flex-wrap ga-2 px-6 pb-4">
        <v-btn
          prepend-icon="mdi-restart"
          :loading="resetting"
          :disabled="processing || !instance || !pidStore.connected || pidStore.requestPending"
          @click="resetInstance"
          >{{ instance?.resetState === 'unknown' ? '再次重置' : '重置运行状态' }}</v-btn
        >
        <v-spacer />
        <v-btn
          type="submit"
          form="viewer-parameters-form"
          color="primary"
          variant="flat"
          prepend-icon="mdi-check"
          :loading="saving"
          :disabled="
            processing ||
            !parametersLoaded ||
            !valid ||
            !instance ||
            !pidStore.connected ||
            pidStore.requestPending
          "
          >应用参数</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
