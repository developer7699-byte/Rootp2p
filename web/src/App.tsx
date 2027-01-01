import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { MerchantGiftCardDesk } from '@/features/merchant/MerchantGiftCardDesk'
import { MerchantSecurity } from '@/features/merchant/MerchantSecurityPage'
import { AppProviders } from '@/app/providers'
import { PrototypeBanner, SiteFooter, SiteHeader } from '@/components/layout/SiteChrome'
import { BecomeMerchantPage, ForgotPasswordPage, LoginPage, RegisterPage, VerifyOtpPage } from '@/features/auth/pages'
import { MfaEnrollPage } from '@/features/auth/MfaEnrollPage'
import { CustomerDashboard, PayHome } from '@/features/customer/pages'
import { UtilitiesHub } from '@/features/customer/UtilitiesHubPage'
import { WalletHome } from '@/features/customer/WalletHomePage'
import {
  AddressesFlow,
  DepositFlow,
  QuoteFlow,
  ReceiveFlow,
  TransactionDetailFlow,
  TransactionsFlow,
  WithdrawFlow,
} from '@/features/customer/wallet-flows'
import { LandingPage } from '@/features/marketing/LandingPage'
import {
  AboutPage,
  BlogPage,
  BlogPostPage,
  ContactPage,
  FaqPage,
  FeaturesPage,
  HelpPage,
  HowItWorksPage,
  legal,
  LegalPage,
  MerchantPublicPage,
  SecurityPage,
  FeesPage,
} from '@/features/marketing/Pages'
import { CustomerLayout } from '@/layouts/CustomerLayout'
import { MerchantLayout } from '@/layouts/MerchantLayout'
import { AdminLayout } from '@/layouts/AdminLayout'
import { DeskLayout, adminLinks, merchantLinks } from '@/layouts/DeskLayout'
import { admits, homeFor, STAFF_ROLES, useAuth } from '@/lib/auth'
import { Skeleton } from '@/components/ui/skeleton'
import { CustomerProfilePage } from '@/features/customer/CustomerProfilePage'
import { QrPayScanPage } from '@/features/pay/QrPayScanPage'
import { QrPayConfirmPage } from '@/features/pay/QrPayConfirmPage'
import { QrPayStatusPage } from '@/features/pay/QrPayStatusPage'
import { QrPayListPage } from '@/features/pay/QrPayListPage'
import { GiftCardsPage } from '@/features/customer/GiftCardsPage'
import { GameTopupPage } from '@/features/customer/GameTopupPage'
import { RechargePage } from '@/features/customer/RechargePage'
import { RechargeHistoryPage } from '@/features/customer/RechargeHistoryPage'
import { BillPage } from '@/features/customer/BillPage'
import {
  AccountLive,
  GiftHistory,
  NoticeCenter,
  OrderDetail,
  OrdersList,
  SupportDesk,
  TicketDetail,
} from '@/features/customer/ops-pages'
import {
  MerchantAvailable,
  MerchantHome,
  MerchantNote,
  MerchantNotices,
  MerchantOrderDetail,
  MerchantOrders,
  MerchantProfile,
  MerchantWallet,
  MerchantEarnings,
  MerchantPaymentMethods,
} from '@/features/merchant/pages'
import {
  AdminAudit,
  AdminDisputes,
  AdminGiftCards,
  AdminHome,
  AdminLedger,
  AdminMerchants,
  AdminNote,
  AdminNotices,
  AdminOrderDetail,
  AdminOrders,
  AdminProfile,
  AdminSettlements,
  AdminSettings,
  AdminSupport,
  AdminUserDetail,
  AdminUsers,
  AdminWallets,
} from '@/features/admin/pages'

function PublicLayout() {
  return (
    <div className="nx-grid min-h-dvh flex flex-col overflow-x-clip">
      <PrototypeBanner />
      <SiteHeader />
      <main className="flex-1 min-w-0">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  )
}

function RequireAuth({ roles }: { roles?: string[] }) {
  const { user, loading } = useAuth()
  if (loading) return <Skeleton className="m-8 h-40" />
  if (!user) return <Navigate to="/login" replace />
  // A signed-in user on the wrong surface goes to their own home, not the
  // marketing page — being refused should still say where they belong.
  if (roles && !admits(user, roles)) return <Navigate to={homeFor(user)} replace />
  // Admins (SUPPORT / SUPER_ADMIN) still require TOTP enrolment (PRD §9.4).
  // Customers and merchants skip TOTP at onboarding and configure a 2FA
  // factor when they visit Sell or Withdraw (or from Settings → Security).
  if (!user.mfaEnrolledAt && admits(user, STAFF_ROLES)) {
    return <Navigate to="/enrol" replace />
  }
  return <Outlet />
}

function MerchantShell() {
  return <DeskLayout home="/merchant/dashboard" links={merchantLinks} />
}

function AdminShell() {
  return <DeskLayout home="/admin/dashboard" links={adminLinks} />
}
/**
 * The route table on its own, so a test can mount one URL inside a
 * `MemoryRouter` and check what it actually renders. A screen is only shipped
 * if a route reaches it: slice 1's live gift card catalogue passed every test
 * it had while `/customer/gift-cards` — the URL every link in the app uses —
 * served a client-side mock instead.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<LandingPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/features" element={<FeaturesPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/security" element={<SecurityPage />} />
        <Route path="/fees" element={<FeesPage />} />
        <Route path="/merchant" element={<MerchantPublicPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/faq" element={<FaqPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/blog" element={<BlogPage />} />
        <Route path="/blog/:slug" element={<BlogPostPage />} />
        <Route path="/terms" element={<LegalPage title="Terms and conditions" body={legal.terms} />} />
        <Route path="/privacy" element={<LegalPage title="Privacy policy" body={legal.privacy} />} />
        <Route path="/risk-disclosure" element={<LegalPage title="Risk disclosure" body={legal.risk} />} />
        <Route path="/refund-policy" element={<LegalPage title="Refund policy" body={legal.refund} />} />
        <Route path="/cookie-policy" element={<LegalPage title="Cookie policy" body={legal.cookie} />} />
      </Route>

      {/* Standalone Auth Routes without navbar */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/become-merchant" element={<BecomeMerchantPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/verify-otp" element={<VerifyOtpPage />} />
      <Route path="/enrol" element={<MfaEnrollPage />} />

      <Route element={<RequireAuth roles={['CUSTOMER']} />}>
        <Route path="/customer" element={<CustomerLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<CustomerDashboard />} />
          <Route path="wallet" element={<WalletHome />} />
          <Route path="wallet/deposit" element={<DepositFlow />} />
          <Route path="wallet/withdraw" element={<WithdrawFlow />} />
          <Route path="wallet/send" element={<Navigate to="/customer/wallet/withdraw" replace />} />
          <Route path="wallet/receive" element={<ReceiveFlow />} />
          <Route path="wallet/addresses" element={<AddressesFlow />} />
          <Route path="buy" element={<QuoteFlow side="BUY" />} />
          <Route path="sell" element={<QuoteFlow side="SELL" />} />
          <Route path="convert" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="pay" element={<PayHome />} />
          <Route path="pay/scan" element={<QrPayScanPage />} />
          <Route path="pay/confirm" element={<QrPayConfirmPage />} />
          <Route path="pay/payments" element={<QrPayListPage />} />
          <Route path="pay/payments/:paymentId" element={<QrPayStatusPage />} />
          <Route path="pay/request" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="request" element={<Navigate to="/customer/dashboard" replace />} />
          <Route path="orders" element={<OrdersList />} />
          <Route path="orders/:orderId" element={<OrderDetail />} />
          <Route path="transactions" element={<TransactionsFlow />} />
          <Route path="transactions/:transactionId" element={<TransactionDetailFlow />} />
          <Route path="gift-cards" element={<GiftCardsPage />} />
          <Route path="gift-cards/orders" element={<GiftHistory scope="vouchers" />} />
          <Route path="game-topup" element={<GameTopupPage />} />
          <Route path="game-topup/orders" element={<GiftHistory scope="gaming" />} />
          <Route path="utilities" element={<UtilitiesHub />} />
          <Route path="utilities/mobile-recharge" element={<RechargePage service="MOBILE" />} />
          <Route path="utilities/dth" element={<RechargePage service="DTH" />} />
          <Route path="utilities/recharges" element={<RechargeHistoryPage />} />
          <Route path="utilities/electricity" element={<BillPage service="electricity" />} />
          <Route path="utilities/fastag" element={<BillPage service="fastag" />} />
          <Route path="utilities/postpaid" element={<BillPage service="postpaid" />} />
          <Route path="utilities/bill-payment" element={<Navigate to="/customer/utilities" replace />} />
          <Route path="notifications" element={<NoticeCenter />} />
          <Route path="support" element={<SupportDesk />} />
          <Route path="support/:ticketId" element={<TicketDetail />} />
          <Route path="referrals" element={<AccountLive title="Referrals" section="referrals" />} />
          <Route path="rewards" element={<Navigate to="/customer/referrals" replace />} />
          <Route path="profile" element={<CustomerProfilePage />} />
          <Route path="settings" element={<AccountLive title="Settings" section="settings" />} />
          <Route path="security" element={<CustomerProfilePage initialTab="security" />} />
          <Route path="sessions" element={<AccountLive title="Sessions" section="sessions" />} />
          <Route path="verification" element={<AccountLive title="Verification" section="verification" />} />
        </Route>
      </Route>

      <Route element={<RequireAuth roles={['MERCHANT']} />}>
        <Route path="/merchant" element={<MerchantLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<MerchantHome />} />
          <Route path="available-orders" element={<MerchantAvailable />} />
          <Route path="active-orders" element={<MerchantOrders filter="active" />} />
          <Route path="completed-orders" element={<MerchantOrders filter="done" />} />
          <Route path="orders" element={<MerchantOrders />} />
          <Route path="orders/:orderId" element={<MerchantOrderDetail />} />
          <Route path="wallet" element={<MerchantWallet mode="wallet" />} />
          <Route path="earnings" element={<MerchantEarnings view="earnings" />} />
          <Route path="settlements" element={<MerchantWallet mode="settlements" />} />
          <Route path="withdrawals" element={<MerchantWallet mode="withdrawals" />} />
          <Route path="performance" element={<MerchantEarnings view="performance" />} />
          <Route path="payment-methods" element={<MerchantPaymentMethods />} />
          <Route path="notifications" element={<MerchantNotices />} />
          {/* The same ticket surface the customer panel uses: one support
              inbox, not two. Only the panel's own back-links differ. */}
          <Route path="gift-card-desk" element={<MerchantGiftCardDesk />} />
          <Route path="support" element={<SupportDesk basePath="/merchant" />} />
          {/* Account security. Every route behind these has existed since the
              customer app shipped; the merchant panel called none of them. */}
          <Route path="security" element={<MerchantSecurity />} />
          <Route
            path="sessions"
            element={<AccountLive title="Sessions" section="sessions" basePath="/merchant" />}
          />
          <Route
            path="support/:ticketId"
            element={<TicketDetail basePath="/merchant" />}
          />
          <Route path="profile" element={<MerchantProfile />} />
          <Route path="settings" element={<MerchantProfile />} />
        </Route>
      </Route>
      <Route element={<RequireAuth roles={STAFF_ROLES} />}>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<AdminHome />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="users/:userId" element={<AdminUserDetail />} />
          <Route path="merchants" element={<AdminMerchants />} />
          <Route path="merchants/:merchantId" element={<AdminMerchants />} />
          <Route path="orders" element={<AdminOrders />} />
          <Route path="orders/:orderId" element={<AdminOrderDetail />} />
          <Route path="transactions" element={<AdminLedger />} />
          <Route path="transactions/:transactionId" element={<AdminLedger />} />
          <Route path="withdrawals" element={<AdminWallets />} />
          <Route path="settlements" element={<AdminSettlements />} />
          <Route path="escrow" element={<AdminOrders />} />
          <Route path="disputes" element={<AdminDisputes />} />
          <Route path="wallets" element={<AdminWallets />} />
          <Route path="ledger" element={<AdminLedger />} />
          <Route path="gift-cards" element={<AdminGiftCards />} />
          <Route path="gift-cards/inventory" element={<AdminGiftCards />} />
          <Route path="gift-cards/router" element={<AdminGiftCards />} />
          <Route path="gift-cards/forwarded" element={<AdminGiftCards />} />
          <Route path="gift-cards/orders" element={<AdminGiftCards />} />
          <Route path="utilities" element={<AdminNote title="BBPS Utilities (Out of v1 Scope)" body="Utility bill payments and recharges are outside PRD v1 backend scope. Customer utilities screens remain client-side demo previews only." />} />
          <Route path="utilities/orders" element={<AdminOrders />} />
          <Route path="notifications" element={<AdminNotices />} />
          <Route path="support" element={<AdminSupport />} />
          <Route path="reports" element={<AdminHome />} />
          <Route path="financials" element={<AdminWallets />} />
          <Route path="analytics" element={<AdminHome />} />
          <Route path="security" element={<AdminAudit />} />
          <Route path="fraud-monitoring" element={<AdminUsers />} />
          <Route path="audit-logs" element={<AdminAudit />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="settings/platform" element={<AdminSettings />} />
          <Route path="settings/fees" element={<AdminSettings />} />
          <Route path="settings/limits" element={<AdminSettings />} />
          <Route path="profile" element={<AdminProfile />} />
        </Route>
      </Route>
    </Routes>
  )
}

export function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  )
}

export default App
