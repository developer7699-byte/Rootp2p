import { cn } from '@/lib/utils'

interface Brand {
  /** Brand colour, used as the tile background. */
  bg: string
  /** One to three letters drawn on the tile. */
  mark: string
}

/**
 * Keyed by operator code, never by name. The codes are the vendor's stable
 * vocabulary (`api/src/recharge/operators.ts`); the names are display text and
 * can be reworded without anyone thinking to update a colour table.
 *
 * Two brands carry two codes each, and they are handled differently on purpose:
 *
 * **BSNL** sells a talk-time top-up (`BT`) and a special tariff voucher (`BR`).
 * One brand, two products — so they share a mark and colour, and the operator's
 * name carries the difference.
 *
 * **Vi** is still two networks, Vodafone (`V`) and Idea (`I`). These get the two
 * predecessor brands' colours rather than one Vi red, because only the customer
 * knows which network their number sits on and a colour difference is the
 * fastest way to tell the two rows apart at a glance.
 *
 * These are flat colour tiles with a letterform, not the operators' logos: the
 * artwork is trademarked, and the page's CSP forbids fetching it anyway.
 */
const BRANDS: Record<string, Brand> = {
  // Mobile
  RC: { bg: '#0A2885', mark: 'Jio' },
  A: { bg: '#E40000', mark: 'A' },
  V: { bg: '#E60000', mark: 'Vi' },
  I: { bg: '#F2A900', mark: 'Vi' },
  BT: { bg: '#004B93', mark: 'B' },
  BR: { bg: '#004B93', mark: 'B' },

  // DTH
  ATV: { bg: '#E40000', mark: 'A' },
  STV: { bg: '#D81F26', mark: 'S' },
  TTV: { bg: '#5A2D82', mark: 'T' },
  VTV: { bg: '#E5006D', mark: 'd2h' },
  DTV: { bg: '#EE7623', mark: 'D' },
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
  const brand = BRANDS[code]
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: brand?.bg ?? '#64748B' }}
      className={cn(
        'shrink-0 w-7 h-7 rounded-lg grid place-items-center text-white font-black',
        // Three characters ("Jio", "d2h") need to be smaller than one.
        (brand?.mark ?? '').length > 2 ? 'text-[8px]' : 'text-[11px]',
        className,
      )}
    >
      {brand?.mark ?? name.slice(0, 1).toUpperCase()}
    </span>
  )
}
