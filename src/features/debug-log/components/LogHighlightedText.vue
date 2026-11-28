<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ text: string; query: string }>()
const parts = computed(() => {
  const { text, query } = props
  if (!query) return [{ text, matched: false }]
  const keyword = query.toLowerCase()
  const normalized = text.toLowerCase()
  // 大小写转换可能扩展字符（例如 İ），映射回原文位置以保留日志内容。
  const starts: number[] = []
  const ends: number[] = []
  if (normalized.length !== text.length) {
    let originalOffset = 0
    for (const character of text) {
      const length = character.toLowerCase().length
      for (let index = 0; index < length; index++) {
        starts.push(originalOffset)
        ends.push(originalOffset + character.length)
      }
      originalOffset += character.length
    }
  }
  const result: { text: string; matched: boolean }[] = []
  let offset = 0
  let match = normalized.indexOf(keyword)
  while (match !== -1) {
    const start = starts[match] ?? match
    const end = ends[match + keyword.length - 1] ?? match + keyword.length
    if (start > offset) result.push({ text: text.slice(offset, start), matched: false })
    if (end > offset) result.push({ text: text.slice(Math.max(offset, start), end), matched: true })
    offset = Math.max(offset, end)
    match = normalized.indexOf(keyword, match + keyword.length)
  }
  if (offset < text.length) result.push({ text: text.slice(offset), matched: false })
  return result
})
</script>

<template>
  <span
    v-for="(part, index) in parts"
    :key="index"
    :class="{ 'text-primary rounded-sm log-match': part.matched }"
    >{{ part.text }}</span
  >
</template>

<style scoped>
.log-match {
  background-color: rgba(var(--v-theme-primary), 0.16);
}
</style>
