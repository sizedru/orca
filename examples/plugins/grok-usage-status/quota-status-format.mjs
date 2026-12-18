export function percent(value) {
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function validPercent(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

export function countdown(value, now) {
  const target = Date.parse(value)
  if (!Number.isFinite(target)) {
    return null
  }
  const seconds = Math.max(0, Math.ceil((target - now) / 1000))
  if (seconds < 60) {
    return `${seconds}с`
  }
  const totalMinutes = Math.ceil(seconds / 60)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return `${days}д ${hours}ч ${String(minutes).padStart(2, '0')}м`
  }
  if (hours > 0) {
    return `${hours}ч ${String(minutes).padStart(2, '0')}м`
  }
  return `${minutes}м`
}
