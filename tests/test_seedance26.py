"""Offline contract tests for the Seedance 2.6 video model."""
from decimal import Decimal
import unittest
from unittest.mock import Mock, patch

from backend import seedance25 as seedance, video_provider as video, video_routes as routes
from backend.video_references import image_formats, media_limits
from backend.video_routes import VideoStore
from test_seedance25 import audio, image, video as clip
from test_video_routes import RID, TASK

MODEL = 'seedance-2-6'
FLASH = 'seedance-2-6-flash'


def parameters(**kwargs):
    return video.normalized_video_parameters({'model': MODEL, 'prompt': '雨夜街角', **kwargs})


class Seedance26Tests(unittest.TestCase):
    def test_flash_defaults_and_history_keep_the_actual_model_id(self):
        from backend.prompt_history import video_history_parameters
        default = parameters(model=FLASH)
        self.assertEqual(video.video_payload(default, [], []),
                         {**video.video_payload(parameters(), [], []), 'model': FLASH})
        self.assertEqual(video_history_parameters(default), default)
        self.assertEqual(media_limits(FLASH), media_limits(MODEL))
        self.assertEqual(image_formats(FLASH), image_formats(MODEL))
        self.assertEqual(parameters(model=FLASH, resolution='480P')['resolution'], '480p')
        for invalid in ({'resolution': '4k'}, {'draft': True}, {'draft_request_id': RID},
                        {'duration': 3}, {'duration': 31}, {'duration': 5, 'omni_reference_task_type': 'edit'}):
            with self.subTest(invalid=invalid), self.assertRaises(video.VideoError):
                parameters(model=FLASH, **invalid)

    def test_flash_estimates_use_independent_gold_rates_and_input_seconds(self):
        refs = [clip(duration_ms=5000), audio()]
        for resolution, duration, media, rate, estimated, reserved in [
            ('480p', 5, [], '0.039936', 4.5, 7.5), ('720p', 5, [], '0.081216', 9, 14.5),
            ('1080p', 5, [], '0.163264', 18.5, 29), ('480p', 5, refs, '0.024576', 5.5, 9),
            ('720p', 5, refs, '0.048384', 11, 17.5), ('1080p', 5, refs, '0.097216', 21.5, 34.5),
            ('1080p', -1, refs, '0.097216', 75.5, 120.5),
        ]:
            with self.subTest(resolution=resolution, duration=duration, media=bool(media)):
                params = parameters(model=FLASH, resolution=resolution, duration=duration,
                                    omni_reference_task_type='reference' if media else 'auto')
                quote = seedance.estimate(params, media)
                self.assertEqual(quote['profile']['version'], 'seedance26-flash-gold-half-v1')
                self.assertEqual(quote['rate_usd'], Decimal(rate))
                self.assertEqual((quote['estimated'], quote['reserved']), (estimated, reserved))
                self.assertEqual(video.video_price(params, media), reserved)

    def test_flash_references_and_frames_are_separate_input_modes(self):
        params = parameters(model=FLASH, omni_reference_task_type='reference', duration=30)
        first, last = image('first', role='first_frame'), image('last', role='last_frame')
        frames = video.video_payload(params, [first, last], ['asset://first', 'asset://last'])
        self.assertEqual([f['role'] for f in frames['image_with_roles']], ['first_frame', 'last_frame'])
        self.assertNotIn('image_urls', frames)
        images = [image(f'i{i}') for i in range(10)]
        videos = [clip(f'v{i}', duration_ms=6000) for i in range(5)]
        sounds = [audio(f'a{i}', duration_ms=6000) for i in range(5)]
        self.assertEqual(video.validate_video_references(images + videos + sounds, params), 30000)
        for invalid in ([], images+[image()], videos+[clip()], sounds+[audio()], [last], [first, image()],
                        [first, image(role='reference_image')], [first, last, audio()], [first, clip()]):
            with self.subTest(invalid=invalid), self.assertRaises(video.VideoError):
                video.validate_video_references(invalid, params)
        with self.assertRaises(video.VideoError):
            video.validate_video_references([clip(duration_ms=5000)], parameters(model=FLASH))
        edit = parameters(model=FLASH, omni_reference_task_type='edit')
        self.assertEqual(video.validate_video_references([clip(duration_ms=4000)], edit), 4000)

    def test_default_payload_has_no_draft_or_reference_only_options(self):
        payload = video.video_payload(parameters(), [], [])
        self.assertEqual(payload, {
            'model': MODEL, 'prompt': '雨夜街角', 'size': 'adaptive', 'duration': 5,
            'resolution': '720p', 'generate_audio': True, 'return_last_frame': False,
            'nsfw_check': False, 'output_format': 'mp4', 'watermark': False,
        })
        for invalid in ({'duration': 3}, {'duration': 31}, {'duration': True}, {'resolution': '480p'},
                        {'resolution': '2k'}, {'draft': False}, {'draft_request_id': RID},
                        {'draft_task_id': TASK}, {'prompt': ' '}, {'model': 'seedance-2.6'}):
            with self.subTest(invalid=invalid), self.assertRaises(video.VideoError):
                parameters(**invalid)

    def test_history_keeps_model_and_controls_when_recreating_a_clip(self):
        from backend.prompt_history import video_history_parameters
        params = parameters(resolution='4K', duration=8, return_last_frame=True, generate_audio=False,
                            omni_reference_task_type='reference', tools=[{'type': 'web_search'}])
        self.assertEqual(params['resolution'], '4k')
        self.assertEqual(video_history_parameters(params), params)

    def test_gold_estimates_and_automatic_reservation(self):
        refs = [clip(duration_ms=5000), audio()]
        for resolution, duration, media, rate, estimated, reserved in [
            ('720p', 5, [], '0.25272', 28, 45), ('1080p', 5, [], '0.62208', 69, 110.5),
            ('4k', 5, [], '1.01088', 112, 179), ('720p', 5, refs, '0.1512', 33.5, 53.5),
            ('1080p', 5, refs, '0.37424', 83, 132.5), ('4k', 5, refs, '0.62208', 138, 220.5),
            ('4k', -1, refs, '0.62208', 481.5, 770.5),
        ]:
            with self.subTest(resolution=resolution, duration=duration, media=bool(media)):
                body = parameters(resolution=resolution, duration=duration,
                                  omni_reference_task_type='reference' if media else 'auto')
                quote = seedance.estimate(body, media)
                self.assertEqual(quote['profile']['version'], 'seedance26-gold-half-v1')
                self.assertEqual(quote['rate_usd'], Decimal(rate))
                self.assertEqual((quote['estimated'], quote['reserved']), (estimated, reserved))
                self.assertEqual(video.video_price(body, media), reserved)

    def test_frames_and_multimodal_references(self):
        params = parameters(resolution='4k', return_last_frame=True, duration=4,
                            tools=[{'type': 'web_search'}], output_format='mov', seed=100)
        first, last = image('a', role='first_frame'), image('b', role='last_frame')
        payload = video.video_payload(params, [first, image(), last], ['asset://first', 'asset://middle', 'asset://last'])
        self.assertEqual([x['role'] for x in payload['image_with_roles']],
                         ['first_frame', 'reference_image', 'last_frame'])
        self.assertNotIn('image_urls', payload)
        self.assertEqual(payload['resolution'], '4k')
        for media in ([last], [first, image('other', role='first_frame')], [first, audio()], [first, clip()]):
            with self.subTest(media=media), self.assertRaises(video.VideoError):
                video.validate_video_references(media, params)
        with self.assertRaises(video.VideoError):
            video.validate_video_references([first], parameters(size='16:9'))
        refs = parameters(omni_reference_task_type='reference', duration=30)
        self.assertEqual(video.validate_video_references([audio()], refs), 0)
        images = [image(f'i{i}') for i in range(30)]
        videos = [clip(f'v{i}', width=3840, height=2160) for i in range(10)]
        sounds = [audio(f'a{i}') for i in range(10)]
        self.assertEqual(video.validate_video_references(images + videos + sounds, refs), 30000)
        for media in ([], images+[image()], videos+[clip()], sounds+[audio()], [audio(duration_ms=30001)],
                      [clip(codec='vp09')], [image(size=30*1024**2)], [clip(size=200*1024**2 + 1)]):
            with self.subTest(count=len(media)), self.assertRaises(video.VideoError):
                video.validate_video_references(media, refs)

    def test_edit_extend_and_auto_constraints(self):
        edit = parameters(omni_reference_task_type='edit')
        self.assertEqual(edit['duration'], -1)
        self.assertEqual(video.validate_video_references([clip(duration_ms=4000)], edit), 4000)
        for action in ('edit', 'extend'):
            with self.assertRaises(video.VideoError):
                parameters(omni_reference_task_type=action, size='1:1')
            with self.assertRaises(video.VideoError):
                video.validate_video_references([image()], parameters(omni_reference_task_type=action))
        with self.assertRaises(video.VideoError):
            parameters(omni_reference_task_type='edit', duration=5)
        with self.assertRaises(video.VideoError):
            video.validate_video_references([clip(duration_ms=4000)], parameters())
        with self.assertRaises(video.VideoError):
            video.validate_video_references([clip(duration_ms=3999)], edit)
        self.assertEqual(video.validate_video_references([clip()], parameters(omni_reference_task_type='extend')), 3000)

    def test_media_upload_and_url_import_accept_extended_formats(self):
        from test_video_references import VideoReferenceTests, response, wav
        fx = VideoReferenceTests()
        fx.setUp()
        self.assertEqual(media_limits(MODEL), {'image': 30*1024**2-1, 'video': 200*1024**2, 'audio': 15*1024**2})
        self.assertTrue({'tiff', 'gif', 'bmp', 'heic', 'heif'} <= set(image_formats(MODEL)))
        fx.server._supabase_storage_request.return_value = response({'url': '/object/upload/sign/private-bucket/mov?token=demo'})
        ticket = fx.refs.issue(fx.owner, 'file.mov', 200*1024**2, model=MODEL)
        self.assertEqual(fx.refs.verify(ticket['upload_ticket'], fx.owner, 'upload')['model'], MODEL)
        with patch('backend.video_references.pinned_custom_response', return_value=response(data=wav(30))):
            result = fx.refs.import_url(fx.owner, 'https://example.org/source.wav', 'source.wav', model=MODEL)
        self.assertEqual(result['duration_ms'], 30000)


class Seedance26Routes(unittest.TestCase):
    def setUp(self):
        from test_video_routes import VideoRouteTests
        self.fx = VideoRouteTests()
        self.fx.setUp()
        self.addCleanup(self.fx.tearDown)
        self.client = self.fx.client
        self.fx.input['parameters'] = {'model': MODEL, 'prompt': 'fixture'}
        self.fx.ref.update(model=MODEL, size=1024)
        self.apply = self.fx.store.apply26 = Mock(wraps=self.fx.store.apply)
        self.rpc = self.fx.store.rpc = Mock(wraps=self.fx.store.rpc)

    def test_config_includes_new_model_and_uses_live_supplier_card(self):
        card = {MODEL: {'720P': 0.25}, FLASH: {'720P': 0.08}}
        with patch.object(routes, 'supplier_prices', return_value={'video': card}):
            config = self.client.get('/api/video/config').json
        self.assertEqual(config['model'], MODEL)
        self.assertEqual(config['models'][:2], [MODEL, FLASH])
        self.assertEqual(len(config['models']), len(set(config['models'])))
        self.assertEqual(config['video_rates'], card)
        self.assertEqual(config['seedance26_pricing'], seedance.PROFILE26)
        self.assertEqual(config['seedance26_flash_pricing'], seedance.FLASH_PROFILE26)

    def test_flash_submit_and_poll_use_26_billing_and_isolate_original_model(self):
        self.fx.input['parameters'].update(model=FLASH, resolution='480p')
        self.fx.input['references'] = [{'receipt': 'test'}]
        with patch.object(routes, 'submit_video', return_value=TASK) as post:
            result = self.client.post('/api/video/generations', json=self.fx.input)
            self.assertEqual(result.status_code, 202, result.json)
            self.assertTrue(self.client.post('/api/video/generations', json=self.fx.input).json['idempotent'])
            self.fx.input['parameters'].update(model=MODEL, resolution='720p')
            self.assertEqual(self.client.post('/api/video/generations', json=self.fx.input).status_code, 409)
        self.rpc.assert_called_once()
        self.assertEqual(self.rpc.call_args.args[0], 'begin_seedance26_job')
        self.assertEqual(self.rpc.call_args.args[1]['p_parameters']['model'], FLASH)
        post.assert_called_once()
        self.assertEqual(post.call_args.args[1]['model'], FLASH)
        self.assertEqual(post.call_args.args[1]['image_urls'], self.fx.refs.urls.return_value)
        row = next(iter(self.fx.store.rows.values()))
        row.update(model=FLASH)
        data = {'id': TASK, 'status': 'completed', 'result': {'videos': [{'url': ['https://example.org/out.mp4']}]}}
        self.apply.return_value = {'job': row, 'billing_pending': True}
        with patch.object(routes, 'video_request', return_value={'data': data}):
            self.assertEqual(self.client.get('/api/video/tasks/'+RID).json['videos'], [])
            self.assertIsNone(self.apply.call_args.kwargs['cost'])
            row.update(status='completed', billing_status='settled')
            self.apply.return_value = {'job': row}
            data.update(cost='0.2', credits_cost=2, usage={'completion_tokens': 1000})
            done = self.client.get('/api/video/tasks/'+RID).json
        self.assertEqual(done['job']['model'], FLASH)
        self.assertTrue(done['videos'])
        self.assertEqual((self.apply.call_args.kwargs['cost'], self.apply.call_args.kwargs['tokens']),
                         (Decimal('0.2'), 1000))

    def test_flash_byok_rejects_4k_before_reservation_and_sends_flash_for_1080p(self):
        headers = {'X-Billing-Mode': 'own_key', 'X-Video-Api-Key': 'own-fixture'}
        self.fx.input['parameters'].update(model=FLASH, resolution='4k')
        with patch.object(routes, 'submit_video', return_value=TASK) as post:
            response = self.client.post('/api/video/generations', json=self.fx.input, headers=headers)
            self.assertEqual(response.status_code, 400)
            self.rpc.assert_not_called()
            post.assert_not_called()
            self.fx.input['parameters']['resolution'] = '1080p'
            response = self.client.post('/api/video/generations', json=self.fx.input, headers=headers)
        self.assertEqual(response.status_code, 202, response.json)
        self.assertEqual(post.call_args.args[0], 'own-fixture')
        self.assertEqual(post.call_args.args[1]['model'], FLASH)
        self.assertEqual(self.rpc.call_args.args[1]['p_mode'], 'own_key')

    def test_flash_asset_review_uses_26_endpoint_and_flash_id(self):
        self.fx.input.update(parameters={}, references=[{'receipt': 'synthetic'}])
        with patch.object(routes, 'video_request', return_value={'data': [{'task_id': TASK}]}) as upload:
            result = self.client.post('/api/video/assets/reviews', json=self.fx.input, headers={'X-Video-Model': FLASH})
        self.assertEqual(result.status_code, 202, result.json)
        self.assertEqual(upload.call_args.args[1], '/seedance2/private-avatar')
        self.assertEqual(upload.call_args.args[3]['model'], FLASH)
        self.assertEqual(self.rpc.call_args.args[1]['p_parameters'], {'model': FLASH})

    def test_platform_submit_replay_and_query_only_release_settled_results(self):
        self.fx.input['parameters']['resolution'] = '4k'
        self.fx.input['references'] = [{'receipt': 'test'}]
        with patch.object(routes, 'submit_video', return_value=TASK) as post:
            result = self.client.post('/api/video/generations', json=self.fx.input)
            self.assertEqual(result.status_code, 202, result.json)
            self.assertTrue(self.client.post('/api/video/generations', json=self.fx.input).json['idempotent'])
        self.rpc.assert_called_once()
        self.assertEqual(self.rpc.call_args.args[0], 'begin_seedance26_job')
        self.assertEqual(self.rpc.call_args.args[1]['p_parameters']['resolution'], '4k')
        self.apply.assert_called_once()
        post.assert_called_once()
        self.assertEqual(post.call_args.args[1]['model'], MODEL)
        row = next(iter(self.fx.store.rows.values()))
        row.update(model=MODEL)
        data = {'id': TASK, 'status': 'completed', 'progress': 100, 'result': {
            'videos': [{'url': ['https://example.org/video.mp4']}], 'last_frame_url': 'https://example.org/frame.png'}}
        self.apply.return_value = {'job': row, 'billing_pending': True}
        with patch.object(routes, 'video_request', return_value={'data': data}):
            self.assertEqual(self.client.get('/api/video/tasks/'+RID).json['videos'], [])
            self.assertIsNone(self.apply.call_args.kwargs['cost'])
            row.update(status='completed', billing_status='settled')
            self.apply.return_value = {'job': row}
            data.update(cost='2.5', credits_cost=25, usage={'completion_tokens': 12345})
            done = self.client.get('/api/video/tasks/'+RID).json
            self.assertEqual(done['videos'][0]['last_frame_url'], data['result']['last_frame_url'])
        store = VideoStore()
        store.rpc = Mock()
        store.apply26(*self.apply.call_args.args, **self.apply.call_args.kwargs)
        rpc, body = store.rpc.call_args.args
        self.assertEqual((rpc, body['p_event'], body['p_cost_usd'], body['p_tokens']),
                         ('apply_seedance26_job', 'completed', '2.5', 12345))

    def test_private_asset_review_sends_model(self):
        self.fx.input.update(parameters={}, references=[{'receipt': 'synthetic'}])
        with patch.object(routes, 'video_request', return_value={'data': {'id': TASK}}) as upload:
            result = self.client.post('/api/video/assets/reviews', json=self.fx.input, headers={'X-Video-Model': MODEL})
        self.assertEqual(result.status_code, 202, result.json)
        self.assertEqual(upload.call_args.args[1], '/seedance2/private-avatar')
        self.assertEqual(upload.call_args.args[3]['model'], MODEL)
        self.assertEqual(self.rpc.call_args.args[1]['p_parameters'], {'model': MODEL})
        self.assertEqual(self.rpc.call_args.args[1]['p_references'][0]['size'], 1024)

    def test_cross_model_upload_rechecks_legacy_limits_before_billing(self):
        self.fx.input.update(parameters={'model': seedance.MODEL, 'prompt': 'fixture'},
                             references=[{'receipt': 'synthetic'}])
        self.fx.refs.revalidate.side_effect = video.VideoError('VIDEO_REFERENCE_TYPE', 'fixture')
        with patch.object(routes, 'submit_video') as post:
            result = self.client.post('/api/video/generations', json=self.fx.input)
        self.assertEqual(result.json['code'], 'VIDEO_REFERENCE_TYPE')
        self.fx.refs.revalidate.assert_called_once_with(self.fx.ref, seedance.MODEL)
        self.rpc.assert_not_called()
        post.assert_not_called()

    def test_own_key_rejects_bad_parameters_before_submission(self):
        headers = {'X-Billing-Mode': 'own_key', 'X-Video-Api-Key': 'own-fixture'}
        with patch.object(routes, 'submit_video', return_value=TASK) as post:
            self.fx.input['parameters']['draft'] = True
            self.assertEqual(self.client.post('/api/video/generations', json=self.fx.input, headers=headers).status_code, 400)
            self.rpc.assert_not_called()
            post.assert_not_called()
            del self.fx.input['parameters']['draft']
            result = self.client.post('/api/video/generations', json=self.fx.input, headers=headers)
        self.assertEqual(result.status_code, 202, result.json)
        self.assertEqual(post.call_args.args[0], 'own-fixture')
        self.assertEqual(self.rpc.call_args.args[1]['p_mode'], 'own_key')
