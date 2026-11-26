<script setup lang="ts">
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { computed, ref } from 'vue'
import { usePidStore } from '@/stores/pid'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  modelValue: boolean
  channelId?: number
}>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const pidStore = usePidStore()
const loading = ref(false)
const saving = ref(false)
const toast = useToastStore()

const selectedChannel = computed(() =>
  pidStore.channels.find((channel) => channel.id === props.channelId),
)

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function assignedChannelId(viewerId: number) {
  return pidStore.channels.find(
    (channel) => channel.id !== props.channelId && channel.viewerId === viewerId,
  )?.id
}

function isAssignedElsewhere(viewerId: number) {
  return assignedChannelId(viewerId) !== undefined
}

function updateDialog(value: boolean) {
  if (!value && saving.value) return
  emit('update:modelValue', value)
}

async function refreshViewerInstances(notify = false) {
  if (!pidStore.connected || loading.value || pidStore.requestPending) return

  loading.value = true
  try {
    await pidStore.discoverViewerInstances()
    if (notify) toast.show('已刷新 Viewer 实例', 'success')
  } catch (error) {
    toast.show(getErrorMessage(error), 'error')
  } finally {
    loading.value = false
  }
}

async function selectViewerInstance(viewerId: number) {
  const channel = selectedChannel.value
  if (
    !channel ||
    !pidStore.connected ||
    loading.value ||
    saving.value ||
    pidStore.requestPending ||
    isAssignedElsewhere(viewerId)
  )
    return
  if (channel.viewerId === viewerId) {
    updateDialog(false)
    return
  }

  saving.value = true
  const name = pidStore.getInstance(viewerId)?.name || '空名称'
  try {
    const viewerIds = pidStore.channels.map((item) =>
      item.id === channel.id ? viewerId : item.viewerId,
    )
    await pidStore.selectChannels(viewerIds)
    toast.show(`监视通道已绑定实例「${name}」`, 'success')
    emit('update:modelValue', false)
  } catch (error) {
    toast.show(`绑定实例「${name}」失败：${getErrorMessage(error)}`, 'error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    :persistent="saving"
    max-width="560"
    scrollable
    @update:model-value="updateDialog"
  >
    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>选择通道 {{ channelId }} 的 Viewer 实例</span>
        <v-spacer />
        <v-btn
          icon="mdi-refresh"
          aria-label="重新遍历 Viewer 实例"
          title="重新遍历 Viewer 实例"
          :disabled="saving || !pidStore.connected || pidStore.requestPending"
          :loading="loading"
          size="small"
          variant="text"
          @click="refreshViewerInstances(true)"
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
        <v-list v-if="pidStore.instances.length" lines="three">
          <v-list-item
            v-for="pid in pidStore.instances"
            :key="pid.id"
            :active="selectedChannel?.viewerId === pid.id"
            :disabled="
              loading ||
              saving ||
              !pidStore.connected ||
              pidStore.requestPending ||
              isAssignedElsewhere(pid.id)
            "
            color="primary"
            rounded="lg"
            @click="selectViewerInstance(pid.id)"
          >
            <template #prepend>
              <v-avatar color="primary" size="36" variant="tonal">
                {{ pid.id }}
              </v-avatar>
            </template>

            <v-list-item-title>{{ pid.name || `Viewer ${pid.id}` }}</v-list-item-title>
            <v-list-item-subtitle class="text-wrap">
              Viewer ID：{{ pid.id }}
              <span v-for="(value, index) in pid.parameters" :key="index" class="ms-2">
                {{ pid.parameterNames[index] || `参数 ${index + 1}` }} {{ value }}
              </span>
              <template v-if="isAssignedElsewhere(pid.id)">
                · 已由通道 {{ assignedChannelId(pid.id) }} 使用
              </template>
            </v-list-item-subtitle>

            <template #append>
              <v-icon
                v-if="selectedChannel?.viewerId === pid.id"
                icon="mdi-check-circle"
                color="primary"
              />
            </template>
          </v-list-item>
        </v-list>

        <v-empty-state
          v-else-if="!loading"
          icon="mdi-tune-variant"
          title="未发现 Viewer 实例"
          text="请确认下位机已注册 Viewer 实例，然后重新遍历。"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>
