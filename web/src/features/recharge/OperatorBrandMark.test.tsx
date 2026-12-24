import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { OperatorBrandMark } from './OperatorBrandMark'

afterEach(cleanup)

/**
 * Every operator code `GET /v1/recharge/operators` can serve, taken from
 * `api/src/recharge/operators.ts`, against the logo file expected for it.
 */
const EXPECTED: ReadonlyArray<[code: string, name: string, logo: string]> = [
  ['RC', 'Jio', '/operators/jio.svg'],
  ['A', 'Airtel', '/operators/airtel-mark.svg'],
  ['V', 'Vi (Vodafone)', '/operators/vi.svg'],
  ['I', 'Vi (Idea)', '/operators/vi.svg'],
  ['BT', 'BSNL Top-up', '/operators/bsnl.png'],
  ['BR', 'BSNL Special Tariff', '/operators/bsnl.png'],
  ['ATV', 'Airtel Digital TV', '/operators/airtel-mark.svg'],
  ['STV', 'Sun Direct', '/operators/sun-direct.svg'],
  ['TTV', 'Tata Play', '/operators/tata-play.svg'],
  ['VTV', 'Videocon d2h', '/operators/d2h.png'],
  ['DTV', 'Dish TV', '/operators/dish-tv.svg'],
]

it.each(EXPECTED)('gives %s (%s) its own logo', (code, name, logo) => {
  const { container } = render(<OperatorBrandMark code={code} name={name} />)
  const img = container.querySelector('img')
  expect(img).toHaveAttribute('src', logo)
})

it('never contributes to the accessible name of the control around it', () => {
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
