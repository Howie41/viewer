<script setup lang="ts">
import { computed, ref } from 'vue'
import { useDisplay } from 'vuetify'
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

const { mdAndUp } = useDisplay()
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
const timeWindowMs = computed(() => Math.min(10_000, viewerStore.historyDurationMs))
const objectDialogOpen = ref(false)
const parametersDialogOpen = ref(false)
const selectedObjectId = ref<number>()

function getChannelTitle(channelId: number, objectId: number) {
  const name = viewerStore.getObject(objectId)?.name
  return name ? `通道 ${channelId} - ${name}` : `通道 ${channelId}`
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
  <v-container fluid class="monitor-panel pa-3" :class="{ 'monitor-panel--wide': mdAndUp }">
    <template v-if="preferences.layout === 'combined'">
      <ViewerChannelChart
        combined
        :fill-height="mdAndUp"
        title="混合视图"
        :channels="combinedChannels"
        :paused="allPaused"
        :follow-request="followRequest"
        :history-duration-ms="viewerStore.historyDurationMs"
        :time-window-ms="timeWindowMs"
      />
      <v-row dense class="monitor-channel-list mt-2">
        <v-col v-for="{ channel } in channels" :key="channel.id" cols="12" sm="6" lg="3">
          <v-card variant="tonal">
            <v-card-title class="d-flex align-center text-subtitle-1">
              {{ getChannelTitle(channel.id, channel.objectId) }}
              <v-spacer />
              <ViewerChannelActions
                :channel-id="channel.id"
                :object-id="channel.objectId"
                :enabled="canConfigureObject"
                @tune-object="openObjectParameters"
              />
            </v-card-title>
          </v-card>
        </v-col>
      </v-row>
    </template>

    <v-row v-else dense class="monitor-grid">
      <v-col
        v-for="{ channel, displayChannel, paused } in channels"
        :key="channel.id"
        class="monitor-chart-cell"
        cols="12"
        md="6"
      >
        <ViewerChannelChart
          :fill-height="mdAndUp"
          :title="getChannelTitle(channel.id, channel.objectId)"
          :channels="[displayChannel]"
          :paused="paused"
          :follow-request="followRequest"
          :history-duration-ms="viewerStore.historyDurationMs"
          :time-window-ms="timeWindowMs"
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

<style scoped>
.monitor-panel--wide {
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--v-layout-top, 0px) - var(--v-layout-bottom, 0px));
  min-height: 480px;
}
.monitor-panel--wide .monitor-grid {
  flex: 1;
  min-height: 0;
}
.monitor-panel--wide .monitor-grid > .monitor-chart-cell {
  display: flex;
  flex-direction: column;
  height: 50%;
  min-height: 0;
}
.monitor-panel--wide .monitor-channel-list {
  flex: 0 0 auto;
}
</style>
