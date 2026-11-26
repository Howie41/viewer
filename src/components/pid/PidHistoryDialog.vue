<script setup lang="ts">
import { ref } from 'vue'
import DraggableDialogTitle from '@/components/DraggableDialogTitle.vue'
import { usePidHistoryStore } from '@/stores/pidHistory'
import { useToastStore } from '@/stores/toast'

const open = ref(false)
const history = usePidHistoryStore()
const toast = useToastStore()

async function copyParameters(record: (typeof history.records)[number]) {
  const label = `「${record.name || '空名称'}」`
  try {
    await navigator.clipboard.writeText(JSON.stringify(record, null, 2))
    toast.show(`已复制 ${label} 的参数`, 'success')
  } catch {
    toast.show(`无法复制 ${label} 的参数`, 'error')
  }
}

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
  const count = history.records.length
  const undo = history.clear()
  if (!undo) return
  toast.show(
    history.errorMessage || `已清空 ${count} 条 参数历史记录`,
    history.errorMessage ? 'warning' : 'success',
    {
      label: '撤销',
      run: () => {
        const restored = undo()
        if (!restored) {
          toast.show('原记录已有同名新记录，已保留当前记录')
          return
        }
        toast.show(
          history.errorMessage || `已恢复 ${restored} 条 参数历史记录`,
          history.errorMessage ? 'warning' : 'success',
        )
      },
    },
  )
}
</script>

<template>
  <v-dialog v-model="open" max-width="960" scrollable>
    <template #activator="{ props: activatorProps }">
      <v-btn
        v-bind="activatorProps"
        icon="mdi-history"
        aria-label="参数历史记录"
        title="参数历史记录"
        size="small"
        variant="text"
      />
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
              <th scope="col">实例名称</th>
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
                  icon="mdi-content-copy"
                  :aria-label="`复制实例 ${record.name || '（空名称）'} 的参数`"
                  title="复制参数"
                  size="small"
                  variant="text"
                  @click="copyParameters(record)"
                />
                <v-btn
                  icon="mdi-delete-outline"
                  :aria-label="`删除实例 ${record.name || '（空名称）'} 的记录`"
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
          @click="clearRecords"
        >
          清空历史
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
