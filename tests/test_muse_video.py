"""Muse Video: local fixtures only, including both transport paths."""
import io
import json
import unittest
import uuid
from decimal import Decimal
from unittest.mock import Mock, patch

from PIL import Image

from backend import muse_video as muse, video_provider as provider, video_routes
from backend.video_provider import VideoError
from tests.test_video_references import response


def parameters(**changes):
    return provider.normalized_video_parameters({'model': muse.MODEL, 'prompt': '  云层缓慢散开  ', **changes})


def image(index, size=1024):
    return {'id': str(index), 'kind': 'image', 'size': size}


class MuseVideoTests(unittest.TestCase):
    def test_wire_body_and_gold_fallback(self):
        body = parameters()
        self.assertEqual(body, {'model': 'muse-video-2-ext', 'prompt': '云层缓慢散开',
                                'resolution': '720p', 'aspect_ratio': 'auto', 'duration': 10})
        self.assertEqual(provider.video_payload(body, [], []), {**body, 'n': 1})
        self.assertEqual(parameters(generation_type='auto'), body)
        self.assertEqual(provider.video_price(body, []), Decimal('4.5'))
        self.assertEqual(muse.estimate(body, [])['estimated'], Decimal('3'))
        for ratio in ['auto', '16:9', '9:16', '1:1', '21:9', '2:3', '3:2', '4:3', '3:4']:
            self.assertEqual(parameters(aspect_ratio=ratio)['aspect_ratio'], ratio)
        for duration in range(4, 31):
            self.assertEqual(parameters(duration=duration)['duration'], duration)
        for change in [{'prompt': '  '}, {'prompt': '云' * 32001}, {'duration': 3}, {'duration': 31},
                       {'duration': 10.1}, {'duration': True}, {'resolution': '1080p'}, {'audio': False},
                       {'aspect_ratio': 'adaptive'}, {'generation_type': 'edit'}, {'n': 2}, {'image_urls': []}]:
            with self.subTest(change=list(change)), self.assertRaises(VideoError):
                parameters(**change)

    def test_automatic_and_reference_modes_preserve_image_order_and_total_size(self):
        refs = [image(i) for i in range(10)]
        refs[0]['size'] = 11_534_336 - 9 * 1024
        urls = [f'https://example.com/{i}.jpg' for i in range(10)]
        for mode, count in [('auto', 10), ('frame', 1), ('reference', 10)]:
            body = parameters(generation_type=mode, aspect_ratio='2:3')
            result = provider.video_payload(body, refs[:count], urls[:count])
            self.assertEqual(result, {**body, 'n': 1, 'image_urls': urls[:count]})
            self.assertEqual(provider.video_price(body, refs[:count]), Decimal('4.5'))
        for mode, invalid in [('reference', []), ('frame', []), ('frame', refs[:2]), ('auto', refs + [image(11)]),
                              ('auto', [image(1), image(1)]), ('reference', [{**image(1), 'kind': 'audio'}]),
                              ('auto', [image(1, 0)]), ('auto', [image(1, True)]), ('auto', [{'kind': 'image', 'id': '1'}]),
                              ('auto', [{**image(1), 'role': 'first_frame'}]),
                              ('auto', [{**image(1), 'asset_url': 'asset://fake'}])]:
            with self.subTest(mode=mode, invalid=invalid), self.assertRaises(VideoError):
                provider.validate_video_references(invalid, parameters(generation_type=mode))
        with self.assertRaises(VideoError):
            provider.video_payload(parameters(), [image(1)], [])
        with self.assertRaises(VideoError):
            provider.video_payload(parameters(), [image(1)], ['asset://unsigned'])
        refs[0]['size'] += 1
        with self.assertRaisesRegex(VideoError, '11 MiB'):
            provider.video_price(parameters(), refs)

    def test_upload_and_import_enforce_kind_and_verify_original_bytes(self):
        from tests.test_video_references import VideoReferenceTests
        fixture = VideoReferenceTests()
        fixture.setUp()
        refs, owner = fixture.refs, fixture.owner
        storage = fixture.server._supabase_storage_request
        for filename, size in [('a.mov', 200), ('a.mp3', 100), ('a.bmp', 50), ('a.jpg', 11_534_337)]:
            with self.assertRaises(VideoError):
                refs.issue(owner, filename, size, model=muse.MODEL)
        url = 'https://example.com/a.png'
        with patch('backend.video_references.pinned_custom_response') as fetch:
            with self.assertRaises(VideoError):
                refs.import_url(owner, url, 'a.mp4', muse.MODEL)
            fetch.assert_not_called()
        storage.assert_not_called()
        buf = io.BytesIO()
        Image.new('RGB', (220, 120)).save(buf, 'PNG')
        data = buf.getvalue()
        storage.return_value = response({'url': '/object/upload/sign/private-bucket/a.png?token=fixture'})
        ticket = refs.issue(owner, 'a.png', len(data), 'image/png', muse.MODEL)['upload_ticket']
        storage.return_value = response(data=data)
        value = refs.verify(refs.complete(owner, ticket)['receipt'], owner)
        self.assertEqual((value['model'], value['kind'], value['size']), (muse.MODEL, 'image', len(data)))
        with patch('backend.video_references.pinned_custom_response', return_value=response(data=data)):
            imported = refs.import_url(owner, url, 'a.png', muse.MODEL)
            self.assertEqual(refs.verify(imported['receipt'], owner)['size'], len(data))

    def test_history_and_community_keep_mode_without_source_urls(self):
        from backend.community_routes import publication
        from backend.community_sources import source_data
        from backend.prompt_history import video_history_parameters
        body = parameters(generation_type='reference', aspect_ratio='3:2', duration=30)
        self.assertEqual(video_history_parameters(body), body)
        row = {'request_id': str(uuid.uuid4()), 'model': muse.MODEL, 'created_at': '2026-12-18T02:00:00Z',
               'history_parameters': {**body, 'image_urls': ['https://example.com/original.jpg']},
               'history_prompt': body['prompt']}
        params = source_data(row, 'video')['parameters']
        self.assertNotIn('image_urls', params)
        self.assertEqual(params['generation_type'], 'reference')
        item = publication({'kind': 'prompt', 'title': '云', 'model': muse.MODEL,
                            'request_id': row['request_id'], 'content': body['prompt'], 'parameters': params})
        self.assertEqual(item['parameters'], params)


class MuseVideoRouteTests(unittest.TestCase):
    def setUp(self):
        from tests.test_video_routes import VideoRouteTests, RID, TASK, UID
        harness = VideoRouteTests()
        harness.setUp()
        self.addCleanup(harness.tearDown)
        self.rid, self.task, self.owner = RID, TASK, 'user-' + UID
        self.store, self.refs, self.client = harness.store, harness.refs, harness.client
        self.store.rpc = Mock(wraps=self.store.rpc)
        self.store.apply_muse_video = Mock(wraps=self.store.apply)
        self.input = {**harness.input, 'parameters': parameters()}
        self.ref = {**harness.ref, 'size': 1024, 'model': muse.MODEL}
        self.refs.verify.return_value = self.ref
        self.accepted = response(data=json.dumps({'code': 200, 'data': [{'task_id': TASK}]}).encode())

    def test_config_lists_muse_after_seedance26_and_platform_sends_one_scoped_operation(self):
        self.assertEqual(self.client.get('/api/video/config').json['models'][:3], ['seedance-2-6', 'seedance-2-6-flash', muse.MODEL])
        self.input.update(parameters=parameters(generation_type='frame'), references=[{'receipt': 'sample'}])
        with patch.object(provider.requests, 'request', return_value=self.accepted) as send:
            res = self.client.post('/api/video/generations', json=self.input)
            self.assertEqual(res.status_code, 202, res.json)
            self.assertTrue(self.client.post('/api/video/generations', json=self.input).json['idempotent'])
            send.assert_called_once()
            self.assertEqual(send.call_args.args, ('POST', 'https://api.apimart.ai/v1/videos/generations'))
            headers = send.call_args.kwargs['headers']
            self.assertNotEqual(str(uuid.UUID(headers['Idempotency-Key'])), self.rid)
            self.assertEqual(send.call_args.kwargs['json'], {**self.input['parameters'], 'n': 1,
                                                             'image_urls': self.refs.urls.return_value})
        name, rpc = self.store.rpc.call_args.args
        self.assertEqual(name, 'begin_muse_video_job')
        self.assertEqual(rpc['p_references'][0]['size'], 1024)
        self.assertEqual(rpc['p_parameters'], self.input['parameters'])
        self.assertEqual(self.store.events, ['submitted'])

    def test_shared_uploads_are_revalidated_once_after_the_combined_byte_check(self):
        self.ref.update(model='kling-v4.5-preview', size=6*1024*1024)
        self.refs.verify.side_effect = [self.ref, {**self.ref, 'id': 'other'}]
        with self.assertLogs(level='WARNING'):
            result = self.client.post('/api/video/generations', json={
                **self.input, 'references': [{'receipt': 'one'}, {'receipt': 'two'}]})
        self.assertEqual(result.json['code'], 'VIDEO_REFERENCE_SIZE')
        self.refs.revalidate.assert_not_called()
        self.refs.verify.side_effect = None
        self.refs.revalidate.return_value = self.ref
        self.input.update(references=[{'receipt': 'one'}])
        with patch.object(video_routes, 'submit_video', return_value=self.task) as submit:
            self.assertEqual(self.client.post('/api/video/generations', json=self.input).status_code, 202)
            self.assertTrue(self.client.post('/api/video/generations', json=self.input).json['idempotent'])
            self.refs.revalidate.assert_called_once_with(self.ref, muse.MODEL)
            submit.assert_called_once()

    def test_custom_key_uses_configured_endpoint_and_owner_scope(self):
        headers = {'X-Billing-Mode': 'own_key', 'X-Video-Api-Key': 'offline-user-key',
                   'X-Video-Endpoint': 'https://video.example.invalid/v1/videos/generations',
                   'X-Video-Query-Template': 'https://video.example.invalid/v1/tasks/{task_id}'}
        with patch.object(provider, 'pinned_custom_response', return_value=self.accepted) as send:
            result = self.client.post('/api/video/generations', json=self.input, headers=headers)
            self.assertEqual(result.status_code, 202, result.json)
            self.assertEqual(self.store.rpc.call_args.args[1]['p_mode'], 'own_key')
            self.assertEqual(send.call_args.args[1], headers['X-Video-Endpoint'])
            self.assertEqual(send.call_args.args[2]['Authorization'], 'Bearer offline-user-key')
            self.assertTrue(send.call_args.args[2]['Idempotency-Key'])
            self.assertEqual(self.client.get('/api/video/tasks/' + self.rid).status_code, 404)

    def test_rejected_inputs_do_not_reserve_or_generate(self):
        self.refs.verify.side_effect = [{**self.ref, 'size': 11_534_336}, {**self.ref, 'id': 'two'}]
        with patch.object(video_routes, 'submit_video') as send, self.assertLogs(level='WARNING'):
            for refs in [[{'asset_url': 'asset://abcd'}], [{'receipt': 'a', 'role': 'first_frame'}],
                         [{'receipt': 'a'}, {'receipt': 'b'}]]:
                result = self.client.post('/api/video/generations', json={**self.input, 'references': refs})
                self.assertEqual(result.status_code, 400, result.json)
                self.assertEqual(result.json['submission_phase'], 'validation')
            self.assertEqual(result.json['code'], 'VIDEO_REFERENCE_SIZE')
            result = self.client.post('/api/video/assets/reviews', json={**self.input, 'parameters': {}},
                                      headers={'X-Video-Model': muse.MODEL})
            self.assertEqual(result.json['code'], 'VIDEO_OPERATION_UNSUPPORTED')
            send.assert_not_called()
            self.store.rpc.assert_not_called()

    def test_only_verified_actual_cost_recovers_and_releases_result(self):
        job = {'model': muse.MODEL, 'operation': 'generate', 'provider_task_id': self.task, 'status': 'processing',
               'request_id': self.rid, 'billing_status': 'reserved'}
        self.store.rows[(self.owner, self.rid)] = job
        data = {'id': self.task, 'status': 'completed', 'cost': 0.125, 'credits_cost': 3,
                'result': {'videos': [{'url': ['https://example.com/out.mp4']}]}}
        self.store.apply_muse_video.return_value = {'job': job, 'billing_pending': True}
        with patch.object(video_routes, 'video_request', return_value={'data': data}):
            bad = self.client.get('/api/video/tasks/' + self.rid)
            self.assertEqual(bad.json['videos'], [])
            self.assertIsNone(self.store.apply_muse_video.call_args.kwargs['cost'])
            data['credits_cost'] = 1.25
            self.store.apply_muse_video.return_value = {'job': {**job, 'status': 'completed', 'billing_status': 'settled'}}
            valid = self.client.get('/api/video/tasks/' + self.rid)
            self.assertEqual(valid.json['videos'][0]['url'], 'https://example.com/out.mp4')
            self.assertEqual(self.store.apply_muse_video.call_args.kwargs['cost'], Decimal('0.125'))
