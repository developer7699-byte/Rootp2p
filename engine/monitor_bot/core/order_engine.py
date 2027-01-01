import asyncio
import inspect
import json
import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Any

import httpx
from sqlalchemy import desc, func, select
from sqlalchemy.exc import IntegrityError

from monitor_bot.config import Config
from monitor_bot.core.account_manager import AccountManager
from monitor_bot.core.catalog_sync import CatalogSyncService
from monitor_bot.core.database import Database, Order, OrderEvent, to_utc_iso, utcnow
from monitor_bot.core.pricing import calculate_net_profit
from monitor_bot.core.security import SecretCipher, sign_webhook_payload, validate_webhook_url
from monitor_bot.rooter_client import purchase_product

logger = logging.getLogger(__name__)

# Strict safety lists: ONLY errors verified BEFORE clicking Pay can auto-failover!
RETRYABLE_PRE_PAY_ERROR_CODES = frozenset(
    {
        "SESSION_MISSING",
        "SESSION_EXPIRED",
        "AUTOMATION_EXCEPTION",
        "INSUFFICIENT_OR_DISABLED",
        "CHECKOUT_DID_NOT_SUBMIT",
    }
)
NON_RETRYABLE_ERROR_CODES = frozenset(
    {
        "OUT_OF_STOCK",
        "INVALID_UID",
        "UID_REQUIRED",
        "WRONG_PACK_OR_PRICE_MISMATCH",
        "PRICE_CHANGED",
        "CUSTOM_INPUT_UNAVAILABLE",
        "PACK_NOT_FOUND",
        "CHECKOUT_NOT_FOUND",
        "CHECKOUT_DISABLED",
        "USER_CANCELLED",
        "CONFIRMATION_TIMEOUT",
        "PAYMENT_FAILED",
        "POST_PAY_EXCEPTION",
        "MANUAL_REVIEW_REQUIRED",
    }
)


async def _send_notifier_alert(notifier, text: str, **meta: Any):
    """Calls V3 structured UnifiedNotifier.send_alert with metadata, falling back cleanly to 1-arg V2/test notifiers."""
    if not notifier or not hasattr(notifier, "send_alert"):
        return
    fn = notifier.send_alert
    try:
        sig = inspect.signature(fn)
        accepts_kwargs = any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
        )
        if accepts_kwargs:
            await fn(text, **meta)
            return
        supported = {k: v for k, v in meta.items() if k in sig.parameters}
        if supported:
            await fn(text, **supported)
            return
    except (TypeError, ValueError):
        pass
    await fn(text)


class OrderEngine:
    """
    Production V3 Fulfillment Engine:
    - Race-proof idempotency (handles concurrent duplicate IntegrityError safely)
    - Up to 5 simultaneous purchases (1 active order per Rooter account)
    - HMAC-SHA256 signed webhooks with exponential backoff retries (1s, 3s, 8s) + SSRF validation
    - Exact Decimal profit math + automatic ledger refund on MANUAL_REVIEW -> FAILED
    - Automatic UI Drift escalation & Crash/Restart Recovery without duplicate spend
    - Live-updating Telegram Order Card (when optional Telegram backup bot is enabled)
    """

    def __init__(
        self,
        db: Database,
        cipher: SecretCipher,
        account_manager: AccountManager,
        catalog_sync: CatalogSyncService,
        config: Config,
        notifier,
    ):
        self.db = db
        self.cipher = cipher
        self.account_manager = account_manager
        self.catalog_sync = catalog_sync
        self.config = config
        self.notifier = notifier

        self._pending_order_ids: list[str] = []
        self._pending_set: set[str] = set()
        self._active_tasks: dict[str, asyncio.Task] = {}
        self._failed_accounts_by_order: dict[str, set[int]] = {}
        self._retry_count_by_order: dict[str, int] = {}
        # Proven-uncharged checkouts may retry the same login when no other
        # healthy account can take the order. Excluding the only funded
        # account used to fail a card Rooter never charged for.
        self._same_account_retry_ok: set[str] = set()
        self._enqueued_mono: dict[str, float] = {}

        # Backward-compat attribute for tests inspecting _queue.qsize()
        self._queue = self

        self._dispatcher_task: Optional[asyncio.Task] = None
        self._funding_task: Optional[asyncio.Task] = None
        self._wakeup_event = asyncio.Event()
        self._stop_event = asyncio.Event()
        # One live wallet read per order before a low stored balance is allowed
        # to hold it. Cleared when fulfillment resumes.
        self._live_balance_retried: set[str] = set()
        # When a held order was released. Its queue timeout counts from here,
        # so time spent waiting for a Rooter top-up does not fail it on release.
        self._resumed_at: dict[str, datetime] = {}
        self._last_launch_mono: float = 0.0
        self._avg_delivery_sec: float = 25.0

        self._order_tg_messages: dict[str, list[tuple[int, int]]] = {}
        self._exchange_received_orders: set[str] = set()

    def qsize(self) -> int:
        return len(self._pending_order_ids)

    def _enqueue_order_id(self, order_id: str, front: bool = False):
        if order_id in self._pending_set or order_id in self._active_tasks:
            return
        if front:
            self._pending_order_ids.insert(0, order_id)
        else:
            self._pending_order_ids.append(order_id)
        self._pending_set.add(order_id)
        self._enqueued_mono.setdefault(order_id, time.monotonic())
        self._wakeup_event.set()

    def _remove_pending(self, order_id: str):
        if order_id in self._pending_set:
            self._pending_set.discard(order_id)
            try:
                self._pending_order_ids.remove(order_id)
            except ValueError:
                pass

    def _cleanup_order_tracking(self, order_id: str):
        self._remove_pending(order_id)
        self._failed_accounts_by_order.pop(order_id, None)
        self._retry_count_by_order.pop(order_id, None)
        self._same_account_retry_ok.discard(order_id)
        self._enqueued_mono.pop(order_id, None)
        self._live_balance_retried.discard(order_id)
        self._resumed_at.pop(order_id, None)

    def _effective_concurrency_limit(self) -> int:
        cfg_limit = int(
            getattr(self.config, "max_concurrent_checkouts", self.config.max_accounts)
        )
        return max(1, min(self.config.max_accounts, cfg_limit))

    def _is_safe_pre_pay_retry(self, result: dict) -> bool:
        """ONLY True if Pay was NOT clicked. Post-pay/ambiguous results never auto-retry."""
        if result.get("status") != "FAILED":
            return False
        if result.get("needs_manual_review"):
            return False
        # "Never retry after the Pay click" guards against money we cannot account
        # for. A wallet proven not to have moved removes exactly that doubt, so the
        # order is safe to place again -- usually on a different account.
        if result.get("charge_verified_absent") is True:
            return True
        if result.get("payment_attempted") is True:
            return False
        err_code = str(result.get("error_code") or "").upper()
        if err_code in NON_RETRYABLE_ERROR_CODES:
            return False
        if result.get("payment_attempted") is False and err_code in RETRYABLE_PRE_PAY_ERROR_CODES:
            return True
        return err_code in RETRYABLE_PRE_PAY_ERROR_CODES

    def _get_queue_estimate(self, order_id: str) -> tuple[Optional[int], Optional[int]]:
        if order_id in self._active_tasks:
            return 0, max(5, int(round(self._avg_delivery_sec)))
        if order_id not in self._pending_set:
            return None, None
        try:
            pos = self._pending_order_ids.index(order_id) + 1
        except ValueError:
            return None, None
        cap = self._effective_concurrency_limit()
        waves = (pos + cap - 1) // cap
        est = max(5, int(round(waves * self._avg_delivery_sec)))
        return pos, est

    async def recover_on_startup(self):
        """Safely recovers state after crash/restart without duplicating purchases."""
        await self.account_manager.restore_sessions_from_db()
        cleared_accounts = await self.account_manager.reset_stale_busy_flags()

        moved_to_review: list[str] = []
        requeued: list[str] = []

        async with self.db.session_factory() as session:
            # Orders that were mid-checkout during crash MUST NOT be auto-retried
            in_flight = (
                await session.execute(
                    select(Order).where(Order.status.in_(["ALLOCATED", "PROCESSING"]))
                )
            ).scalars().all()

            for ord_row in in_flight:
                ord_row.status = "MANUAL_REVIEW"
                ord_row.error_code = "RESTART_RECOVERY_REVIEW"
                ord_row.error_message = (
                    "Server restarted while purchase was in progress. "
                    "Moved to MANUAL_REVIEW to prevent duplicate spend."
                )
                session.add(
                    OrderEvent(
                        order_id=ord_row.id,
                        event_type="CRASH_RECOVERY",
                        message=ord_row.error_message,
                    )
                )
                moved_to_review.append(ord_row.external_order_id)

            # Orders that were strictly queued (never started checkout) can safely resume
            queued = (
                await session.execute(
                    select(Order)
                    .where(Order.status == "PENDING")
                    .order_by(Order.created_at.asc())
                )
            ).scalars().all()

            for ord_row in queued:
                requeued.append(ord_row.id)

            if requeued:
                resumed_events = (
                    await session.execute(
                        select(OrderEvent.order_id, func.max(OrderEvent.created_at))
                        .where(
                            OrderEvent.order_id.in_(requeued),
                            OrderEvent.event_type == "RESUMED",
                        )
                        .group_by(OrderEvent.order_id)
                    )
                ).all()
                for oid, resumed_at in resumed_events:
                    if resumed_at:
                        self._resumed_at[oid] = resumed_at

            await session.commit()

        for oid in requeued:
            self._enqueue_order_id(oid)

        if moved_to_review:
            await _send_notifier_alert(
                self.notifier,
                "⚠️ **Server Restart Recovery Alert**\n"
                "Ye orders checkout ke beech server restart hone ki wajah se "
                "`MANUAL_REVIEW` mein daal diye gaye hain (duplicate purchase prevent karne ke liye):\n"
                + "\n".join(f"• `{ext_id}`" for ext_id in moved_to_review),
                alert_type="CRASH_RECOVERY",
                severity="CRITICAL",
                title="Server Restart Recovery — Manual Review Required",
            )

        logger.info(
            "Startup recovery complete: cleared_locks=%d, manual_review=%d, requeued=%d",
            len(cleared_accounts),
            len(moved_to_review),
            len(requeued),
        )
        # A restart must not leave a topped-up wallet sitting behind yesterday's
        # pause. Live balances are re-read only when fulfillment is already held
        # for funds, so a normal boot does not open Rooter for every account.
        await self.check_held_funding()

    def start_workers(self):
        if self._dispatcher_task and not self._dispatcher_task.done():
            return
        self._stop_event.clear()
        self._wakeup_event.set()
        self._dispatcher_task = asyncio.create_task(
            self._dispatcher_loop(), name="smart_queue_dispatcher"
        )
        if self._funding_task is None or self._funding_task.done():
            self._funding_task = asyncio.create_task(
                self._funding_watch_loop(), name="rooter_funding_watch"
            )
        logger.info(
            "Smart queue dispatcher started (max_concurrent=%d, min_gap=%.1fs, stagger=%.1fs)",
            self._effective_concurrency_limit(),
            float(getattr(self.config, "account_min_gap_seconds", 3.0)),
            float(getattr(self.config, "checkout_start_stagger_seconds", 1.5)),
        )

    async def stop_workers(self):
        self._stop_event.set()
        self._wakeup_event.set()
        if self._dispatcher_task and not self._dispatcher_task.done():
            self._dispatcher_task.cancel()
            try:
                await self._dispatcher_task
            except asyncio.CancelledError:
                pass
        self._dispatcher_task = None
        if self._funding_task and not self._funding_task.done():
            self._funding_task.cancel()
            try:
                await self._funding_task
            except asyncio.CancelledError:
                pass
        self._funding_task = None

        active = list(self._active_tasks.values())
        for t in active:
            t.cancel()
        for t in active:
            try:
                await t
            except asyncio.CancelledError:
                pass
        self._active_tasks.clear()

    async def resume_paused_orders(self, only_ids: Optional[set[str]] = None) -> int:
        """Called when admin resumes queue after fixing balance/sessions.

        `only_ids` limits the release to those orders; the rest stay held.
        """
        await self.account_manager.set_purchases_paused(False, reason="")
        resumed = 0
        async with self.db.session_factory() as session:
            rows = (
                await session.execute(
                    select(Order)
                    .where(Order.status == "QUEUED_PAUSED")
                    .order_by(Order.created_at.asc())
                )
            ).scalars().all()
            to_queue: list[str] = []
            for row in rows:
                if only_ids is not None and row.id not in only_ids:
                    continue
                row.status = "PENDING"
                row.error_code = None
                row.error_message = None
                session.add(
                    OrderEvent(
                        order_id=row.id,
                        event_type="RESUMED",
                        message="Admin resumed paused fulfillment queue",
                    )
                )
                self._failed_accounts_by_order.pop(row.id, None)
                self._same_account_retry_ok.discard(row.id)
                to_queue.append(row.id)
                resumed += 1
            await session.commit()

        # Only hand the dispatcher orders whose PENDING status is committed: the
        # enqueue wakes it immediately, and it drops anything still reading
        # QUEUED_PAUSED in its own session as stale.
        self._live_balance_retried.clear()
        now = utcnow()
        for oid in to_queue:
            self._resumed_at[oid] = now
            self._enqueue_order_id(oid)
        self._wakeup_event.set()
        return resumed

    @staticmethod
    def _is_auto_funding_pause(reason: str) -> bool:
        text = (reason or "").lower()
        return "insufficient balance" in text or "unhealthy sessions" in text

    async def _held_orders(self) -> list[tuple[str, float]]:
        async with self.db.session_factory() as session:
            rows = (
                await session.execute(
                    select(Order).where(Order.status == "QUEUED_PAUSED")
                )
            ).scalars().all()
            return [(row.id, float(row.rooter_payable_price or 0.0)) for row in rows]

    async def try_resume_if_funded(self) -> int:
        """
        Starts held gift-card and top-up orders again once Rooter can pay.

        An admin pause stays paused. Only the automatic hold for a low wallet
        or a dead session is lifted here, and only when a healthy account can
        cover the cheapest held order. Orders the website never managed to
        submit are retried by the API sweep once this pause is gone.
        """
        paused, reason = await self.account_manager.is_purchases_paused()
        held = await self._held_orders()
        if paused and not self._is_auto_funding_pause(reason):
            return 0
        if not paused and not held:
            return 0
        if not held:
            if not await self.account_manager.has_funded_account(0.01):
                return 0
            logger.info("Rooter wallet is funded again; lifting the automatic pause")
            return await self.resume_paused_orders()

        # Release only what the wallet can pay now. A bigger order stays held
        # and keeps being watched instead of bouncing back into the queue.
        fundable = {
            order_id
            for order_id, amount in held
            if await self.account_manager.has_funded_account(amount)
        }
        if not fundable:
            # A partial top-up lets smaller new orders through again; the
            # orders that still cost too much stay held on their own.
            if paused and await self.account_manager.has_funded_account(10.0):
                logger.info("Rooter wallet is usable again; lifting the automatic pause")
                await self.account_manager.set_purchases_paused(False, reason="")
            return 0
        logger.info(
            "Rooter can fund %d of %d held orders again; resuming fulfillment",
            len(fundable),
            len(held),
        )
        return await self.resume_paused_orders(only_ids=fundable)

    async def check_held_funding(self) -> int:
        """
        Re-reads the live Rooter wallets whenever an order is waiting for funds.

        That covers both holds: the whole queue paused for an empty wallet, and
        a single order held as INSUFFICIENT_FOR_ORDER while the queue stays open.
        The second kind used to be judged only on the stale stored balance.
        """
        paused, reason = await self.account_manager.is_purchases_paused()
        if paused and not self._is_auto_funding_pause(reason):
            return 0
        if not paused and not await self._held_orders():
            return 0
        await self.account_manager.refresh_live_balances()
        return await self.try_resume_if_funded()

    async def _funding_watch_loop(self):
        """
        Adding money on Rooter does not notify this engine. While any order is
        held for funds, re-read the live wallets and resume as soon as one can pay.
        """
        while not self._stop_event.is_set():
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=15.0)
                return
            except asyncio.TimeoutError:
                pass
            try:
                await self.check_held_funding()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Funding watch failed")

    async def create_order(
        self,
        external_order_id: str,
        idempotency_key: str,
        product_keyword: str,
        requested_value: str,
        is_custom: bool = False,
        pack_label: Optional[str] = None,
        pack_id: Optional[int] = None,
        gaming_uid: Optional[str] = None,
        callback_url: Optional[str] = None,
        source: str = "WEBSITE",
    ) -> tuple[dict, bool]:
        """
        Creates a new persistent order with race-proof idempotency & SSRF callback validation.
        Returns (order_dict, created_new: bool).
        """
        ext_id = external_order_id.strip()
        idem_key = idempotency_key.strip()
        validated_cb = validate_webhook_url(callback_url, self.config.allowed_webhook_hosts)

        async with self.db.session_factory() as session:
            existing = (
                await session.execute(
                    select(Order).where(
                        (Order.idempotency_key == idem_key)
                        | (Order.external_order_id == ext_id)
                    )
                )
            ).scalar_one_or_none()
            if existing is not None:
                return self._serialize_order(existing, include_secrets=False), False

        paused, pause_reason = await self.account_manager.is_purchases_paused()
        if paused:
            raise PermissionError(
                f"Fulfillment is currently paused by safety guard: {pause_reason or 'Admin pause'}"
            )

        pricing = await self.catalog_sync.resolve_order_pricing(
            keyword=product_keyword,
            requested_value=requested_value,
            is_custom=is_custom,
            pack_label=pack_label,
            pack_id=pack_id,
        )

        if pricing["requires_uid"] and not (gaming_uid and gaming_uid.strip()):
            raise ValueError(f"Gaming UID is mandatory for {pricing['product_name']}")

        order_id = f"ORD_{uuid.uuid4().hex[:12].upper()}"

        try:
            async with self.db.session_factory() as session:
                order = Order(
                    id=order_id,
                    external_order_id=ext_id,
                    idempotency_key=idem_key,
                    source=source,
                    product_keyword=pricing["product_keyword"],
                    product_name=pricing["product_name"],
                    pack_label=pricing["pack_label"],
                    requested_value=pricing["target_value"],
                    is_custom=is_custom,
                    gaming_uid=gaming_uid.strip() if gaming_uid else None,
                    status="PENDING",
                    rooter_payable_price=pricing["rooter_payable_price"],
                    margin_percent=pricing["margin_percent"],
                    customer_price=pricing["customer_price"],
                    net_profit=pricing["net_profit"],
                    callback_url=validated_cb,
                )
                session.add(order)
                session.add(
                    OrderEvent(
                        order_id=order_id,
                        event_type="CREATED",
                        message=(
                            f"Order accepted ({source}) | Cost ₹{pricing['rooter_payable_price']:.2f} "
                            f"| Margin {pricing['margin_percent']}% | User ₹{pricing['customer_price']:.2f}"
                        ),
                    )
                )
                await session.commit()
                order_dict = self._serialize_order(order, include_secrets=False)
        except IntegrityError:
            # Concurrent duplicate request raced past initial SELECT -> return existing safely!
            async with self.db.session_factory() as session:
                existing = (
                    await session.execute(
                        select(Order).where(
                            (Order.idempotency_key == idem_key)
                            | (Order.external_order_id == ext_id)
                        )
                    )
                ).scalar_one_or_none()
                if existing is not None:
                    return self._serialize_order(existing, include_secrets=False), False
            raise

        await self._post_or_update_telegram_card(
            order_id=order_id,
            text=self._format_order_card(
                order_dict,
                stage_text="⏳ **Queued — Allocating Rooter Account...**",
            ),
        )

        self._enqueue_order_id(order_id)
        return order_dict, True

    async def _dispatcher_loop(self):
        while not self._stop_event.is_set():
            dispatched_any = False
            max_conc = self._effective_concurrency_limit()
            stagger = max(0.0, float(getattr(self.config, "checkout_start_stagger_seconds", 1.5)))
            max_wait = max(60, int(getattr(self.config, "queue_max_wait_seconds", 1800)))

            if self._pending_order_ids and len(self._active_tasks) < max_conc:
                now_mono = time.monotonic()
                # Anti-starvation: anything waiting 2 minutes jumps the skip-ahead queue.
                candidates = sorted(
                    list(self._pending_order_ids),
                    key=lambda oid: (
                        0 if (now_mono - self._enqueued_mono.get(oid, now_mono)) >= 120.0 else 1,
                        self._enqueued_mono.get(oid, now_mono),
                    ),
                )

                for order_id in candidates:
                    if self._stop_event.is_set():
                        return
                    if len(self._active_tasks) >= max_conc:
                        break
                    if order_id in self._active_tasks or order_id not in self._pending_set:
                        continue

                    async with self.db.session_factory() as session:
                        ord_row = await session.get(Order, order_id)
                        if not ord_row or ord_row.status != "PENDING":
                            self._cleanup_order_tracking(order_id)
                            continue
                        required_amount = ord_row.rooter_payable_price
                        created_at = self._resumed_at.get(order_id) or ord_row.created_at
                        if created_at and created_at.tzinfo is None:
                            created_at = created_at.replace(tzinfo=timezone.utc)
                        waited_sec = (
                            (utcnow() - created_at).total_seconds()
                            if created_at
                            else (
                                time.monotonic()
                                - self._enqueued_mono.get(order_id, time.monotonic())
                            )
                        )

                    if waited_sec >= max_wait:
                        await self._fail_order_timeout(order_id)
                        continue

                    if stagger > 0 and self._last_launch_mono > 0:
                        elapsed_since_last = time.monotonic() - self._last_launch_mono
                        if elapsed_since_last < stagger:
                            await asyncio.sleep(stagger - elapsed_since_last)

                    excluded = self._failed_accounts_by_order.get(order_id, set())
                    acc, alloc_code = await self.account_manager.allocate_account_for_order(
                        order_id=order_id,
                        required_amount=required_amount,
                        alert_callback=self.notifier.send_alert if self.notifier else None,
                        exclude_account_ids=excluded,
                        allow_global_pause_on_oversized=False,
                    )
                    # Prefer a different login after a reset checkout. If that
                    # login is the only one that can buy, place the order again
                    # on it once it has rested — the wallet already proved
                    # nothing was charged.
                    if (
                        acc is None
                        and excluded
                        and order_id in self._same_account_retry_ok
                        and alloc_code != "ALL_ACCOUNTS_BUSY"
                    ):
                        acc, alloc_code = await self.account_manager.allocate_account_for_order(
                            order_id=order_id,
                            required_amount=required_amount,
                            alert_callback=self.notifier.send_alert if self.notifier else None,
                            exclude_account_ids=set(),
                            allow_global_pause_on_oversized=False,
                        )

                    if acc is not None:
                        self._remove_pending(order_id)
                        self._last_launch_mono = time.monotonic()
                        async with self.db.session_factory() as session:
                            row = await session.get(Order, order_id)
                            if row:
                                row.status = "PROCESSING"
                                row.account_id = acc.id
                                row.started_at = utcnow()
                                retry_n = self._retry_count_by_order.get(order_id, 0)
                                msg = (
                                    f"Allocated {acc.name} (Fair Pool"
                                    + (f", Failover Retry #{retry_n})" if retry_n > 0 else ")")
                                )
                                session.add(
                                    OrderEvent(
                                        order_id=order_id, event_type="PROCESSING", message=msg
                                    )
                                )
                                await session.commit()
                                snap = self._serialize_order(row, include_secrets=False)
                            else:
                                snap = None

                        if snap is None:
                            await self.account_manager.finalize_account_order(
                                account_id=acc.id,
                                order_id=order_id,
                                reserved_amount=required_amount,
                                actual_spent=None,
                                outcome="CANCELLED",
                            )
                            continue

                        task = asyncio.create_task(
                            self._execute_order_task(order_id, acc, required_amount, snap),
                            name=f"exec_{order_id}",
                        )
                        self._active_tasks[order_id] = task
                        dispatched_any = True
                        continue

                    # A temporarily busy pool is not a problem -- wait for the next tick.
                    if alloc_code == "ALL_ACCOUNTS_BUSY":
                        continue

                    # Stored wallet figures go stale after a Rooter top-up. Read the
                    # live balance once before holding the customer's paid order.
                    code = str(alloc_code or "")
                    funding_short = (
                        code in ("INSUFFICIENT_FOR_ORDER", "ALL_ACCOUNTS_EXHAUSTED_PAUSED")
                        or (
                            code.startswith("PURCHASES_PAUSED:")
                            and self._is_auto_funding_pause(code)
                        )
                    )
                    if funding_short and order_id not in self._live_balance_retried:
                        self._live_balance_retried.add(order_id)
                        await self.account_manager.refresh_live_balances()
                        await self.try_resume_if_funded()
                        continue

                    if alloc_code == "INSUFFICIENT_FOR_ORDER":
                        retries_done = self._retry_count_by_order.get(order_id, 0)
                        if retries_done > 0 and excluded:
                            await self._fail_order_code(
                                order_id,
                                "PRE_PAY_FAILOVER_EXHAUSTED",
                                f"All healthy accounts failed or lacked ₹{required_amount:.2f} before payment.",
                            )
                        else:
                            await self._pause_single_order(
                                order_id,
                                alloc_code,
                                f"No single healthy account currently has ₹{required_amount:.2f} available. "
                                "Held separately so smaller orders continue normally.",
                            )
                        continue

                    await self._pause_single_order(
                        order_id,
                        alloc_code,
                        "Paused waiting for admin to top up / refresh accounts",
                    )

            if dispatched_any:
                continue

            self._wakeup_event.clear()
            sleep_for = (
                self.account_manager.get_wait_hint_seconds()
                if self._pending_order_ids
                else 5.0
            )
            try:
                await asyncio.wait_for(self._wakeup_event.wait(), timeout=sleep_for)
            except asyncio.TimeoutError:
                continue

    async def _fail_order_timeout(self, order_id: str):
        self._cleanup_order_tracking(order_id)
        async with self.db.session_factory() as session:
            ord_row = await session.get(Order, order_id)
            if ord_row and ord_row.status == "PENDING":
                ord_row.status = "FAILED"
                ord_row.error_code = "QUEUE_TIMEOUT"
                ord_row.error_message = (
                    "Timed out waiting in queue for an available healthy Rooter account"
                )
                ord_row.completed_at = utcnow()
                session.add(
                    OrderEvent(
                        order_id=order_id,
                        event_type="FAILED",
                        message=ord_row.error_message,
                    )
                )
                await session.commit()
                snap = self._serialize_order(ord_row, include_secrets=False)
            else:
                return
        await self._post_or_update_telegram_card(
            order_id=order_id,
            text=self._format_order_card(
                snap, stage_text="❌ **Failed — Queue Max Wait Exceeded**"
            ),
        )
        await self._push_webhook_if_configured(order_id)

    async def _fail_order_code(self, order_id: str, error_code: str, error_message: str):
        self._cleanup_order_tracking(order_id)
        async with self.db.session_factory() as session:
            ord_row = await session.get(Order, order_id)
            if not ord_row:
                return
            ord_row.status = "FAILED"
            ord_row.error_code = error_code
            ord_row.error_message = error_message
            ord_row.completed_at = utcnow()
            session.add(
                OrderEvent(order_id=order_id, event_type="FAILED", message=error_message)
            )
            await session.commit()
            snap = self._serialize_order(ord_row, include_secrets=False)
        await self._post_or_update_telegram_card(
            order_id=order_id,
            text=self._format_order_card(snap, stage_text=f"❌ **Failed:** {error_message}"),
        )
        await self._push_webhook_if_configured(order_id)

    async def _pause_single_order(self, order_id: str, error_code: str, error_message: str):
        """Holds ONE order without touching the rest of the queue."""
        self._remove_pending(order_id)
        async with self.db.session_factory() as session:
            ord_row = await session.get(Order, order_id)
            if not ord_row:
                return
            ord_row.status = "QUEUED_PAUSED"
            ord_row.error_code = error_code
            ord_row.error_message = error_message
            session.add(
                OrderEvent(
                    order_id=order_id,
                    event_type="PAUSED",
                    message=f"{error_code}: {error_message}",
                )
            )
            await session.commit()
            snap = self._serialize_order(ord_row, include_secrets=False)
        await self._post_or_update_telegram_card(
            order_id=order_id,
            text=self._format_order_card(
                snap,
                stage_text=f"⏸️ **Held ({error_code})** — Top up / resume to process",
            ),
        )

    async def _hold_if_wallet_short(
        self, order_id: str, account_id: int, required_amount: float
    ) -> bool:
        """
        Checkout found Pay disabled before any money moved. If the live wallet
        is short, release the account and put the order back so the dispatcher
        holds it for funds. Returns False, touching nothing, when the wallet
        can pay or could not be read.
        """
        try:
            live = await self.account_manager.read_live_balance(account_id)
        except Exception:
            logger.exception("Could not re-read wallet for account #%s", account_id)
            return False
        if live is None or live >= float(required_amount):
            return False

        await self.account_manager.finalize_account_order(
            account_id=account_id,
            order_id=order_id,
            reserved_amount=required_amount,
            actual_spent=None,
            outcome="CANCELLED",
            live_balance=live,
        )
        async with self.db.session_factory() as session:
            ord_row = await session.get(Order, order_id)
            if ord_row:
                ord_row.status = "PENDING"
                ord_row.account_id = None
                ord_row.started_at = None
                await session.commit()
        self._failed_accounts_by_order.pop(order_id, None)
        self._live_balance_retried.add(order_id)
        self._active_tasks.pop(order_id, None)
        self._enqueue_order_id(order_id, front=True)
        logger.warning(
            "Order %s found account #%s short at checkout; requeueing for funds",
            order_id,
            account_id,
        )
        return True

    async def _execute_order_task(
        self,
        order_id: str,
        account,
        required_amount: float,
        order_snapshot: dict,
    ):
        started_mono = time.monotonic()
        released_account = False
        try:
            await self._post_or_update_telegram_card(
                order_id=order_id,
                text=self._format_order_card(
                    order_snapshot,
                    stage_text=f"⚙️ **Processing on Rooter via Account #{account.id}...**",
                ),
            )

            product_url = (
                f"{self.config.rooter_base_url}/product/{order_snapshot['product_keyword']}"
            )
            result = await purchase_product(
                product_url=product_url,
                target_value=order_snapshot["requested_value"],
                storage_path=account.session_path,
                status_callback=None,
                confirm_future=None,
                uid_input_callback=None,
                is_custom=order_snapshot["is_custom"],
                selected_label=order_snapshot["pack_label"],
                provided_uid=order_snapshot["gaming_uid"],
                expected_payable_price=order_snapshot["rooter_payable_price"],
                price_tolerance=self.config.price_tolerance_inr,
                dry_run=self.config.dry_run,
                strict_topup_manual_review=self.config.strict_topup_manual_review,
                order_ref=order_id,
            )

            duration = result.get("duration_seconds") or round(time.monotonic() - started_mono, 2)
            outcome_status = result.get("status", "FAILED")
            actual_payable = result.get("payable_price")
            err_code = str(result.get("error_code") or "")
            mark_unhealthy = (
                "Session expired/missing during checkout"
                if err_code in ("SESSION_EXPIRED", "SESSION_MISSING")
                else None
            )

            max_retries = max(0, int(getattr(self.config, "max_pre_pay_retries", 2)))
            current_retries = self._retry_count_by_order.get(order_id, 0)
            pre_pay_cd = int(getattr(self.config, "pre_pay_cooldown_seconds", 25))
            is_pre_pay_retryable = self._is_safe_pre_pay_retry(result)

            if is_pre_pay_retryable and err_code == "INSUFFICIENT_OR_DISABLED":
                if await self._hold_if_wallet_short(order_id, account.id, required_amount):
                    released_account = True
                    return

            if is_pre_pay_retryable and current_retries < max_retries:
                # A reset checkout is Rooter refusing to submit, not a sick
                # account. Rest the login and retry; do not count it toward
                # the consecutive-failure circuit breaker.
                uncharged_reset = err_code == "CHECKOUT_DID_NOT_SUBMIT"
                await self.account_manager.finalize_account_order(
                    account_id=account.id,
                    order_id=order_id,
                    reserved_amount=required_amount,
                    actual_spent=None,
                    outcome="FAILED",
                    mark_unhealthy_reason=mark_unhealthy,
                    transient_failure=(mark_unhealthy is None and not uncharged_reset),
                    cooldown_seconds_override=pre_pay_cd,
                    rest_gap_override=float(pre_pay_cd) if uncharged_reset else None,
                )
                released_account = True

                self._failed_accounts_by_order.setdefault(order_id, set()).add(account.id)
                if uncharged_reset:
                    self._same_account_retry_ok.add(order_id)
                new_retry_num = current_retries + 1
                self._retry_count_by_order[order_id] = new_retry_num

                async with self.db.session_factory() as session:
                    ord_row = await session.get(Order, order_id)
                    if ord_row:
                        ord_row.status = "PENDING"
                        ord_row.account_id = None
                        ord_row.started_at = None
                        ord_row.error_code = f"RETRYING_{err_code}"
                        ord_row.error_message = (
                            f"Pre-pay error on Acc #{account.id} ({err_code}); "
                            f"auto-failing over to another healthy account "
                            f"(attempt {new_retry_num}/{max_retries})."
                        )
                        session.add(
                            OrderEvent(
                                order_id=order_id,
                                event_type="RETRY_FAILOVER",
                                message=ord_row.error_message,
                            )
                        )
                        await session.commit()
                        retry_snap = self._serialize_order(ord_row, include_secrets=False)
                    else:
                        retry_snap = None

                self._active_tasks.pop(order_id, None)
                self._enqueue_order_id(order_id, front=True)
                if retry_snap:
                    await self._post_or_update_telegram_card(
                        order_id=order_id,
                        text=self._format_order_card(
                            retry_snap,
                            stage_text=(
                                f"🔄 **Auto-Failover Retry {new_retry_num}/{max_retries}** "
                                f"(Acc #{account.id} pre-pay `{err_code}` -> switching account)"
                            ),
                        ),
                    )
                logger.warning(
                    "Order %s pre-pay failover %d/%d from Acc #%d (%s)",
                    order_id,
                    new_retry_num,
                    max_retries,
                    account.id,
                    err_code,
                )
                return

            if outcome_status == "COMPLETED" and duration > 0:
                self._avg_delivery_sec = round(
                    (self._avg_delivery_sec * 0.7) + (float(duration) * 0.3), 2
                )

            transient_fail = outcome_status == "FAILED" and err_code in (
                "PAYMENT_FAILED",
                "AUTOMATION_EXCEPTION",
            )

            # Escalate UI drift signals to CatalogSyncService (auto-pauses ONLY the broken product)
            if result.get("ui_drift"):
                await self.catalog_sync.record_ui_drift_signal(
                    keyword=order_snapshot["product_keyword"],
                    reason=f"{err_code}: {result.get('error', '')}",
                    screenshot_path=result.get("screenshot_path"),
                )

            await self.account_manager.finalize_account_order(
                account_id=account.id,
                order_id=order_id,
                reserved_amount=required_amount,
                actual_spent=actual_payable
                if outcome_status in ("COMPLETED", "MANUAL_REVIEW")
                else None,
                outcome=outcome_status,
                mark_unhealthy_reason=mark_unhealthy,
                wallet_after=result.get("wallet_after"),
                transient_failure=transient_fail,
            )
            released_account = True

            plain_code = result.get("code")
            plain_pin = result.get("pin")
            async with self.db.session_factory() as session:
                ord_row = await session.get(Order, order_id)
                ord_row.status = outcome_status
                ord_row.delivery_type = result.get("delivery_type")
                ord_row.provider_order_id = result.get("provider_order_id")
                ord_row.duration_seconds = duration
                ord_row.screenshot_path = result.get("screenshot_path")
                ord_row.completed_at = utcnow()

                if actual_payable is not None and actual_payable > 0:
                    ord_row.rooter_payable_price = round(float(actual_payable), 2)
                    ord_row.net_profit = calculate_net_profit(
                        ord_row.customer_price, ord_row.rooter_payable_price
                    )

                if outcome_status == "COMPLETED":
                    ord_row.encrypted_code = self.cipher.encrypt(plain_code)
                    ord_row.encrypted_pin = self.cipher.encrypt(plain_pin)
                    ord_row.error_code = None
                    ord_row.error_message = None
                else:
                    ord_row.error_code = err_code or "FAILED"
                    ord_row.error_message = result.get("error")

                session.add(
                    OrderEvent(
                        order_id=order_id,
                        event_type=outcome_status,
                        message=result.get("error")
                        or f"Completed in {duration}s ({result.get('delivery_type')})",
                    )
                )
                await session.commit()
                final_snapshot = self._serialize_order(ord_row, include_secrets=False)

            self._cleanup_order_tracking(order_id)

            if outcome_status == "MANUAL_REVIEW":
                await _send_notifier_alert(
                    self.notifier,
                    f"⚠️ **MANUAL REVIEW REQUIRED:** Order `{final_snapshot['external_order_id']}` "
                    f"({final_snapshot['product_name']}). Rooter ID: "
                    f"`{final_snapshot.get('provider_order_id') or 'N/A'}`. "
                    "Verify screenshot on Admin Panel — do NOT auto-refund or auto-retry!",
                    alert_type="MANUAL_REVIEW",
                    severity="WARNING",
                    title=f"Manual Review: {final_snapshot['external_order_id']}",
                    order_id=order_id,
                    product_keyword=final_snapshot["product_keyword"],
                    screenshot_path=final_snapshot.get("screenshot_path"),
                )

            exchange_delivery_label = "📦 Ready for Exchange Pickup"
            if outcome_status == "COMPLETED" and final_snapshot.get("callback_url"):
                pushed = await self._push_webhook_if_configured(order_id)
                if pushed:
                    self._exchange_received_orders.add(order_id)
                    exchange_delivery_label = "✅ Received by Exchange (Webhook Confirmed)"
                else:
                    exchange_delivery_label = "⚠️ Webhook Pending — Ready via API Poll"
            elif outcome_status in ("FAILED", "MANUAL_REVIEW") and final_snapshot.get(
                "callback_url"
            ):
                await self._push_webhook_if_configured(order_id)

            if outcome_status == "COMPLETED":
                await self._post_or_update_telegram_card(
                    order_id=order_id,
                    text=self._format_completed_card(
                        final_snapshot,
                        code=plain_code,
                        pin=plain_pin,
                        exchange_delivery_label=exchange_delivery_label,
                    ),
                )
            elif outcome_status == "MANUAL_REVIEW":
                await self._post_or_update_telegram_card(
                    order_id=order_id,
                    text=self._format_order_card(
                        final_snapshot,
                        stage_text=(
                            f"⚠️ **MANUAL REVIEW REQUIRED** ({duration:.1f}s)\n"
                            f"• **Reason:** {final_snapshot.get('error_message')}\n"
                            f"• **Rooter Order ID:** "
                            f"`{final_snapshot.get('provider_order_id') or 'N/A'}`\n"
                            "• Auto-retry disabled for safety. Verify on Rooter & resolve via Admin Panel."
                        ),
                    ),
                    followup_photo=final_snapshot.get("screenshot_path"),
                )
            else:
                await self._post_or_update_telegram_card(
                    order_id=order_id,
                    text=self._format_order_card(
                        final_snapshot,
                        stage_text=(
                            f"❌ **Order Failed** ({duration:.1f}s)\n"
                            f"• **Code:** `{final_snapshot.get('error_code') or 'FAILED'}`\n"
                            f"• **Reason:** {final_snapshot.get('error_message') or 'Unknown error'}\n"
                            "• Exchange can trigger instant auto-refund."
                        ),
                    ),
                    followup_photo=final_snapshot.get("screenshot_path"),
                )
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.exception(
                "Unhandled error executing order %s on Acc #%s: %s", order_id, account.id, e
            )
            if not released_account:
                await self.account_manager.finalize_account_order(
                    account_id=account.id,
                    order_id=order_id,
                    reserved_amount=required_amount,
                    actual_spent=None,
                    outcome="MANUAL_REVIEW",
                    transient_failure=True,
                )
                released_account = True
            self._cleanup_order_tracking(order_id)
            async with self.db.session_factory() as session:
                ord_row = await session.get(Order, order_id)
                if ord_row and ord_row.status == "PROCESSING":
                    ord_row.status = "MANUAL_REVIEW"
                    ord_row.error_code = "ENGINE_UNHANDLED_EXCEPTION"
                    ord_row.error_message = str(e)[:300]
                    ord_row.completed_at = utcnow()
                    session.add(
                        OrderEvent(
                            order_id=order_id,
                            event_type="MANUAL_REVIEW",
                            message=ord_row.error_message,
                        )
                    )
                    await session.commit()
        finally:
            if not released_account:
                try:
                    await self.account_manager.finalize_account_order(
                        account_id=account.id,
                        order_id=order_id,
                        reserved_amount=required_amount,
                        actual_spent=None,
                        outcome="CANCELLED",
                    )
                except Exception:
                    pass
            self._active_tasks.pop(order_id, None)
            self._wakeup_event.set()

    async def get_queue_status(self) -> dict:
        paused, pause_reason = await self.account_manager.is_purchases_paused()
        now_mono = time.monotonic()
        pending_items = []
        active_items = []

        async with self.db.session_factory() as session:
            for idx, oid in enumerate(list(self._pending_order_ids), start=1):
                row = await session.get(Order, oid)
                if not row:
                    continue
                pos, eta = self._get_queue_estimate(oid)
                pending_items.append(
                    {
                        "order_id": row.id,
                        "external_order_id": row.external_order_id,
                        "product_keyword": row.product_keyword,
                        "product_name": row.product_name,
                        "amount": row.rooter_payable_price,
                        "queue_position": pos or idx,
                        "estimated_wait_seconds": eta,
                        "waited_seconds": round(
                            max(0.0, now_mono - self._enqueued_mono.get(oid, now_mono)), 1
                        ),
                        "retry_count": self._retry_count_by_order.get(oid, 0),
                    }
                )
            for oid in list(self._active_tasks.keys()):
                row = await session.get(Order, oid)
                if not row:
                    continue
                active_items.append(
                    {
                        "order_id": row.id,
                        "external_order_id": row.external_order_id,
                        "product_keyword": row.product_keyword,
                        "amount": row.rooter_payable_price,
                        "account_id": row.account_id,
                        "retry_count": self._retry_count_by_order.get(oid, 0),
                        "started_at": to_utc_iso(row.started_at),
                    }
                )

        return {
            "purchases_paused": paused,
            "pause_reason": pause_reason,
            "pending_count": len(pending_items),
            "active_count": len(active_items),
            "max_concurrent_checkouts": self._effective_concurrency_limit(),
            "avg_delivery_seconds": self._avg_delivery_sec,
            "account_min_gap_seconds": float(
                getattr(self.config, "account_min_gap_seconds", 3.0)
            ),
            "checkout_start_stagger_seconds": float(
                getattr(self.config, "checkout_start_stagger_seconds", 1.5)
            ),
            "max_pre_pay_retries": int(getattr(self.config, "max_pre_pay_retries", 2)),
            "pending_orders": pending_items,
            "active_orders": active_items,
            "account_pool": await self.account_manager.get_pool_metrics(),
        }

    async def _push_webhook_if_configured(self, order_id: str) -> bool:
        """Delivers HMAC-SHA256 signed webhook with exponential backoff retries (0s, 1s, 3s, 8s)."""
        data = await self.get_order(order_id, include_secrets=True, mark_exchange_received=False)
        if not data or not data.get("callback_url"):
            return False

        raw_body = json.dumps(data, separators=(",", ":")).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.config.website_api_secret:
            headers["X-Api-Secret"] = self.config.website_api_secret
        if self.config.effective_webhook_secret:
            ts, sig = sign_webhook_payload(raw_body, self.config.effective_webhook_secret)
            headers["X-Webhook-Timestamp"] = ts
            headers["X-Webhook-Signature"] = sig

        for delay in (0.0, 1.0, 3.0, 8.0):
            if delay > 0:
                await asyncio.sleep(delay)
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(
                        data["callback_url"], content=raw_body, headers=headers
                    )
                    if 200 <= resp.status_code < 300:
                        async with self.db.session_factory() as session:
                            ord_row = await session.get(Order, order_id)
                            if ord_row:
                                ord_row.webhook_delivered = True
                                session.add(
                                    OrderEvent(
                                        order_id=order_id,
                                        event_type="WEBHOOK_DELIVERED",
                                        message=f"Signed webhook delivered (HTTP {resp.status_code})",
                                    )
                                )
                                await session.commit()
                        return True
                    logger.warning(
                        "Webhook callback failed for %s: HTTP %d", order_id, resp.status_code
                    )
            except Exception as e:
                logger.warning("Webhook callback retry error for %s: %s", order_id, e)
        return False

    async def retry_webhook(self, order_ref: str) -> dict:
        """Admin-triggered manual webhook re-dispatch for orders whose callback failed during NestJS downtime."""
        data = await self.get_order(order_ref, include_secrets=False, mark_exchange_received=False)
        if not data:
            return {"ok": False, "error": "Order not found"}
        if not data.get("callback_url"):
            return {"ok": False, "error": "Order has no callback_url configured"}
        delivered = await self._push_webhook_if_configured(data["order_id"])
        return {
            "ok": delivered,
            "order_id": data["order_id"],
            "external_order_id": data["external_order_id"],
            "webhook_delivered": delivered,
        }

    async def get_order(
        self,
        order_ref: str,
        include_secrets: bool = False,
        mark_exchange_received: bool = False,
    ) -> Optional[dict]:
        """Fetches order by internal ID or external_order_id."""
        ref = order_ref.strip()
        async with self.db.session_factory() as session:
            order = await session.get(Order, ref)
            if order is None:
                order = (
                    await session.execute(
                        select(Order).where(Order.external_order_id == ref)
                    )
                ).scalar_one_or_none()
            if order is None:
                return None

            data = self._serialize_order(order, include_secrets=include_secrets)

        if (
            mark_exchange_received
            and data["status"] == "COMPLETED"
            and data["order_id"] not in self._exchange_received_orders
        ):
            self._exchange_received_orders.add(data["order_id"])
            updated_text = self._format_completed_card(
                data,
                code=data.get("code"),
                pin=data.get("pin"),
                exchange_delivery_label="✅ Received by Exchange",
            )
            asyncio.create_task(
                self._post_or_update_telegram_card(order_id=data["order_id"], text=updated_text)
            )

        return data

    async def list_recent_orders(
        self,
        limit: int = 25,
        status: Optional[str] = None,
        offset: int = 0,
    ) -> list[dict]:
        async with self.db.session_factory() as session:
            stmt = (
                select(Order)
                .order_by(desc(Order.created_at))
                .offset(max(0, offset))
                .limit(min(200, max(1, limit)))
            )
            if status:
                stmt = stmt.where(Order.status == status.upper())
            rows = (await session.execute(stmt)).scalars().all()
            return [self._serialize_order(r, include_secrets=False) for r in rows]

    async def get_analytics_stats(self, days: int = 14) -> dict:
        """Returns summary metrics + daily time-series formatted for React Recharts Admin Dashboard."""
        today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        since = today_start - timedelta(days=max(1, min(90, days)))
        async with self.db.session_factory() as session:
            total = (await session.execute(select(func.count(Order.id)))).scalar() or 0
            completed = (
                await session.execute(select(func.count(Order.id)).where(Order.status == "COMPLETED"))
            ).scalar() or 0
            failed = (
                await session.execute(select(func.count(Order.id)).where(Order.status == "FAILED"))
            ).scalar() or 0
            review = (
                await session.execute(select(func.count(Order.id)).where(Order.status == "MANUAL_REVIEW"))
            ).scalar() or 0

            rev, cost, profit, avg_t = (
                await session.execute(
                    select(
                        func.coalesce(func.sum(Order.customer_price), 0.0),
                        func.coalesce(func.sum(Order.rooter_payable_price), 0.0),
                        func.coalesce(func.sum(Order.net_profit), 0.0),
                        func.coalesce(func.avg(Order.duration_seconds), 0.0),
                    ).where(Order.status == "COMPLETED")
                )
            ).one()

            recent_completed = (
                await session.execute(
                    select(
                        Order.created_at,
                        Order.customer_price,
                        Order.rooter_payable_price,
                        Order.net_profit,
                    )
                    .where(Order.status == "COMPLETED", Order.created_at >= since)
                    .order_by(Order.created_at.asc())
                )
            ).all()

        daily_map: dict[str, dict] = {}
        for dt, c_price, r_cost, n_prof in recent_completed:
            day_key = dt.strftime("%Y-%m-%d")
            bucket = daily_map.setdefault(
                day_key,
                {"date": day_key, "orders": 0, "revenue": 0.0, "cost": 0.0, "profit": 0.0},
            )
            bucket["orders"] += 1
            bucket["revenue"] = round(bucket["revenue"] + float(c_price), 2)
            bucket["cost"] = round(bucket["cost"] + float(r_cost), 2)
            bucket["profit"] = round(bucket["profit"] + float(n_prof), 2)

        return {
            "summary": {
                "total_orders": total,
                "completed_orders": completed,
                "failed_orders": failed,
                "manual_review_orders": review,
                "total_revenue": round(float(rev), 2),
                "total_cost": round(float(cost), 2),
                "total_profit": round(float(profit), 2),
                "avg_delivery_seconds": round(float(avg_t), 2),
            },
            "daily_series": list(daily_map.values()),
        }

    async def resolve_manual_review(
        self,
        order_ref: str,
        new_status: str,
        code: Optional[str] = None,
        pin: Optional[str] = None,
        note: str = "Resolved by admin",
        refund_account_balance: bool = True,
    ) -> Optional[dict]:
        target_status = new_status.upper().strip()
        if target_status not in ("COMPLETED", "FAILED"):
            raise ValueError("new_status must be COMPLETED or FAILED")

        prev_status = None
        acc_id = None
        held_cost = 0.0

        async with self.db.session_factory() as session:
            order = await session.get(Order, order_ref)
            if order is None:
                order = (
                    await session.execute(
                        select(Order).where(Order.external_order_id == order_ref)
                    )
                ).scalar_one_or_none()
            if order is None:
                return None

            prev_status = order.status
            acc_id = order.account_id
            held_cost = order.rooter_payable_price or 0.0

            order.status = target_status
            order.completed_at = utcnow()
            if target_status == "COMPLETED":
                if code:
                    order.encrypted_code = self.cipher.encrypt(code.strip())
                if pin:
                    order.encrypted_pin = self.cipher.encrypt(pin.strip())
                order.error_code = None
                order.error_message = None
            else:
                order.error_code = "ADMIN_MARKED_FAILED"
                order.error_message = note

            session.add(
                OrderEvent(
                    order_id=order.id,
                    event_type=f"ADMIN_RESOLVE_{target_status}",
                    message=note,
                )
            )
            await session.commit()
            data = self._serialize_order(order, include_secrets=True)

        # Ledger reconciliation: if MANUAL_REVIEW -> FAILED, restore held balance back to Rooter account!
        if (
            prev_status == "MANUAL_REVIEW"
            and target_status == "FAILED"
            and refund_account_balance
            and acc_id
            and held_cost > 0
        ):
            await self.account_manager.refund_manual_review_hold(
                account_id=acc_id,
                order_id=data["order_id"],
                refund_amount=held_cost,
                note=f"Refunded hold on {data['external_order_id']}: {note}",
            )

        if target_status == "COMPLETED":
            await self._post_or_update_telegram_card(
                order_id=data["order_id"],
                text=self._format_completed_card(
                    data,
                    code=data.get("code"),
                    pin=data.get("pin"),
                    exchange_delivery_label="✅ Manually Verified & Ready",
                ),
            )
        else:
            await self._post_or_update_telegram_card(
                order_id=data["order_id"],
                text=self._format_order_card(
                    data,
                    stage_text=f"❌ **Admin Resolved as FAILED**\n• **Note:** {note}",
                ),
            )

        if data.get("callback_url"):
            await self._push_webhook_if_configured(data["order_id"])

        return data

    def _serialize_order(self, order: Order, include_secrets: bool = False) -> dict:
        queue_pos, eta_sec = self._get_queue_estimate(order.id)
        payload = {
            "order_id": order.id,
            "external_order_id": order.external_order_id,
            "source": order.source,
            "status": order.status,
            "delivery_type": order.delivery_type,
            "product_keyword": order.product_keyword,
            "product_name": order.product_name,
            "pack_label": order.pack_label,
            "requested_value": order.requested_value,
            "is_custom": order.is_custom,
            "gaming_uid": order.gaming_uid,
            "account_id": order.account_id,
            "rooter_payable_price": order.rooter_payable_price,
            "margin_percent": order.margin_percent,
            "customer_price": order.customer_price,
            "net_profit": order.net_profit,
            "provider_order_id": order.provider_order_id,
            "duration_seconds": order.duration_seconds,
            "error_code": order.error_code,
            "error_message": order.error_message,
            "queue_position": queue_pos
            if order.status == "PENDING"
            else (0 if order.status == "PROCESSING" else None),
            "estimated_wait_seconds": eta_sec
            if order.status in ("PENDING", "PROCESSING")
            else None,
            "retry_count": self._retry_count_by_order.get(order.id, 0),
            "has_screenshot": bool(order.screenshot_path and os.path.exists(order.screenshot_path)),
            "screenshot_path": order.screenshot_path,
            "callback_url": order.callback_url,
            "webhook_delivered": order.webhook_delivered,
            "created_at": to_utc_iso(order.created_at),
            "started_at": to_utc_iso(order.started_at),
            "completed_at": to_utc_iso(order.completed_at),
        }
        if include_secrets and order.status == "COMPLETED":
            payload["code"] = self.cipher.decrypt(order.encrypted_code)
            payload["pin"] = self.cipher.decrypt(order.encrypted_pin)
        return payload

    def _format_order_card(self, order: dict, stage_text: str) -> str:
        uid_line = f"\n🎮 **UID:** `{order['gaming_uid']}`" if order.get("gaming_uid") else ""
        acc_line = f" | 🏦 **Acc:** `#{order['account_id']}`" if order.get("account_id") else ""
        return (
            f"🛒 **Exchange Order `{order['external_order_id']}`**\n"
            f"🆔 `{order['order_id']}`{acc_line}\n"
            f"📦 **Product:** {order['product_name']} (`{order['pack_label'] or order['requested_value']}`){uid_line}\n"
            f"💵 **Cost:** ₹{order['rooter_payable_price']:.2f} | "
            f"**Paid:** ₹{order['customer_price']:.2f} (+{order['margin_percent']}%)\n\n"
            f"{stage_text}"
        )

    def _format_completed_card(
        self,
        order: dict,
        code: Optional[str],
        pin: Optional[str],
        exchange_delivery_label: str,
    ) -> str:
        uid_line = f"\n🎮 **UID:** `{order['gaming_uid']}`" if order.get("gaming_uid") else ""
        code_line = f"\n🎟️ **Code:** `{code}`" if code else ""
        pin_line = f"\n🔒 **PIN:** `{pin}`" if pin else ""
        ref_line = (
            f"\n🧾 **Rooter ID:** `{order['provider_order_id']}`"
            if order.get("provider_order_id")
            else ""
        )
        duration = order.get("duration_seconds")
        time_str = f"{duration:.1f}s" if duration is not None else "N/A"
        return (
            f"✅ **ORDER DELIVERED!**\n"
            f"🛒 **Exchange Order:** `{order['external_order_id']}`\n"
            f"🆔 **Internal:** `{order['order_id']}` | 🏦 **Account:** `#{order.get('account_id')}`\n"
            f"📦 **Product:** {order['product_name']} (`{order['pack_label'] or order['requested_value']}`){uid_line}"
            f"{code_line}{pin_line}{ref_line}\n\n"
            f"💰 **Cost:** ₹{order['rooter_payable_price']:.2f} | "
            f"**User Paid:** ₹{order['customer_price']:.2f} | "
            f"**Profit:** ₹{order['net_profit']:.2f}\n"
            f"⏱️ **Delivery Time:** `{time_str}`\n"
            f"📡 **Status:** {exchange_delivery_label}"
        )

    async def _post_or_update_telegram_card(
        self,
        order_id: str,
        text: str,
        followup_photo: Optional[str] = None,
    ):
        if not self.notifier:
            return
        existing = self._order_tg_messages.get(order_id)
        if not existing:
            sent = await self.notifier.send_order_card(text)
            if sent:
                self._order_tg_messages[order_id] = sent
                primary_chat, primary_msg = sent[0]
                try:
                    async with self.db.session_factory() as session:
                        ord_row = await session.get(Order, order_id)
                        if ord_row:
                            ord_row.telegram_chat_id = primary_chat
                            ord_row.telegram_message_id = primary_msg
                            await session.commit()
                except Exception:
                    pass
        else:
            await self.notifier.edit_order_card(existing, text)

        if followup_photo and os.path.exists(followup_photo):
            await self.notifier.send_photo_to_admins(
                followup_photo,
                caption=f"📸 Receipt / Debug Screenshot for `{order_id}`",
            )
