import io
from decimal import Decimal
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
import wave

from PIL import Image

from backend import happywan, video_routes
from backend.prompt_history import creation_result_metadata, video_history_parameters
from backend.video_provider import VideoError, normalized_video_parameters, video_payload, video_price
from backend.video_references import reference_metadata


FIXTURES = Path(__file__).parent / 'fixtures'


def parameters(model='happywan', **changes):
    return normalized_video_parameters({'model': model, 'prompt': '测试', **changes})


def reference(kind='image', identifier='sample', **changes):
    fields = {'id': identifier, 'kind': kind, 'size': 500}
    if kind in ('image', 'video'):
        fields.update(width=640, height=480)
    if kind in ('audio', 'video'):
        fields['duration_ms'] = 2500
    if kind == 'video':
        fields.update(fps=24, codec='avc1', audio_codecs=['mp4a'], container='mp4')
    return {**fields, **changes}


class HappyWanContractTests(unittest.TestCase):
    def test_defaults_aliases_and_history(self):
        for model in happywan.MODELS:
            expected = {'model': model, 'prompt': '测试', 'resolution': '1080p', 'duration': 5,
                        'aspect_ratio': 'adaptive', 'omni_reference_task_type': 'auto',
                        'audio': True, 'watermark': False, 'nsfw_check': False, 'return_last_frame': False}
            self.assertEqual(parameters(model), expected)
            self.assertEqual(video_payload(expected, [], []), {**expected, 'resolution': '1080P'})
            selected = parameters(model, size='21:9', resolution='720P', generation_type='frame', audio=False)
            self.assertEqual(selected['aspect_ratio'], '21:9')
            self.assertEqual(video_history_parameters(selected), selected)
            self.assertEqual(creation_result_metadata({'history_parameters': selected})['parameters']['generation_type'], 'frame')
            self.assertEqual(parameters(model, omni_reference_task_type='edit')['duration'], -1)
            self.assertEqual(parameters(model, prompt='景' * 20000)['prompt'], '景' * 20000)

    def test_incompatible_parameters(self):
        for changes in ({'duration': 1}, {'duration': 46}, {'duration': True}, {'duration': 2.1}, {'size': '5:4'},
                        {'prompt': '景' * 20001}, {'aspect_ratio': '16:9', 'size': '9:16'}, {'resolution': '4k'},
                        {'seed': 123}, {'output_format': 'mov'}, {'prompt_extend': False}, {'audio': 1},
                        {'omni_reference_task_type': 'edit', 'duration': 10},
                        {'omni_reference_task_type': 'extend', 'aspect_ratio': '16:9'}):
            with self.subTest(changes=list(changes)), self.assertRaises(VideoError):
                parameters(**changes)

    def test_ordered_roles_and_mentions(self):
        refs = [reference(role='reference_image'), reference('video', 'pan'), reference('image', 'portrait'), reference('audio', 'music')]
        urls = ['https://fixture.invalid/' + ref['id'] for ref in refs]
        body = parameters('happywan-prime', prompt='将@图片2置入@视频1，配@音频1', omni_reference_task_type='reference')
        payload = video_payload(body, refs, urls)
        self.assertEqual(payload['image_with_roles'], [{'url': urls[i], 'role': 'reference_image'} for i in (0, 2)])
        self.assertEqual(payload['generation_type'], 'reference')
        self.assertEqual(payload['video_urls'], [urls[1]])
        self.assertEqual(payload['audio_urls'], [urls[3]])
        self.assertEqual(payload['prompt'], '将图2置入视频1，配音频1')
        self.assertNotIn('image_urls', payload)
        for refs, expected in [([reference(role='last_frame')], ['last_frame']),
                               ([reference(), reference(identifier='end')], ['first_frame', 'last_frame'])]:
            payload = video_payload(parameters(generation_type='frame'), refs, urls[:len(refs)])
            self.assertEqual([ref['role'] for ref in payload['image_with_roles']], expected)
        self.assertEqual(video_payload(parameters(prompt=''), [reference('audio')], urls[:1])['audio_urls'], urls[:1])

    def test_material_and_task_constraints(self):
        video = reference('video', 'source')
        audio = reference('audio', 'voice')
        frame = reference(role='first_frame')
        invalid = [({}, [frame, audio]), ({}, [frame, video]), ({}, [frame, reference(identifier='ref')]),
                   ({}, [frame, {**frame, 'id': 'duplicate-role'}]), ({}, [video, video]),
                   ({'generation_type': 'reference'}, [frame]), ({'omni_reference_task_type': 'reference'}, [frame]),
                   ({'omni_reference_task_type': 'reference'}, []), ({'prompt': ''}, []),
                   ({'omni_reference_task_type': 'edit'}, [audio]), ({'omni_reference_task_type': 'extend'}, [video, audio]),
                   ({'prompt': '@图片2'}, [reference()]), ({}, [reference('audio', role='last_frame')]),
                   ({}, [reference('image', asset_url='asset://sample')])]
        for changes, refs in invalid:
            with self.subTest(changes=changes, materials=[v['kind'] for v in refs]), self.assertRaises(VideoError):
                happywan.validate_references(refs, parameters(**changes))
        for mode in ('auto', 'reference', 'edit', 'extend'):
            happywan.validate_references([reference(), video], parameters(omni_reference_task_type=mode))

    def test_input_limits_and_containers(self):
        refs = [reference(kind, f'{kind}{i}', **({'duration_ms': 4500} if kind != 'image' else {}))
                for kind, maximum in happywan.COUNTS.items() for i in range(maximum)]
        self.assertEqual(happywan.validate_references(refs, parameters()), 45000)
        for kind, maximum in happywan.COUNTS.items():
            items = [reference(kind, str(i)) for i in range(maximum+1)]
            with self.subTest(kind=kind), self.assertRaisesRegex(VideoError, '最多'):
                happywan.validate_references(items, parameters())
        for kind in ('video', 'audio'):
            with self.subTest(kind=kind), self.assertRaisesRegex(VideoError, '总时长'):
                happywan.validate_references([reference(kind, 'a', duration_ms=22501), reference(kind, 'b', duration_ms=22500)], parameters())
        for entry in [reference(width=8000, height=1000, size=30 << 20),
                      reference('video', width=4096, height=512, size=200 << 20, codec='hvc1', fps=60),
                      reference('video', container='mov', audio_codecs=['sowt']),
                      reference('audio', duration_ms=45000, size=15 << 20)]:
            happywan.check_media(entry)
        for entry in [reference(width=239), reference(width=8001), reference(width=7999, height=999),
                      reference('video', audio_codecs=['sowt']), reference('video', codec='av01'),
                      reference('video', audio_codecs=['opus']), reference('video', fps=23.976),
                      reference('video', width=4097), reference('video', size=(200 << 20) + 1),
                      reference('audio', duration_ms=1999), reference('audio', duration_ms=45001)]:
            with self.subTest(entry=entry), self.assertRaises(VideoError):
                happywan.check_media(entry)

    def test_real_media_metadata_is_verified_for_both_models(self):
        video = (FIXTURES / 'minimax-h3-reference.mp4').read_bytes()
        wav = io.BytesIO()
        with wave.open(wav, 'wb') as writer:
            writer.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
            writer.writeframes(bytes(32000))
        for model in happywan.MODELS:
            info = reference_metadata(video, 'mp4', model)
            self.assertEqual((info['container'], info['codec'], info['audio_codecs'], info['fps']), ('mp4', 'avc1', ['mp4a'], 24))
            with self.assertRaises(VideoError):
                reference_metadata(video, 'mov', model)
            with self.assertRaisesRegex(VideoError, 'FPS'):
                reference_metadata((FIXTURES / 'seedance-reference.mp4').read_bytes(), 'mp4', model)
            self.assertEqual(reference_metadata(wav.getvalue(), 'wav', model)['duration_ms'], 2000)
            with self.assertRaises(VideoError):
                reference_metadata(wav.getvalue()[:-3], 'wav', model)
            for ext, fmt in [('gif', 'GIF'), ('tif', 'TIFF'), ('png', 'PNG'), ('bmp', 'BMP')]:
                image = io.BytesIO()
                Image.new('RGBA', (240, 240)).save(image, fmt)
                with self.subTest(ext=ext):
                    self.assertEqual(reference_metadata(image.getvalue(), ext, model)['width'], 240)

    def test_gold_estimates_and_reservation_use_only_video_input(self):
        refs = [reference('video'), reference('audio', 'voice'), reference('image', 'portrait')]
        prime = parameters('happywan-prime', resolution='720P')
        quote = happywan.estimate(prime, refs)
        self.assertEqual((quote['estimated_usd'], quote['estimated'], quote['reserved']), (Decimal('.83570'), Decimal('18.5'), Decimal('22.5')))
        self.assertEqual(video_price(prime, refs), quote['reserved'])
        self.assertEqual(quote['profile']['version'], 'happywan-gold-usd-half-v1')
        self.assertEqual(happywan.estimate(prime, refs[:1]), quote)
        self.assertEqual(happywan.estimate({**prime, 'audio': False}, refs), quote)
        regular = happywan.estimate(parameters(resolution='720P'), refs)
        self.assertEqual(regular['estimated_usd'], Decimal('.642825'))
        self.assertEqual(happywan.estimate(parameters(duration=-1), [])['estimated_usd'], Decimal('.17143')*45)


class HappyWanRouteTests(unittest.TestCase):
    def setUp(self):
        from tests.test_video_routes import VideoRouteTests, RID, TASK, UID
        harness = VideoRouteTests()
        harness.setUp()
        self.addCleanup(harness.tearDown)
        self.rid, self.task, self.owner = RID, TASK, 'user-'+UID
        self.store, self.refs, self.client = harness.store, harness.refs, harness.client
        self.input = {**harness.input, 'parameters': parameters('happywan-prime', return_last_frame=True)}
        self.ref = {**harness.ref, **reference('video'), 'model': 'happywan'}
        self.refs.verify.return_value = self.ref
        self.store.rpc = Mock(wraps=self.store.rpc)
        self.store.apply_happywan = Mock(wraps=self.store.apply)

    def test_reservation_uses_verified_metadata_and_same_id_never_reposts(self):
        self.input['references'] = [{'receipt': 'fixture'}]
        with patch.object(video_routes, 'submit_video', return_value=self.task) as submit:
            response = self.client.post('/api/video/generations', json=self.input)
            self.assertEqual(response.status_code, 202, response.json)
            name, rpc = self.store.rpc.call_args.args
            self.assertEqual(name, 'begin_happywan_job')
            self.assertEqual(rpc['p_parameters'], self.input['parameters'])
            self.assertEqual(rpc['p_references'], [{k:v for k,v in self.ref.items() if k in
                ('id', 'kind', 'size', 'sha256', 'duration_ms', 'width', 'height', 'fps', 'codec', 'audio_codecs', 'container')}])
            self.refs.revalidate.assert_not_called()
            self.refs.verify.assert_called_with('fixture', self.owner, allow_expired=True)
            self.assertEqual(submit.call_args.args[1]['model'], 'happywan-prime')
            self.assertEqual(submit.call_args.args[1]['video_urls'], self.refs.urls.return_value)
            self.ref.update(model='seedance-2.0-mini', expires=1)
            result = self.client.post('/api/video/generations', json=self.input)
            self.assertTrue(result.json['idempotent'], result.json)
            self.refs.revalidate.assert_not_called()
            self.refs.urls.assert_called_once()
            submit.assert_called_once()

    def test_malformed_or_incompatible_sources_cannot_create_job(self):
        self.ref['model'] = 'seedance-2.0-mini'
        self.refs.revalidate.side_effect = VideoError('VIDEO_REFERENCE_FORMAT', '素材不兼容')
        with patch.object(video_routes, 'submit_video') as submit:
            for item in ({'receipt': 'fixture'}, {'asset_url': 'asset://fixture'}, {'url': 'https://fixture.invalid/untrusted.mp4'}):
                self.input['references'] = [item]
                with self.assertLogs(level='WARNING'):
                    result = self.client.post('/api/video/generations', json=self.input)
                self.assertEqual(result.status_code, 400, result.json)
                self.assertEqual(result.json['submission_phase'], 'validation')
            self.refs.revalidate.assert_called_once()
            self.refs.urls.assert_not_called()
            self.store.rpc.assert_not_called()
            submit.assert_not_called()

    def test_query_returns_settled_video_and_tail_frame_from_shared_result(self):
        self.store.rows[(self.owner,self.rid)] = {'model': 'happywan', 'operation': 'generate', 'provider_task_id': self.task,
            'request_id': self.rid, 'billing_status': 'reserved', 'status': 'submitted', 'history_prompt': '测试'}
        completed = {'id': self.task, 'status': 'completed', 'usage': [], 'result': {
            'videos': [{'url': ['https://fixture.invalid/output.mp4']}], 'last_frame_url': 'https://fixture.invalid/tail.jpg'}}
        settled = {'status': 'completed', 'billing_status': 'settled'}
        self.store.apply_happywan = Mock(side_effect=[{'job': {'status': 'processing'}, 'billing_pending': True}, {'job': settled}])
        with patch.object(video_routes, 'video_request', side_effect=[{'data': completed}, {'data':{**completed, 'cost': '0.83570'}}]) as upstream:
            waiting = self.client.get('/api/video/tasks/'+self.rid)
            self.assertEqual(waiting.status_code, 200, waiting.json)
            self.assertTrue(waiting.json['warning'])
            self.assertEqual(waiting.json['videos'], [])
            ready = self.client.get('/api/video/tasks/'+self.rid)
            self.assertEqual(ready.json['videos'][0]['last_frame_url'], completed['result']['last_frame_url'])
            self.assertEqual(ready.json['creation']['prompt'], '测试')
            self.assertEqual(upstream.call_args.args[:2], ('GET', '/tasks/'+self.task+'?language=zh'))
        self.assertIsNone(self.store.apply_happywan.call_args_list[0].kwargs['cost'])
        self.assertEqual(self.store.apply_happywan.call_args.kwargs['cost'], Decimal('0.83570'))

    def test_async_failure_reports_happywan_limits_and_records_failed_event(self):
        job = {'model':'happywan-prime','status':'processing','billing_status':'reserved','operation':'generate',
               'request_id':self.rid,'provider_task_id':self.task}
        self.store.rows[(self.owner,self.rid)] = job
        self.store.apply_happywan = Mock(return_value={'job':{**job,'status':'failed','billing_status':'refunded',
                                                              'error_code':'VIDEO_REFERENCE_DURATION'}})
        data = {'id':self.task,'status':'failed','error':{'message':'DurationTooShort'}}
        with patch.object(video_routes, 'video_request', return_value={'data':data}):
            response = self.client.get('/api/video/tasks/'+self.rid)
        self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(self.store.apply_happywan.call_args.args, (self.owner,self.rid,'failed'))
        self.assertEqual(response.json['job']['billing_status'], 'refunded')
        self.assertEqual(response.json['job']['failure_reason'], response.json['failure_reason'])
        self.assertIn('2–45', response.json['failure_reason'])
        self.assertEqual(response.json['videos'], [])

    def test_config_lists_prime_and_standard_after_newer_releases(self):
        response = self.client.get('/api/video/config')
        self.assertEqual(response.json['models'][:6], ['seedance-2-6', 'seedance-2-6-flash', 'muse-video-2-ext', 'kling-v4.5-preview', 'happywan-prime', 'happywan'])
