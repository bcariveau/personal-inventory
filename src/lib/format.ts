const CURRENCY_KEY = 'pi.currency'

export function getCurrency(): string {
  try {
    return localStorage.getItem(CURRENCY_KEY) || 'USD'
  } catch {
    return 'USD'
  }
}

export function setCurrency(code: string) {
  try {
    localStorage.setItem(CURRENCY_KEY, code)
  } catch {
    /* ignore */
  }
}

export function formatPrice(n: number | undefined): string {
  if (n === undefined || Number.isNaN(n)) return ''
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: getCurrency() }).format(n)
  } catch {
    return n.toFixed(2)
  }
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00:00')
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString()
}
