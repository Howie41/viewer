<script setup lang="ts">
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { computed, ref, watch } from 'vue'
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'
import { useViewerStore } from '@/stores/viewer'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const viewerStore = useViewerStore()
const toast = useToastStore()
const loading = ref(false)
const saving = ref(false)
const selectedIds = ref<number[]>([])
const selectionLimit = 4
const busy = computed(
  () => loading.value || saving.value || !viewerStore.connected || viewerStore.requestPending,
)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      selectedIds.value = [
        ...new Set(
          viewerStore.channels
            .map((channel) => channel.objectId)
            .filter((objectId) => objectId !== UNUSED_OBJECT_ID),
        ),
      ]
    }
  },
  { immediate: true },
)

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function selectionOrder(objectId: number) {
  return selectedIds.value.indexOf(objectId) + 1
}

function objectDisabled(objectId: number) {
  return busy.value || (!selectionOrder(objectId) && selectedIds.value.length >= selectionLimit)
}

function toggleObject(objectId: number) {
  if (busy.value) return
  const index = selectedIds.value.indexOf(objectId)
  if (index !== -1) selectedIds.value.splice(index, 1)
  else if (selectedIds.value.length < selectionLimit) selectedIds.value.push(objectId)
}

function updateDialog(value: boolean) {
  if (!value && saving.value) return
  emit('update:modelValue', value)
}

async function refreshObjects() {
  if (busy.value) return
  loading.value = true
  try {
    await viewerStore.discoverObjects()
    selectedIds.value = selectedIds.value.filter((id) => viewerStore.getObject(id))
    toast.show('已刷新监视对象', 'success')
  } catch (error) {
    toast.show(getErrorMessage(error), 'error')
  } finally {
    loading.value = false
  }
}

async function applySelection() {
  if (busy.value) return
  const objectIds = [...selectedIds.value]
  while (objectIds.length < selectionLimit) objectIds.push(UNUSED_OBJECT_ID)
  saving.value = true
  try {
    await viewerStore.selectChannels(objectIds)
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
        <span>选择监视对象</span>
        <v-spacer />
        <v-btn
          icon="mdi-refresh"
          aria-label="重新遍历监视对象"
          title="重新遍历监视对象"
          :disabled="saving || !viewerStore.connected || viewerStore.requestPending"
          :loading="loading"
          size="small"
          variant="text"
          @click="refreshObjects"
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
            v-for="(objectId, index) in selectedIds"
            :key="objectId"
            color="primary"
            :closable="!busy"
            @click:close="toggleObject(objectId)"
          >
            通道 {{ index }} · {{ viewerStore.getObject(objectId)?.name || `监视对象 ${objectId}` }}
          </v-chip>
          <span v-if="!selectedIds.length" class="text-body-2 text-medium-emphasis">
            未选择监视对象
          </span>
        </div>

        <v-row v-if="viewerStore.objects.length" dense>
          <v-col v-for="object in viewerStore.objects" :key="object.id" cols="12" sm="6">
            <v-card
              tag="button"
              type="button"
              class="w-100 h-100 pa-4 text-start"
              :variant="selectionOrder(object.id) ? 'tonal' : 'outlined'"
              :color="selectionOrder(object.id) ? 'primary' : undefined"
              :disabled="objectDisabled(object.id)"
              :aria-disabled="objectDisabled(object.id)"
              :tabindex="objectDisabled(object.id) ? -1 : 0"
              :aria-pressed="selectionOrder(object.id) > 0"
              :aria-label="`${object.name || `监视对象 ${object.id}`}，监视对象 ID ${object.id}${selectionOrder(object.id) ? `，已选第 ${selectionOrder(object.id)} 项` : '，未选择'}`"
              @click="toggleObject(object.id)"
            >
              <div class="d-flex align-center ga-3">
                <span class="flex-grow-1">
                  <span class="d-block text-subtitle-1 text-wrap">
                    {{ object.name || `监视对象 ${object.id}` }}
                  </span>
                  <span class="d-block text-caption text-medium-emphasis">
                    监视对象 ID：{{ object.id }}
                  </span>
                </span>
                <v-avatar v-if="selectionOrder(object.id)" color="primary" size="28">
                  <span class="text-body-2 font-weight-bold">{{ selectionOrder(object.id) }}</span>
                </v-avatar>
                <v-icon v-else icon="mdi-checkbox-blank-circle-outline" color="medium-emphasis" />
              </div>
              <div class="text-caption text-medium-emphasis text-wrap mt-2">
                <span v-for="(value, index) in object.parameters" :key="index" class="me-2">
                  {{ object.parameterNames[index] || `参数 ${index + 1}` }} {{ value }}
                </span>
              </div>
            </v-card>
          </v-col>
        </v-row>

        <v-empty-state
          v-else-if="!loading"
          icon="mdi-tune-variant"
          title="未发现监视对象"
          text="请确认下位机已注册监视对象，然后重新遍历。"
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
