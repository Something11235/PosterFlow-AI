import io
import os
import unittest
from uuid import uuid4
from unittest.mock import patch

from requests import ConnectionError, Response

from backend import community_media as media
from backend.community_store import CommunityError


def reply(status=200, **headers):
    response = Response()
    response.status_code = status
    response.headers.update(headers)
    response._content = b''
    response._content_consumed = True
    return response


class CommunityStorageTests(unittest.TestCase):
    def setUp(self):
        self.project = 'https://preview.supabase.invalid'
        self.bucket = 'posterflow-community-preview'
        self.enterContext(patch.dict(os.environ, {
            **dict.fromkeys(media.SETTINGS, ''), 'COMMUNITY_STORAGE_URL': self.project,
            'COMMUNITY_STORAGE_SECRET_KEY':'sb_secret_example', 'COMMUNITY_STORAGE_BUCKET': self.bucket,
        }))

    def test_withdrawing_builtin_demo_keeps_shared_cover(self):
        post_id = str(uuid4())
        with patch.object(media.requests, 'request') as request:
            media.delete_public_media('/assets/demo-covers/moon-market-preview.webp', post_id=post_id)
            for path in ('/assets/demo-covers/../another.webp', 'https://other.invalid/assets/demo-covers/test.webp'):
                with self.assertRaises(ValueError):
                    media.delete_public_media(path, post_id=post_id)
            request.assert_not_called()

    def test_upload_and_delete_use_public_copy_only(self):
        post_id = str(uuid4())
        with patch.object(media.requests, 'request', return_value=reply()) as request:
            url = media.put_public_json({'name':'海岸'}, post_id=post_id, kind='worldbook')
            method, target = request.call_args.args
            self.assertEqual(method, 'POST')
            self.assertIn('/object/'+self.bucket+'/works/'+post_id+'/asset.', target)
            self.assertFalse(request.call_args.kwargs['allow_redirects'])
            self.assertNotIn('Authorization', request.call_args.kwargs['headers'])
            self.assertEqual(request.call_args.kwargs['headers']['x-upsert'], 'false')
            self.assertEqual(url, target.replace('/object/', '/object/public/'))
            for other in (url.replace(self.bucket,'private'), url.replace('/asset.','/../asset.'),
                          url.replace(self.project,'https://other.invalid'), url+'?signature=x'):
                with self.assertRaises(ValueError):
                    media.delete_public_media(other, post_id=post_id)
            self.assertEqual(request.call_count,1)
            media.delete_public_media(url, post_id=post_id)
            self.assertEqual(request.call_args.args, ('DELETE', self.project+'/storage/v1/object/'+self.bucket))
            self.assertEqual(request.call_args.kwargs['json']['prefixes'], [url.split(self.bucket+'/')[1]])

    def test_invalid_bucket_and_partial_preview_credentials_fail_closed(self):
        with patch.dict(os.environ, {'COMMUNITY_STORAGE_BUCKET':'posterflow-images'}):
            self.assertEqual(media.storage_mode(), 'unconfigured')
        with patch.dict(os.environ, {'COMMUNITY_STORAGE_SECRET_KEY':'', 'SUPABASE_SERVICE_ROLE_KEY':'production-key'}):
            self.assertEqual(media.storage_mode(), 'unconfigured')

    def test_tus_reconciles_lost_chunk_response(self):
        part_size = media.TUS_CHUNK
        payload = b'x' * (part_size + 1)
        seen = []
        def send(method, url, **kwargs):
            seen.append(method)
            if method == 'POST':
                self.assertEqual(kwargs['headers']['Upload-Length'], str(len(payload)))
                return reply(201, Location=url+'/session')
            if method == 'HEAD':
                return reply(**{'Upload-Offset':str(part_size)})
            if len(kwargs['data']) == part_size:
                raise ConnectionError('response lost after write')
            self.assertEqual(len(kwargs['data']), 1)
            self.assertEqual(kwargs['headers']['Upload-Offset'], str(part_size))
            return reply(204, **{'Upload-Offset':str(len(payload))})
        with patch.object(media.requests, 'request', side_effect=send):
            media._upload(io.BytesIO(payload), 'works/test', 'video/mp4')
        self.assertEqual(seen, ['POST','PATCH','HEAD','PATCH'])

    def test_tus_rejects_external_upload_location_and_project_size_limit(self):
        with patch.object(media.requests,'request', return_value=reply(201, Location='https://other.invalid/part')) as send:
            with self.assertRaises(ValueError):
                media._upload(io.BytesIO(b'x'*(media.TUS_CHUNK+1)), 'works/test', 'video/mp4')
            self.assertEqual(send.call_count, 1)
        with patch.object(media.requests,'request', return_value=reply(413)):
            with self.assertRaises(CommunityError) as result:
                media._upload(io.BytesIO(b'x'), 'works/test', 'video/mp4')
            self.assertEqual(result.exception.status, 413)
