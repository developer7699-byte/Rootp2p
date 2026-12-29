import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PullToRefresh } from './PullToRefresh'

it('refreshes after the list is pulled down from the top', async () => {
  const onRefresh = vi.fn().mockResolvedValue(undefined)
  render(
    <PullToRefresh onRefresh={onRefresh}>
      <p>Order list</p>
    </PullToRefresh>,
  )

  const root = screen.getByText('Order list').parentElement?.parentElement
  expect(root).toBeTruthy()

  fireEvent.pointerDown(root!, { clientY: 16, pointerType: 'mouse', button: 0 })
  fireEvent.pointerMove(root!, { clientY: 190, pointerType: 'mouse' })
  fireEvent.pointerUp(root!, { clientY: 190, pointerType: 'mouse' })

  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
})

it('refreshes when the list is wheeled past the top', async () => {
  const onRefresh = vi.fn().mockResolvedValue(undefined)
  render(
    <PullToRefresh onRefresh={onRefresh}>
      <p>Order list</p>
    </PullToRefresh>,
  )

  const root = screen.getByText('Order list').parentElement?.parentElement
  fireEvent.wheel(root!, { deltaY: -220 })

  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
})

it('does not refresh on a short pull', async () => {
  const onRefresh = vi.fn().mockResolvedValue(undefined)
  render(
    <PullToRefresh onRefresh={onRefresh}>
      <p>Order list</p>
    </PullToRefresh>,
  )

  const root = screen.getByText('Order list').parentElement?.parentElement
  fireEvent.pointerDown(root!, { clientY: 16, pointerType: 'mouse', button: 0 })
  fireEvent.pointerMove(root!, { clientY: 40, pointerType: 'mouse' })
  fireEvent.pointerUp(root!, { clientY: 40, pointerType: 'mouse' })

  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(onRefresh).not.toHaveBeenCalled()
})
