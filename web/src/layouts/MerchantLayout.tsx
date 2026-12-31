import { useAuth } from '@/lib/auth'
import { MobileSimulatorLayout } from './MobileSimulatorLayout'
import { merchantLinksFor } from './DeskLayout'

export function MerchantLayout() {
  const { user } = useAuth()
  return <MobileSimulatorLayout panelType="merchant" sideLinks={merchantLinksFor(user)} />
}

