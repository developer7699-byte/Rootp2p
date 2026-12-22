import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { VoucherProcessingTimer } from './components/VoucherProcessingTimer'

afterEach(cleanup)

function renderTimer(ageSeconds: number, onClose?: () => void) {
  const createdAt = new Date(Date.now() - ageSeconds * 1000).toISOString()
  render(
    <MemoryRouter>
      <VoucherProcessingTimer createdAt={createdAt} status="PROCESSING" onClose={onClose} />
    </MemoryRouter>,
  )
}

it('counts down while the order is inside the estimated wait', () => {
  renderTimer(0)

  expect(screen.getByText('Est. wait')).toBeTruthy()
  expect(screen.getByText('02:00')).toBeTruthy()
})

// The whole point of the change: past the estimate there is nothing left to
// count down, so a spinner would simply spin for as long as the window stayed
// open. The screen hands the wait back instead.
it('stops spinning past the estimated wait and says the money is safe', () => {
  renderTimer(150)

  expect(screen.queryByText('Est. wait')).toBeNull()
  expect(screen.getByText(/taking a little longer/i)).toBeTruthy()
  expect(screen.getByText(/money is safe/i)).toBeTruthy()
  expect(screen.getByText(/close this window/i)).toBeTruthy()
  expect(document.querySelectorAll('.animate-spin')).toHaveLength(0)
})

it('offers a way out of the modal once the estimate has passed', () => {
  const onClose = vi.fn()
  renderTimer(150, onClose)

  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledOnce()
})

// A clock skewed into the future must not read as a finished countdown.
it('clamps a createdAt in the future to now', () => {
  renderTimer(-600)

  expect(screen.getByText('02:00')).toBeTruthy()
})
