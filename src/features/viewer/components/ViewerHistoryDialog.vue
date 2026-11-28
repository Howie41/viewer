<script setup lang="ts">
import { ref } from 'vue'
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { useViewerHistoryStore } from '@/stores/viewerHistory'
import { useToastStore } from '@/stores/toast'

const open = ref(false)
const clearDialogOpen = ref(false)
const history = useViewerHistoryStore()
const toast = useToastStore()

function removeRecord(name: string) {
  const undo = history.remove(name)
  if (!undo) return
  const label = `「${name || '空名称'}」`
  toast.show(
    history.errorMessage ? `${label}：${history.errorMessage}` : `已删除 ${label} 的历史记录`,
    history.errorMessage ? 'warning' : 'success',
    {
      label: '撤销',
      run: () => {
        if (!undo()) {
          toast.show(`${label} 已有新记录，已保留当前记录`)
          return
        }
        toast.show(
          history.errorMessage ? `${label}：${history.errorMessage}` : `已恢复 ${label} 的历史记录`,
          history.errorMessage ? 'warning' : 'success',
        )
      },
    },
  )
}

function clearRecords() {
  clearDialogOpen.value = false
  const count = history.records.length
  if (!count) return
  history.clear()
  toast.show(
    history.errorMessage || `已清空 ${count} 条参数历史记录`,
    history.errorMessage ? 'warning' : 'success',
  )
}
</script>

<template>
  <v-dialog v-model="open" max-width="960" scrollable>
    <template #activator="{ props: activatorProps }">
      <v-btn
        v-tooltip:bottom="'参数历史记录'"
        v-bind="activatorProps"
        icon
        :aria-label="`参数历史记录，共 ${history.records.length} 条`"
        variant="text"
      >
        <v-badge
          :model-value="history.records.length > 0"
          :content="history.records.length"
          :label="`已保存 ${history.records.length} 条参数历史记录`"
          color="primary"
          floating
        >
          <v-icon icon="mdi-history" />
        </v-badge>
      </v-btn>
    </template>

    <v-card>
      <DraggableDialogTitle class="d-flex align-center">
        <span>参数历史记录</span>
        <v-spacer />
        <v-btn
          icon="mdi-close"
          aria-label="关闭"
          size="small"
          variant="text"
          @click="open = false"
        />
      </DraggableDialogTitle>
      <v-card-text>
        <v-alert v-if="history.errorMessage" class="mb-4" type="warning" variant="tonal">
          {{ history.errorMessage }}
        </v-alert>
        <v-table v-if="history.records.length" density="compact">
          <thead>
            <tr>
              <th scope="col">监视对象名称</th>
              <th v-for="index in 5" :key="index" scope="col">参数 {{ index }}</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="record in history.records" :key="record.name">
              <td>{{ record.name || '（空名称）' }}</td>
              <td v-for="index in 5" :key="index">
                <template v-if="record.parameters[index - 1] !== undefined">
                  <div class="text-caption text-medium-emphasis">
                    {{ record.parameterNames[index - 1] || `参数 ${index}` }}
                  </div>
                  {{ record.parameters[index - 1] }}
                </template>
                <span v-else>—</span>
              </td>
              <td class="text-no-wrap">
                <v-btn
                  icon="mdi-delete-outline"
                  :aria-label="`删除监视对象 ${record.name || '（空名称）'} 的记录`"
                  title="删除记录"
                  size="small"
                  variant="text"
                  @click="removeRecord(record.name)"
                />
              </td>
            </tr>
          </tbody>
        </v-table>
        <p v-else class="text-medium-emphasis">暂无 参数历史记录</p>
      </v-card-text>
      <v-card-actions>
        <v-btn
          color="error"
          variant="text"
          :disabled="!history.records.length"
          @click="clearDialogOpen = true"
        >
          清空历史
        </v-btn>
      </v-card-actions>
      <v-dialog v-model="clearDialogOpen" max-width="400">
        <v-card>
          <DraggableDialogTitle>清空历史</DraggableDialogTitle>
          <v-card-text
            >确定清空全部
            {{ history.records.length }} 条参数历史记录吗？此操作无法撤销。</v-card-text
          >
          <v-card-actions>
            <v-spacer />
            <v-btn variant="text" @click="clearDialogOpen = false">取消</v-btn>
            <v-btn
              color="error"
              variant="flat"
              :disabled="!history.records.length"
              @click="clearRecords"
              >确认清空</v-btn
            >
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-card>
  </v-dialog>
</template>
