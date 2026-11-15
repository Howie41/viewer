<script setup lang="ts">
import { UNUSED_PID_ID } from '@/protocol/pidProtocol'

defineProps<{
  channelId: number
  pidId: number
  enabled: boolean
}>()

const emit = defineEmits<{
  selectPid: [channelId: number]
  tunePid: [pidId: number]
}>()
</script>

<template>
  <v-btn
    icon="mdi-tune"
    :aria-label="`调节通道 ${channelId} 的 PID 参数`"
    title="调节 PID 参数"
    :disabled="!enabled || pidId === UNUSED_PID_ID"
    size="small"
    variant="text"
    @click="emit('tunePid', pidId)"
  />
  <v-btn
    icon="mdi-list-box-outline"
    :aria-label="`为通道 ${channelId} 选择 PID 实例`"
    title="选择 PID 实例"
    :disabled="!enabled"
    size="small"
    variant="text"
    @click="emit('selectPid', channelId)"
  />
</template>
