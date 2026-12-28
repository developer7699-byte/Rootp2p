import { buyGiftCard, type BuyGiftCardInput, type GiftCardOrder } from './store-adapter'

export type PlaceStoreOrdersResult = {
  orders: GiftCardOrder[]
  error: unknown | null
}

/** Places one catalogue pack `keys.length` times. Each request keeps its own
 *  idempotency key, so a retry of a timed-out call does not double-charge
 *  that card. Stops at the first failure and returns whatever already bought. */
export async function placeStoreOrders(
  input: BuyGiftCardInput,
  keys: string[],
  onProgress?: (placed: number, total: number) => void,
): Promise<PlaceStoreOrdersResult> {
  const orders: GiftCardOrder[] = []
  for (let i = 0; i < keys.length; i++) {
    onProgress?.(orders.length, keys.length)
    try {
      orders.push(await buyGiftCard(input, keys[i]))
    } catch (error) {
      return { orders, error }
    }
  }
  onProgress?.(orders.length, keys.length)
  return { orders, error: null }
}
