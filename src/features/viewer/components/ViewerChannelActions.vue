<script setup lang="ts">
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'

defineProps<{
  channelId: number
  objectId: number
  enabled: boolean
}>()

const emit = defineEmits<{
  tuneObject: [objectId: number]
}>()
</script>

<template>
  <v-btn
    icon="mdi-tune"
    :aria-label="`调节通道 ${channelId} 的参数`"
    title="调节参数"
    :disabled="!enabled || objectId === UNUSED_OBJECT_ID"
    size="small"
    variant="text"
    @click="emit('tuneObject', objectId)"
  />
</template>
