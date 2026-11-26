<script setup lang="ts">
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { computed, ref, watch } from 'vue'
import { UNUSED_VIEWER_ID } from '@/protocol/pidProtocol'
import { usePidStore } from '@/stores/pid'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const pidStore = usePidStore()
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const selectedIds = ref<number[]>([])
const selectionLimit = 4
const busy = computed(
  () => loading.value || saving.value || !pidStore.connected || pidStore.requestPending,
)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      selectedIds.value = [
        ...new Set(
          pidStore.channels
            .map((channel) => channel.viewerId)
            .filter((viewerId) => viewerId !== UNUSED_VIEWER_ID),
        ),
      ]
    }
  },
  { immediate: true },
)

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function selectionOrder(viewerId: number) {
  return selectedIds.value.indexOf(viewerId) + 1
}

function instanceDisabled(viewerId: number) {
  return busy.value || (!selectionOrder(viewerId) && selectedIds.value.length >= selectionLimit)
}

function toggleInstance(viewerId: number) {
  if (busy.value) return
  const index = selectedIds.value.indexOf(viewerId)
  if (index !== -1) selectedIds.value.splice(index, 1)
  else if (selectedIds.value.length < selectionLimit) selectedIds.value.push(viewerId)
}

function updateDialog(value: boolean) {
  if (!value && saving.value) return
  emit('update:modelValue', value)
}

async function refreshViewerInstances() {
  if (busy.value) return
  loading.value = true
  try {
    await pidStore.discoverViewerInstances()
    selectedIds.value = selectedIds.value.filter((id) => pidStore.getInstance(id))
    toast.show('已刷新 Viewer 实例', 'success')
  } catch (error) {
    toast.show(getErrorMessage(error), 'error')
  } finally {
    loading.value = false
  }
}

async function applySelection() {
  if (busy.value) return
  const viewerIds = [...selectedIds.value]
  while (viewerIds.length < selectionLimit) viewerIds.push(UNUSED_VIEWER_ID)
  saving.value = true
  try {
    await pidStore.selectChannels(viewerIds)
    toast.show(selectedIds.value.length ? '已按选择顺序分配监视通道' : '已清空监视通道', 'success')
    emit('update:modelValue', false)
  } catch (error) {
    toast.show(`设置通道失败：${getErrorMessage(error)}`, 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    :persistent="saving"
    max-width="720"
    scrollable
    @update:model-value="updateDialog"
  >
    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>选择 Viewer 实例</span>
        <v-spacer />
        <v-btn
          icon="mdi-refresh"
          aria-label="重新遍历 Viewer 实例"
          title="重新遍历 Viewer 实例"
          :disabled="saving || !pidStore.connected || pidStore.requestPending"
          :loading="loading"
          size="small"
          variant="text"
          @click="refreshViewerInstances"
        />
        <v-btn
          icon="mdi-close"
          aria-label="关闭"
          :disabled="saving"
          size="small"
          variant="text"
          @click="updateDialog(false)"
        />
      </DraggableDialogTitle>

      <v-progress-linear v-if="loading" color="primary" indeterminate />

      <v-card-text>
        <div class="d-flex flex-wrap align-center ga-2 mb-4" aria-live="polite">
          <v-chip
            v-for="(viewerId, index) in selectedIds"
            :key="viewerId"
            color="primary"
            :closable="!busy"
            @click:close="toggleInstance(viewerId)"
          >
            通道 {{ index }} · {{ pidStore.getInstance(viewerId)?.name || `Viewer ${viewerId}` }}
          </v-chip>
          <span v-if="!selectedIds.length" class="text-body-2 text-medium-emphasis">
            未选择实例
          </span>
        </div>

        <v-row v-if="pidStore.instances.length" dense>
          <v-col v-for="pid in pidStore.instances" :key="pid.id" cols="12" sm="6">
            <v-card
              tag="button"
              type="button"
              class="w-100 h-100 pa-4 text-start"
              :variant="selectionOrder(pid.id) ? 'tonal' : 'outlined'"
              :color="selectionOrder(pid.id) ? 'primary' : undefined"
              :disabled="instanceDisabled(pid.id)"
              :aria-disabled="instanceDisabled(pid.id)"
              :tabindex="instanceDisabled(pid.id) ? -1 : 0"
              :aria-pressed="selectionOrder(pid.id) > 0"
              :aria-label="`${pid.name || `Viewer ${pid.id}`}，Viewer ID ${pid.id}${selectionOrder(pid.id) ? `，已选第 ${selectionOrder(pid.id)} 项` : '，未选择'}`"
              @click="toggleInstance(pid.id)"
            >
              <div class="d-flex align-center ga-3">
                <span class="flex-grow-1">
                  <span class="d-block text-subtitle-1 text-wrap">
                    {{ pid.name || `Viewer ${pid.id}` }}
                  </span>
                  <span class="d-block text-caption text-medium-emphasis">
                    Viewer ID：{{ pid.id }}
                  </span>
                </span>
                <v-avatar v-if="selectionOrder(pid.id)" color="primary" size="28">
                  <span class="text-body-2 font-weight-bold">{{ selectionOrder(pid.id) }}</span>
                </v-avatar>
                <v-icon v-else icon="mdi-checkbox-blank-circle-outline" color="medium-emphasis" />
              </div>
              <div class="text-caption text-medium-emphasis text-wrap mt-2">
                <span v-for="(value, index) in pid.parameters" :key="index" class="me-2">
                  {{ pid.parameterNames[index] || `参数 ${index + 1}` }} {{ value }}
                </span>
              </div>
            </v-card>
          </v-col>
        </v-row>

        <v-empty-state
          v-else-if="!loading"
          icon="mdi-tune-variant"
          title="未发现 Viewer 实例"
          text="请确认下位机已注册 Viewer 实例，然后重新遍历。"
        />
      </v-card-text>

      <v-divider />
      <v-card-actions class="px-4 py-3">
        <span class="text-body-2" aria-live="polite">已选 {{ selectedIds.length }} / 4</span>
        <v-btn :disabled="busy || !selectedIds.length" @click="selectedIds = []">清空</v-btn>
        <v-spacer />
        <v-btn :disabled="saving" @click="updateDialog(false)">取消</v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :disabled="busy"
          :loading="saving"
          @click="applySelection"
        >
          确定
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
