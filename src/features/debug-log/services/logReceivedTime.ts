const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function calendarDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

/** 按本地日历日期呈现接收时间，不将一天固定视为经过的 24 小时。 */
export function formatLogReceivedTime(receivedAt: number, now = Date.now()) {
  const received = new Date(receivedAt)
  const days = calendarDay(new Date(now)) - calendarDay(received)
  const day =
    days === 0 ? '今天' : days === 1 ? '昨天' : days > 1 ? `${days} 天前` : `${-days} 天后`
  return `${day} ${timeFormatter.format(received)}`
}
