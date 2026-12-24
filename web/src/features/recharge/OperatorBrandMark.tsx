import { cn } from '@/lib/utils'

/**
 * Local copies of the operators' own marks, fetched once from Wikimedia
 * Commons and served from `/operators/`. The page never hotlinks a logo.
 *
 * Keyed by operator code. BSNL's two products and Vi's two networks share a
 * brand mark; the operator name beside the tile is what tells the products
 * apart.
 */
const LOGOS: Record<string, string> = {
  RC: '/operators/jio.svg',
  A: '/operators/airtel-mark.svg',
  V: '/operators/vi.svg',
  I: '/operators/vi.svg',
  BT: '/operators/bsnl.png',
  BR: '/operators/bsnl.png',
  ATV: '/operators/airtel-mark.svg',
  STV: '/operators/sun-direct.svg',
  TTV: '/operators/tata-play.svg',
  VTV: '/operators/d2h.png',
  DTV: '/operators/dish-tv.svg',
}

/** Wordmarks, which disappear if they are squeezed into a square icon tile. */
const WORDMARK = new Set(['STV', 'TTV', 'DTV'])

export function operatorMarkIsWide(code: string): boolean {
  return WORDMARK.has(code)
}

const FALLBACK_BG: Record<string, string> = {
  RC: '#0A2885',
  A: '#E40000',
  V: '#E60000',
  I: '#F2A900',
  BT: '#004B93',
  BR: '#004B93',
}

/**
 * The brand tile shown beside an operator's name.
 *
 * Always `aria-hidden`: the name sits next to it as real text, so the tile is
 * decoration, and letting it into the accessible name would turn "Jio" into
 * "Jio Jio" for a screen reader.
 */
export function OperatorBrandMark({
  code,
  name,
  className,
}: {
  code: string
  name: string
  className?: string
}) {
  const logo = LOGOS[code]
  if (logo) {
    const wide = WORDMARK.has(code)
    return (
      <span
        aria-hidden="true"
        className={cn(
          'shrink-0 bg-white grid place-items-center overflow-hidden ring-1 ring-black/5',
          wide ? 'h-7 w-[3.25rem] rounded-md' : 'w-7 h-7 rounded-lg',
          className,
        )}
      >
        <img
          src={logo}
          alt=""
          className={cn('w-full h-full object-contain', wide ? 'px-1 py-0.5' : 'p-[2px]')}
        />
      </span>
    )
  }

  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: FALLBACK_BG[code] ?? '#64748B' }}
      className={cn(
        'shrink-0 w-7 h-7 rounded-lg grid place-items-center text-white font-black text-[11px]',
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}
