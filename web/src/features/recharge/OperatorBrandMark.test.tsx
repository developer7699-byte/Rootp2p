import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { OperatorBrandMark } from './OperatorBrandMark'

afterEach(cleanup)

/**
 * Every operator code `GET /v1/recharge/operators` can serve, taken from
 * `api/src/recharge/operators.ts`, against the letterform expected for it.
 *
 * Pinned here because the failure is silent: an operator added to the backend
 * table with no brand entry still renders, as an unlabelled grey tile, and
 * nothing else in the suite would notice.
 */
const EXPECTED: ReadonlyArray<[code: string, name: string, mark: string]> = [
  ['RC', 'Jio', 'Jio'],
  ['A', 'Airtel', 'A'],
  ['V', 'Vi (Vodafone)', 'Vi'],
  ['I', 'Vi (Idea)', 'Vi'],
  ['BT', 'BSNL Top-up', 'B'],
  ['BR', 'BSNL Special Tariff', 'B'],
  ['ATV', 'Airtel Digital TV', 'A'],
  ['STV', 'Sun Direct', 'S'],
  ['TTV', 'Tata Play', 'T'],
  ['VTV', 'Videocon d2h', 'd2h'],
  ['DTV', 'Dish TV', 'D'],
]

it.each(EXPECTED)('gives %s (%s) its own brand mark', (code, name, mark) => {
  const { container } = render(<OperatorBrandMark code={code} name={name} />)
  const tile = container.querySelector('span')
  expect(tile).toHaveTextContent(mark)
  // A brand entry, not the grey fallback.
  expect(tile).not.toHaveStyle({ backgroundColor: '#64748B' })
})

it('never contributes to the accessible name of the control around it', () => {
  // The operator picker's buttons are matched by exact name — `/^Jio$/` in
  // RechargePage.test.tsx. A tile that joined the accessible name would read
  // as "Jio Jio" to a screen reader and break every one of those assertions.
  render(
    <button type="button">
      <OperatorBrandMark code="RC" name="Jio" />
      <span>Jio</span>
    </button>,
  )
  expect(screen.getByRole('button')).toHaveAccessibleName('Jio')
})

it('falls back to an initial rather than an empty tile for an unknown code', () => {
  const { container } = render(
    <OperatorBrandMark code="ZZZ" name="Some New Operator" />,
  )
  expect(container.querySelector('span')).toHaveTextContent('S')
})
