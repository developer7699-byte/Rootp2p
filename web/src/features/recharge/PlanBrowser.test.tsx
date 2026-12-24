import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlanBrowser } from './PlanBrowser'
import type { PlanCategory } from './recharge-adapter'

const CATEGORIES: PlanCategory[] = [
  {
    name: 'Recommended Packs',
    plans: [
      {
        amountInr: '348.00',
        validity: '28 days',
        description: 'DATA : Unlimited 4G+5G | CALLS : Unlimited',
      },
      { amountInr: '19.00', validity: '1 day', description: 'DATA : 1 GB' },
    ],
  },
  {
    name: 'Truly Unlimited',
    plans: [
      {
        amountInr: '1099.00',
        validity: '84 days',
        description: 'DATA : Unlimited 4G+5G | SMS : 100/day',
      },
    ],
  },
]

function mount(onPick = vi.fn()) {
  render(
    <PlanBrowser categories={CATEGORIES} selectedAmount="" onPick={onPick} />,
  )
  return onPick
}

describe('PlanBrowser', () => {
  it('opens on the vendor first category and switches on tap', async () => {
    const user = userEvent.setup()
    mount()

    expect(screen.getByRole('button', { name: /^₹348/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^₹1,?099/ })).toBeNull()

    await user.click(screen.getByRole('tab', { name: 'Truly Unlimited' }))

    expect(screen.getByRole('button', { name: /^₹1,?099/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^₹348/ })).toBeNull()
  })

  it('searches every category, not just the open tab', async () => {
    // A customer who knows they want the 1099 pack should not have to guess
    // which heading the vendor filed it under.
    const user = userEvent.setup()
    mount()

    await user.type(screen.getByLabelText(/search plans/i), '1099')

    expect(screen.getByRole('button', { name: /^₹1,?099/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^₹348/ })).toBeNull()
  })

  it('searches the benefits too, so "1 GB" finds the pack that gives it', async () => {
    const user = userEvent.setup()
    mount()

    await user.type(screen.getByLabelText(/search plans/i), '1 gb')

    expect(screen.getByRole('button', { name: /^₹19/ })).toBeTruthy()
  })

  it('says so plainly when a search matches nothing', async () => {
    const user = userEvent.setup()
    mount()

    await user.type(screen.getByLabelText(/search plans/i), '77777')

    expect(screen.getByText(/no plan matches/i)).toBeTruthy()
  })

  it('hands the chosen plan back as whole rupees', async () => {
    const user = userEvent.setup()
    const onPick = mount()

    await user.click(screen.getByRole('button', { name: /^₹348/ }))

    expect(onPick).toHaveBeenCalledWith(
      '348',
      expect.objectContaining({ amountInr: '348.00' }),
    )
  })

  it('shows the full benefits on demand without choosing the plan', async () => {
    const user = userEvent.setup()
    const onPick = mount()

    await user.click(screen.getAllByRole('button', { name: /details/i })[0])

    // Parsed into its parts rather than printed as the vendor's blob. Scoped
    // to the sheet: the card already columns the data allowance, so the same
    // text is legitimately on screen twice.
    const sheet = within(await screen.findByRole('dialog'))
    expect(sheet.getByText('Unlimited 4G+5G')).toBeTruthy()
    expect(sheet.getByText('Calls')).toBeTruthy()
    expect(sheet.getByText('Unlimited')).toBeTruthy()
    expect(onPick).not.toHaveBeenCalled()
  })

  it('chooses the plan from inside the details sheet', async () => {
    const user = userEvent.setup()
    const onPick = mount()

    await user.click(screen.getAllByRole('button', { name: /details/i })[0])
    await user.click(await screen.findByRole('button', { name: /use this plan/i }))

    expect(onPick).toHaveBeenCalledWith(
      '348',
      expect.objectContaining({ amountInr: '348.00' }),
    )
  })
})
