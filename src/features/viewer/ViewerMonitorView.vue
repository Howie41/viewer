<script setup lang="ts">
import { computed, ref } from 'vue'
import ViewerChannelActions from '@/features/viewer/components/ViewerChannelActions.vue'
import ViewerChannelChart from '@/features/viewer/components/ViewerChannelChart.vue'
import ViewerToolbar from '@/features/viewer/components/ViewerToolbar.vue'
import ViewerObjectDialog from '@/features/viewer/components/ViewerObjectDialog.vue'
import ViewerParametersDialog from '@/features/viewer/components/ViewerParametersDialog.vue'
import { useViewerMonitorPlayback } from '@/features/viewer/composables/useViewerMonitorPlayback'
import { UNUSED_OBJECT_ID } from '@/protocol/viewerProtocol'
import { useViewerStore } from '@/stores/viewer'
import { useViewerMonitorPreferencesStore } from '@/stores/viewerMonitorPreferences'
import { useToastStore } from '@/stores/toast'

defineProps<{ active: boolean }>()

const viewerStore = useViewerStore()
const preferences = useViewerMonitorPreferencesStore()
const toast = useToastStore()
const refreshing = ref(false)
const { channels, hasActiveChannels, followRequest, setPaused, pauseAll, startAll } =
  useViewerMonitorPlayback(() => viewerStore.channels)
const combinedChannels = computed(() => channels.value.map(({ displayChannel }) => displayChannel))
const allPaused = computed(
  () =>
    hasActiveChannels.value &&
    channels.value.every(({ channel, paused }) => channel.objectId === UNUSED_OBJECT_ID || paused),
)
const canConfigureObject = computed(() => viewerStore.connected && !viewerStore.requestPending)
const timeWindowMs = computed(() => Math.min(30_000, viewerStore.historyDurationMs))
const fixedYAxisRange = computed(() =>
  preferences.yAxis.mode === 'fixed' ? preferences.yAxis : undefined,
)
const objectDialogOpen = ref(false)
const parametersDialogOpen = ref(false)
const selectedObjectId = ref<number>()

function getObjectLabel(objectId: number) {
  if (objectId === UNUSED_OBJECT_ID) return '未使用（监视对象 ID：0xFF）'
  const name = viewerStore.getObject(objectId)?.name
  return `监视对象 ID：${objectId}${name ? ` · ${name}` : ''}`
}

function openObjectParameters(objectId: number) {
  selectedObjectId.value = objectId
  parametersDialogOpen.value = true
}

async function refreshChannels() {
  if (!canConfigureObject.value || refreshing.value) return
  refreshing.value = true
  try {
    await viewerStore.selectChannels(viewerStore.channels.map((channel) => channel.objectId))
    toast.show('已重新设置监视通道', 'success')
  } catch (error) {
    toast.show(error instanceof Error ? error.message : '刷新监视通道失败', 'error')
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <Teleport to="#workspace-tools">
    <div v-show="active">
      <ViewerToolbar
        :has-active-channels="hasActiveChannels"
        :all-paused="allPaused"
        :can-configure="canConfigureObject"
        :refreshing="refreshing"
        @start="startAll"
        @pause="pauseAll"
        @select="objectDialogOpen = true"
        @refresh="refreshChannels"
      />
    </div>
  </Teleport>
  <v-container fluid class="pa-3">
    <template v-if="preferences.layout === 'combined'">
      <ViewerChannelChart
        combined
        title="混合视图"
        subtitle="通道按颜色区分 · ref 虚线 · measure 实线"
        :channels="combinedChannels"
        :paused="allPaused"
        :follow-request="followRequest"
        :history-duration-ms="viewerStore.historyDurationMs"
        :time-window-ms="timeWindowMs"
        :y-axis-range="fixedYAxisRange"
      />
      <v-row dense class="mt-2">
        <v-col v-for="{ channel, paused } in channels" :key="channel.id" cols="12" sm="6" lg="3">
          <v-card variant="tonal">
            <v-card-title class="d-flex align-center text-subtitle-1">
              通道 {{ channel.id }}
              <v-spacer />
              <ViewerChannelActions
                :channel-id="channel.id"
                :object-id="channel.objectId"
                :enabled="canConfigureObject"
                @tune-object="openObjectParameters"
              />
            </v-card-title>
            <v-card-subtitle class="pb-3">
              {{ getObjectLabel(channel.objectId) }}{{ paused ? ' · 已暂停' : '' }}
            </v-card-subtitle>
          </v-card>
        </v-col>
      </v-row>
    </template>

    <v-row v-else dense>
      <v-col
        v-for="{ channel, displayChannel, paused } in channels"
        :key="channel.id"
        cols="12"
        md="6"
      >
        <ViewerChannelChart
          :title="`通道 ${channel.id}`"
          :subtitle="getObjectLabel(channel.objectId)"
          :channels="[displayChannel]"
          :paused="paused"
          :follow-request="followRequest"
          :history-duration-ms="viewerStore.historyDurationMs"
          :time-window-ms="timeWindowMs"
          :y-axis-range="fixedYAxisRange"
          @update:paused="setPaused(channel, $event)"
        >
          <template #actions>
            <ViewerChannelActions
              :channel-id="channel.id"
              :object-id="channel.objectId"
              :enabled="canConfigureObject"
              @tune-object="openObjectParameters"
            />
          </template>
        </ViewerChannelChart>
      </v-col>
    </v-row>
  </v-container>

  <ViewerObjectDialog v-model="objectDialogOpen" />
  <ViewerParametersDialog v-model="parametersDialogOpen" :object-id="selectedObjectId" />
</template>
