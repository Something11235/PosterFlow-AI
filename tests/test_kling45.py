import unittest
from unittest.mock import patch, Mock
from decimal import Decimal
from backend import kling45, video_routes
from backend.video_provider import normalized_video_parameters, video_price, video_payload, VideoError


class KlingPreviewTests(unittest.TestCase):
    def setUp(self):
        self.params = normalized_video_parameters({'model': kling45.MODEL, 'prompt': '镜头推进'})

    def test_wire_format_and_cost(self):
        self.assertEqual(video_price(self.params, []), Decimal('35.5'))
        self.assertEqual(video_price({**self.params, 'resolution':'480p'}, []), Decimal('9.5'))
        for ratio in ['16:9','21:9','4:3','3:4','9:16','1:1']:
            self.assertEqual(video_payload({**self.params,'aspect_ratio':ratio}, [], [])['aspect_ratio'], ratio)
        first = {'id':'one','kind':'image','role':'first_frame'}
        last = {'id':'two','kind':'image','role':'last_frame'}
        a, b = 'https://example.com/a.png','https://example.com/b.png'
        for refs,urls in [([first],[a]),([last,first],[b,a])]:
            body = video_payload(self.params, refs, urls)
            self.assertEqual(body['image_urls'], [a,b][:len(refs)])
            self.assertEqual(set(body), {'model','duration','resolution','prompt','image_urls','nsfw_check'})
        for refs in [[last],[first,first],[first,last,first],[{**first,'kind':'video'}],[{**first,'role':'reference_image'}]]:
            with self.assertRaises(VideoError):
                video_price(self.params, refs)

    def test_boundaries(self):
        for duration in range(3,46):
            self.assertEqual(normalized_video_parameters({**self.params,'duration':duration})['duration'],duration)
        for change in [{'prompt':'  '},{'duration':2},{'duration':46},{'duration':5.5},{'duration':True},
                       {'resolution':'720p'},{'aspect_ratio':'adaptive'},{'audio':False},{'watermark':True},
                       {'video_urls':[]},{'nsfw_check':'false'},{'seed':123}]:
            with self.assertRaises(VideoError):
                normalized_video_parameters({**self.params,**change})

    def test_submit_query_and_duplicate(self):
        from tests.test_video_routes import VideoRouteTests, TASK, RID, UID
        app = VideoRouteTests()
        app.setUp()
        self.addCleanup(app.tearDown)
        app.store.rpc=Mock(wraps=app.store.rpc)
        app.store.apply_kling45=Mock(wraps=app.store.apply)
        body={**app.input, 'parameters':self.params, 'references':[{'receipt':'sample','role':'first_frame'}]}
        app.refs.verify.return_value={**app.ref,'model':kling45.MODEL,'kind':'image'}
        with patch.object(video_routes,'submit_video',return_value=TASK) as send:
            response=app.client.post('/api/video/generations',json=body)
            self.assertEqual(response.status_code,202,response.json)
            self.assertEqual(app.store.rpc.call_args.args[0],'begin_kling45_job')
            self.assertNotIn('aspect_ratio',send.call_args.args[1])
            self.assertTrue(app.client.post('/api/video/generations',json=body).json['idempotent'])
            send.assert_called_once()
        app.store.rows[('user-'+UID,RID)]['model']=kling45.MODEL
        app.store.apply_kling45=Mock(return_value={'job':{'status':'completed','billing_status':'settled'}})
        data={'id':TASK,'status':'completed','cost':'0.99265','result':{'videos':[{'url':['https://example.com/v.mp4']}]}}
        with patch.object(video_routes,'video_request',return_value={'data':data}):
            result=app.client.get('/api/video/tasks/'+RID)
            self.assertEqual(result.json['videos'][0]['url'],'https://example.com/v.mp4')
            self.assertEqual(app.store.apply_kling45.call_args.kwargs['cost'],Decimal('0.99265'))
