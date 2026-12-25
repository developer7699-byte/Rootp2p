import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { rememberReferralCode } from './lib/referral-code'

// Before the router runs, because the first thing it does is strip the query
// off the URL a share link arrived with.
rememberReferralCode(window.location.search)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
