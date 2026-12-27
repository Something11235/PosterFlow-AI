import unittest
from unittest.mock import Mock, patch

from backend import ppt_routes, supplier_prices as prices, tavern_pricing


class SupplierPriceTests(unittest.TestCase):
    def setUp(self):
        self.card = {
            "video": {"seedance-2.0-mini": {"480P": 0.0181512}},
            "ai_chat": {"deepseek-v4.1-flash": {"input": 5.25, "output": 21, "cache_read": 0.105}},
            "ppt": {"gpt-6.2-sol": {"input": 6, "output": 30, "cache_read": 0.3, "cache_write": 7.5}},
            "canvas": {},
            "tavern": {"deepseek-v4.1-flash": {"input": 10.5, "output": 42, "cache_read": 0.21}},
        }
        self.gateway = Mock()
        self.load = self.gateway._request
        self.load.return_value = self.card
        settings = patch.multiple(prices, is_supabase_configured=lambda: True, _snapshot={}, _refresh_at=0,
                                  SupabaseGateway=lambda: self.gateway)
        settings.start()
        self.addCleanup(settings.stop)

    def test_config_uses_the_right_scope_and_keeps_examples_current(self):
        sol = ppt_routes.catalog()["models"][1]
        self.assertEqual(sol["credits_per_million"], self.card["ppt"]["gpt-6.2-sol"])
        self.assertEqual(sol["cost_rmb_per_million"]["cache_write"], 0.5)
        self.assertEqual(ppt_routes.catalog("ai_chat")["models"][-1]["credits_per_million"]["input"], 5.25)
        tavern = tavern_pricing.get_tavern_pricing(True)
        self.assertEqual(tavern["rates"]["input_uncached"], "10.5")
        self.assertEqual(tavern["examples"][0]["credits"], "0.1470")
        self.assertEqual(tavern["examples"][1]["credits"], "0.0647")
        self.load.assert_called_once_with("POST", "/rest/v1/rpc/get_supplier_prices", body={}, timeout=2)

    def test_small_cache_price_is_displayable_as_a_decimal(self):
        self.card["tavern"]["deepseek-v4.1-flash"]["cache_read"] = 1.5e-7
        self.assertEqual(tavern_pricing.get_tavern_pricing(True)["rates"]["cache_read"], "0.00000015")

    def test_database_outage_does_not_erase_a_good_price(self):
        with patch.object(prices, "monotonic", return_value=1):
            self.assertEqual(prices.supplier_prices(), self.card)
        self.load.side_effect = prices.SupabaseError("OFFLINE", "fixture", 503)
        with patch.object(prices, "monotonic", return_value=70):
            self.assertEqual(prices.supplier_prices(), self.card)
            self.assertEqual(prices.supplier_prices(), self.card)
        self.assertEqual(self.load.call_count, 2)
