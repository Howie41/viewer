<script setup lang="ts">
import { ref } from 'vue'
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'

defineProps<{ count: number }>()
const emit = defineEmits<{ confirm: [] }>()
const open = ref(false)

function confirmClear() {
  emit('confirm')
  open.value = false
}
</script>

<template>
  <v-dialog v-model="open" max-width="400">
    <template #activator="{ props: activatorProps }">
      <v-btn
        v-tooltip:bottom="'清空日志'"
        v-bind="activatorProps"
        icon="mdi-delete-sweep-outline"
        aria-label="清空日志"
        variant="text"
        :disabled="!count"
      />
    </template>
    <v-card>
      <DraggableDialogTitle>清空日志</DraggableDialogTitle>
      <v-card-text>确定清空全部 {{ count }} 条调试日志吗？此操作无法撤销。</v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="open = false">取消</v-btn>
        <v-btn color="error" variant="flat" :disabled="!count" @click="confirmClear"
          >确认清空</v-btn
        >
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
