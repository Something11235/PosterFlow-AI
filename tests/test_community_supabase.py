import os
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import Mock, patch

from flask import Flask

from backend.community_routes import create_community_blueprint
from backend.community_store import CommunityError, CommunityStore
from backend.community_supabase import SupabaseCommunityStore
from backend.supabase_service import SupabaseError


class CommunityDatabaseTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {'VERCEL':'', 'COMMUNITY_ENABLED':'',
            'COMMUNITY_LOCAL_DEMO':'1', 'COMMUNITY_DB_BACKEND':'supabase', 'POSTERFLOW_COMMUNITY_PREVIEW':'1'}))
        self.app = Flask(__name__)
        server = Mock()
        server.optional_authenticated_user.return_value = None
        self.app.register_blueprint(create_community_blueprint(server))
        self.client = self.app.test_client()
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.reader = str(uuid.uuid4())
        self.gateway = Mock()
        self.app.extensions['community_preview'] = {
            'accounts': {'reader':self.reader,'creator':str(uuid.uuid4())},
            'sessions': CommunityStore(Path(tmp)/'sessions.sqlite3'),
            'store': SupabaseCommunityStore(self.gateway),
        }

    def test_local_identity_uses_explicit_test_gateway(self):
        connected = self.client.post('/api/community/session',json={'account':'reader'}).json
        self.assertEqual(connected['viewer']['id'],self.reader)
        self.assertEqual(connected['data_mode'],'supabase')
        self.gateway.rpc.return_value = []
        result = self.client.get('/api/community/posts?scope=saved')
        self.assertEqual(result.json,{'posts':[],'has_more':False})
        self.gateway.rpc.assert_called_once_with('pf_community_list',dict(p_viewer=self.reader,p_kind=None,
            p_scope='saved',p_sort='latest',p_query='',p_offset=0,p_limit=25))
        self.client.delete('/api/community/session')
        self.assertIsNone(self.client.get('/api/community/session').json['viewer'])

    def test_external_cannot_assume_local_identity(self):
        self.assertEqual(self.client.post('/api/community/session',json={'account':'creator'},
                                         base_url='https://external.example').status_code,404)
        with patch.dict(os.environ, {'VERCEL':'1','COMMUNITY_ENABLED':'1'}):
            response = self.client.get('/api/community/session')
            self.assertFalse(response.json['local_enabled'])
            self.assertEqual(self.client.post('/api/community/session',json={'account':'reader'}).status_code,403)
            self.assertEqual(self.client.post('/api/community/posts',json={}).status_code,401)
        self.gateway.rpc.assert_not_called()

    def test_adult_flag_uses_only_the_verified_session(self):
        post=str(uuid.uuid4())
        change=dict(action='adult',post=post,active=True)
        endpoint='/api/community/curation'
        for account in ('reader','admin'):
            actor=str(uuid.uuid4())
            self.app.extensions['community_preview']['accounts'][account]=actor
            session=self.client.post('/api/community/session',json={'account':account}).json
            self.gateway.rpc.reset_mock()
            self.assertEqual(self.client.put(endpoint,json={**change,'admin':True}).status_code,400)
            self.gateway.rpc.assert_not_called()
            self.gateway.rpc.return_value=dict(ok=True,adult=True,adult_locked=account=='admin')
            self.assertEqual(self.client.put(endpoint,json=change).json,self.gateway.rpc.return_value)
            self.gateway.rpc.assert_called_once_with('pf_community_curate',dict(
                p_actor=actor,p_admin=account=='admin',p_name=session['viewer']['name'],p_opts=change))
        self.gateway.rpc.return_value=[]
        self.client.get('/api/community/posts?sort=adult&kind=prompt&q=abc&limit=1&offset=2')
        self.gateway.rpc.assert_called_with('pf_community_list',dict(p_viewer=actor,p_kind='prompt',
            p_scope='all',p_sort='adult',p_query='abc',p_offset=2,p_limit=2))

    def test_rpc_errors_and_unavailable_never_fall_back(self):
        self.gateway.rpc.side_effect = SupabaseError('PFC03','test')
        with self.assertRaises(CommunityError) as caught:
            SupabaseCommunityStore(self.gateway).withdraw(str(uuid.uuid4()),self.reader)
        self.assertEqual((caught.exception.status,caught.exception.code),(410,'POST_WITHDRAWN'))
        self.gateway.rpc.side_effect = SupabaseError('SUPABASE_UNAVAILABLE','不可用')
        self.assertEqual(self.client.get('/api/community/posts').status_code,503)
