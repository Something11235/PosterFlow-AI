import base64
from contextlib import ExitStack
from decimal import Decimal
import unittest
from unittest.mock import Mock, patch

from backend import apimart_image_provider as provider, apimart_image_routes as routes
from backend import image_tier_pricing as pricing, server
from tests.test_reference_delivery import image, RID, USER

MODEL = 'gemini-nano-banana-3'
HEADERS = {'X-Billing-Mode': 'platform'}
TASK = 'task_example_nanobanana3'


class NanoBanana3Tests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.stack.enter_context(patch.dict('os.environ', {'APIMART_IMAGE_API_KEY': 'offline-key'}))
        self.stack.enter_context(patch.object(server, 'require_authenticated_user', return_value=Mock(id=USER)))
        self.stack.enter_context(patch.object(server, 'enforce_rate_limit'))
        self.stack.enter_context(patch.object(server, 'storage_scope_name', return_value='user-'+USER))
        self.client = server.app.test_client()
        self.job = {'id': RID, 'request_id': RID, 'model': MODEL, 'status': 'submitted', 'requested_count': 1,
                    'provider_task_id': TASK, 'pricing_policy_version': 3, 'created_at': '2026-12-09T01:00:00Z'}
        self.store = self.stack.enter_context(patch.object(routes, 'ImageTierStore')).return_value
        self.store.begin.return_value = self.store.apply.return_value = {'job':self.job}
        self.legacy = self.stack.enter_context(patch.object(routes, 'ImageStore')).return_value
        self.upload = self.stack.enter_context(patch.object(provider, 'upload_reference'))
        self.submit = self.stack.enter_context(patch.object(provider, 'submit', return_value=TASK))

    def post(self, **fields):
        data = {'platform_model': MODEL, 'request_id': RID, 'prompt': '调整试片构图', 'pricing_version': 4, **fields}
        return self.client.post('/api/apimart-images/generations', json=data, headers=HEADERS)

    def test_svg_requests_and_unsupported_combinations(self):
        for fields in ({"resolution":"4K"}, {"count":2}, {"prompt":""}):
            self.assertEqual(self.post(output_format="svg", **fields).status_code, 400)
        self.store.begin.assert_not_called()
        self.assertEqual(self.post(output_format="svg", resolution="2K").status_code, 202)
        self.assertEqual(self.submit.call_args.args[1], {
            "model": MODEL, "n": 1, "resolution": "2K", "size":"auto", "task":"svg", "prompt":"调整试片构图"})
        body = provider.build_request(MODEL, {"output_format":"svg"}, ["ref"])
        self.assertNotIn("prompt",body)
        self.assertEqual(body["image_urls"],["ref"])

    def test_svg_private_pair_counts_as_one_image(self):
        job = {**self.job, "is_svg":True}
        self.legacy.jobs.return_value = [job]
        def apply(_owner, _rid, event, **params):
            if event == "claim":
                return {"claimed":True,"job":job}
            self.assertEqual(event, "completed")
            self.assertEqual(len(params["p_images"]), 1)
            return {"job":{**job,"status":"completed","image_keys":params["p_images"]}}
        self.store.apply.side_effect=apply
        with patch.object(provider,"query",return_value={"status":"completed","urls":["source","preview"]}), \
             patch.object(provider,"download_image",side_effect=[b"png",b"<svg/>"]) as download, \
             patch.object(server,"store_generated_image") as save:
            result = self.client.get("/api/apimart-images/tasks/"+RID, headers=HEADERS)
            self.assertEqual(result.status_code,200,result.json)
            name=result.json["images"][0]["filename"]
            self.assertTrue(name.endswith("_svg.png"))
            download.assert_called_with("source",svg=True)
            self.assertEqual(save.call_args_list[0].args,(name[:-4]+".svg",b"<svg/>"))
            self.assertEqual(save.call_args_list[1].args,(name,b"png"))

    def test_validate_svg(self):
        provider.validate_svg(b'<svg xmlns="http://www.w3.org/2000/svg"><g><text>hello</text></g></svg>')
        for data in (b"not xml",b"<html/>",b"<svg onload='x'/>",b"<svg><script/></svg>",b"<!DOCTYPE svg><svg/>"):
            with self.assertRaises(ValueError):
                provider.validate_svg(data)

    def test_plain_generation_all_resolutions_ratios_and_output_counts(self):
        for tier, count in [('1K',1), ('2K',2), ('4K',4)]:
            response = self.post(count=count, resolution=tier.lower())
            self.assertEqual(response.status_code, 202, response.json)
            self.assertEqual(self.submit.call_args.args[1],
                {'model':MODEL,'prompt':'调整试片构图','n':count,'resolution':tier,'size':'auto'})
        for name, ratio in {**provider.RATIOS, **provider.NANO3_RATIOS}.items():
            self.assertEqual(provider.build_request(MODEL, {'prompt':'图','size':name})['size'], ratio)
        for tier, expected in zip(pricing.TIERS[MODEL], ('1','1.5','2.5')):
            for refs in (0,1,14):
                self.assertEqual(pricing.unit_cost(MODEL,tier,refs), Decimal(expected))
                self.assertEqual(pricing.unit_cost(MODEL,tier,refs), pricing.unit_cost('gemini-nano-banana-2.1',tier,refs))
        self.legacy.begin.assert_not_called()
        self.upload.assert_not_called()

    def test_ordered_inline_edit_and_history_settings(self):
        inputs = [image('PNG', (n,0,0)) if n%2 == 0 else image('JPEG', (0,0,n)) for n in range(14)]
        result = self.post(count=4, resolution='4K', size='landscape_8_1', reference_images_b64=inputs)
        self.assertEqual(result.status_code, 202, result.json)
        body = self.submit.call_args.args[1]
        self.assertEqual((body['model'], body['size'], body['n']), (MODEL, '8:1', 4))
        self.assertEqual(body['image_urls'], [server.reference_image_data_url(r) for r in inputs])
        self.assertNotIn('task', body)
        self.upload.assert_not_called()
        rpc = Mock()
        gateway = object.__new__(server.SupabaseGateway)
        gateway._request = rpc
        gateway.record_image_settings(*self.store.gateway.record_image_settings.call_args.args,
                                      **self.store.gateway.record_image_settings.call_args.kwargs)
        self.assertEqual(rpc.call_args.kwargs['body']['p_settings'], {'resolution':'4K','size':'landscape_8_1'})

    def test_size_counts_and_unsupported_tasks_fail_before_reservation(self):
        for fields in ({'resolution':'8K'}, {'resolution':'8k'}, {'resolution':'0.5K'},
                       {'count':0}, {'count':5}, {'task':'upscale'}, {'task':'svg'},
                       {'size':'custom','custom_width':8192,'custom_height':8192},
                       {'mask_b64':image()}, {'reference_images_b64':[image()]*15},
                       {'reference_images_b64':['https://fixture.invalid/ref.png']}):
            with self.subTest(fields=list(fields)):
                result = self.post(**fields)
                self.assertEqual(result.status_code, 400, result.json)
        self.store.begin.assert_not_called()
        self.submit.assert_not_called()
        self.upload.assert_not_called()

    def test_decoded_byte_limits_apply_inclusively_before_submit(self):
        refs = [image()]*3
        length = len(base64.b64decode(refs[0]))
        with patch.object(provider, 'NANO3_REFERENCE_BYTES', length), patch.object(provider, 'NANO3_TOTAL_REFERENCE_BYTES', 3*length):
            self.assertEqual(self.post(reference_images_b64=refs).status_code, 202)
            self.submit.reset_mock()
            self.store.begin.reset_mock()
            self.assertEqual(self.post(reference_images_b64=refs+refs[:1]).status_code, 400)
            larger = base64.b64encode(base64.b64decode(refs[0])+b'a').decode()
            self.assertEqual(self.post(reference_images_b64=[larger]).status_code, 413)
        self.submit.assert_not_called()
        self.store.begin.assert_not_called()

    def test_storage_paths_are_scoped_and_large_file_ticket_uses_model_limit(self):
        prefix = 'posterflow/user-'+USER+'/references/'
        paths = [prefix+format(i, '032x')+'.png' for i in range(14)]
        with patch.object(server, 'stored_reference_to_base64', return_value=image()) as read, patch.object(server,'cleanup_reference_storage_paths'):
            self.assertEqual(self.post(reference_storage_paths=['posterflow/other-owner/references/'+'f'*32+'.png']).status_code, 400)
            read.assert_not_called()
            result=self.post(reference_storage_paths=paths)
            self.assertEqual(result.status_code, 202, result.json)
            self.assertEqual([call.args[0] for call in read.call_args_list], paths)
            self.assertTrue(all(call.kwargs['max_bytes'] == 20*1024*1024 for call in read.call_args_list))
        with patch.object(server,'_storage_backend',return_value='supabase'), patch.object(server,'SUPABASE_STORAGE_SERVICE_KEY','offline'), patch.object(server,'_supabase_create_signed_upload',side_effect=lambda path: {'path':path,'token':'fixture'}):
            def ticket(model, size):
                return self.client.post('/api/reference-upload-url',json={'size':size, 'content_type':'image/png'},headers={**HEADERS,'X-Image-Model':model})
            response = ticket(MODEL,20*1024*1024)
            self.assertEqual(response.status_code,200,response.json)
            data = response.json
            self.assertEqual(server.reference_parts._verified_size(data['path'],data['token'],data['relay_ticket']),20*1024*1024)
            self.assertEqual(ticket(MODEL,20*1024*1024+1).status_code,413)
            self.assertEqual(ticket('gemini-nano-banana-2.1',16*1024*1024+1).status_code,413)

    def test_poll_multiple_urls_and_recover_completed_history_without_regeneration(self):
        job = {**self.job,'requested_count':4,'reference_count':2,'unit_credit_cost':1.5,'pricing_resolution':'2K'}
        self.legacy.jobs.return_value = [job]
        urls = [f'https://fixture.invalid/output-{i}.jpg' for i in range(4)]
        statuses = [{'id':TASK,'status':'processing'}, {'id':TASK,'status':'completed','result':{'images':[{'url':[u]} for u in urls]}}]
        def apply(_owner, _rid, event, **params):
            if event == 'claim':
                return {'claimed':True,'job':job}
            if event == 'completed':
                self.legacy.jobs.return_value = [{**job,'status':'completed','image_keys':params['p_images']}]
            return {'job': self.legacy.jobs.return_value[0], 'balance':94}
        self.store.apply.side_effect = apply
        with patch.object(provider,'api_request',side_effect=[{'code':200,'data':s} for s in statuses]) as api, patch.object(provider,'download_image',return_value=b'fixture') as download, patch.object(server,'store_generated_image') as save:
            endpoint='/api/apimart-images/tasks/'+RID
            self.assertEqual(self.client.get(endpoint,headers=HEADERS).status_code,200)
            completed=self.client.get(endpoint,headers=HEADERS)
            self.assertEqual(completed.status_code,200,completed.json)
            self.assertEqual([c.args[0] for c in download.call_args_list],urls)
            self.assertEqual(save.call_count,4)
            self.assertEqual(len(completed.json['images']),4)
            self.assertEqual(completed.json['job']['pricing_resolution'],'2K')
            replay=self.client.get(endpoint,headers=HEADERS)
            self.assertEqual(replay.json['images'],completed.json['images'])
            self.assertEqual(api.call_count,2)
            self.assertEqual(api.call_args.args[:2],('GET','/tasks/'+TASK+'?language=zh'))
        self.submit.assert_not_called()
