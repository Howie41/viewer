<script setup lang="ts">
import { computed, ref } from 'vue'
import PidChannelActions from '@/components/pid/PidChannelActions.vue'
import PidChannelChart from '@/components/pid/PidChannelChart.vue'
import PidHistoryDialog from '@/components/pid/PidHistoryDialog.vue'
import ViewerInstanceDialog from '@/components/pid/PidInstanceDialog.vue'
import PidParametersDialog from '@/components/pid/PidParametersDialog.vue'
import { usePidMonitorPlayback } from '@/composables/usePidMonitorPlayback'
import { UNUSED_VIEWER_ID } from '@/protocol/pidProtocol'
import { usePidStore } from '@/stores/pid'
import { usePidMonitorPreferencesStore } from '@/stores/pidMonitorPreferences'
import { useToastStore } from '@/stores/toast'

const pidStore = usePidStore()
const preferences = usePidMonitorPreferencesStore()
const toast = useToastStore()
const refreshing = ref(false)
const { channels, hasActiveChannels, followRequest, setPaused, pauseAll, startAll } =
  usePidMonitorPlayback(() => pidStore.channels)
const combinedChannels = computed(() => channels.value.map(({ displayChannel }) => displayChannel))
const allPaused = computed(
  () =>
    hasActiveChannels.value &&
    channels.value.every(({ channel, paused }) => channel.viewerId === UNUSED_VIEWER_ID || paused),
)
const canConfigurePid = computed(() => pidStore.connected && !pidStore.requestPending)
const timeWindowMs = computed(() => Math.min(30_000, pidStore.historyDurationMs))
const fixedYAxisRange = computed(() =>
  preferences.yAxis.mode === 'fixed' ? preferences.yAxis : undefined,
)
const pidDialogOpen = ref(false)
const selectedChannelId = ref<number>()
const parametersDialogOpen = ref(false)
const selectedViewerId = ref<number>()

function getPidLabel(viewerId: number) {
  if (viewerId === UNUSED_VIEWER_ID) return '未使用（Viewer ID：0xFF）'
  const name = pidStore.getInstance(viewerId)?.name
  return `Viewer ID：${viewerId}${name ? ` · ${name}` : ''}`
}

function openPidSelector(channelId: number) {
  selectedChannelId.value = channelId
  pidDialogOpen.value = true
}

function openPidParameters(viewerId: number) {
  selectedViewerId.value = viewerId
  parametersDialogOpen.value = true
}

async function refreshChannels() {
  if (!canConfigurePid.value || refreshing.value) return
  refreshing.value = true
  try {
    await pidStore.selectChannels(pidStore.channels.map((channel) => channel.viewerId))
    toast.show('已重新设置监视通道', 'success')
  } catch (error) {
    toast.show(error instanceof Error ? error.message : '刷新监视通道失败', 'error')
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <v-container fluid class="pa-3">
    <div class="d-flex flex-wrap align-center ga-3 py-2 mb-2">
      <v-btn
        prepend-icon="mdi-play"
        variant="tonal"
        color="primary"
        :disabled="!hasActiveChannels"
        @click="startAll"
      >
        全部开始
      </v-btn>
      <v-btn
        prepend-icon="mdi-pause"
        variant="tonal"
        :disabled="!hasActiveChannels"
        @click="pauseAll"
      >
        全部暂停
      </v-btn>
      <PidHistoryDialog />
      <v-spacer />
      <v-btn
        icon="mdi-refresh"
        aria-label="刷新监视通道"
        title="刷新监视通道"
        variant="text"
        :disabled="!canConfigurePid"
        :loading="refreshing"
        @click="refreshChannels"
      />
    </div>

    <template v-if="preferences.layout === 'combined'">
      <PidChannelChart
        combined
        title="混合视图"
        subtitle="通道按颜色区分 · ref 虚线 · measure 实线"
        :channels="combinedChannels"
        :paused="allPaused"
        :follow-request="followRequest"
        :history-duration-ms="pidStore.historyDurationMs"
        :time-window-ms="timeWindowMs"
        :y-axis-range="fixedYAxisRange"
      />
      <v-row dense class="mt-2">
        <v-col v-for="{ channel, paused } in channels" :key="channel.id" cols="12" sm="6" lg="3">
          <v-card variant="tonal">
            <v-card-title class="d-flex align-center text-subtitle-1">
              通道 {{ channel.id }}
              <v-spacer />
              <PidChannelActions
                :channel-id="channel.id"
                :viewer-id="channel.viewerId"
                :enabled="canConfigurePid"
                @select-pid="openPidSelector"
                @tune-pid="openPidParameters"
              />
            </v-card-title>
            <v-card-subtitle class="pb-3">
              {{ getPidLabel(channel.viewerId) }}{{ paused ? ' · 已暂停' : '' }}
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
        <PidChannelChart
          :title="`通道 ${channel.id}`"
          :subtitle="getPidLabel(channel.viewerId)"
          :channels="[displayChannel]"
          :paused="paused"
          :follow-request="followRequest"
          :history-duration-ms="pidStore.historyDurationMs"
          :time-window-ms="timeWindowMs"
          :y-axis-range="fixedYAxisRange"
          @update:paused="setPaused(channel, $event)"
        >
          <template #actions>
            <PidChannelActions
              :channel-id="channel.id"
              :viewer-id="channel.viewerId"
              :enabled="canConfigurePid"
              @select-pid="openPidSelector"
              @tune-pid="openPidParameters"
            />
          </template>
        </PidChannelChart>
      </v-col>
    </v-row>
  </v-container>

  <ViewerInstanceDialog v-model="pidDialogOpen" :channel-id="selectedChannelId" />
  <PidParametersDialog v-model="parametersDialogOpen" :viewer-id="selectedViewerId" />
</template>
