"""Offline checks for public model metadata across the web app and the API."""
import os
import shutil
import unittest

from scripts.check_model_catalog import ROOT, compare, check_workspace


class ModelCatalogTests(unittest.TestCase):
    def test_working_tree(self):
        if not os.environ.get('GITHUB_ACTIONS') and (
            not shutil.which('node') or not (ROOT / 'frontend/node_modules/react').is_dir()
        ):
            self.skipTest('Model cross-check requires Node and frontend dependencies')
        check_workspace()

    def setUp(self):
        self.groups = {'image': ['one', 'two'], 'video': ['three']}
        self.badges = {'one': '', 'two': 'hot', 'three': 'new'}
        self.client = {
            'groups': {k: list(v) for k, v in self.groups.items()},
            'badges': self.badges.copy(),
            'canvas': {k: list(v) for k, v in self.groups.items()},
        }

    def test_same_length_typo_or_wrong_group_is_detected(self):
        self.client['groups']['image'][0] = 'oen'
        with self.assertRaisesRegex(ValueError, 'image.*one.*oen'):
            compare(self.client, self.groups, self.badges)
        self.client['groups'] = {'image': ['three', 'two'], 'video': ['one']}
        with self.assertRaisesRegex(ValueError, 'image.*one.*three'):
            compare(self.client, self.groups, self.badges)

    def test_duplicate_in_two_groups_fails_even_if_both_sides_agree(self):
        self.client['groups']['video'].append('one')
        self.groups['video'].append('one')
        with self.assertRaisesRegex(ValueError, 'duplicate.*one'):
            compare(self.client, self.groups, self.badges)

    def test_default_order_and_badge_are_checked(self):
        self.client['groups']['image'].reverse()
        with self.assertRaisesRegex(ValueError, 'image.*order'):
            compare(self.client, self.groups, self.badges)
        self.client['groups']['image'].reverse()
        self.client['badges']['one'] = 'new'
        with self.assertRaisesRegex(ValueError, 'badge.*one'):
            compare(self.client, self.groups, self.badges)

    def test_canvas_fallback_is_detected(self):
        self.client['canvas']['video'] = ['fallback']
        with self.assertRaisesRegex(ValueError, 'canvas.*video.*three.*fallback'):
            compare(self.client, self.groups, self.badges)
