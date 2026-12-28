import asyncio
import hashlib
import inspect
import json
import logging
import time
from collections import deque
from datetime import timedelta, timezone
from pathlib import Path
from typing import Optional, Callable, Awaitable, Any

from sqlalchemy import select

from monitor_bot.config import Config
from monitor_bot.core.database import (
    Account,
    AccountTransaction,
    AppSetting,
    Database,
    to_utc_iso,
    utcnow,
)
from monitor_bot.core.security import SecretCipher
from monitor_bot.rooter_client import check_account_session, import_cookie_detailed

logger = logging.getLogger(__name__)


# Cookie names that actually identify who is logged in. Anything else (theme,
# consent, analytics) differs between slots holding the very same login.
_AUTH_COOKIE_HINTS = ("token", "auth", "session", "jwt", "uid")


def session_login_fingerprint(session_path: str) -> Optional[str]:
    """
    Fingerprints the Rooter login a session file belongs to, or None when the file
    carries no recognisable auth cookie.

    Returning None matters: two accounts are only ever treated as the same login on
    positive evidence. Without it we would collapse unrelated accounts and silently
    shrink the pool.
    """
    try:
        raw = Path(session_path).read_bytes()
    except OSError:
        return None
    try:
        cookies = json.loads(raw).get("cookies") or []
    except (ValueError, AttributeError):
        return None
    auth = sorted(
        (str(c.get("name", "")), str(c.get("value", "")))
        for c in cookies
        if isinstance(c, dict)
        and any(h in str(c.get("name", "")).lower() for h in _AUTH_COOKIE_HINTS)
        and c.get("value")
    )
    if not auth:
        return None
    return hashlib.sha256(json.dumps(auth).encode("utf-8")).hexdigest()


async def _dispatch_alert(
    alert_callback: Optional[Callable[..., Awaitable[Any]]],
    text: str,
    **meta: Any,
):
    """Calls V3 structured notifier with metadata, falling back cleanly to 1-arg V2/test notifiers."""
    if not alert_callback:
        return
    try:
        sig = inspect.signature(alert_callback)
        accepts_kwargs = any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
        )
        if accepts_kwargs:
            await alert_callback(text, **meta)
            return
        supported = {k: v for k, v in meta.items() if k in sig.parameters}
        if supported:
            await alert_callback(text, **supported)
            return
    except (TypeError, ValueError):
        pass
    await alert_callback(text)


class AccountManager:
    """
    Production 5-Account Fair Load-Balanced Pool Manager (V3.1):
    - Equal rolling distribution across healthy primary accounts (1-4) sorted by
      (fairness_score, last_used_mono, -available_balance)
    - Anti-thundering-herd baseline when a new/recovered account rejoins
    - Per-account post-order rest gap (ACCOUNT_MIN_GAP_SECONDS)
    - Per-account cooldown & circuit breaker on consecutive transient failures
    - Encrypted session storage (disk + Fernet DB backup)
    - Live post-order closing wallet balance sync (wallet_after), with stale and
      implausible readings rejected in favour of exact subtraction
    - Exact ledger refund when admin resolves MANUAL_REVIEW -> FAILED
    - Smart 4-state allocation:
        OK | ALL_ACCOUNTS_BUSY | INSUFFICIENT_FOR_ORDER | ALL_ACCOUNTS_EXHAUSTED_PAUSED
    - Seamless Reserve Account #5 burst overflow (without false exhaustion alerts)
    """

    def __init__(self, db: Database, cipher: SecretCipher, config: Config):
        self.db = db
        self.cipher = cipher
        self.config = config
        self._alloc_lock = asyncio.Lock()
        self._last_reserve_alert_ts: float = -9999.0
        self._last_pause_alert_ts: float = -9999.0
        self._last_oversized_alert_ts: dict[str, float] = {}
        self._last_duplicate_logins: list[list[int]] = []

        # Fair distribution & pacing state (in-memory, zero DB migration needed)
        self._assign_history: dict[int, deque[float]] = {}
        self._fairness_offset: dict[int, int] = {}
        self._last_used_mono: dict[int, float] = {}
        self._last_assigned_iso: dict[int, str] = {}
        self._rest_until_mono: dict[int, float] = {}
        self._seen_eligible: set[int] = set()

    def _prune_history(self, acc_id: int, now_mono: float):
        window = max(60, int(getattr(self.config, "fair_window_seconds", 3600)))
        dq = self._assign_history.setdefault(acc_id, deque())
        cutoff = now_mono - window
        while dq and dq[0] < cutoff:
            dq.popleft()
        return dq

    def _effective_load(self, acc_id: int, now_mono: float) -> int:
        dq = self._prune_history(acc_id, now_mono)
        return len(dq) + self._fairness_offset.get(acc_id, 0)

    def _normalize_rejoined_account(self, acc_id: int, peer_ids: list[int], now_mono: float):
        """Prevents a newly recovered account from getting slammed with back-to-back orders."""
        if acc_id in self._seen_eligible:
            return
        peer_loads = [
            self._effective_load(pid, now_mono)
            for pid in peer_ids
            if pid != acc_id and pid in self._seen_eligible
        ]
        if peer_loads:
            min_peer = min(peer_loads)
            current_raw = len(self._prune_history(acc_id, now_mono))
            if current_raw < min_peer:
                self._fairness_offset[acc_id] = min_peer - current_raw
        self._seen_eligible.add(acc_id)

    def _record_assignment(self, acc_id: int, now_mono: float):
        dq = self._prune_history(acc_id, now_mono)
        dq.append(now_mono)
        self._last_used_mono[acc_id] = now_mono
        self._last_assigned_iso[acc_id] = utcnow().isoformat()

    def _cooldown_seconds_left(self, acc: Account) -> float:
        if not acc.cooldown_until:
            return 0.0
        cd = acc.cooldown_until
        if cd.tzinfo is None:
            cd = cd.replace(tzinfo=timezone.utc)
        return round(max(0.0, (cd - utcnow()).total_seconds()), 2)

    def _rest_seconds_left(self, acc_id: int, now_mono: float) -> float:
        return round(max(0.0, self._rest_until_mono.get(acc_id, 0.0) - now_mono), 2)

    def _is_in_rest_gap(self, acc_id: int, now_mono: float) -> bool:
        return self._rest_until_mono.get(acc_id, 0.0) > now_mono

    def _set_rest_gap(self, acc_id: int, seconds: Optional[float] = None):
        gap = (
            max(0.0, float(seconds))
            if seconds is not None
            else max(0.0, float(getattr(self.config, "account_min_gap_seconds", 3.0)))
        )
        if gap > 0:
            self._rest_until_mono[acc_id] = max(
                self._rest_until_mono.get(acc_id, 0.0),
                time.monotonic() + gap,
            )

    def _clear_rest_and_rejoin_flag(self, acc_id: int):
        self._rest_until_mono.pop(acc_id, None)
        self._seen_eligible.discard(acc_id)

    def _sort_fair_candidates(self, candidates: list[Account], now_mono: float) -> list[Account]:
        return sorted(
            candidates,
            key=lambda a: (
                self._effective_load(a.id, now_mono),
                self._last_used_mono.get(a.id, 0.0),
                -round(float(a.available_balance or 0.0), 2),
                a.priority,
                a.id,
            ),
        )

    def get_wait_hint_seconds(self) -> float:
        """How long the dispatcher should nap before the next rest gap expires."""
        now_mono = time.monotonic()
        waits = [
            max(0.0, until - now_mono)
            for until in self._rest_until_mono.values()
            if until > now_mono
        ]
        if not waits:
            return 2.0
        return max(0.5, min(min(waits) + 0.1, 3.0))

    async def restore_sessions_from_db(self):
        """Restores encrypted sessions from DB to disk on container startup/redeploy."""
        async with self.db.session_factory() as session:
            accounts = (
                await session.execute(select(Account).order_by(Account.id))
            ).scalars().all()
            restored = 0
            for acc in accounts:
                path = Path(acc.session_path)
                if not path.is_file() and acc.encrypted_session:
                    raw_json = self.cipher.decrypt(acc.encrypted_session)
                    if raw_json:
                        path.parent.mkdir(parents=True, exist_ok=True)
                        path.write_text(raw_json, encoding="utf-8")
                        restored += 1
            if restored:
                logger.info("Restored %d encrypted account session(s) from database", restored)

    async def backup_session_to_db(
        self,
        account_id: int,
        wallet_balance: Optional[float] = None,
        is_healthy: bool = True,
        health_note: str = "Session active",
    ) -> Optional[Account]:
        """Encrypts disk storage_state JSON into DB and updates health/balance."""
        async with self.db.session_factory() as session:
            acc = await session.get(Account, account_id)
            if not acc:
                return None

            path = Path(acc.session_path)
            if path.is_file():
                raw_json = path.read_text(encoding="utf-8")
                acc.encrypted_session = self.cipher.encrypt(raw_json)

            acc.is_healthy = is_healthy
            acc.health_note = health_note[:250]
            acc.last_health_check_at = utcnow()
            if is_healthy:
                acc.consecutive_failures = 0
                acc.cooldown_until = None
                self._clear_rest_and_rejoin_flag(account_id)
            if wallet_balance is not None:
                acc.balance = round(float(wallet_balance), 2)

            await session.commit()
            return acc

    async def import_cookie_for_account(self, account_id: int, raw_input: str) -> dict:
        """Website Admin Panel cookie/token import with live verification & encrypted DB backup."""
        acc = await self.get_account(account_id)
        if not acc:
            return {"ok": False, "error": f"Account #{account_id} not found"}

        res = await import_cookie_detailed(raw_input, None, acc.session_path)
        ok = bool(res.get("ok"))
        bal = res.get("wallet_balance")
        logged_in = bool(res.get("logged_in"))
        msg = str(res.get("message", ""))

        if ok:
            await self.backup_session_to_db(
                account_id=account_id,
                wallet_balance=bal,
                is_healthy=logged_in,
                health_note="Imported via Admin Cookie/Token" if logged_in else msg[:200],
            )
        return {
            "ok": ok,
            "account_id": account_id,
            "logged_in": logged_in,
            "wallet_balance": bal,
            "message": msg,
        }

    async def get_account(self, account_id: int) -> Optional[Account]:
        async with self.db.session_factory() as session:
            return await session.get(Account, account_id)

    async def get_session_path(self, account_id: int) -> str:
        acc = await self.get_account(account_id)
        if not acc:
            raise ValueError(
                f"Account #{account_id} does not exist (valid: 1-{self.config.max_accounts})"
            )
        return acc.session_path

    async def clear_account_session(self, account_id: int) -> bool:
        async with self.db.session_factory() as session:
            acc = await session.get(Account, account_id)
            if not acc:
                return False

            path = Path(acc.session_path)
            if path.is_file():
                try:
                    path.unlink()
                except Exception:
                    pass

            acc.encrypted_session = None
            acc.is_healthy = False
            acc.is_busy = False
            acc.active_order_id = None
            acc.consecutive_failures = 0
            acc.cooldown_until = None
            acc.health_note = "Logged out manually"
            acc.last_health_check_at = utcnow()
            self._clear_rest_and_rejoin_flag(account_id)
            await session.commit()
            return True

    async def set_account_balance(
        self,
        account_id: int,
        new_balance: float,
        note: str = "Manual admin update",
    ) -> Optional[Account]:
        async with self.db.session_factory() as session:
            acc = await session.get(Account, account_id)
            if not acc:
                return None
            clean_bal = round(max(0.0, float(new_balance)), 2)
            diff = round(clean_bal - (acc.balance or 0.0), 2)
            acc.balance = clean_bal
            session.add(
                AccountTransaction(
                    account_id=acc.id,
                    tx_type="BALANCE_SYNC",
                    amount=diff,
                    balance_after=clean_bal,
                    note=note[:250],
                )
            )
            await session.commit()
            return acc

    async def set_account_active(self, account_id: int, is_active: bool) -> Optional[Account]:
        async with self.db.session_factory() as session:
            acc = await session.get(Account, account_id)
            if not acc:
                return None
            acc.is_active = is_active
            if is_active:
                acc.consecutive_failures = 0
                acc.cooldown_until = None
                self._clear_rest_and_rejoin_flag(account_id)
            else:
                self._seen_eligible.discard(account_id)
            await session.commit()
            return acc

    async def refresh_live_balances(self) -> None:
        """
        Re-reads the Rooter wallet for every account that still has a session.

        Stored balances drift: a purchase subtracts from the last reading, and a
        top-up on Rooter itself never reaches us until something looks again.
        Allocation uses that stored figure, so a stale low balance can pause the
        whole queue while the real wallet is funded.
        """
        async with self.db.session_factory() as session:
            rows = (
                await session.execute(select(Account).order_by(Account.id.asc()))
            ).scalars().all()
            # A busy account is mid-checkout; reading its wallet now would race
            # the purchase and could overwrite the figure it is about to settle.
            account_ids = [
                row.id
                for row in rows
                if row.is_active
                and not row.is_busy
                and row.session_path
                and Path(row.session_path).is_file()
            ]
        for account_id in account_ids:
            try:
                await self._refresh_idle_balance(account_id)
            except Exception:
                logger.exception("Live balance refresh failed for account #%s", account_id)

    async def _refresh_idle_balance(self, account_id: int) -> None:
        """
        Background wallet read. A flaky page load keeps the last known state, and
        a reading taken while a purchase ran on this account is thrown away.
        """
        acc = await self.get_account(account_id)
        if not acc or acc.is_busy:
            return
        before = float(acc.balance or 0.0)
        result = await check_account_session(acc.session_path)
        if not result.get("healthy") or result.get("wallet_balance") is None:
            logger.warning(
                "Live balance read for account #%s gave no wallet: %s",
                account_id,
                result.get("reason"),
            )
            return
        async with self._alloc_lock:
            async with self.db.session_factory() as session:
                row = await session.get(Account, account_id)
                if not row or row.is_busy or float(row.balance or 0.0) != before:
                    return
                row.balance = round(float(result["wallet_balance"]), 2)
                if not row.is_healthy:
                    row.consecutive_failures = 0
                    row.cooldown_until = None
                row.is_healthy = True
                row.health_note = str(result.get("reason", ""))[:250]
                row.last_health_check_at = utcnow()
                await session.commit()

    async def read_live_balance(self, account_id: int) -> Optional[float]:
        """Reads the live Rooter wallet without storing it. None if unreadable."""
        acc = await self.get_account(account_id)
        if not acc:
            return None
        result = await check_account_session(acc.session_path)
        if not result.get("healthy") or result.get("wallet_balance") is None:
            return None
        return round(float(result["wallet_balance"]), 2)

    async def has_funded_account(self, amount: float) -> bool:
        """True when one healthy signed-in account can cover `amount` right now."""
        needed = round(max(0.0, float(amount)), 2)
        async with self.db.session_factory() as session:
            rows = (await session.execute(select(Account))).scalars().all()
            for row in rows:
                if (
                    row.is_active
                    and row.is_healthy
                    and row.session_path
                    and Path(row.session_path).is_file()
                    and float(row.available_balance or 0.0) >= needed
                ):
                    return True
        return False

    async def refresh_account_health(self, account_id: int) -> dict:
        acc = await self.get_account(account_id)
        if not acc:
            return {"ok": False, "error": f"Account #{account_id} not found"}

        result = await check_account_session(acc.session_path)
        async with self.db.session_factory() as session:
            row = await session.get(Account, account_id)
            row.is_healthy = bool(result.get("healthy"))
            row.health_note = str(result.get("reason", ""))[:250]
            row.last_health_check_at = utcnow()
            if row.is_healthy:
                row.consecutive_failures = 0
                row.cooldown_until = None
                self._clear_rest_and_rejoin_flag(account_id)
            else:
                self._seen_eligible.discard(account_id)
            if result.get("wallet_balance") is not None:
                row.balance = round(float(result["wallet_balance"]), 2)
            await session.commit()

            return {
                "ok": True,
                "account_id": row.id,
                "healthy": row.is_healthy,
                "balance": row.balance,
                "available_balance": row.available_balance,
                "reason": row.health_note,
            }

    async def is_purchases_paused(self) -> tuple[bool, str]:
        async with self.db.session_factory() as session:
            paused_row = await session.get(AppSetting, "purchases_paused")
            reason_row = await session.get(AppSetting, "purchases_paused_reason")
            paused = bool(paused_row and paused_row.value.lower() == "true")
            reason = reason_row.value if reason_row else ""
            return paused, reason

    async def set_purchases_paused(self, paused: bool, reason: str = ""):
        async with self.db.session_factory() as session:
            p_row = await session.get(AppSetting, "purchases_paused")
            r_row = await session.get(AppSetting, "purchases_paused_reason")
            val = "true" if paused else "false"
            if p_row:
                p_row.value = val
            else:
                session.add(AppSetting(key="purchases_paused", value=val))
            if r_row:
                r_row.value = reason
            else:
                session.add(AppSetting(key="purchases_paused_reason", value=reason))
            await session.commit()

    async def reset_stale_busy_flags(self) -> list[tuple[int, Optional[str]]]:
        """Called on server startup during crash recovery."""
        cleared: list[tuple[int, Optional[str]]] = []
        async with self.db.session_factory() as session:
            rows = (
                await session.execute(select(Account).where(Account.is_busy == True))  # noqa: E712
            ).scalars().all()
            for acc in rows:
                cleared.append((acc.id, acc.active_order_id))
                acc.is_busy = False
                acc.active_order_id = None
                acc.reserved_balance = 0.0
            await session.commit()
        self._rest_until_mono.clear()
        return cleared

    async def allocate_account_for_order(
        self,
        order_id: str,
        required_amount: float,
        alert_callback: Optional[Callable[..., Awaitable[Any]]] = None,
        exclude_account_ids: Optional[set[int]] = None,
        allow_global_pause_on_oversized: bool = True,
    ) -> tuple[Optional[Account], str]:
        """
        Atomically selects the fairest eligible account & reserves balance.
        Returns (Account, "OK") or (None, reason_code):
          - "PURCHASES_PAUSED:<reason>"
          - "ALL_ACCOUNTS_BUSY" (caller keeps order queued & retries shortly)
          - "INSUFFICIENT_FOR_ORDER" (this one order is too big right now; the rest
            of the queue is healthy and must keep running)
          - "ALL_ACCOUNTS_EXHAUSTED_PAUSED" (nothing can buy anything -> auto-paused)

        exclude_account_ids skips accounts that already failed this order pre-payment.
        allow_global_pause_on_oversized=False asks for a single oversized order to be
        isolated instead of pausing the whole engine.
        """
        amount = round(max(0.0, float(required_amount)), 2)
        excluded = set(exclude_account_ids or ())
        now_mono = time.monotonic()
        reserve_burst = bool(getattr(self.config, "reserve_used_on_burst", True))

        async with self._alloc_lock:
            paused, paused_reason = await self.is_purchases_paused()
            if paused:
                return None, f"PURCHASES_PAUSED:{paused_reason}"

            async with self.db.session_factory() as session:
                accounts = (
                    await session.execute(
                        select(Account).order_by(Account.priority.asc(), Account.id.asc())
                    )
                ).scalars().all()

                reserve_id = self.config.max_accounts if self.config.max_accounts >= 5 else None
                primary_accounts = [a for a in accounts if a.id != reserve_id]
                reserve_account = next((a for a in accounts if a.id == reserve_id), None)
                primary_ids = [a.id for a in primary_accounts]

                def _is_base_healthy(a: Account) -> bool:
                    return a.is_active and a.is_healthy and Path(a.session_path).is_file()

                def _is_funded_when_idle(a: Account) -> bool:
                    # A busy account is judged on the balance it will have once it frees
                    # up -- its reservation is money it is about to spend, not money
                    # that has gone missing. Using available_balance here is what used
                    # to pause the whole queue during an ordinary burst.
                    check_bal = a.balance if a.is_busy else _effective_available(a)
                    return _is_base_healthy(a) and (a.id not in excluded) and (check_bal >= amount)

                logins: dict[int, Optional[str]] = {
                    a.id: session_login_fingerprint(a.session_path) for a in accounts
                }
                # Slots holding one login also hold ONE wallet, so reservations
                # against it must be pooled -- otherwise three slots each believe
                # they have the full balance and commit the same money three times.
                login_reserved: dict[str, float] = {}
                for a in accounts:
                    fp = logins.get(a.id)
                    if fp is not None:
                        login_reserved[fp] = login_reserved.get(fp, 0.0) + float(
                            a.reserved_balance or 0.0
                        )

                def _effective_available(a: Account) -> float:
                    fp = logins.get(a.id)
                    if fp is None:
                        return a.available_balance
                    return round(float(a.balance or 0.0) - login_reserved.get(fp, 0.0), 2)

                shared = {}
                for a in accounts:
                    fp = logins.get(a.id)
                    if fp is not None:
                        shared.setdefault(fp, []).append(a.id)
                dupes = [ids for ids in shared.values() if len(ids) > 1]
                if dupes and dupes != self._last_duplicate_logins:
                    self._last_duplicate_logins = dupes
                    logger.warning(
                        "Accounts %s share one Rooter login and therefore one wallet; "
                        "their balances are pooled. Real pool size is %d, not %d. "
                        "Import distinct Rooter accounts for real capacity.",
                        " and ".join("/".join(f"#{i}" for i in ids) for ids in dupes),
                        len(shared),
                        len([a for a in accounts if logins.get(a.id) is not None]),
                    )

                def _is_ready_now(a: Account) -> bool:
                    return (
                        _is_base_healthy(a)
                        and (a.id not in excluded)
                        and (not a.is_busy)
                        and (not a.is_in_cooldown)
                        and (not self._is_in_rest_gap(a.id, now_mono))
                        and (_effective_available(a) >= amount)
                    )

                for acc in primary_accounts:
                    if _is_base_healthy(acc):
                        self._normalize_rejoined_account(acc.id, primary_ids, now_mono)
                    else:
                        self._seen_eligible.discard(acc.id)

                # 1. Pick fairest idle healthy primary account
                ready_primaries = self._sort_fair_candidates(
                    [a for a in primary_accounts if _is_ready_now(a)],
                    now_mono,
                )
                if ready_primaries:
                    chosen = ready_primaries[0]
                    chosen.is_busy = True
                    chosen.active_order_id = order_id
                    chosen.reserved_balance = round(chosen.reserved_balance + amount, 2)
                    self._record_assignment(chosen.id, now_mono)
                    await session.commit()
                    return chosen, "OK"

                primary_waiting_temp = any(
                    _is_funded_when_idle(a)
                    and (
                        a.is_busy
                        or a.is_in_cooldown
                        or self._is_in_rest_gap(a.id, now_mono)
                    )
                    for a in primary_accounts
                )
                primary_has_any_funded_healthy = any(
                    _is_funded_when_idle(a) for a in primary_accounts
                )

                # 2. Reserve Account #5 fallback (exhaustion OR burst overflow)
                if reserve_account is not None:
                    reserve_ready = _is_ready_now(reserve_account)
                    reserve_waiting_temp = _is_funded_when_idle(reserve_account) and (
                        reserve_account.is_busy
                        or reserve_account.is_in_cooldown
                        or self._is_in_rest_gap(reserve_account.id, now_mono)
                    )

                    if (
                        not primary_has_any_funded_healthy
                        and alert_callback
                        and (now_mono - self._last_reserve_alert_ts) > 120
                    ):
                        self._last_reserve_alert_ts = now_mono
                        summary_lines = [
                            f"• Acc #{a.id}: ₹{a.available_balance:.2f} "
                            f"({'Healthy' if a.is_healthy else 'Unhealthy'})"
                            for a in primary_accounts
                        ]
                        await _dispatch_alert(
                            alert_callback,
                            "🚨 **URGENT: Accounts 1–4 Exhausted!**\n"
                            f"Order `{order_id}` needs `₹{amount:.2f}`.\n"
                            + "\n".join(summary_lines)
                            + f"\n\n⚡ Switching to **Reserve Account #{reserve_account.id}** "
                            f"(Avail: ₹{reserve_account.available_balance:.2f}). Please top up Accounts 1–4!",
                            alert_type="RESERVE_ACCOUNT_ACTIVE",
                            severity="WARNING",
                            title="Accounts 1–4 Exhausted — Using Reserve #5",
                            order_id=order_id,
                        )

                    if reserve_ready and (not primary_waiting_temp or reserve_burst):
                        reserve_account.is_busy = True
                        reserve_account.active_order_id = order_id
                        reserve_account.reserved_balance = round(
                            reserve_account.reserved_balance + amount, 2
                        )
                        self._record_assignment(reserve_account.id, now_mono)
                        await session.commit()
                        return reserve_account, "OK"

                    if reserve_waiting_temp:
                        return None, "ALL_ACCOUNTS_BUSY"

                # 3. Healthy funded primaries exist -- just busy, cooling down or resting
                if primary_waiting_temp:
                    return None, "ALL_ACCOUNTS_BUSY"

                account_diag = "; ".join(
                    f"#{a.id}(active={a.is_active},healthy={a.is_healthy},"
                    f"busy={a.is_busy},cooldown={a.is_in_cooldown},"
                    f"session={Path(a.session_path).is_file()},"
                    f"bal={a.balance:.2f},res={a.reserved_balance:.2f},avail={a.available_balance:.2f})"
                    for a in accounts
                )

                # 4. Isolate an oversized order when the dispatcher asked us to: the
                #    pool is alive and smaller orders must keep flowing.
                any_usable_account_exists = any(
                    _is_base_healthy(a) and (a.balance >= 10.0) for a in accounts
                )
                if not allow_global_pause_on_oversized and any_usable_account_exists:
                    logger.warning(
                        "Holding oversized order %s (need ₹%.2f), queue stays open: %s",
                        order_id,
                        amount,
                        account_diag,
                    )
                    last_ts = self._last_oversized_alert_ts.get(order_id, -9999.0)
                    if alert_callback and (now_mono - last_ts) > 120:
                        self._last_oversized_alert_ts[order_id] = now_mono
                        max_bal = max(
                            (a.available_balance for a in accounts if _is_base_healthy(a)),
                            default=0.0,
                        )
                        await _dispatch_alert(
                            alert_callback,
                            f"⚠️ Order `{order_id}` needs `₹{amount:.2f}`, par abhi kisi ek healthy "
                            f"account mein itna balance nahi hai (max avail: ₹{max_bal:.2f}). "
                            "Sirf is order ko hold kiya hai — baaki chhote orders normal chalenge.",
                            alert_type="INSUFFICIENT_FOR_ORDER",
                            severity="WARNING",
                            title=f"Order Hold (Balance Short): ₹{amount:.0f}",
                            order_id=order_id,
                        )
                    return None, "INSUFFICIENT_FOR_ORDER"

            # 5. Zero healthy/funded accounts remain -> Global auto-pause + Critical alert
            reason = (
                f"Insufficient balance or unhealthy sessions across all accounts for ₹{amount:.2f}"
            )
            logger.warning(
                "Auto-pausing fulfillment for order %s (need ₹%.2f): %s",
                order_id,
                amount,
                account_diag,
            )
            await self.set_purchases_paused(True, reason=reason)
            if alert_callback and (now_mono - self._last_pause_alert_ts) > 60:
                self._last_pause_alert_ts = now_mono
                await _dispatch_alert(
                    alert_callback,
                    "🛑 **CRITICAL: ALL 5 ACCOUNTS EXHAUSTED — PURCHASES AUTO-PAUSED!**\n\n"
                    f"Order `{order_id}` needed `₹{amount:.2f}`, lekin Reserve Account #5 mein bhi "
                    "sufficient balance ya healthy session nahi hai.\n\n"
                    "👉 Top up wallet / refresh sessions, phir Admin Panel se Resume (ya `/resume`) chalao.",
                    alert_type="ACCOUNTS_EXHAUSTED",
                    severity="CRITICAL",
                    title="ALL 5 ACCOUNTS EXHAUSTED — Queue Auto-Paused",
                    order_id=order_id,
                )
            return None, "ALL_ACCOUNTS_EXHAUSTED_PAUSED"

    async def finalize_account_order(
        self,
        account_id: int,
        order_id: str,
        reserved_amount: float,
        actual_spent: Optional[float],
        outcome: str,
        mark_unhealthy_reason: Optional[str] = None,
        wallet_after: Optional[float] = None,
        transient_failure: bool = False,
        cooldown_seconds_override: Optional[int] = None,
        rest_gap_override: Optional[float] = None,
        live_balance: Optional[float] = None,
    ):
        """
        Releases lock & reserved balance after purchase finishes.
        Supports live closing wallet_after sync and circuit-breaker cooldowns.
        outcome: COMPLETED | FAILED | CANCELLED | MANUAL_REVIEW
        """
        async with self._alloc_lock:
            async with self.db.session_factory() as session:
                acc = await session.get(Account, account_id)
                if not acc:
                    return

                res_amt = round(max(0.0, float(reserved_amount)), 2)
                acc.reserved_balance = round(max(0.0, (acc.reserved_balance or 0.0) - res_amt), 2)
                if acc.active_order_id == order_id:
                    acc.is_busy = False
                    acc.active_order_id = None

                if mark_unhealthy_reason:
                    acc.is_healthy = False
                    acc.health_note = mark_unhealthy_reason[:250]
                    acc.last_health_check_at = utcnow()
                    self._seen_eligible.discard(account_id)
                elif outcome == "COMPLETED":
                    acc.consecutive_failures = 0
                    acc.cooldown_until = None
                    # Rooter cancels back-to-back orders on one account as duplicates,
                    # so make the account sit out a beat before it is handed another.
                    self._set_rest_gap(account_id, seconds=rest_gap_override)
                elif transient_failure:
                    acc.consecutive_failures = (acc.consecutive_failures or 0) + 1
                    cd_sec = (
                        max(5, int(cooldown_seconds_override))
                        if cooldown_seconds_override is not None
                        else self.config.account_cooldown_seconds
                    )
                    acc.cooldown_until = utcnow() + timedelta(seconds=cd_sec)
                    if acc.consecutive_failures >= self.config.account_max_consecutive_failures:
                        acc.is_healthy = False
                        acc.health_note = (
                            f"Circuit-breaker tripped after {acc.consecutive_failures} consecutive failures"
                        )
                        acc.last_health_check_at = utcnow()
                        self._seen_eligible.discard(account_id)
                else:
                    self._set_rest_gap(account_id, seconds=rest_gap_override)

                def _resolve_closing_balance(before: float, spent: float, reported: Optional[float]) -> float:
                    expected = round(max(0.0, before - spent), 2)
                    if reported is None or reported < 0:
                        return expected
                    cand = round(float(reported), 2)
                    # Reject stale unchanged readings (e.g. cached header before debit)
                    if spent >= 1.0 and abs(cand - before) < 0.01:
                        logger.warning(
                            "Ignoring stale wallet_after=₹%.2f for order %s (unchanged from ₹%.2f, spent ₹%.2f); using ₹%.2f",
                            cand, order_id, before, spent, expected,
                        )
                        return expected
                    # Reject wild jumps (e.g. receipt text matching the order amount instead of wallet)
                    max_drift = max(25.0, spent * 0.5)
                    if before > 0 and abs(cand - expected) > max_drift:
                        logger.warning(
                            "Ignoring implausible wallet_after=₹%.2f for order %s (expected ~₹%.2f from ₹%.2f - ₹%.2f); using ₹%.2f",
                            cand, order_id, expected, before, spent, expected,
                        )
                        return expected
                    return cand

                if live_balance is not None and outcome == "CANCELLED":
                    acc.balance = round(max(0.0, float(live_balance)), 2)
                if outcome == "COMPLETED":
                    spent = round(
                        max(0.0, float(actual_spent if actual_spent is not None else res_amt)), 2
                    )
                    acc.balance = _resolve_closing_balance(
                        float(acc.balance or 0.0), spent, wallet_after
                    )
                    session.add(
                        AccountTransaction(
                            account_id=acc.id,
                            order_id=order_id,
                            tx_type="PURCHASE_DEBIT",
                            amount=-spent,
                            balance_after=acc.balance,
                            note=f"Completed order {order_id}",
                        )
                    )
                elif outcome == "MANUAL_REVIEW":
                    spent = round(
                        max(0.0, float(actual_spent if actual_spent is not None else res_amt)), 2
                    )
                    acc.balance = _resolve_closing_balance(
                        float(acc.balance or 0.0), spent, wallet_after
                    )
                    session.add(
                        AccountTransaction(
                            account_id=acc.id,
                            order_id=order_id,
                            tx_type="MANUAL_REVIEW_HOLD",
                            amount=-spent,
                            balance_after=acc.balance,
                            note=f"Held pending manual review for {order_id}",
                        )
                    )

                await session.commit()

    async def refund_manual_review_hold(
        self,
        account_id: int,
        order_id: str,
        refund_amount: float,
        note: str = "Admin marked MANUAL_REVIEW as FAILED",
    ):
        """Restores held account balance when admin verifies Rooter did not charge a MANUAL_REVIEW order."""
        async with self._alloc_lock:
            async with self.db.session_factory() as session:
                acc = await session.get(Account, account_id)
                if not acc:
                    return
                amt = round(max(0.0, float(refund_amount)), 2)
                if amt <= 0:
                    return
                acc.balance = round((acc.balance or 0.0) + amt, 2)
                session.add(
                    AccountTransaction(
                        account_id=acc.id,
                        order_id=order_id,
                        tx_type="MANUAL_REVIEW_REFUND",
                        amount=amt,
                        balance_after=acc.balance,
                        note=note[:250],
                    )
                )
                await session.commit()

    async def get_pool_metrics(self) -> list[dict]:
        """Live fairness/pacing view of the pool for the admin queue snapshot."""
        now_mono = time.monotonic()
        async with self.db.session_factory() as session:
            accounts = (
                await session.execute(
                    select(Account).order_by(Account.priority.asc(), Account.id.asc())
                )
            ).scalars().all()
            reserve_id = self.config.max_accounts if self.config.max_accounts >= 5 else None
            return [
                {
                    "id": a.id,
                    "name": a.name,
                    "role": "RESERVE" if a.id == reserve_id else "PRIMARY",
                    "is_active": a.is_active,
                    "is_healthy": a.is_healthy,
                    "is_busy": a.is_busy,
                    "active_order_id": a.active_order_id,
                    "is_in_cooldown": a.is_in_cooldown,
                    "cooldown_seconds_left": self._cooldown_seconds_left(a),
                    "rest_seconds_left": self._rest_seconds_left(a.id, now_mono),
                    "consecutive_failures": a.consecutive_failures,
                    "recent_assigned_count": len(self._prune_history(a.id, now_mono)),
                    "fairness_load_score": self._effective_load(a.id, now_mono),
                    "last_assigned_at": self._last_assigned_iso.get(a.id),
                    "balance": round(a.balance or 0.0, 2),
                    "reserved_balance": round(a.reserved_balance or 0.0, 2),
                    "available_balance": a.available_balance,
                    "has_session_file": Path(a.session_path).is_file(),
                }
                for a in accounts
            ]

    async def list_accounts_summary(self) -> list[dict]:
        now_mono = time.monotonic()
        async with self.db.session_factory() as session:
            accounts = (
                await session.execute(
                    select(Account).order_by(Account.priority.asc(), Account.id.asc())
                )
            ).scalars().all()
            return [
                {
                    "id": a.id,
                    "name": a.name,
                    "priority": a.priority,
                    "is_active": a.is_active,
                    "is_healthy": a.is_healthy,
                    "is_busy": a.is_busy,
                    "is_in_cooldown": a.is_in_cooldown,
                    "cooldown_seconds_left": self._cooldown_seconds_left(a),
                    "rest_seconds_left": self._rest_seconds_left(a.id, now_mono),
                    "consecutive_failures": a.consecutive_failures,
                    "recent_assigned_count": len(self._prune_history(a.id, now_mono)),
                    "last_assigned_at": self._last_assigned_iso.get(a.id),
                    "active_order_id": a.active_order_id,
                    "balance": round(a.balance or 0.0, 2),
                    "reserved_balance": round(a.reserved_balance or 0.0, 2),
                    "available_balance": a.available_balance,
                    "has_session_file": Path(a.session_path).is_file(),
                    "health_note": a.health_note or "",
                    "last_health_check_at": to_utc_iso(a.last_health_check_at),
                }
                for a in accounts
            ]
