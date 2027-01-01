import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from backend import server, model_badges as badges


class ModelBadgeTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.gateway = Mock()
        self.gateway.rpc.return_value = {'revision': 1, 'badges': badges.DEFAULTS}
        self.user = SimpleNamespace(id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')

    def test_default_hot_badges_include_seedance_flash(self):
        self.assertEqual({model for model, tag in badges.DEFAULTS.items() if tag == 'hot'},
                         {'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'seedance-2-5-flash'})
        self.assertEqual(badges.DEFAULTS['gemini-nano-banana-3'], 'new')
        self.assertEqual(sum(v == 'new' for v in badges.DEFAULTS.values()), 14)
        self.assertEqual(badges.DEFAULTS['claude-opus-5-6'], 'new')
        self.assertEqual(badges.MODEL_GROUPS['text'], ('gpt-6.3-astra','gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash'))
        old = ['gpt-6.2-sol','gpt-6.3-astra','deepseek-v4.1-flash']
        self.assertEqual(badges.model_order({'text': old})['text'], old[:2] + ['claude-opus-5-6', old[-1]])
        self.assertEqual(badges.IMAGE_MODEL_IDS[-3:], ('midjourney-v9', 'midjourney-v8.2', 'midjourney-niji-8'))
        self.assertEqual([badges.DEFAULTS[model] for model in badges.IMAGE_MODEL_IDS[-3:]], ['new', '', ''])
        self.assertEqual(badges.DEFAULTS['muse-video-2-ext'], 'new')
        self.assertEqual(badges.VIDEO_MODEL_IDS[:3], ('seedance-2-6', 'seedance-2-6-flash', 'muse-video-2-ext'))
        self.assertEqual(badges.DEFAULTS['seedance-2-6'], 'new')
        self.assertEqual(badges.DEFAULTS['seedance-2-6-flash'], 'new')
        self.assertEqual(badges.DEFAULTS['seed-audio-1.5'], 'new')
        self.assertEqual(badges.DEFAULTS['doubao-seed-tts-3.0'], 'new')
        with patch.object(badges, 'is_supabase_configured', return_value=False), patch.object(badges, 'SupabaseGateway') as gateway:
            response = self.client.get('/api/model-badges')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['badges'], badges.DEFAULTS)
        self.assertEqual(response.json['order'], {})
        gateway.assert_not_called()

    def test_music_video_and_legacy_image_reads_preserve_existing_tags(self):
        self.assertEqual(len(badges.MEDIA_MODEL_IDS),34)
        self.assertEqual(len(set(badges.MODEL_IDS)),38)
        self.gateway.rpc.return_value={'revision':7,'badges':{model:('new' if model=='gpt-image-2.6-flare' else '') for model in badges.IMAGE_MODEL_IDS}}
        with patch.object(badges,'is_supabase_configured',return_value=True),patch.object(badges,'SupabaseGateway',return_value=self.gateway):
            response=self.client.get('/api/model-badges')
        self.assertEqual(response.json['badges']['gpt-image-2.6-flare'],'new')
        for model in (*badges.MUSIC_MODEL_IDS,*badges.VIDEO_MODEL_IDS):
            self.assertEqual(response.json['badges'][model], badges.DEFAULTS[model])

    def test_public_read_sanitizes_metadata_and_cannot_write(self):
        self.gateway.rpc.return_value.update(updated_by='private-identifier', updated_at='private-date')
        with patch.object(badges, 'is_supabase_configured', return_value=True), patch.object(badges, 'SupabaseGateway', return_value=self.gateway):
            response = self.client.get('/api/model-badges')
        self.assertEqual(set(response.json), {'success', 'revision', 'badges', 'order'})
        self.assertEqual(response.json['order'], {})
        self.assertEqual(response.headers['Cache-Control'], 'public, max-age=300')
        self.assertEqual(self.client.post('/api/model-badges', json={}).status_code, 405)

    def test_admin_authentication_is_required_for_read_and_write(self):
        for method in ('get', 'post'):
            with patch.object(server, 'require_admin_user', side_effect=server.ProviderError('ADMIN_REQUIRED', 'Forbidden', 403)), patch.object(badges, 'SupabaseGateway') as gateway:
                response = getattr(self.client, method)('/api/admin/model-badges', json={})
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.headers['Cache-Control'], 'private, no-store')
            gateway.assert_not_called()

    def test_normal_user_rejected_by_existing_admin_gate(self):
        self.gateway.admin_profile.return_value = {'status': 'active', 'role': 'user'}
        with patch.object(server, 'require_authenticated_user', return_value=self.user), patch.object(server, 'SupabaseGateway', return_value=self.gateway), patch.object(server, 'ADMIN_USER_IDS', set()):
            response = self.client.post('/api/admin/model-badges', json={'revision': 1, 'badges': badges.DEFAULTS})
        self.assertEqual(response.status_code, 403)
        self.gateway.rpc.assert_not_called()

    def post(self, body, **kwargs):
        with patch.object(server, 'require_admin_user', return_value=(self.user, self.gateway)), patch.object(server, 'enforce_rate_limit'):
            return self.client.post('/api/admin/model-badges', json=body, **kwargs)

    def test_existing_mj_order_gets_v9_first_until_explicitly_reordered(self):
        old = ['seedream-5-5', 'midjourney-niji-8', 'midjourney-v8.2']
        updated = badges.model_order({'image': old})['image']
        self.assertEqual(updated[:4], old[:1] + ['midjourney-v9'] + old[1:])
        manual = [*old, 'midjourney-v9']
        self.assertEqual(badges.model_order({'image': manual})['image'][:4], manual)

    def test_read_projects_surviving_models_then_appends_new_models_in_catalog_order(self):
        stored = {'image': ['retired', 'seedream-5-5', 'seedream-5-5', 'suno', None, []],
                  'music': ['retired'], 'video': 'bad data', 'unknown': ['private']}
        self.gateway.rpc.return_value.update(order=stored, health={'suno': 'paused'})
        expected = {'image': ['seedream-5-5', *(m for m in badges.IMAGE_MODEL_IDS if m != 'seedream-5-5')]}
        with patch.object(badges, 'is_supabase_configured', return_value=True), \
                patch.object(badges, 'SupabaseGateway', return_value=self.gateway), \
                patch.object(server, 'require_admin_user', return_value=(self.user, self.gateway)):
            public = self.client.get('/api/model-badges').json
            admin = self.client.get('/api/admin/model-badges').json
        self.assertEqual(public['health'], {'suno': 'paused'})
        self.assertEqual(public['order'], expected)
        self.assertEqual(admin['order'], expected)
        self.assertNotIn('health', admin)

    def test_combined_save_uses_one_revision_and_returns_all_five_groups(self):
        order = {group: list(reversed(models)) for group, models in badges.MODEL_GROUPS.items()}
        self.assertEqual(set(order), {'image', 'music', 'video', 'audio', 'text'})
        edited = {**badges.DEFAULTS, 'midjourney-niji-8': 'hot'}
        self.gateway.rpc.return_value = {'ok': True, 'revision': 2, 'badges': edited, 'order': order}
        response = self.post({'revision': 1, 'badges': edited, 'order': order})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {'success': True, 'revision': 2, 'badges': edited, 'order': order})
        self.gateway.rpc.assert_called_once_with('update_model_display', {
            'p_admin': self.user.id, 'p_revision': 1, 'p_badges': edited, 'p_order': order,
        })

    def test_legacy_save_preserves_order_but_explicit_reset_removes_it(self):
        body = {'revision': 1, 'badges': badges.DEFAULTS}
        order = {'music': ['flowmusic', 'suno']}
        self.gateway.rpc.return_value = {'ok': True, 'revision': 2, 'badges': badges.DEFAULTS, 'order': order}
        self.assertEqual(self.post(body).json['order'], order)
        self.assertEqual(self.gateway.rpc.call_args.args[0], 'update_model_badges')
        self.assertNotIn('p_order', self.gateway.rpc.call_args.args[1])
        self.gateway.rpc.return_value['order'] = {}
        for reset in ({}, {'music': ['suno', 'flowmusic']}):
            self.assertEqual(self.post({**body, 'order': reset}).json['order'], {})
            self.assertEqual(self.gateway.rpc.call_args.args[0], 'update_model_display')
            self.assertEqual(self.gateway.rpc.call_args.args[1]['p_order'], {})

    def test_invalid_order_is_rejected_before_any_rpc(self):
        for order in (None, [], 'image', {'extra': []}, {'music': []}, {'music': 'suno'},
                      {'music': ['suno']}, {'music': ['suno', 'suno']}, {'music': ['suno', 'seed-audio-1.5']},
                      {'music': ['suno', 'flowmusic', 'retired']}, {'music': [1, {}]}, {'image': [None]}):
            with self.subTest(order=order):
                res = self.post({'revision': 1, 'badges': badges.DEFAULTS, 'order': order})
                self.assertEqual(res.status_code, 400)
                self.assertEqual(res.json['code'], 'MODEL_BADGES_INVALID')
        legacy = {m: badges.DEFAULTS[m] for m in badges.IMAGE_MODEL_IDS}
        self.assertEqual(self.post({'revision': 1, 'badges': legacy, 'order': {}}).status_code, 400)
        self.gateway.rpc.assert_not_called()

    def test_combined_save_conflicts_do_not_retry_or_fall_back_to_badges_only(self):
        self.gateway.rpc.return_value = {'ok': False, 'code': 'MODEL_BADGES_CONFLICT'}
        result = self.post({'revision': 1, 'badges': badges.DEFAULTS, 'order': {'music': ['flowmusic', 'suno']}})
        self.assertEqual(result.status_code, 409)
        self.assertEqual(self.gateway.rpc.call_count, 1)
        self.assertEqual(self.gateway.rpc.call_args.args[0], 'update_model_display')

    def test_invalid_values_ids_revision_and_extra_fields_never_write(self):
        for body in [None, {}, {'revision': True, 'badges': badges.DEFAULTS}, {'revision': 0, 'badges': badges.DEFAULTS}, {'revision': 1, 'badges': {}}, {'revision': 1, 'badges': {**badges.DEFAULTS, 'unknown': 'hot'}}, {'revision': 1, 'badges': {**badges.DEFAULTS, badges.MODEL_IDS[0]: '<script>'}}, {'revision': 1, 'badges': badges.DEFAULTS, 'price': 0}]:
            with self.subTest(body=body):
                self.assertEqual(self.post(body).status_code, 400)
        self.gateway.rpc.assert_not_called()

    def test_retired_tags_read_as_blank_and_cannot_be_written(self):
        stored = {'gpt-image-2.6-flare': 'unstable', 'seedream-5-5': 'insufficient',
                  'gpt-6.3-astra': 'down', 'suno': 'hot'}
        self.gateway.rpc.return_value = {'revision': 5, 'badges': stored}
        expected = {**badges.DEFAULTS, **stored, 'gpt-image-2.6-flare': '', 'seedream-5-5': ''}
        with patch.object(badges, 'is_supabase_configured', return_value=True), \
             patch.object(badges, 'SupabaseGateway', return_value=self.gateway), \
             patch.object(server, 'require_admin_user', return_value=(self.user, self.gateway)):
            for path in ('/api/model-badges', '/api/admin/model-badges'):
                data = self.client.get(path).json
                self.assertEqual(data['badges'], expected)
                self.assertEqual(data['revision'], 5)
        self.gateway.rpc.reset_mock()
        for tag in ('unstable', 'insufficient'):
            rejected = self.post({'revision': 5, 'badges': {**expected, 'suno': tag}})
            self.assertEqual(rejected.status_code, 400)
            self.assertEqual(rejected.json['code'], 'MODEL_BADGES_INVALID')
        self.gateway.rpc.assert_not_called()

    def test_manual_status_badges_remain_independent_of_service_pauses(self):
        for value in ('healthy', 'down', 'unavailable'):
            changed = {**badges.DEFAULTS, 'gpt-6.3-astra': value, 'suno': value}
            self.gateway.rpc.return_value = {'ok': True, 'revision': 2, 'badges': changed}
            self.assertEqual(self.post({'revision': 1, 'badges': changed}).json['badges'], changed)
        self.assertTrue(all(call.args[0] == 'update_model_badges' for call in self.gateway.rpc.call_args_list))
        old = {model: changed[model] for model in badges.MEDIA_MODEL_IDS}
        self.gateway.rpc.side_effect = [{'revision': 2, 'badges': changed}, {'ok': True, 'revision': 3, 'badges': changed}]
        self.assertEqual(self.post({'revision': 2, 'badges': old}).json['badges'], changed)
        self.assertEqual(self.gateway.rpc.call_args.args[1]['p_badges'], changed)
        self.assertEqual(self.post({'revision': 3, 'badges': {**changed, 'suno': 'paused'}}).status_code, 400)

    def test_pre_midjourney_tts_admin_preserves_explicit_choices(self):
        current = {**badges.DEFAULTS, 'midjourney-v8.2': '', 'midjourney-niji-8': 'hot', 'doubao-seed-tts-3.0': ''}
        previous = {key: value for key, value in current.items() if key not in (*badges.MIDJOURNEY_IDS, badges.SEED_TTS_MODEL)}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': current}]
        self.assertEqual(self.post({'revision': 8, 'badges': previous}).status_code, 200)
        self.assertEqual(self.gateway.rpc.call_args.args[1]['p_badges'], current)

    def test_foreign_origin_never_writes(self):
        response = self.post({'revision': 1, 'badges': badges.DEFAULTS}, headers={'Origin': 'https://untrusted.invalid'})
        self.assertEqual(response.status_code, 403)
        self.gateway.rpc.assert_not_called()

    def test_revision_conflict_does_not_report_success(self):
        self.gateway.rpc.return_value = {'ok': False, 'code': 'MODEL_BADGES_CONFLICT'}
        response = self.post({'revision': 1, 'badges': badges.DEFAULTS})
        self.assertEqual(response.status_code, 409)
        self.assertFalse(response.json['success'])

    def test_admin_can_save_complete_map_with_revision(self):
        modified = {**badges.DEFAULTS, 'seedream-5-0-pro': '', 'gemini-nano-banana-2.1': 'hot', 'suno':'hot', 'flowmusic':'new', 'seedance-2.5':'hot', 'MiniMax-H3-Max':'new'}
        self.gateway.rpc.return_value = {'ok': True, 'revision': 2, 'badges': modified}
        response = self.post({'revision': 1, 'badges': modified})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['badges'], modified)
        self.gateway.rpc.assert_called_once_with('update_model_badges', {'p_admin': self.user.id, 'p_revision': 1, 'p_badges': modified})

    def test_old_image_only_admin_save_cannot_erase_music_or_video_tags(self):
        current={**badges.DEFAULTS,'suno':'new','MiniMax-H3-Max':'hot'}
        image_edit={key:current[key] for key in badges.IMAGE_MODEL_IDS};image_edit['seedream-5-0-pro']=''
        expected={**current,**image_edit}
        self.gateway.rpc.side_effect=[{'revision':8,'badges':current},{'ok':True,'revision':9,'badges':expected}]
        response=self.post({'revision':8,'badges':image_edit})
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json['badges'],expected)
        self.assertEqual(self.gateway.rpc.call_args.args,('update_model_badges',{'p_admin':self.user.id,'p_revision':8,'p_badges':expected}))

    def test_old_image_only_admin_save_still_requires_current_revision(self):
        image_edit={key:badges.DEFAULTS[key] for key in badges.IMAGE_MODEL_IDS}
        self.gateway.rpc.return_value={'revision':9,'badges':{**badges.DEFAULTS,'suno':'hot'}}
        response=self.post({'revision':8,'badges':image_edit})
        self.assertEqual(response.status_code,409)
        self.gateway.rpc.assert_called_once_with('get_model_badges',{})

    def test_pre_flash_admin_save_preserves_current_flash_badge(self):
        current = {**badges.DEFAULTS, badges.SEEDANCE25_FLASH_MODEL: 'new'}
        edits = {model: tag for model, tag in current.items() if model not in (*badges.TEXT_MODELS, badges.MUSE_VIDEO, badges.KLING45, *badges.AUDIO_MODEL_IDS, *badges.HAPPYWAN_MODELS, badges.SEEDANCE25_FLASH_MODEL, badges.NANO_BANANA_3)}
        edits['seedance-2.5'] = 'hot'
        expected = {**current, **edits}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': expected}]
        response = self.post({'revision': 8, 'badges': edits})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['badges'], expected)
        self.assertEqual(self.gateway.rpc.call_args.args[1]['p_badges'], expected)

    def test_pre_happywan_admin_save_preserves_manually_changed_video_badges(self):
        current = {**badges.DEFAULTS, 'happywan-prime': '', 'happywan': 'hot'}
        edits = {model: tag for model, tag in current.items() if model not in (*badges.TEXT_MODELS, badges.MUSE_VIDEO, badges.KLING45, *badges.AUDIO_MODEL_IDS, *badges.HAPPYWAN_MODELS, badges.NANO_BANANA_3)}
        edits['suno'] = 'new'
        expected = {**current, **edits}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': expected}]
        self.assertEqual(self.post({'revision': 8, 'badges': edits}).json['badges'], expected)

    def test_pre_nano3_admin_save_preserves_its_current_badge(self):
        current = {**badges.DEFAULTS, badges.NANO_BANANA_3: ''}
        edits = {model: tag for model, tag in current.items() if model not in (*badges.TEXT_MODELS, badges.MUSE_VIDEO, badges.KLING45, *badges.AUDIO_MODEL_IDS, badges.NANO_BANANA_3)}
        edits['gemini-nano-banana-2.1'] = 'hot'
        expected = {**current, **edits}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': expected}]
        self.assertEqual(self.post({'revision': 8, 'badges': edits}).json['badges'], expected)

    def test_seedance26_upgrades_old_video_order_but_respects_manual_edits(self):
        model, flash = 'seedance-2-6', 'seedance-2-6-flash'
        legacy = list(reversed(badges.VIDEO_MODEL_IDS[2:]))
        self.assertEqual(badges.model_order({'video': legacy}), {'video': [model, flash, *legacy]})
        self.assertEqual(badges.model_order({'video': [legacy[0], model, *legacy[1:]]}),
                         {'video': [legacy[0], model, flash, *legacy[1:]]})
        moved = {'video': [flash, *legacy, model]}
        self.assertEqual(badges.model_order(moved, strict=True), moved)
        self.assertEqual(badges.model_order(moved), moved)
        with self.assertRaises(ValueError):
            badges.model_order({'video': legacy}, strict=True)
        current = {**badges.DEFAULTS, model: '', flash: ''}
        for missing in ((model, flash), (flash,)):
            self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                            {'ok': True, 'revision': 9, 'badges': current}]
            old = {key: value for key, value in current.items() if key not in missing}
            self.assertEqual(self.post({'revision': 8, 'badges': old}).json['badges'], current)
            self.assertEqual(self.gateway.rpc.call_args.args[1]['p_badges'], current)

    def test_pre_muse_admin_saves_preserve_explicit_blank_muse_badge(self):
        current = {**badges.DEFAULTS, badges.MUSE_VIDEO: ''}
        for keys in (badges.MODEL_IDS, badges.MEDIA_MODEL_IDS):
            edits = {key: current[key] for key in keys if key != badges.MUSE_VIDEO}
            edits[badges.KLING45] = 'hot'
            expected = {**current, **edits}
            self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                            {'ok': True, 'revision': 9, 'badges': expected}]
            self.assertEqual(self.post({'revision': 8, 'badges': edits}).json['badges'], expected)

    def test_pre_kling_admin_save_preserves_custom_kling_badge(self):
        current = {**badges.DEFAULTS, badges.KLING45: 'hot'}
        edits = {model: tag for model, tag in current.items() if model not in (*badges.TEXT_MODELS, badges.MUSE_VIDEO, badges.KLING45)}
        edits['suno'] = 'new'
        expected = {**current, **edits}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': expected}]
        self.assertEqual(self.post({'revision': 8, 'badges': edits}).json['badges'], expected)

    def test_pre_audio_admin_save_preserves_current_audio_badge(self):
        current = {**badges.DEFAULTS, 'seed-audio-1.5': 'hot'}
        edits = {model: tag for model, tag in current.items() if model not in (*badges.TEXT_MODELS, badges.MUSE_VIDEO, badges.KLING45, *badges.AUDIO_MODEL_IDS)}
        edits['suno'] = 'new'
        expected = {**current, **edits}
        self.gateway.rpc.side_effect = [{'revision': 8, 'badges': current},
                                        {'ok': True, 'revision': 9, 'badges': expected}]
        self.assertEqual(self.post({'revision': 8, 'badges': edits}).json['badges'], expected)

    def test_partial_multimedia_map_and_bad_music_value_are_rejected_before_rpc(self):
        for mapping in [{**{key:badges.DEFAULTS[key] for key in badges.IMAGE_MODEL_IDS},'suno':'hot'},{**badges.DEFAULTS,'suno':'<script>'},{key:value for key,value in badges.DEFAULTS.items() if key!='wan3.0-video'}]:
            with self.subTest(mapping=mapping):self.assertEqual(self.post({'revision':1,'badges':mapping}).status_code,400)
        self.gateway.rpc.assert_not_called()

    def test_read_failure_is_generic_and_not_cached(self):
        self.gateway.rpc.side_effect = RuntimeError('sensitive upstream details')
        with patch.object(badges, 'is_supabase_configured', return_value=True), patch.object(badges, 'SupabaseGateway', return_value=self.gateway):
            response = self.client.get('/api/model-badges')
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('sensitive', response.get_data(as_text=True))
        self.assertEqual(response.headers['Cache-Control'], 'private, no-store')
