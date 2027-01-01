"""A new model or changed tariff must have an explicit, tested reservation decision."""
from decimal import Decimal
from pathlib import Path
import re
import unittest

from backend import (flux3, happywan, kling45, minimax_h3, muse_video, omni_flash,
                     seedance20, seedance25, video_provider, wan30)
from backend.video_reserve import TIERS, reserve_amount
from backend.video_routes import VIDEO_MODELS


class VideoReserveTests(unittest.TestCase):
    def test_every_current_tariff_has_a_policy(self):
        profiles = {
            seedance25.MODEL: seedance25.PROFILE, seedance25.FLASH_MODEL: seedance25.FLASH_PROFILE,
            seedance25.MODEL26: seedance25.PROFILE26, seedance25.FLASH_MODEL26: seedance25.FLASH_PROFILE26,
            seedance20.MODEL: seedance20.PROFILE, seedance20.FAST_MODEL: seedance20.FAST_PROFILE,
            video_provider.MODEL: video_provider.MINI_PROFILE, kling45.MODEL: kling45.PROFILE,
            minimax_h3.MODEL: minimax_h3.PROFILE, minimax_h3.MAX_MODEL: minimax_h3.MAX_PROFILE,
            muse_video.MODEL: muse_video.PROFILE, omni_flash.MODEL: omni_flash.PROFILE,
            wan30.MODEL: wan30.PROFILE, flux3.MODEL: flux3.PROFILE,
            **dict.fromkeys(happywan.MODELS, happywan.PROFILE),
        }
        self.assertCountEqual(VIDEO_MODELS, profiles)
        self.assertEqual({m: p['version'] for m, p in profiles.items()},
                         {m: p['version'] for m, p in TIERS.items()})
        for model, tier in TIERS.items():
            with self.subTest(model=model):
                self.assertIn(tier['fixedPercent'], (10, 20, None))

    def test_sql_matches_the_browser_and_backend_registry(self):
        root = Path(__file__).resolve().parents[1]
        migration = root / "supabase/migrations/20261229085300_video_reserve_tiers.sql"
        rows = re.findall(r"\('([^']+)', '([^']+)', (10|20|null)\)", migration.read_text(encoding='utf-8'))
        current = [(m, p['version'], str(p['fixedPercent'] or 'null')) for m, p in TIERS.items()]
        legacy = ('seedance-2.5', 'seedance25-usd7-cny038-markup20-half-v2', '10')
        self.assertCountEqual(rows, [*current, legacy])

    def test_all_scenes_round_up_but_never_exceed_the_old_hold(self):
        for model, tier in TIERS.items():
            with self.subTest(model=model):
                def reserve(duration=5, ref=0, res='1080p', version=tier['version'], ceiling='110.5'):
                    return reserve_amount(model, version, res, duration, ref, Decimal(69), Decimal(ceiling))
                fixed = {10: 76, 20: 83, None: Decimal('110.5')}[tier['fixedPercent']]
                variable = Decimal('110.5') if tier['fixedPercent'] is None else 83
                self.assertEqual(reserve(), fixed)
                self.assertEqual(reserve(-1), variable)
                self.assertEqual(reserve(ref=1), variable)
                self.assertEqual(reserve(ceiling='69.5'), Decimal('69.5'))
                self.assertEqual(reserve(res='4K'), Decimal('110.5'))
                self.assertEqual(reserve(res='4k', ref=1), Decimal('110.5'))
                self.assertEqual(reserve(version='future'), Decimal('110.5'))
        self.assertEqual(reserve_amount('unknown', 'future', '720p', 5, 0, Decimal(69), Decimal('110.5')),
                         Decimal('110.5'))
