export function formatGold(value: number): string {
  return value.toFixed(1)
}

export function formatPrice(value: number): string {
  if (value >= 10000) return `${(value / 10000).toFixed(2)}万`
  return `${value}`
}

export function formatPercent(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`
}

export function formatCount(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`
}
