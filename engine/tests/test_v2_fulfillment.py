import json
import asyncio
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import httpx
from cryptography.fernet import Fernet

from monitor_bot import rooter_client
from monitor_bot.api_server import create_api_app
from monitor_bot.config import Config
from monitor_bot.core.database import Order
from monitor_bot.core.pricing import (
    calculate_customer_price,
    calculate_net_profit,
    get_global_margin,
    set_global_margin,
    set_product_margin,
)
from monitor_bot.core.runtime import RuntimeServices
from monitor_bot.core.security import (
    SecretCipher,
    sign_webhook_payload,
    validate_webhook_url,
    verify_webhook_signature,
)


class FakeNotifier:
    """Captures alerts and live-updating order card edits without hitting Telegram API."""

    def __init__(self):
        self.alerts: list[str] = []
        self.sent_cards: list[tuple[int, str]] = []
        self.edited_cards: list[tuple[int, str]] = []
        self.photos: list[tuple[str, str]] = []
        self._msg_counter = 100

    async def send_alert(self, text: str, **_kwargs):
        self.alerts.append(text)

    async def send_order_card(self, text: str) -> list[tuple[int, int]]:
        self._msg_counter += 1
        mid = self._msg_counter
        self.sent_cards.append((mid, text))
        return [(999999, mid)]

    async def edit_order_card(self, messages: list[tuple[int, int]], text: str):
        for _chat_id, mid in messages:
            self.edited_cards.append((mid, text))

    async def send_photo_to_admins(self, photo_path: str, caption: str = ""):
        self.photos.append((photo_path, caption))

    async def list_alerts(self, unacknowledged_only: bool = False, limit: int = 50):
        return []

    async def acknowledge_alert(self, alert_id: int) -> bool:
        return True


def _make_test_config(
    tmp_path: Path,
    dry_run: bool = False,
    enable_telegram_bot: bool = False,
) -> Config:
    data_dir = tmp_path / "data"
    sessions_dir = data_dir / "sessions"
    data_dir.mkdir(parents=True, exist_ok=True)
    sessions_dir.mkdir(parents=True, exist_ok=True)
    db_file = data_dir / "test.db"
    return Config(
        telegram_bot_token="123456:TEST_TOKEN" if enable_telegram_bot else "",
        allowed_user_id="999999" if enable_telegram_bot else "",
        rooter_base_url="https://shop.rooter.gg",
        dry_run=dry_run,
        data_dir=str(data_dir),
        database_url=f"sqlite+aiosqlite:///{db_file.as_posix()}",
        sessions_dir=str(sessions_dir),
        max_accounts=5,
        website_api_secret="test_web_secret_123",
        admin_api_secret="test_admin_secret_456",
        voucher_encryption_key=Fernet.generate_key().decode("utf-8"),
        default_margin_percent=0.0,
        catalog_sync_interval_minutes=60,
        price_tolerance_inr=0.5,
        strict_topup_manual_review=True,
        api_host="127.0.0.1",
        api_port=8000,
        enable_telegram_bot=enable_telegram_bot,
        webhook_signing_secret="test_hmac_secret_789",
        allowed_webhook_hosts=("backend", "localhost", "127.0.0.1"),
        ui_drift_alert_threshold=2,
        account_cooldown_seconds=120,
        account_max_consecutive_failures=2,
    )


async def _setup_funded_accounts(rt: RuntimeServices, balances: dict[int, float]):
    for acc_id, bal in balances.items():
        path = Path(await rt.account_manager.get_session_path(acc_id))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('{"cookies": [], "origins": []}', encoding="utf-8")
        await rt.account_manager.backup_session_to_db(
            account_id=acc_id,
            wallet_balance=bal,
            is_healthy=True,
            health_note="Healthy test session",
        )


def test_flexible_margin_pricing_and_overrides(tmp_path):
    async def _run():
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        await rt.db.init()
        await rt.catalog_sync.seed_from_json()

        try:
            async with rt.db.session_factory() as session:
                assert await get_global_margin(session) == 0.0
                assert calculate_customer_price(100.0, 0.0) == (100.0, 0.0)

                await set_global_margin(session, 1.0)
                assert await get_global_margin(session) == 1.0
                assert calculate_customer_price(100.0, 1.0) == (101.0, 1.0)
                assert calculate_customer_price(67.5, 2.0) == (68.85, 1.35)
                assert calculate_customer_price(99.95, 1.5) == (101.45, 1.5)
                assert calculate_net_profit(101.45, 99.95) == 1.5

                prod = await set_product_margin(session, "bgmi-uc-purchase", 2.5)
                assert prod is not None
                assert prod.margin_percent_override == 2.5

            bgmi_api = await rt.catalog_sync.get_product_for_api("bgmi-uc-purchase")
            flipkart_api = await rt.catalog_sync.get_product_for_api("flipkart-gift-cards")
            assert bgmi_api["margin_percent"] == 2.5
            assert flipkart_api["margin_percent"] == 1.0

            async with rt.db.session_factory() as session:
                await set_product_margin(session, "bgmi-uc-purchase", None)
            bgmi_reset = await rt.catalog_sync.get_product_for_api("bgmi-uc-purchase")
            assert bgmi_reset["margin_percent"] == 1.0
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_encryption_hmac_and_ssrf_guard(tmp_path):
    key1 = Fernet.generate_key().decode("utf-8")
    key2 = Fernet.generate_key().decode("utf-8")
    c1 = SecretCipher(key1, tmp_path / "k1")
    c2 = SecretCipher(key2, tmp_path / "k2")

    enc = c1.encrypt("ABCD-1234-EFGH-5678")
    assert enc is not None and "ABCD" not in enc
    assert c1.decrypt(enc) == "ABCD-1234-EFGH-5678"
    assert c2.decrypt(enc) is None

    # HMAC-SHA256 signing & replay verification
    raw = b'{"order_id":"ORD_1","status":"COMPLETED"}'
    ts, sig = sign_webhook_payload(raw, "hmac_secret_xyz")
    assert sig.startswith("sha256=")
    assert verify_webhook_signature(raw, "hmac_secret_xyz", ts, sig) is True
    assert verify_webhook_signature(raw, "wrong_secret", ts, sig) is False
    assert verify_webhook_signature(raw, "hmac_secret_xyz", "1000000000", sig) is False

    # SSRF allowlist guard
    assert validate_webhook_url("http://backend:3000/cb", ("backend",)) == "http://backend:3000/cb"
    try:
        validate_webhook_url("http://169.254.169.254/latest/meta-data", ())
        assert False, "Metadata URL must be blocked"
    except ValueError:
        pass
    try:
        validate_webhook_url("https://evil.example.com/hook", ("backend", "localhost"))
        assert False, "Unlisted host must be blocked"
    except ValueError:
        pass


def test_five_accounts_priority_exhaustion_alert_and_auto_pause(tmp_path):
    async def _run():
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        await rt.db.init()

        try:
            await _setup_funded_accounts(rt, {1: 50.0, 2: 50.0, 3: 50.0, 4: 50.0, 5: 500.0})

            acc, code = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_TEST_1",
                required_amount=100.0,
                alert_callback=notifier.send_alert,
            )
            assert code == "OK"
            assert acc is not None and acc.id == 5
            assert any("Accounts 1–4 Exhausted" in a for a in notifier.alerts)

            await rt.account_manager.finalize_account_order(
                account_id=5,
                order_id="ORD_TEST_1",
                reserved_amount=100.0,
                actual_spent=100.0,
                outcome="COMPLETED",
            )
            acc5 = await rt.account_manager.get_account(5)
            assert acc5.balance == 400.0
            assert acc5.reserved_balance == 0.0
            assert acc5.is_busy is False

            acc_none, code2 = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_TEST_2",
                required_amount=1000.0,
                alert_callback=notifier.send_alert,
            )
            assert acc_none is None
            assert code2 == "ALL_ACCOUNTS_EXHAUSTED_PAUSED"
            paused, _ = await rt.account_manager.is_purchases_paused()
            assert paused is True
            assert any("ALL 5 ACCOUNTS EXHAUSTED" in a for a in notifier.alerts)
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_api_auth_idempotency_concurrent_fulfillment_and_live_telegram_edit(tmp_path):
    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        await rt.catalog_sync.seed_from_json()

        async with rt.db.session_factory() as session:
            await set_global_margin(session, 1.0)

        await _setup_funded_accounts(
            rt, {1: 2000.0, 2: 2000.0, 3: 2000.0, 4: 2000.0, 5: 2000.0}
        )

        async def fake_purchase(**kwargs):
            await asyncio.sleep(0.15)
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": f"VCHR-{kwargs['order_ref'][-6:]}",
                "pin": "987654",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_998877",
                "duration_seconds": 4.2,
                "screenshot_path": None,
            }

        rt.order_engine.start_workers()
        api_app = create_api_app(rt)
        web_headers = {"X-Api-Secret": "test_web_secret_123"}

        try:
            with patch("monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase):
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=api_app),
                    base_url="http://test",
                ) as client:
                    # 1. Reject unauthorized call
                    r_unauth = await client.post(
                        "/api/v1/orders",
                        json={
                            "external_order_id": "EX_NOAUTH",
                            "product_keyword": "flipkart-gift-cards",
                            "amount": "100",
                            "payment_verified": True,
                        },
                    )
                    assert r_unauth.status_code == 403

                    # 2. Reject unverified payment
                    r_unpaid = await client.post(
                        "/api/v1/orders",
                        headers=web_headers,
                        json={
                            "external_order_id": "EX_UNPAID",
                            "product_keyword": "flipkart-gift-cards",
                            "amount": "100",
                            "payment_verified": False,
                        },
                    )
                    assert r_unpaid.status_code == 400

                    # 3. Idempotency: duplicate submission returns same order, no double buy
                    payload = {
                        "external_order_id": "EX_IDEM_1",
                        "product_keyword": "flipkart-gift-cards",
                        "amount": "100",
                        "payment_verified": True,
                    }
                    r1 = await client.post(
                        "/api/v1/orders",
                        headers={**web_headers, "Idempotency-Key": "IDEM_KEY_1"},
                        json=payload,
                    )
                    r2 = await client.post(
                        "/api/v1/orders",
                        headers={**web_headers, "Idempotency-Key": "IDEM_KEY_1"},
                        json=payload,
                    )
                    assert r1.status_code == 200 and r1.json()["duplicate"] is False
                    assert r2.status_code == 200 and r2.json()["duplicate"] is True
                    assert r1.json()["order"]["order_id"] == r2.json()["order"]["order_id"]
                    assert r1.json()["order"]["customer_price"] == 101.0

                    # 4. Submit 4 more orders concurrently (total 5 across accounts)
                    await asyncio.gather(
                        *[
                            client.post(
                                "/api/v1/orders",
                                headers={**web_headers, "Idempotency-Key": f"IDEM_CONC_{i}"},
                                json={
                                    "external_order_id": f"EX_CONC_{i}",
                                    "product_keyword": "flipkart-gift-cards",
                                    "amount": "100",
                                    "payment_verified": True,
                                },
                            )
                            for i in range(4)
                        ]
                    )

                    for _ in range(40):
                        res = await client.get("/api/v1/orders/EX_IDEM_1", headers=web_headers)
                        if res.json()["status"] == "COMPLETED":
                            break
                        await asyncio.sleep(0.1)

                    final_order = (
                        await client.get("/api/v1/orders/EX_IDEM_1", headers=web_headers)
                    ).json()
                    await asyncio.sleep(0.15)

                    assert final_order["status"] == "COMPLETED"
                    assert final_order["code"].startswith("VCHR-")
                    assert final_order["pin"] == "987654"
                    assert final_order["net_profit"] == 1.0

                    async with rt.db.session_factory() as session:
                        db_row = await session.get(Order, final_order["order_id"])
                        assert db_row.encrypted_code is not None
                        assert final_order["code"] not in db_row.encrypted_code

                    assert len(notifier.sent_cards) >= 5
                    assert any(
                        "ORDER DELIVERED!" in txt
                        and "Delivery Time:" in txt
                        and "Received by Exchange" in txt
                        for _mid, txt in notifier.edited_cards
                    )
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_v3_headless_admin_apis_ui_drift_and_manual_review_hold_refund(tmp_path):
    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False, enable_telegram_bot=False)
        rt = RuntimeServices(cfg)
        await rt.db.init()
        await rt.catalog_sync.seed_from_json()
        await _setup_funded_accounts(rt, {1: 1000.0, 2: 1000.0})

        api_app = create_api_app(rt)
        web_hdrs = {"X-Api-Secret": "test_web_secret_123"}
        web_alias_hdrs = {"X-Website-Secret": "test_web_secret_123"}
        admin_hdrs = {"X-Admin-Secret": "test_admin_secret_456"}

        try:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=api_app),
                base_url="http://test",
            ) as client:
                # 1. Health & all 34 verified catalog products present
                h = await client.get("/api/v1/health")
                assert h.status_code == 200 and h.json()["version"] == "3.0.0"

                prices = (await client.get("/api/v1/prices")).json()
                kws = {p["keyword"] for p in prices["prices"]}
                assert len(kws) == 34
                for brand_kw in (
                    "zomato-gift-cards", "nykaa-gift-cards", "uber-gift-cards",
                    "youtube-premium", "spotify-premium", "jiohotstar-subscription",
                    "playstation-gift-cards", "steam-wallet-gift-card", "xbox-game-pass",
                    "roblox-gift-cards", "pokemon-go-pokecoins", "kfc-gift-cards",
                    "ajio-gift-cards", "croma-gift-cards", "reliance-digital-gift-cards",
                    "v-mart-gift-cards", "reliance-trends-gift-cards", "mamaearth-gift-cards",
                    "pantaloons-gift-cards",
                ):
                    assert brand_kw in kws, f"Missing brand: {brand_kw}"

                # 2. X-Website-Secret alias passes auth
                r_alias = await client.get("/api/v1/orders/NON_EXISTENT", headers=web_alias_hdrs)
                assert r_alias.status_code == 404

                # 3. UI Drift auto-pauses ONLY zomato-gift-cards & records persisted SystemAlert
                await rt.catalog_sync.record_ui_drift_signal("zomato-gift-cards", "0 packs on HTTP 200")
                await rt.catalog_sync.record_ui_drift_signal("zomato-gift-cards", "0 packs on HTTP 200")

                alerts_resp = (await client.get("/api/v1/admin/alerts", headers=admin_hdrs)).json()
                assert any(
                    a["alert_type"] == "UI_DRIFT" and a["product_keyword"] == "zomato-gift-cards"
                    for a in alerts_resp["alerts"]
                )
                alert_id = alerts_resp["alerts"][0]["id"]
                ack = await client.post(f"/api/v1/admin/alerts/{alert_id}/ack", headers=admin_hdrs)
                assert ack.status_code == 200

                # Admin full catalog shows inactive/paused product; re-enabling clears drift count
                full_cat = (await client.get("/api/v1/admin/catalog", headers=admin_hdrs)).json()
                zmt = next(p for p in full_cat["products"] if p["keyword"] == "zomato-gift-cards")
                assert zmt["is_active"] is False

                re_en = await client.patch(
                    "/api/v1/admin/products/zomato-gift-cards",
                    headers=admin_hdrs,
                    json={"is_active": True},
                )
                assert re_en.status_code == 200 and re_en.json()["product"]["is_active"] is True

                # 4. MANUAL_REVIEW -> FAILED refunds held cost back to Rooter account ledger!
                async def fake_ambiguous(**kwargs):
                    return {
                        "success": False,
                        "status": "MANUAL_REVIEW",
                        "needs_manual_review": True,
                        "delivery_type": "VOUCHER",
                        "payable_price": 250.0,
                        "provider_order_id": "MO_HOLD_99",
                        "duration_seconds": 7.5,
                        "error_code": "MANUAL_REVIEW_REQUIRED",
                        "error": "Ambiguous receipt",
                    }

                rt.order_engine.start_workers()
                with patch("monitor_bot.core.order_engine.purchase_product", side_effect=fake_ambiguous):
                    c_resp = await client.post(
                        "/api/v1/orders",
                        headers=web_hdrs,
                        json={
                            "external_order_id": "EX_HOLD_REFUND_1",
                            "product_keyword": "zomato-gift-cards",
                            "amount": "250",
                            "payment_verified": True,
                        },
                    )
                    assert c_resp.status_code == 200

                    for _ in range(30):
                        st = (await client.get("/api/v1/orders/EX_HOLD_REFUND_1", headers=web_hdrs)).json()["status"]
                        if st == "MANUAL_REVIEW":
                            break
                        await asyncio.sleep(0.1)

                acc1_held = await rt.account_manager.get_account(1)
                assert acc1_held.balance == 750.0

                res_fail = await client.post(
                    "/api/v1/admin/orders/EX_HOLD_REFUND_1/resolve",
                    headers=admin_hdrs,
                    json={"status": "FAILED", "note": "Verified Rooter did not charge"},
                )
                assert res_fail.status_code == 200
                acc1_restored = await rt.account_manager.get_account(1)
                assert acc1_restored.balance == 1000.0

                # 5. Admin Orders, Stats & Stock endpoints
                stats = (await client.get("/api/v1/admin/stats", headers=admin_hdrs)).json()
                assert stats["summary"]["failed_orders"] >= 1
                ord_list = (await client.get("/api/v1/admin/orders", headers=admin_hdrs)).json()
                assert ord_list["count"] >= 1
                stock = (await client.get("/api/v1/admin/stock", headers=admin_hdrs)).json()
                assert "in_stock" in stock and "paused_products" in stock
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_crash_restart_recovery_moves_inflight_to_manual_review(tmp_path):
    async def _run():
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()

        try:
            async with rt.db.session_factory() as session:
                session.add(
                    Order(
                        id="ORD_CRASH_1",
                        external_order_id="EX_CRASH_1",
                        idempotency_key="IDEM_CRASH_1",
                        source="WEBSITE",
                        product_keyword="flipkart-gift-cards",
                        product_name="Flipkart Gift Cards",
                        requested_value="100",
                        status="PROCESSING",
                        account_id=1,
                        rooter_payable_price=100.0,
                        margin_percent=1.0,
                        customer_price=101.0,
                        net_profit=1.0,
                    )
                )
                session.add(
                    Order(
                        id="ORD_PEND_1",
                        external_order_id="EX_PEND_1",
                        idempotency_key="IDEM_PEND_1",
                        source="WEBSITE",
                        product_keyword="flipkart-gift-cards",
                        product_name="Flipkart Gift Cards",
                        requested_value="100",
                        status="PENDING",
                        account_id=None,
                        rooter_payable_price=100.0,
                        margin_percent=1.0,
                        customer_price=101.0,
                        net_profit=1.0,
                    )
                )
                await session.commit()

            await rt.order_engine.recover_on_startup()

            crashed = await rt.order_engine.get_order("EX_CRASH_1")
            pending = await rt.order_engine.get_order("EX_PEND_1")
            assert crashed["status"] == "MANUAL_REVIEW"
            assert crashed["error_code"] == "RESTART_RECOVERY_REVIEW"
            assert pending["status"] == "PENDING"
            assert rt.order_engine._queue.qsize() == 1
            assert any("Server Restart Recovery Alert" in a for a in notifier.alerts)
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_unit_price_stripping_new_brands_and_api_first_extractor():
    from monitor_bot.core.catalog_sync import compute_product_stock_status
    from monitor_bot.rooter_client import (
        _deep_extract_voucher_fields,
        is_product_option,
        make_option,
        validate_product_url,
    )

    bgmi = make_option("60 UC ₹75 (₹1.25/UC)")
    assert bgmi["payable_price_candidate"] == "75.0"
    assert bgmi["original_price_candidate"] == "75.0"
    assert bgmi["discount_percent"] == 0.0
    assert bgmi["stock_status"] == "IN STOCK"

    myntra = make_option("Rs. 250 ₹237.5 ₹250 -5%")
    assert myntra["payable_price_candidate"] == "237.5"
    assert myntra["original_price_candidate"] == "250.0"
    assert myntra["discount_percent"] == 5.0

    oos_pack = make_option("Rs 150 Wallet Code Fast Selling Out of Stock")
    assert oos_pack["stock_status"] == "OUT OF STOCK"
    assert "Out of Stock" not in oos_pack["denomination"]

    # New OTT / Gaming brands & query-param stripping
    assert validate_product_url("https://shop.rooter.gg/product/steam-wallet-gift-card?utm_so=") == "https://shop.rooter.gg/product/steam-wallet-gift-card"
    assert is_product_option("YouTube Premium 3 Months ₹459")
    assert is_product_option("550 PokeCoins ₹499")
    assert is_product_option("Xbox Game Pass Ultimate 1 Month ₹549")
    assert make_option("550 PokeCoins ₹499")["denomination"] == "550 PokeCoins"

    # API-First JSON extractor
    sample = {
        "data": {
            "uniqueOrderId": "MO_99887766_1122",
            "items": [{"voucherCode": "ZMT9988ABCD1234", "voucherPin": "445566"}],
        }
    }
    ext = _deep_extract_voucher_fields(sample)
    assert ext == {"order_id": "MO_99887766_1122", "code": "ZMT9988ABCD1234", "pin": "445566"}

    assert compute_product_stock_status(0, 5, allow_custom=False) == "OUT_OF_STOCK"
    assert compute_product_stock_status(3, 2, allow_custom=False) == "PARTIAL"
    assert compute_product_stock_status(4, 0, allow_custom=False) == "IN_STOCK"


def test_unhealthy_session_rejected_and_catalog_sync_falls_back_unauthenticated(tmp_path: Path):
    from monitor_bot.rooter_client import _extract_wallet_and_auth_state

    class FakeErrorPage:
        async def evaluate(self, _script):
            return {
                "hasHeader": False,
                "isErrorPage": True,
                "hasLoginPrompt": False,
                "headerBalance": None,
                "labeledBalance": None,
                "hasUserAuth": True,
            }

    async def _run():
        auth_state = await _extract_wallet_and_auth_state(FakeErrorPage())
        assert auth_state["logged_in"] is False
        assert auth_state["is_error_page"] is True

        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        await rt.db.init()
        await rt.catalog_sync.seed_from_json()

        try:
            # Create an unhealthy session file on disk for Account #1
            s1 = Path(await rt.account_manager.get_session_path(1))
            s1.parent.mkdir(parents=True, exist_ok=True)
            s1.write_text('{"cookies": [], "origins": []}', encoding="utf-8")
            await rt.account_manager.backup_session_to_db(
                1, wallet_balance=None, is_healthy=False, health_note="HTTP 500"
            )
            assert await rt.catalog_sync._pick_sync_storage_path() is None

            # Even if an explicit broken storage_path is passed and returns HTTP 500,
            # sync_single_product retries unauthenticated (storage_path=None) and succeeds.
            seen_storages = []

            async def fake_fetch(product_url: str, storage_path=None):
                seen_storages.append(storage_path)
                if storage_path is not None:
                    return {
                        "http_status": 500,
                        "options": [],
                        "oos_options": [],
                        "all_options": [],
                        "out_of_stock_count": 0,
                        "allow_custom": False,
                        "is_topup_mode": False,
                        "ui_drift_suspected": False,
                    }
                return {
                    "http_status": 200,
                    "options": [
                        {
                            "label": "Rs. 750 ₹735 ₹750 -2%",
                            "denomination": "Rs. 750",
                            "payable_price": 735.0,
                            "face_value": 750.0,
                            "discount_percent": 2.0,
                            "in_stock": True,
                        }
                    ],
                    "oos_options": [],
                    "all_options": [
                        {
                            "label": "Rs. 750 ₹735 ₹750 -2%",
                            "denomination": "Rs. 750",
                            "payable_price_candidate": "735.0",
                            "original_price_candidate": "750.0",
                            "discount_percent": 2.0,
                            "stock_status": "IN STOCK",
                        }
                    ],
                    "out_of_stock_count": 0,
                    "allow_custom": False,
                    "is_topup_mode": False,
                    "ui_drift_suspected": False,
                }

            with patch("monitor_bot.core.catalog_sync.fetch_live_denominations", side_effect=fake_fetch):
                res = await rt.catalog_sync.sync_single_product("zomato-gift-cards", storage_path=str(s1))

            assert seen_storages == [str(s1), None]
            assert res["ok"] is True
            assert res["in_stock_count"] == 1
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_wallet_extraction_header_priority_ledger_guards_cooldown_and_utc_iso(tmp_path: Path):
    from datetime import datetime, timedelta, timezone
    from monitor_bot.core.database import Account, to_utc_iso
    from monitor_bot.rooter_client import _extract_wallet_and_auth_state

    class FakeReceiptPage:
        async def evaluate(self, _script):
            return {
                "hasHeader": True,
                "isErrorPage": False,
                "hasLoginPrompt": False,
                "headerBalance": "636",
                "labeledBalance": "9.75",
                "hasUserAuth": True,
            }

    async def _run():
        # 1. Header pill always wins over body/labeled balance
        auth_state = await _extract_wallet_and_auth_state(FakeReceiptPage())
        assert auth_state["wallet_balance"] == 636.0
        assert auth_state["balance_source"] == "header"

        # 2. Naive UTC datetimes serialize with trailing 'Z'
        naive = datetime(2026, 12, 20, 18, 57, 49)
        assert to_utc_iso(naive) == "2026-12-20T18:57:49Z"
        assert to_utc_iso(None) is None

        # This case exercises ledger maths on one account, so the V3.1 anti-duplicate
        # rest gap is switched off -- pacing has its own tests.
        cfg = replace(_make_test_config(tmp_path), account_min_gap_seconds=0.0)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        await rt.db.init()
        try:
            await _setup_funded_accounts(rt, {1: 636.0})

            # 3. Bogus wallet_after=9.75 (order amount) is ignored -> uses exact subtraction
            acc, code = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_BOGUS_WA", required_amount=9.75, alert_callback=notifier.send_alert
            )
            assert code == "OK" and acc.id == 1
            await rt.account_manager.finalize_account_order(
                account_id=1,
                order_id="ORD_BOGUS_WA",
                reserved_amount=9.75,
                actual_spent=9.75,
                outcome="COMPLETED",
                wallet_after=9.75,
            )
            acc1 = await rt.account_manager.get_account(1)
            assert acc1.balance == 626.25

            # 4. Stale unchanged wallet_after=626.25 is ignored -> uses exact subtraction
            acc, code = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_STALE_WA", required_amount=9.75, alert_callback=notifier.send_alert
            )
            assert code == "OK" and acc.id == 1
            await rt.account_manager.finalize_account_order(
                account_id=1,
                order_id="ORD_STALE_WA",
                reserved_amount=9.75,
                actual_spent=9.75,
                outcome="COMPLETED",
                wallet_after=626.25,
            )
            acc1 = await rt.account_manager.get_account(1)
            assert acc1.balance == 616.50

            # 5. Temporary cooldown returns ALL_ACCOUNTS_BUSY instead of pausing the engine
            async with rt.db.session_factory() as session:
                row = await session.get(Account, 1)
                row.cooldown_until = datetime.now(timezone.utc) + timedelta(seconds=60)
                await session.commit()

            acc_wait, wait_code = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_COOL", required_amount=9.95, alert_callback=notifier.send_alert
            )
            assert acc_wait is None
            assert wait_code == "ALL_ACCOUNTS_BUSY"
            paused, _ = await rt.account_manager.is_purchases_paused()
            assert paused is False

            # 6. Summary endpoint exposes UTC 'Z' suffix on last_health_check_at
            summary = await rt.account_manager.list_accounts_summary()
            assert summary[0]["last_health_check_at"].endswith("Z")
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_browser_pace_stretches_every_wait_and_the_confirm_window(tmp_path: Path):
    """
    A slow cloud box renders shop.rooter.gg later than the laptop these timeouts
    were tuned on, so the receipt was still blank when the post-payment poll gave
    up and the order fell into MANUAL_REVIEW. BROWSER_PACE_MULTIPLIER stretches
    the whole run; nothing in the bot keeps a laptop-speed number of its own.
    """

    class FakePage:
        def __init__(self):
            self.slept_ms: list[int] = []

        async def wait_for_timeout(self, ms):
            self.slept_ms.append(ms)

    class FakeLocator:
        def __init__(self):
            self.waited_ms: list[int] = []

        async def wait_for(self, state, timeout):
            self.waited_ms.append(timeout)

    async def _run():
        try:
            # 1. Default pace leaves the tuned numbers exactly as written.
            rooter_client._set_pace(1.0)
            page, loc = FakePage(), FakeLocator()
            await rooter_client._pause(page, 1800)
            await rooter_client._wait_visible(loc, timeout=700)
            assert page.slept_ms == [1800]
            assert loc.waited_ms == [700]
            assert rooter_client._ms(60000) == 60000

            # 2. A paced deployment stretches settle pauses, visibility waits and
            #    navigation budgets by the same factor.
            rooter_client._set_pace(2.5)
            page, loc = FakePage(), FakeLocator()
            await rooter_client._pause(page, 1800)
            await rooter_client._wait_visible(loc, timeout=700)
            assert page.slept_ms == [4500]
            assert loc.waited_ms == [1750]
            assert rooter_client._ms(60000) == 150000

            # 3. The receipt's own window grows with it — this is the wait whose
            #    shortfall produced the MANUAL_REVIEW backlog.
            assert rooter_client._ms(rooter_client.CONFIRM_WINDOW_MS) == 112500

            # 4. The factor is clamped: never faster than the tuned baseline, and
            #    never so slow that one order holds a worker all day.
            rooter_client._set_pace(0.2)
            assert rooter_client._ms(1000) == 1000
            rooter_client._set_pace(99.0)
            assert rooter_client._ms(1000) == 5000
        finally:
            rooter_client._set_pace(1.0)

    asyncio.run(_run())

    # 5. The knob reaches the bot from the environment, through RuntimeServices.
    cfg = _make_test_config(tmp_path)
    rt = RuntimeServices(config=replace(cfg, browser_pace_multiplier=3.0))
    try:
        assert rooter_client._ms(1000) == 3000
    finally:
        rooter_client._set_pace(1.0)
        asyncio.run(rt.db.close())


def test_a_burst_of_orders_waits_instead_of_pausing_the_whole_queue(tmp_path: Path):
    """
    Five healthy accounts holding 1000 each, every order needing 600. Once all five
    are busy their *available* balance reads 400 (balance minus the reservation each
    is about to spend), so the allocator used to conclude nobody could ever afford
    600 and tripped the global auto-pause -- stopping the queue with 5000 of healthy
    balance sitting idle. A busy account must be judged on the balance it will have
    when it frees up, not on the money already earmarked for its in-flight order.
    """

    async def _run():
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        await rt.db.init()
        try:
            await _setup_funded_accounts(
                rt, {1: 1000.0, 2: 1000.0, 3: 1000.0, 4: 1000.0, 5: 1000.0}
            )

            # 1. The first five orders each take an account and reserve 600 of 1000.
            for n in range(1, 6):
                acc, code = await rt.account_manager.allocate_account_for_order(
                    order_id=f"ORD_BURST_{n}",
                    required_amount=600.0,
                    alert_callback=notifier.send_alert,
                )
                assert code == "OK", f"order {n} should have been allocated, got {code}"
                assert acc is not None

            # 2. The sixth waits for a free account; it does not pause the engine.
            acc_six, code_six = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_BURST_6",
                required_amount=600.0,
                alert_callback=notifier.send_alert,
            )
            assert acc_six is None
            assert code_six == "ALL_ACCOUNTS_BUSY"

            # 3. Nothing was globally paused, so the queue keeps draining by itself.
            paused, reason = await rt.account_manager.is_purchases_paused()
            assert paused is False, f"burst falsely paused the queue: {reason}"
            assert not any("ALL 5 ACCOUNTS EXHAUSTED" in a for a in notifier.alerts)

            # 4. A real shortfall still pauses: nobody can fund 5000 even when idle.
            await rt.account_manager.finalize_account_order(
                account_id=1,
                order_id="ORD_BURST_1",
                reserved_amount=600.0,
                actual_spent=600.0,
                outcome="COMPLETED",
            )
            _, broke_code = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_BURST_BROKE",
                required_amount=5000.0,
                alert_callback=notifier.send_alert,
            )
            assert broke_code == "ALL_ACCOUNTS_EXHAUSTED_PAUSED"
            paused_now, _ = await rt.account_manager.is_purchases_paused()
            assert paused_now is True
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_one_oversized_order_is_held_alone_while_smaller_orders_keep_flowing(tmp_path: Path):
    """
    Every account healthy but holding only 100. A single 600 order cannot be filled
    by anyone, and the allocator used to answer that by pausing *everything* -- so
    the 50 orders that would have sailed through stopped too. The dispatcher asks
    for the oversized order to be isolated instead: that one order is held, the rest
    of the queue is untouched.
    """

    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        await rt.db.init()
        try:
            await _setup_funded_accounts(
                rt, {1: 100.0, 2: 100.0, 3: 100.0, 4: 100.0, 5: 100.0}
            )

            # 1. The oversized order is held on its own, with a reason that says why.
            acc_big, code_big = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_OVERSIZED",
                required_amount=600.0,
                alert_callback=notifier.send_alert,
                allow_global_pause_on_oversized=False,
            )
            assert acc_big is None
            assert code_big == "INSUFFICIENT_FOR_ORDER"

            # 2. The engine as a whole is still running.
            paused, reason = await rt.account_manager.is_purchases_paused()
            assert paused is False, f"one oversized order paused the engine: {reason}"

            # 3. A smaller order that the pool *can* afford still gets an account.
            acc_small, code_small = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_SMALL",
                required_amount=50.0,
                alert_callback=notifier.send_alert,
                allow_global_pause_on_oversized=False,
            )
            assert code_small == "OK", f"small order was blocked: {code_small}"
            assert acc_small is not None

            # 4. The admin was told about the held order, not about an exhausted pool.
            assert any("Order Hold" in a or "balance nahi hai" in a for a in notifier.alerts)
        finally:
            await rt.db.close()

    asyncio.run(_run())


async def _await_order_status(rt, order_id: str, wanted: set[str], timeout: float = 20.0):
    """Polls the order row until it reaches one of the wanted statuses."""
    deadline = asyncio.get_event_loop().time() + timeout
    last = None
    while asyncio.get_event_loop().time() < deadline:
        async with rt.db.session_factory() as session:
            row = await session.get(Order, order_id)
            last = row.status if row else None
            if last in wanted:
                return row
        await asyncio.sleep(0.05)
    raise AssertionError(f"{order_id} stuck at {last}, wanted one of {sorted(wanted)}")


def _pending_order(order_id: str, amount: float) -> Order:
    return Order(
        id=order_id,
        external_order_id=f"EX_{order_id}",
        idempotency_key=f"IDEM_{order_id}",
        source="WEBSITE",
        product_keyword="flipkart-gift-cards",
        product_name="Flipkart Gift Cards",
        requested_value=str(int(amount)),
        status="PENDING",
        account_id=None,
        rooter_payable_price=amount,
        margin_percent=1.0,
        customer_price=round(amount * 1.01, 2),
        net_profit=round(amount * 0.01, 2),
    )


def test_a_pre_payment_error_fails_over_to_another_account(tmp_path: Path):
    """
    A dead session is discovered before the Pay button is ever clicked, so no money
    moved and the order is safe to retry elsewhere. It used to die as FAILED on the
    first bad account; now it moves to the next healthy one and completes.
    """

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0, 2: 1000.0})

        attempts: list[int] = []

        async def fake_purchase(**kwargs):
            attempts.append(1)
            if len(attempts) == 1:
                # Session died at the login check -- long before checkout.
                return {
                    "success": False,
                    "status": "FAILED",
                    "payment_attempted": False,
                    "error_code": "SESSION_EXPIRED",
                    "error": "Session cookie rejected",
                    "screenshot_path": None,
                }
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": "VCHR-FAILOVER",
                "pin": "112233",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_FAILOVER",
                "duration_seconds": 3.1,
                "screenshot_path": None,
            }

        async with rt.db.session_factory() as session:
            session.add(_pending_order("ORD_PREPAY", 100.0))
            await session.commit()

        try:
            with patch(
                "monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_PREPAY", {"COMPLETED", "FAILED", "MANUAL_REVIEW"}
                )

                # 1. The order survived the bad account and completed on the good one.
                assert row.status == "COMPLETED", f"ended as {row.status}: {row.error_message}"
                # 2. It really was bought a second time, on a different account.
                assert len(attempts) == 2
                assert row.account_id == 2
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_a_failure_after_the_pay_click_goes_to_manual_review_and_is_never_retried(
    tmp_path: Path,
):
    """
    The browser crashed *after* the Pay button was clicked, so the money may well
    have left the wallet. Returning FAILED here let the exchange auto-refund a
    purchase that might have succeeded; buying again would have double-spent. The
    only safe answer is one human review and zero retries.
    """

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0, 2: 1000.0})

        attempts: list[int] = []

        async def fake_purchase(**kwargs):
            attempts.append(1)
            return {
                "success": False,
                "status": "MANUAL_REVIEW",
                "needs_manual_review": True,
                "payment_attempted": True,
                "error_code": "POST_PAY_EXCEPTION",
                "error": "Exception after Pay click. Auto-retry disabled for safety.",
                "payable_price": kwargs["expected_payable_price"],
                "screenshot_path": None,
            }

        async with rt.db.session_factory() as session:
            session.add(_pending_order("ORD_POSTPAY", 100.0))
            await session.commit()

        try:
            with patch(
                "monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_POSTPAY", {"COMPLETED", "FAILED", "MANUAL_REVIEW"}
                )

                # 1. A human decides this one -- it is never auto-failed.
                assert row.status == "MANUAL_REVIEW", f"ended as {row.status}"
                assert row.error_code == "POST_PAY_EXCEPTION"
                # 2. Critically: the card was never charged a second time.
                assert len(attempts) == 1, f"retried a post-pay failure {len(attempts)} times"
                # 3. The spend is held against the account until review resolves it.
                acc1 = await rt.account_manager.get_account(row.account_id)
                assert acc1.balance == 900.0
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_an_error_before_the_pay_click_stays_retryable(tmp_path: Path):
    """
    The product page never loaded, so the Pay button was never touched and no money
    can have moved. That has to come back as a plain retryable FAILED carrying
    payment_attempted=False -- the flag the engine reads before it dares fail over
    to another account. (The post-pay half of this branch is covered at engine level
    by test_a_failure_after_the_pay_click_goes_to_manual_review_and_is_never_retried.)
    """

    class FakePage:
        def __init__(self):
            self.shots: list[str] = []

        async def goto(self, *_args, **_kwargs):
            raise RuntimeError("net::ERR_CONNECTION_RESET")

        async def wait_for_timeout(self, _ms):
            return None

        async def screenshot(self, path: str):
            self.shots.append(path)

    class FakeContext:
        async def new_page(self):
            return FakePage()

    class FakeBrowserManager:
        def managed_context(self, _storage_path):
            from contextlib import asynccontextmanager

            @asynccontextmanager
            async def _ctx():
                yield FakeContext()

            return _ctx()

    async def _run():
        session_file = tmp_path / "session.json"
        session_file.write_text('{"cookies": [], "origins": []}', encoding="utf-8")

        with patch.object(rooter_client, "browser_manager", FakeBrowserManager()):
            result = await rooter_client.purchase_product(
                product_url="https://shop.rooter.gg/product/flipkart-gift-cards",
                target_value="100",
                storage_path=str(session_file),
                expected_payable_price=100.0,
                dry_run=False,
            )

        # 1. No payment was attempted, so the order is safe to move elsewhere.
        assert result["status"] == "FAILED"
        assert result["error_code"] == "AUTOMATION_EXCEPTION"
        assert result["payment_attempted"] is False

        # 2. And the engine agrees it may be retried.
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        try:
            assert rt.order_engine._is_safe_pre_pay_retry(result) is True
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_orders_spread_evenly_across_healthy_accounts(tmp_path: Path):
    """
    Fixed priority order meant account #1 took almost every order while #2-#4 idled,
    which is exactly the pattern Rooter flags as duplicate/rate-limited. Rolling
    least-used selection should hand eight orders out two apiece.
    """

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        # Only the four primaries are funded; reserve #5 stays out of this.
        await _setup_funded_accounts(rt, {1: 5000.0, 2: 5000.0, 3: 5000.0, 4: 5000.0})

        used_by_account: list[int] = []

        async def fake_purchase(**kwargs):
            await asyncio.sleep(0.02)
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": "VCHR-FAIR",
                "pin": "000111",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_FAIR",
                "duration_seconds": 1.0,
                "screenshot_path": None,
            }

        order_ids = [f"ORD_FAIR_{n}" for n in range(1, 9)]
        async with rt.db.session_factory() as session:
            for oid in order_ids:
                session.add(_pending_order(oid, 100.0))
            await session.commit()

        try:
            with patch(
                "monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                for oid in order_ids:
                    row = await _await_order_status(rt, oid, {"COMPLETED", "FAILED", "MANUAL_REVIEW"})
                    assert row.status == "COMPLETED", f"{oid} ended as {row.status}"
                    used_by_account.append(row.account_id)

            # 1. Every primary carried an equal share -- no account was hammered.
            counts = {acc: used_by_account.count(acc) for acc in (1, 2, 3, 4)}
            assert counts == {1: 2, 2: 2, 3: 2, 4: 2}, f"uneven distribution: {counts}"

            # 2. The reserve account was never touched for an ordinary burst.
            assert 5 not in used_by_account

            # 3. Nothing was paused along the way.
            paused, reason = await rt.account_manager.is_purchases_paused()
            assert paused is False, reason
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_a_resumed_order_is_committed_before_it_is_queued(tmp_path: Path):
    """
    Resuming enqueued the order while its PENDING status was still uncommitted, and
    the enqueue woke the dispatcher at once. The dispatcher read the row in its own
    session, still saw QUEUED_PAUSED, dropped it from the queue as stale -- and then
    the commit landed. The order sat PENDING forever behind an empty queue.

    Asserted as the invariant rather than by racing: at the instant an order is handed
    to the dispatcher, a fresh connection must already see it as PENDING.
    """
    import sqlite3

    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False)
        db_file = cfg.database_url.split("///", 1)[1]
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0})

        held = _pending_order("ORD_RESUMED", 100.0)
        held.status = "QUEUED_PAUSED"
        held.error_code = "INSUFFICIENT_FOR_ORDER"
        async with rt.db.session_factory() as session:
            session.add(held)
            await session.commit()

        seen_at_enqueue: list[tuple[str, str]] = []
        original = rt.order_engine._enqueue_order_id

        def spy(order_id: str, front: bool = False):
            # A separate connection sees committed rows only.
            conn = sqlite3.connect(db_file)
            try:
                row = conn.execute(
                    "SELECT status FROM orders WHERE id = ?", (order_id,)
                ).fetchone()
            finally:
                conn.close()
            seen_at_enqueue.append((order_id, row[0] if row else "MISSING"))
            return original(order_id, front)

        rt.order_engine._enqueue_order_id = spy
        try:
            resumed = await rt.order_engine.resume_paused_orders()
            assert resumed == 1

            # 1. The dispatcher was only told about the order once it was really PENDING.
            assert seen_at_enqueue == [("ORD_RESUMED", "PENDING")], (
                f"order handed to the dispatcher while the DB still said "
                f"{seen_at_enqueue!r} -- the dispatcher would drop it as stale"
            )

            # 2. And it is genuinely queued, not orphaned.
            assert rt.order_engine.qsize() == 1
        finally:
            rt.order_engine._enqueue_order_id = original
            await rt.db.close()

    asyncio.run(_run())


async def _give_account_session(rt: RuntimeServices, acc_id: int, auth_token: str, bal: float):
    """Writes a session whose auth cookie identifies a specific Rooter login."""
    path = Path(await rt.account_manager.get_session_path(acc_id))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "cookies": [
                    {"name": "accessToken", "value": auth_token, "domain": ".rooter.gg"},
                    {"name": "theme", "value": f"slot-{acc_id}", "domain": ".rooter.gg"},
                ],
                "origins": [],
            }
        ),
        encoding="utf-8",
    )
    await rt.account_manager.backup_session_to_db(
        account_id=acc_id, wallet_balance=bal, is_healthy=True, health_note="Healthy test session"
    )


def test_slots_sharing_one_rooter_login_also_share_its_money(tmp_path: Path):
    """
    The same Rooter cookie sits in accounts #1-#3, so the pool reports three times
    one real wallet. They may buy in parallel -- Rooter allows that, and serialising
    them cost throughput without preventing anything -- but the balance behind them
    is a single pot and must not be committed twice.
    """

    async def _run():
        cfg = _make_test_config(tmp_path)
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        await rt.db.init()
        try:
            # #1 and #2 are one login holding ONE 500 wallet; #3 is a separate login.
            await _give_account_session(rt, 1, "TOKEN_SHARED_ABC", 500.0)
            await _give_account_session(rt, 2, "TOKEN_SHARED_ABC", 500.0)
            await _give_account_session(rt, 3, "TOKEN_REAL_SECOND", 500.0)

            # 1. Duplicate slots still run in parallel.
            acc_a, code_a = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_SHARE_1", required_amount=300.0, alert_callback=notifier.send_alert
            )
            assert code_a == "OK" and acc_a.id in (1, 2)

            # 2. The shared wallet has 200 left, so a second 300 cannot be committed
            #    to the other slot of the SAME login.
            acc_b, code_b = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_SHARE_2", required_amount=300.0, alert_callback=notifier.send_alert
            )
            assert acc_b is None or acc_b.id == 3, (
                f"spent the same wallet twice: got acc #{acc_b.id if acc_b else None}"
            )

            # 3. What the shared wallet really can afford still goes through, in
            #    parallel with the first order.
            acc_c, code_c = await rt.account_manager.allocate_account_for_order(
                order_id="ORD_SHARE_3", required_amount=150.0, alert_callback=notifier.send_alert
            )
            assert code_c == "OK", f"got {code_c}"
            assert acc_c.id in (1, 2, 3)

            paused, _ = await rt.account_manager.is_purchases_paused()
            assert paused is False
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_an_unchanged_wallet_proves_no_charge(tmp_path: Path):
    """
    Rooter silently resets a blocked checkout back to the product page: no code, no
    order id, no error text. The one hard fact available is the wallet -- if the
    header balance never moved, no money left, and the order is a clean failure
    rather than something a human must inspect.
    """
    before = 135.0

    # 1. Header says the balance never moved -> provably nothing was charged.
    assert rooter_client._no_charge_proven(
        before, {"wallet_balance": 135.0, "balance_source": "header"}
    ) is True

    # 2. Balance moved by the order amount -> money left, never claim otherwise.
    assert rooter_client._no_charge_proven(
        before, {"wallet_balance": 125.05, "balance_source": "header"}
    ) is False

    # 3. Anything less trustworthy than the header pill proves nothing.
    assert rooter_client._no_charge_proven(
        before, {"wallet_balance": 135.0, "balance_source": "labeled"}
    ) is False

    # 4. Missing readings prove nothing either -- stay conservative.
    assert rooter_client._no_charge_proven(
        before, {"wallet_balance": None, "balance_source": "header"}
    ) is False
    assert rooter_client._no_charge_proven(
        None, {"wallet_balance": 135.0, "balance_source": "header"}
    ) is False


def test_a_provably_uncharged_checkout_fails_over_instead_of_waiting_for_a_human(
    tmp_path: Path,
):
    """
    "Never retry after the Pay click" exists because we normally cannot tell whether
    money moved. When the wallet proves it did not, that doubt is gone -- the order
    is safe to place again, and on a different login it will usually succeed.
    """

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        rt.order_engine.notifier = rt.notifier
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0, 2: 1000.0})

        blocked = {
            "success": False,
            "status": "FAILED",
            "payment_attempted": True,
            "charge_verified_absent": True,
            "error_code": "CHECKOUT_DID_NOT_SUBMIT",
            "error": "Checkout reset to the product page; wallet unchanged.",
        }
        # Still ambiguous -> must NOT be retried, no matter how tempting.
        ambiguous = {
            "success": False,
            "status": "MANUAL_REVIEW",
            "needs_manual_review": True,
            "payment_attempted": True,
            "error_code": "MANUAL_REVIEW_REQUIRED",
            "error": "Confirmation ambiguous.",
        }

        try:
            # 1. Proven-uncharged is safe to place again.
            assert rt.order_engine._is_safe_pre_pay_retry(blocked) is True

            # 2. Ambiguous stays with a human, exactly as before.
            assert rt.order_engine._is_safe_pre_pay_retry(ambiguous) is False

            # 3. A charge we could not rule out is never retried either.
            unproven = dict(blocked)
            unproven["charge_verified_absent"] = False
            assert rt.order_engine._is_safe_pre_pay_retry(unproven) is False
        finally:
            await rt.db.close()

    asyncio.run(_run())


def test_a_reset_checkout_retries_on_the_only_healthy_account(tmp_path: Path):
    """
    Buying ten identical cards can make Rooter drop the last checkout without
    charging. That used to land as PAYMENT_FAILED and refund. With the wallet
    proven unchanged, the same login must place the order again and deliver.
    """

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
            pre_pay_cooldown_seconds=0,
        )
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0})

        attempts: list[int] = []

        async def fake_purchase(**kwargs):
            attempts.append(1)
            if len(attempts) == 1:
                return {
                    "success": False,
                    "status": "FAILED",
                    "payment_attempted": True,
                    "charge_verified_absent": True,
                    "error_code": "CHECKOUT_DID_NOT_SUBMIT",
                    "error": "Checkout did not submit (wallet unchanged).",
                    "payable_price": kwargs["expected_payable_price"],
                    "screenshot_path": None,
                }
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": "VCHR-RETRY",
                "pin": "445566",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_RETRY",
                "duration_seconds": 2.4,
                "screenshot_path": None,
            }

        async with rt.db.session_factory() as session:
            session.add(_pending_order("ORD_RESET", 9.75))
            await session.commit()

        try:
            with patch(
                "monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_RESET", {"COMPLETED", "FAILED", "MANUAL_REVIEW"}
                )

                assert row.status == "COMPLETED", f"ended as {row.status}: {row.error_message}"
                assert len(attempts) == 2
                assert row.account_id == 1
                acc1 = await rt.account_manager.get_account(1)
                assert acc1.is_healthy is True
                assert acc1.consecutive_failures == 0
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_a_reset_checkout_still_prefers_another_healthy_account(tmp_path: Path):
    """A second funded login should take the retry before the blocked one does."""

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
            pre_pay_cooldown_seconds=0,
        )
        rt = RuntimeServices(cfg)
        notifier = FakeNotifier()
        rt.notifier = notifier
        rt.order_engine.notifier = notifier
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 1000.0, 2: 1000.0})

        attempts: list[str] = []

        async def fake_purchase(**kwargs):
            attempts.append(kwargs["storage_path"])
            if len(attempts) == 1:
                return {
                    "success": False,
                    "status": "FAILED",
                    "payment_attempted": True,
                    "charge_verified_absent": True,
                    "error_code": "CHECKOUT_DID_NOT_SUBMIT",
                    "error": "Checkout did not submit (wallet unchanged).",
                    "payable_price": kwargs["expected_payable_price"],
                    "screenshot_path": None,
                }
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": "VCHR-OTHER",
                "pin": "778899",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_OTHER",
                "duration_seconds": 2.1,
                "screenshot_path": None,
            }

        async with rt.db.session_factory() as session:
            session.add(_pending_order("ORD_RESET_FAILOVER", 9.75))
            await session.commit()

        try:
            with patch(
                "monitor_bot.core.order_engine.purchase_product", side_effect=fake_purchase
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_RESET_FAILOVER", {"COMPLETED", "FAILED", "MANUAL_REVIEW"}
                )

                assert row.status == "COMPLETED", f"ended as {row.status}: {row.error_message}"
                assert len(attempts) == 2
                assert attempts[0] != attempts[1]
                assert row.account_id in (1, 2)
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_headless_can_be_turned_off_to_watch_the_bot(monkeypatch):
    """
    Watching the real browser is the only way to see where Rooter interrupts a
    checkout. Headless stays the default so servers are unaffected.
    """
    # 1. Default is headless -- unchanged for the container.
    monkeypatch.delenv("HEADLESS", raising=False)
    assert rooter_client._headless_enabled() is True

    # 2. Operator switches it off locally to watch.
    for falsey in ("false", "0", "no", "off", "FALSE"):
        monkeypatch.setenv("HEADLESS", falsey)
        assert rooter_client._headless_enabled() is False, falsey

    # 3. Anything else keeps the safe default.
    for truthy in ("true", "1", "yes", ""):
        monkeypatch.setenv("HEADLESS", truthy)
        assert rooter_client._headless_enabled() is True, truthy


# ---------------------------------------------------------------------------
# Rooter drops a CleverTap promo popup over its own storefront. When it lands on
# the pack chip the checkout is mid-click on, Playwright reports
# "<ct-web-popup-imageonly> ... intercepts pointer events" and retries until the
# timeout, and the order dies pre-pay with an AUTOMATION_EXCEPTION. These run in
# a real Chromium because the behaviour under test is hit-testing and shadow DOM
# — the two things a DOM stub does not have.
# ---------------------------------------------------------------------------

_BLOCKED_PACK_PAGE = """
<body style="margin:0">
  <div style="padding:40px">
    <label data-bot-target="1" id="chip" style="display:inline-block;width:220px;height:60px;background:#444">
      Rs 10
    </label>
  </div>
  <div id="wzrkImageOnlyDiv"
       style="position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647">
    <ct-web-popup-imageonly
       style="display:block;position:absolute;inset:0;background:#031">
      <span class="wzrk-alert-close"
            style="position:absolute;right:10px;top:10px;width:24px;height:24px">x</span>
    </ct-web-popup-imageonly>
  </div>
  <script>
    window.chipClicks = 0;
    document.getElementById('chip').addEventListener('click', () => { window.chipClicks++; });
    document.querySelector('.wzrk-alert-close').addEventListener('click', () => {
      document.getElementById('wzrkImageOnlyDiv').remove();
    });
  </script>
</body>
"""

_PAY_MODAL_PAGE = """
<body style="margin:0">
  <div style="padding:40px">
    <label data-bot-target="1" id="chip" style="display:inline-block;width:220px;height:60px">Rs 10</label>
  </div>
  <div id="payModal"
       style="position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:900;background:#013">
    <span class="close-icon" style="position:absolute;right:10px;top:10px;width:24px;height:24px">x</span>
    <button style="margin-top:200px">Pay via wallet</button>
  </div>
</body>
"""


def _with_page(html, fn):
    """Runs `fn(page)` against `html` in a real headless Chromium."""
    from playwright.async_api import async_playwright

    async def _run():
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True, args=["--no-sandbox"])
            try:
                page = await (await browser.new_context()).new_page()
                await page.set_content(html)
                return await fn(page)
            finally:
                await browser.close()

    return asyncio.run(_run())


def test_clevertap_popup_is_closed_by_its_own_x_and_the_pack_click_lands():
    """The exact failure that paused the queue: popup over the chip, click times out."""

    async def _check(page):
        chip = page.locator("[data-bot-target='1']").first

        # Before: the popup owns the pixels, so the click cannot land.
        blocked = False
        try:
            await chip.click(timeout=1200)
        except Exception:
            blocked = True
        assert blocked, "fixture is wrong — the popup is not actually intercepting"
        assert await page.evaluate("window.chipClicks") == 0

        report = await rooter_client.dismiss_blocking_overlays(page, "[data-bot-target='1']")

        # The vendor's own X was used, not a node rip-out: that is what stops
        # CleverTap re-showing the popup on the next page.
        assert "div#wzrkImageOnlyDiv" in report["closed"], report
        assert report["removed"] == [], report

        await chip.click(timeout=2000)
        assert await page.evaluate("window.chipClicks") == 1

    _with_page(_BLOCKED_PACK_PAGE, _check)


def test_click_past_overlays_retries_through_a_popup_that_appears_mid_click():
    """`_click_past_overlays` clears the blocker itself — callers just click."""

    async def _check(page):
        chip = page.locator("[data-bot-target='1']").first
        await rooter_client._click_past_overlays(page, chip, "[data-bot-target='1']", 1200)
        assert await page.evaluate("window.chipClicks") == 1
        assert await page.locator("#wzrkImageOnlyDiv").count() == 0

    _with_page(_BLOCKED_PACK_PAGE, _check)


def test_the_checkout_modal_is_never_dismissed():
    """A promo popup is noise; the Pay dialog is the order. Never close it."""

    async def _check(page):
        report = await rooter_client.dismiss_blocking_overlays(page, "[data-bot-target='1']")
        assert report["closed"] == [] and report["removed"] == [], report
        assert await page.locator("#payModal").count() == 1
        assert await page.locator("#payModal button").count() == 1

    _with_page(_PAY_MODAL_PAGE, _check)


_UNDISMISSABLE_POPUP_PAGE = """
<body style="margin:0">
  <div style="padding:40px">
    <input type="radio" id="chip-input" style="display:none">
    <label data-bot-target="1" for="chip-input" id="chip"
           style="display:inline-block;width:220px;height:60px;background:#444">Rs 10</label>
  </div>
  <div id="wzrkImageOnlyDiv"
       style="position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647">
    <ct-web-popup-imageonly style="display:block;position:absolute;inset:0;background:#031">
      <span class="wzrk-alert-close" style="position:absolute;right:10px;top:10px;width:24px;height:24px">x</span>
    </ct-web-popup-imageonly>
  </div>
  <script>
    window.chipClicks = 0;
    // Mantine's chip: a real React-style onClick on the label.
    document.getElementById('chip').addEventListener('click', () => {
      window.chipClicks++;
      document.getElementById('chip-input').checked = true;
      document.getElementById('chip').setAttribute('data-checked', '');
    });
    // CleverTap re-renders its popup on its own schedule. Closing it is a race
    // we do not always win — this fixture is the case where we lose it.
    const reopen = () => {
      if (!document.getElementById('wzrkImageOnlyDiv')) {
        const d = document.createElement('div');
        d.id = 'wzrkImageOnlyDiv';
        d.style.cssText =
          'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;background:#031';
        document.body.appendChild(d);
      }
      requestAnimationFrame(reopen);
    };
    requestAnimationFrame(reopen);
  </script>
</body>
"""


def test_a_popup_that_cannot_be_closed_still_does_not_fail_the_order():
    """
    The live failure three nights running: `<ct-web-popup-imageonly>` inside
    `#wzrkImageOnlyDiv` intercepts the pack click, and dismissing it is a race
    against a third party that re-renders it. A dispatched event is not a
    pointer — it goes straight to the element, so there is nothing to sit on top
    of and no hit-test to lose.
    """

    async def _check(page):
        chip = page.locator("[data-bot-target='1']").first

        blocked = False
        try:
            await chip.click(timeout=1200)
        except Exception:
            blocked = True
        assert blocked, "fixture is wrong — the popup is not intercepting"

        await rooter_client._click_past_overlays(
            page, chip, "[data-bot-target='1']", 1200
        )

        assert await page.evaluate("window.chipClicks") == 1
        assert await page.evaluate("document.getElementById('chip-input').checked") is True
        # The popup is still there; the order went through anyway.
        assert await page.locator("#wzrkImageOnlyDiv").count() == 1

    _with_page(_UNDISMISSABLE_POPUP_PAGE, _check)


def test_a_dispatched_click_the_page_ignores_is_not_reported_as_success():
    """
    The dispatch fallback is only safe because it is verified. A chip the page
    never acts on must read as not-registered — reporting it as success would
    settle an order against a pack that was never selected.

    Note what the Mantine shape gives us for free: a <label for="..."> forwards
    a dispatched click to its input natively, so the selection registers even
    with every script handler stripped. This asserts the negative case, where
    there is no input to forward to and nothing listening.
    """

    async def _check(page):
        await page.evaluate(
            """() => {
                const c = document.getElementById('chip');
                const bare = c.cloneNode(true);
                bare.removeAttribute('for');          // nothing to forward to
                c.replaceWith(bare);                  // nothing listening
            }"""
        )
        chip = page.locator("[data-bot-target='1']").first
        await chip.dispatch_event("click")
        assert (
            await rooter_client._selection_registered(page, "[data-bot-target='1']")
        ) is False

        # And a chip the page *did* act on reads as registered.
        await page.evaluate(
            "() => document.getElementById('chip').setAttribute('data-checked', '')"
        )
        assert (
            await rooter_client._selection_registered(page, "[data-bot-target='1']")
        ) is True

    _with_page(_UNDISMISSABLE_POPUP_PAGE, _check)


_BLOCKED_CHECKOUT_PAGE = """
<body style="margin:0">
  <div style="padding:40px">
    <button data-bot-checkout="1" id="checkout"
            style="width:260px;height:56px">Pay via wallet</button>
  </div>
  <div id="wzrkImageOnlyDiv"
       style="position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647">
    <ct-web-popup-imageonly style="display:block;position:absolute;inset:0;background:#031">
    </ct-web-popup-imageonly>
  </div>
  <script>
    window.checkoutClicks = 0;
    document.getElementById('checkout')
      .addEventListener('click', () => { window.checkoutClicks++; });
    // Re-rendered by its vendor, exactly as the live one is.
    const reopen = () => {
      if (!document.getElementById('wzrkImageOnlyDiv')) {
        const d = document.createElement('div');
        d.id = 'wzrkImageOnlyDiv';
        d.style.cssText =
          'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;background:#031';
        document.body.appendChild(d);
      }
      requestAnimationFrame(reopen);
    };
    requestAnimationFrame(reopen);
  </script>
</body>
"""


def test_the_checkout_button_also_gets_clicked_past_the_popup():
    """
    The pack click was fixed first and the live run then died one step later:
    the same popup covers the checkout button, which had no overlay handling at
    all. Both clicks in the buy path need it, not just the first one.
    """

    async def _check(page):
        btn = page.locator("[data-bot-checkout='1']").first

        blocked = False
        try:
            await btn.click(timeout=1200)
        except Exception:
            blocked = True
        assert blocked, "fixture is wrong — the popup is not intercepting"

        await rooter_client._click_past_overlays(
            page, btn, "[data-bot-checkout='1']", 1200
        )
        assert await page.evaluate("window.checkoutClicks") == 1

    _with_page(_BLOCKED_CHECKOUT_PAGE, _check)


_OCCLUDED_PAY_PAGE = """
<body style="margin:0">
  <div style="padding:40px">
    <button id="pay" style="width:260px;height:56px">Pay via wallet</button>
  </div>
  <div id="wzrkImageOnlyDiv"
       style="position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;background:#031">
  </div>
  <script>
    window.payClicks = 0; window.popupClicks = 0;
    document.getElementById('pay')
      .addEventListener('click', () => { window.payClicks++; });
    document.getElementById('wzrkImageOnlyDiv')
      .addEventListener('click', () => { window.popupClicks++; });
  </script>
</body>
"""


def test_an_occluded_pay_button_is_reported_as_not_topmost():
    """
    The Pay click is a coordinate click, so it lands on whatever owns those
    pixels. With the promo popup over the modal that is the popup — and the
    code sets `payment_attempted` either way, which is how an order reaches
    MANUAL_REVIEW claiming an "ambiguous" confirmation for a payment that never
    happened. The buy path now refuses to click blind; this proves the signal
    it refuses on is real.
    """

    async def _check(page):
        info = await rooter_client._find_foreground_pay_button_coords(page)
        assert info is not None
        assert info["isTopmost"] is False, info

        # And a coordinate click really does hit the popup, not Pay.
        await page.mouse.click(info["x"], info["y"])
        assert await page.evaluate("window.payClicks") == 0
        assert await page.evaluate("window.popupClicks") == 1

        # With the overlay gone, the same lookup reports it clickable.
        await page.evaluate("() => document.getElementById('wzrkImageOnlyDiv').remove()")
        cleared = await rooter_client._find_foreground_pay_button_coords(page)
        assert cleared["isTopmost"] is True, cleared

    _with_page(_OCCLUDED_PAY_PAGE, _check)


def test_an_occluded_pay_button_is_reached_by_dispatch_not_by_coordinates():
    """
    The live run reached this and stopped: the Pay button was genuinely covered
    (`topmost=False` at (683, 515)) and the overlay would not clear, so the
    guard refused. Refusing is safe but sells nothing. Dispatching to the button
    the finder already marked is the safer click of the two — a coordinate click
    is the one that can land on an advertisement and report a payment that never
    happened.
    """

    async def _check(page):
        info = await rooter_client._find_foreground_pay_button_coords(page)
        assert info["isTopmost"] is False

        # The finder marks the button it chose, even while occluded.
        marked = page.locator("[data-bot-modal-pay='1']").first
        assert await marked.count() == 1

        await marked.dispatch_event("click")
        assert await page.evaluate("window.payClicks") == 1
        # And nothing leaked into the overlay.
        assert await page.evaluate("window.popupClicks") == 0

    _with_page(_OCCLUDED_PAY_PAGE, _check)


# Captured verbatim from shop.rooter.gg/order/<id> on 2026-12-24: the two
# terminal shapes the reconciliation has to tell apart.
_DELIVERED_ORDER_PAGE = """#MO_4162083_4998715

₹9.95

1 item purchased

03:30 AM, 24 Dec, 2026

1/1 items delivered successfully

Product Details

Google

1 X
Google Play Recharge Code - ₹10

₹10

Coupon Codes

Code #01

8HEVMJF0NYD51LBW

Copy

Redeem

Bill Details

Order Id: MO_4162083_4998715

Closing Wallet Balance: 52.39
"""

_FAILED_ORDER_PAGE = """#MO_4162083_5000914

₹29.85

1 item purchased

05:06 AM, 24 Dec, 2026

Order Failed, Payment Failed

Any amount debited will be auto-refunded to your original payment method within 5-7 working days, as per bank timelines.

Product Details

Google

0 X
Google Play Recharge Code - ₹30

Bill Details

Order Id: MO_4162083_5000914
"""


def test_a_delivered_order_page_yields_the_voucher_code():
    """The ambiguous-receipt case: Rooter delivered, so settle from its record."""
    out = rooter_client.parse_order_outcome(_DELIVERED_ORDER_PAGE, "MO_4162083_4998715")
    assert out["status"] == "DELIVERED"
    assert out["code"] == "8HEVMJF0NYD51LBW"


def test_a_failed_order_page_is_a_clean_failure_not_a_review():
    out = rooter_client.parse_order_outcome(_FAILED_ORDER_PAGE, "MO_4162083_5000914")
    assert out["status"] == "FAILED"
    assert out["code"] is None


def test_a_page_about_another_order_is_never_a_verdict():
    """A logged-out or redirected page must not release someone else's voucher."""
    out = rooter_client.parse_order_outcome(_DELIVERED_ORDER_PAGE, "MO_4162083_9999999")
    assert out["status"] == "UNKNOWN"
    assert out["code"] is None


def test_delivered_without_a_code_still_goes_to_a_human():
    """Delivered but nothing to hand over is not something to settle silently."""
    stripped = _DELIVERED_ORDER_PAGE.replace("Code #01", "").replace("8HEVMJF0NYD51LBW", "")
    out = rooter_client.parse_order_outcome(stripped, "MO_4162083_4998715")
    assert out["status"] == "UNKNOWN"


def test_a_partial_delivery_is_held_for_review():
    partial = _DELIVERED_ORDER_PAGE.replace("1/1 items delivered", "1/3 items delivered")
    out = rooter_client.parse_order_outcome(partial, "MO_4162083_4998715")
    assert out["status"] == "UNKNOWN"
    assert "partial" in out["reason"]


def test_a_topped_up_wallet_resumes_orders_held_for_balance(tmp_path: Path):
    """
    A paid gift card sat in progress after Rooter was topped up, because the
    engine only stored the old low balance and waited for an explicit Resume.
    """

    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False)
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 2.50})

        held = _pending_order("ORD_HELD_FUNDS", 9.75)
        held.status = "QUEUED_PAUSED"
        held.error_code = "ALL_ACCOUNTS_EXHAUSTED_PAUSED"
        async with rt.db.session_factory() as session:
            session.add(held)
            await session.commit()
        await rt.account_manager.set_purchases_paused(
            True,
            reason="Insufficient balance or unhealthy sessions across all accounts for ₹9.75",
        )

        assert await rt.order_engine.try_resume_if_funded() == 0
        paused, _reason = await rt.account_manager.is_purchases_paused()
        assert paused is True

        await rt.account_manager.set_account_balance(1, 56.0, note="Rooter top-up")
        assert await rt.order_engine.try_resume_if_funded() == 1

        paused, _reason = await rt.account_manager.is_purchases_paused()
        assert paused is False
        async with rt.db.session_factory() as session:
            row = await session.get(Order, "ORD_HELD_FUNDS")
            assert row is not None
            assert row.status == "PENDING"
        assert rt.order_engine.qsize() == 1
        await rt.db.close()

    asyncio.run(_run())


def test_an_admin_pause_is_not_lifted_just_because_the_wallet_has_money(tmp_path: Path):
    async def _run():
        cfg = _make_test_config(tmp_path, dry_run=False)
        rt = RuntimeServices(cfg)
        rt.notifier = FakeNotifier()
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 56.0})

        held = _pending_order("ORD_ADMIN_PAUSE", 9.75)
        held.status = "QUEUED_PAUSED"
        async with rt.db.session_factory() as session:
            session.add(held)
            await session.commit()
        await rt.account_manager.set_purchases_paused(True, reason="Paused via Admin Menu")

        assert await rt.order_engine.try_resume_if_funded() == 0
        assert await rt.order_engine.check_held_funding() == 0
        paused, reason = await rt.account_manager.is_purchases_paused()
        assert paused is True
        assert reason == "Paused via Admin Menu"
        async with rt.db.session_factory() as session:
            row = await session.get(Order, "ORD_ADMIN_PAUSE")
            assert row is not None
            assert row.status == "QUEUED_PAUSED"
        await rt.db.close()

    asyncio.run(_run())


def test_an_order_held_alone_for_balance_is_delivered_after_a_rooter_top_up(tmp_path: Path):
    """
    With some money left in the wallet, only the order it cannot pay is held and
    the queue stays open. The funding watch must still re-read the live wallet,
    and a long wait for that top-up must not time the order out on release.
    """
    from datetime import timedelta

    from monitor_bot.core.database import utcnow

    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        rt.order_engine.notifier = FakeNotifier()
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 67.0})

        held = _pending_order("ORD_HELD_ALONE", 97.5)
        held.status = "QUEUED_PAUSED"
        held.error_code = "INSUFFICIENT_FOR_ORDER"
        held.created_at = utcnow() - timedelta(hours=2)
        bigger = _pending_order("ORD_HELD_BIGGER", 500.0)
        bigger.status = "QUEUED_PAUSED"
        bigger.error_code = "INSUFFICIENT_FOR_ORDER"
        async with rt.db.session_factory() as session:
            session.add_all([held, bigger])
            await session.commit()

        live = {"balance": 67.0}

        async def fake_check(_path):
            return {"healthy": True, "wallet_balance": live["balance"], "reason": "ok"}

        async def fake_purchase(**kwargs):
            return {
                "success": True,
                "status": "COMPLETED",
                "delivery_type": "VOUCHER",
                "code": "VCHR-HELD",
                "pin": "1234",
                "payable_price": kwargs["expected_payable_price"],
                "provider_order_id": "RTR_HELD",
                "duration_seconds": 1.0,
                "screenshot_path": None,
            }

        try:
            with patch(
                "monitor_bot.core.account_manager.check_account_session",
                side_effect=fake_check,
            ), patch(
                "monitor_bot.core.order_engine.purchase_product",
                side_effect=fake_purchase,
            ):
                assert await rt.order_engine.check_held_funding() == 0
                live["balance"] = 150.0
                assert await rt.order_engine.check_held_funding() == 1
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_HELD_ALONE", {"COMPLETED", "FAILED", "MANUAL_REVIEW"}
                )
                assert row.status == "COMPLETED", f"ended as {row.status}: {row.error_code}"
                async with rt.db.session_factory() as session:
                    still_held = await session.get(Order, "ORD_HELD_BIGGER")
                    assert still_held.status == "QUEUED_PAUSED"
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_a_wallet_found_short_at_checkout_holds_the_order(tmp_path: Path):
    async def _run():
        cfg = replace(
            _make_test_config(tmp_path, dry_run=False),
            account_min_gap_seconds=0.0,
            checkout_start_stagger_seconds=0.0,
        )
        rt = RuntimeServices(cfg)
        rt.order_engine.notifier = FakeNotifier()
        await rt.db.init()
        await _setup_funded_accounts(rt, {1: 200.0})
        async with rt.db.session_factory() as session:
            session.add(_pending_order("ORD_SHORT_AT_PAY", 97.5))
            await session.commit()

        async def fake_check(_path):
            return {"healthy": True, "wallet_balance": 40.0, "reason": "ok"}

        async def fake_purchase(**_kwargs):
            return {
                "success": False,
                "status": "FAILED",
                "error_code": "INSUFFICIENT_OR_DISABLED",
                "error": "Pay disabled",
                "screenshot_path": None,
            }

        try:
            with patch(
                "monitor_bot.core.account_manager.check_account_session",
                side_effect=fake_check,
            ), patch(
                "monitor_bot.core.order_engine.purchase_product",
                side_effect=fake_purchase,
            ):
                await rt.order_engine.recover_on_startup()
                rt.order_engine.start_workers()
                row = await _await_order_status(
                    rt, "ORD_SHORT_AT_PAY", {"QUEUED_PAUSED", "FAILED", "MANUAL_REVIEW"}
                )
                assert row.status == "QUEUED_PAUSED", f"ended as {row.status}: {row.error_code}"
                assert row.error_code == "INSUFFICIENT_FOR_ORDER"
                acc = await rt.account_manager.get_account(1)
                assert acc.balance == 40.0
                assert acc.is_busy is False
        finally:
            await rt.order_engine.stop_workers()
            await rt.db.close()

    asyncio.run(_run())


def test_the_clevertap_popup_sdk_never_reaches_the_page():
    """
    The overlay that broke live checkouts is CleverTap's. Dismissing it after it
    renders is a race the engine loses often enough to fail paid orders, so the
    SDK is refused at the network layer and the popup has nothing to render from.
    """
    for url in (
        "https://static.clevertap.com/js/clevertap.min.js",
        "https://eu1.clevertap-prod.com/defineVars.js",
        "https://sk1.wzrkt.com/a?t=wzrk",
        "https://d2r1yp2w7bby2u.cloudfront.net/js/wzrk-popup.js",
    ):
        assert rooter_client.should_block_request(url) is True, url


def test_rooter_s_own_pages_and_assets_are_never_blocked():
    """A block list that catches the storefront would fail every order instead."""
    for url in (
        "https://shop.rooter.gg/",
        "https://shop.rooter.gg/product/amazon-shopping-voucher",
        "https://shop.rooter.gg/_next/static/chunks/main.js",
        "https://api.rooter.gg/v1/order/create",
        "https://cdn.rooter.gg/images/amazon.png",
    ):
        assert rooter_client.should_block_request(url) is False, url


def test_a_malformed_url_is_allowed_rather_than_dropped():
    """An unparseable URL is not evidence of a tracker; dropping it breaks pages."""
    assert rooter_client.should_block_request("") is False
    assert rooter_client.should_block_request("not a url") is False


def test_every_context_installs_the_block_before_the_first_page_loads():
    """
    Registration is the whole protection: a context without the route still
    downloads the popup. Proven by driving the handler the context registered.
    """

    class FakeRequest:
        def __init__(self, url):
            self.url = url

    class FakeRoute:
        def __init__(self, url):
            self.request = FakeRequest(url)
            self.aborted = False
            self.continued = False

        async def abort(self, *_a, **_k):
            self.aborted = True

        async def continue_(self, *_a, **_k):
            self.continued = True

    class FakeContext:
        def __init__(self):
            self.routes = []

        async def route(self, pattern, handler):
            self.routes.append((pattern, handler))

        def on(self, *_a, **_k):
            pass

        async def add_cookies(self, *_a, **_k):
            pass

        async def add_init_script(self, *_a, **_k):
            pass

    class FakeBrowser:
        def __init__(self, ctx):
            self._ctx = ctx

        async def new_context(self, **_kwargs):
            return self._ctx

    async def _run():
        ctx = FakeContext()
        mgr = rooter_client.BrowserManager()
        with patch.object(mgr, "get_browser", return_value=FakeBrowser(ctx)):
            await mgr.new_context()

        assert ctx.routes, "no route was registered on the context"
        pattern, handler = ctx.routes[0]
        assert pattern == "**/*", pattern

        blocked = FakeRoute("https://static.clevertap.com/js/clevertap.min.js")
        await handler(blocked)
        assert blocked.aborted is True and blocked.continued is False

        allowed = FakeRoute("https://shop.rooter.gg/product/amazon-shopping-voucher")
        await handler(allowed)
        assert allowed.continued is True and allowed.aborted is False

    asyncio.run(_run())
