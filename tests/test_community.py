import os
import tempfile
import threading
import uuid
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask
from backend import community_media as media, community_routes as routes, community_sources as sources
from backend.community_store import CommunityError, CommunityStore
from tests.spatial_samples import GAME, HTML, SCENE, SCENE_PAGE, THREE, jpeg


BASE = '/api/community'
RIGHTS = dict(original=False, author='原作者', platform='示例平台', url='https://example.org/card',
              adapter='改编者', permission_confirmed=True)
CARD = {'spec':'chara_card_v2','spec_version':'2.0','data':{'name':'小舟','creator':'原作者','first_mes':'你好',
        'extensions':{},'character_book':{'name':'设定','entries':[],'extensions':{}}}}
BOOK = {'name':'群岛','entries':{'0':{'uid':0,'key':['海岸'],'comment':'灯塔','content':'海边有一座灯塔。'}}}


def payload(kind='prompt', **fields):
    return dict(request_id=str(uuid.uuid4()), kind=kind, title='海边', **fields)


class CommunityTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(temp) / 'community.sqlite3'
        self.enterContext(patch.dict(os.environ, {**dict.fromkeys(media.SETTINGS,''),
            'COMMUNITY_LOCAL_DEMO':'1','COMMUNITY_LOCAL_MEDIA_DIR':str(Path(temp)/'public'),
            'COMMUNITY_DB_PATH':str(self.path),'VERCEL':''}))
        self.server = SimpleNamespace(optional_authenticated_user=Mock(return_value=None), enforce_rate_limit=Mock(),
                                      is_admin_account=lambda _id, profile: profile.get('role') == 'admin')
        self.app = self.make_app()
        self.author = self.app.test_client()
        self.reader = self.app.test_client()
        self.guest = self.app.test_client()
        for client, account in ((self.author,'creator'), (self.reader,'reader')):
            result = client.post(BASE+'/session',json={'account':account})
            self.assertEqual(result.status_code,200)
            self.assertTrue(result.json['viewer']['local'])

    def make_app(self):
        app = Flask(__name__)
        app.register_blueprint(routes.create_community_blueprint(self.server))
        app.register_blueprint(media.local_media_blueprint)
        return app

    def test_all_categories_copy_files_and_share_across_accounts(self):
        items = []
        for kind in ('image','music','video'):
            response = self.author.get(BASE+'/sources?kind='+kind)
            source = response.json['sources'][0]
            data = payload(kind, source_id=source['id'],asset_index=0)
            self.assertEqual(self.reader.post(BASE+'/posts',json=data).status_code,404)
            items.append(data)
        items.extend([payload('3d',content=SCENE,cover=jpeg()),
                      payload('game',content=GAME,cover=jpeg()),
                      payload('character',content=CARD,attribution=RIGHTS),
                      payload('worldbook',content=BOOK,attribution=RIGHTS),
                      payload('workflow',content={
                          'format':'posterflow-workflow-1',
                          'nodes':[dict(type='prompt', x=0, y=0, text='海岸晨光'), dict(type='image', x=300, y=0)],
                          'edges':[[0,1]]}),
                      payload('prompt',content='晨光', model='示例模型', parameters={'size':'1024x1024'})])
        for item in items:
            with self.subTest(kind=item['kind']):
                created = self.author.post(BASE+'/posts',json=item)
                self.assertEqual(created.status_code,201,created.json)
                post = created.json['post']
                self.assertTrue(post['is_mine'])
                detail = self.reader.get(BASE+'/posts/'+post['id']).json['post']
                self.assertFalse(detail['is_mine'])
                if item['kind'] == 'workflow':
                    self.assertEqual(detail['content'], item['content'])
                    self.assertFalse(detail.get('media_url'))
                if item['kind'] in ('3d', 'game'):
                    self.assertEqual(post['content'],item['content'])
                    self.assertNotIn('cover',post)
                    self.assertNotIn('reference',post)
                if item['kind'] not in {'prompt', 'workflow'}:
                    with self.guest.get(post['media_url']) as resource:
                        self.assertEqual(resource.status_code,200)
                        self.assertGreater(len(resource.data),0)
                    if item['kind'] in {'character','worldbook'}:
                        self.assertEqual(post['attribution']['url'],RIGHTS['url'])
                        self.assertEqual(post['content'],item['content'])
                        for url in [post['media_url'],BASE+'/posts/'+post['id']+'/file']:
                            with self.guest.get(url) as download:
                                portable = download.get_json(force=True)
                                fields = portable.get('data', portable)['extensions']['posterflow_source']
                                self.assertEqual(fields,dict(originalCreator=RIGHTS['author'],adapter=RIGHTS['adapter'],
                                    platform=RIGHTS['platform'],url=RIGHTS['url'],originalTitle=post['title']))
                retry = self.author.post(BASE+'/posts',json=item)
                self.assertEqual(retry.status_code,200)
                self.assertEqual(retry.json['post']['id'],post['id'])
        all_posts = self.guest.get(BASE+'/posts?limit='+str(len(items))).json
        self.assertEqual({p['kind'] for p in all_posts['posts']},routes.KINDS)
        self.assertFalse(all_posts['has_more'])
        self.assertTrue(self.guest.get(BASE+'/posts?limit=2').json['has_more'])
        self.assertEqual(len(self.make_app().test_client().get(BASE+'/posts').json['posts']),len(items))

    def test_source_projects_are_shared_as_json_and_keep_the_original_credit(self):
        for kind, project in (("game", HTML), ("3d", THREE), ("3d", SCENE_PAGE)):
            item = payload(kind, content=project, cover=jpeg())
            created = self.author.post(BASE+'/posts', json=item)
            self.assertEqual(created.status_code, 201)
            original = created.json['post']
            detail = self.guest.get(BASE+'/posts/'+original['id'])
            self.assertEqual(detail.mimetype, 'application/json')
            self.assertEqual(detail.json['post']['kind'], kind)
            self.assertEqual(detail.json['post']['content'], project)
            self.assertNotIn('content', self.guest.get(BASE+'/posts').json['posts'][0])
            copy = self.reader.post(BASE+'/posts', json=payload(kind, content=project, cover=jpeg(),
                                                                remix_of=original['id']))
            self.assertEqual(copy.status_code, 201)
            self.assertEqual(copy.json['post']['remix']['id'], original['id'])
            self.assertEqual(copy.json['post']['remix']['author_name'], original['author_name'])
            malformed = payload(kind, content={**project, 'extra':'not public'}, cover=jpeg())
            self.assertEqual(self.author.post(BASE+'/posts', json=malformed).status_code, 400)

    def test_project_prompts_are_public_only_when_shared(self):
        for kind, project in (("game", HTML), ("3d", THREE)):
            with self.subTest(kind=kind):
                item = payload(kind, content=project, cover=jpeg())
                legacy = routes.publication(item)
                self.assertNotIn("prompt", legacy)
                self.assertEqual(routes.publication({**item, "public_prompt": "  "}), legacy)
                created = self.author.post(BASE+'/posts', json=item)
                self.assertEqual(created.status_code, 201)
                detail = self.guest.get(BASE+'/posts/'+created.json['post']['id'])
                self.assertFalse(detail.json['post'].get('prompt'))
                prompt = "月灯便利店\n夜色中有一盏暖灯"
                shared = payload(kind, content=project, cover=jpeg(), public_prompt="  "+prompt+"  ")
                created = self.author.post(BASE+'/posts', json=shared)
                self.assertEqual(created.status_code, 201)
                detail = self.guest.get(BASE+'/posts/'+created.json['post']['id'])
                self.assertEqual(detail.json['post']['prompt'], prompt)

    def test_project_prompts_reject_files_invalid_types_and_extra_fields(self):
        for kind, project in (("game", HTML), ("3d", THREE)):
            item = payload(kind, content=project, cover=jpeg())
            self.assertEqual(len(routes.publication({**item, "public_prompt": "灯"*32000})["prompt"]), 32000)
            for bad in (None, 1, [], {}, "灯"*32001, "data:image/png;base64,AAAA", "file:///local.png", "blob:abc"):
                with self.subTest(kind=kind, value=repr(bad)[:25]):
                    self.assertEqual(self.author.post(BASE+'/posts', json={**item, "public_prompt": bad}).status_code, 400)
            self.assertEqual(self.author.post(BASE+'/posts', json={**item, "model": "extra"}).status_code, 400)

    def test_extra_community_transport_space_is_only_for_source_documents(self):
        def send(content, total):
            raw = self.app.json.dumps(payload('game', content=content, cover=jpeg())).encode()
            return self.author.post(BASE+'/posts', data=raw.ljust(total), content_type='application/json')

        self.assertEqual(send(HTML, routes.MAX_SOURCE_BODY).status_code, 201)
        self.assertEqual(send(HTML, routes.MAX_SOURCE_BODY + 1).status_code, 413)
        self.assertEqual(send(GAME, routes.MAX_BODY + 1).status_code, 413)

    def test_shared_html_format_does_not_allow_remixing_between_game_and_scene(self):
        for kind, other in (("3d", "game"), ("game", "3d")):
            original = self.author.post(BASE+'/posts', json=payload(kind, content=SCENE_PAGE, cover=jpeg()))
            self.assertEqual(original.status_code, 201)
            copy = payload(other, content=SCENE_PAGE, cover=jpeg(), remix_of=original.json["post"]["id"])
            self.assertEqual(self.reader.post(BASE+'/posts', json=copy).status_code, 400)

    def test_public_source_round_trip_and_remix_at_one_mib(self):
        for kind, base, key in (("game",HTML,"html"), ("3d",THREE,"code"), ("3d",SCENE_PAGE,"html")):
            text = base[key]
            fill = '"' * (1024 * 1024 - len(text.encode()) - 3)
            source = text + "\n//"+fill if key == "code" else text.replace("<body>", "<body>abc"+fill)
            project = {**base, key:source}
            self.assertEqual(len(source.encode()), 1024*1024)
            post = self.author.post(BASE+'/posts',json=payload(kind,content=project,cover=jpeg()))
            self.assertEqual(post.status_code,201)
            post_id = post.json["post"]["id"]
            detail = self.reader.get(BASE+'/posts/'+post_id).json["post"]
            self.assertEqual(detail["content"],project)
            remix = self.reader.post(BASE+'/posts',json=payload(kind,content=project,cover=jpeg(),remix_of=post_id))
            self.assertEqual(remix.status_code,201)
            self.assertEqual(remix.json["post"]["remix"]["id"],post_id)

    def test_interactions_withdrawal_and_private_scopes(self):
        item = payload('worldbook',content=BOOK,attribution=RIGHTS)
        created = self.author.post(BASE+'/posts',json=item).json['post']
        path = BASE+'/posts/'+created['id']
        for action in ('like','save'):
            for _ in range(2):
                post = self.reader.put(path+'/'+action,json={'active':True}).json['post']
                self.assertEqual(post[action+'_count'],1)
        comments = self.reader.post(path+'/comments',json={'text':'很喜欢'}).json['comments']
        self.assertTrue(comments[0]['is_mine'])
        self.assertEqual(comments[0]['author_name'],'本地读者')
        self.assertFalse(self.author.get(path).json['comments'][0]['is_mine'])
        self.assertFalse(self.author.get(path).json['post']['saved'])
        self.assertEqual(len(self.reader.get(BASE+'/posts?scope=saved').json['posts']),1)
        self.assertEqual(self.reader.get(BASE+'/posts?scope=mine').json['posts'],[])
        self.assertEqual(self.guest.get(BASE+'/posts?scope=saved').status_code,401)
        self.assertEqual(self.guest.post(path+'/comments',json={'text':'匿名'}).status_code,401)
        self.assertEqual(self.reader.delete(path).status_code,404)
        self.assertEqual(self.author.post(BASE+'/posts',json={**item,'title':'不同内容'}).status_code,409)
        self.assertEqual(self.author.delete(path).status_code,200)
        self.assertEqual(self.author.delete(path).status_code,200)
        self.assertEqual(self.guest.get(created['media_url']).status_code,404)
        self.assertEqual(self.guest.get(path+'/file').status_code,404)
        self.assertEqual(self.reader.get(path).status_code,404)
        self.assertEqual(self.reader.get(BASE+'/posts?scope=saved').json['posts'],[])
        self.assertEqual(self.reader.put(path+'/like',json={'active':True}).status_code,404)
        self.assertEqual(self.author.post(BASE+'/posts',json=item).status_code,410)

    def test_original_without_external_source_downloads_with_a_work_link_on_the_frontend_origin(self):
        for kind, content in [('character',CARD),('worldbook',BOOK)]:
            item = payload(kind,content=content,attribution={'original':True,'author':'首发作者','permission_confirmed':True})
            created = self.author.post(BASE+'/posts',json=item,headers={'Origin':'http://localhost:4199'})
            post = created.json['post']
            path = BASE+'/posts/'+post['id']+'/file'
            with self.guest.get(path,headers={'Referer':'http://localhost:4199/?area=community'}) as response:
                value = response.json
                credit = value.get('data',value)['extensions']['posterflow_source']
                self.assertEqual(credit['url'],'http://localhost:4199/?area=community&post='+post['id'])
                self.assertEqual(credit['originalCreator'],'首发作者')
                self.assertEqual(credit['platform'],'PosterFlow 作品广场')
                self.assertNotIn('permission_confirmed',credit)
            self.assertEqual(post['content'],content)

    def test_moderation_visibility_and_privileges(self):
        post = self.author.post(BASE+'/posts', json=payload(content='社区测试')).json['post']
        path = BASE+'/posts/'+post['id']
        comment = self.reader.post(path+'/comments', json={'text':'评论测试'}).json['comments'][0]
        admin = self.app.test_client()
        self.assertTrue(admin.post(BASE+'/session', json={'account':'admin'}).json['can_moderate'])
        manage = BASE+'/moderation'
        comment_path = manage+'/comment/'+comment['id']
        post_path = manage+'/post/'+post['id']
        hidden = {'hidden':True,'reason':'版主验收'}
        for client, status in ((self.guest, 401), (self.author, 403), (self.reader, 403)):
            self.assertEqual(client.get(manage).status_code, status)
            self.assertEqual(client.post(post_path, json=hidden).status_code, status)
        self.assertEqual(admin.post(comment_path, json={'hidden':True,'reason':' '}).status_code,400)
        self.assertEqual(admin.post(comment_path, json=hidden).status_code,200)
        self.assertEqual(self.guest.get(path).json['comments'],[])
        self.assertEqual(self.guest.get(path).json['post']['comment_count'],0)
        self.assertEqual(admin.post(post_path, json=hidden).status_code,200)
        self.assertEqual(self.reader.get(path).status_code,404)
        self.assertEqual(self.reader.get(BASE+'/posts').json['posts'],[])
        self.assertTrue(admin.get(manage+'?limit=1').json['has_more'])
        for target in (post_path, comment_path):
            self.assertEqual(admin.post(target, json={'hidden':False}).status_code,200)
        self.assertEqual(self.reader.get(path).json['post']['comment_count'],1)
        self.assertEqual(admin.get(manage).json['items'],[])

    def test_moderation_uses_current_verified_profile_even_with_a_demo_cookie(self):
        admin = self.app.test_client()
        admin.post(BASE+'/session', json={'account':'admin'})
        auto = {'account':'creator', 'only_if_missing':True}
        self.assertTrue(admin.post(BASE+'/session', json=auto).json['can_moderate'])
        self.assertFalse(self.guest.post(BASE+'/session', json=auto).json['can_moderate'])
        self.assertEqual(self.reader.post(BASE+'/posts', json=payload(content='普通用户也可以发布')).status_code,201)
        self.server.optional_authenticated_user.return_value = SimpleNamespace(id=str(uuid.uuid4()))
        with patch.object(routes, 'SupabaseGateway') as gateway:
            profile = {'username':'账号', 'role':'admin','status':'active'}
            gateway.return_value._request.return_value = [profile]
            self.assertTrue(admin.get(BASE+'/session').json['can_moderate'])
            self.assertFalse(admin.get(BASE+'/session').json['viewer']['local'])
            profile['role'] = 'user'
            self.assertEqual(admin.get(BASE+'/moderation').status_code,403)
            self.assertFalse(admin.get(BASE+'/session').json['can_moderate'])
            profile['status'] = 'disabled'
            self.assertEqual(admin.get(BASE+'/moderation').status_code,403)

    def test_untrusted_payloads_source_and_attribution(self):
        src = self.author.get(BASE+'/sources?kind=image').json['sources'][0]['id']
        cases = [
            payload('image',source_id=src,media_url='https://example.org/private.png'),
            payload('image',source_id=src,content='data:image/png;base64,AA'),
            payload('video',source_id=src,asset_index=7),
            payload('music',source_id=str(uuid.uuid4())),
            payload('character',content=CARD,attribution={**RIGHTS,'permission_confirmed':False}),
            payload('character',content=CARD,attribution={**RIGHTS,'url':'javascript:alert(1)'}),
            payload('worldbook',content=BOOK,attribution={**RIGHTS,'platform':''}),
            payload('character',content={'name':'画师','avatar':'blob:private'},attribution=RIGHTS),
            payload('character',content={'name':'画师','description':{'chats':'私人内容'}},attribution=RIGHTS),
            payload('prompt',content='写诗',parameters={'apiKey':'do-not-store'}),
        ]
        for raw in cases:
            with self.subTest(kind=raw['kind']):
                self.assertIn(self.author.post(BASE+'/posts',json=raw).status_code, [400,404])
        self.assertEqual(self.guest.get(BASE+'/posts').json['posts'],[])

    def test_only_loopback_and_explicit_session(self):
        self.assertIsNone(self.guest.get(BASE+'/session',headers={'X-Client-Id':'demo-creator'}).json['viewer'])
        path = BASE+'/session'
        self.assertEqual(self.author.post(path,json={'account':'reader'},headers={'Origin':'https://invalid.example'}).status_code,403)
        self.assertEqual(self.author.get(path,headers={'X-Forwarded-For':'203.0.113.9'}).status_code,404)
        self.assertEqual(self.author.get(path,environ_overrides={'REMOTE_ADDR':'203.0.113.9'}).status_code,404)
        self.assertEqual(self.author.get(path,base_url='http://public.example').status_code,404)
        with patch.dict(os.environ,{'COMMUNITY_LOCAL_DEMO':'0'}):
            self.assertFalse(self.author.get(path).json['local_enabled'])
            self.assertEqual(self.author.post(path,json={'account':'creator'}).status_code,403)
            self.assertEqual(self.author.post(BASE+'/posts',json=payload(content='试写')).status_code,401)
        with patch.dict(os.environ,{'VERCEL':'1'}):
            self.assertEqual(self.author.get(BASE+'/posts').status_code,404)
        self.author.delete(path)
        self.assertIsNone(self.author.get(path).json['viewer'])

    def test_bad_media_copy_can_retry_with_same_request_id(self):
        src = self.author.get(BASE+'/sources?kind=image').json['sources'][0]['id']
        item = payload('image',source_id=src)
        with patch.object(media,'put_demo_media',side_effect=OSError('missing file')):
            self.assertEqual(self.author.post(BASE+'/posts',json=item).status_code,503)
        self.assertEqual(self.guest.get(BASE+'/posts').json['posts'],[])
        self.assertEqual(self.author.post(BASE+'/posts',json=item).status_code,201)

    def test_concurrent_reservations_have_one_owner(self):
        store = CommunityStore(self.path)
        item = routes.publication(payload(content='同一发布'))
        owner = dict(id='demo-creator',name='创作者')
        gate = threading.Barrier(2)
        def reserve():
            gate.wait()
            try:
                return store.reserve(owner,item)
            except CommunityError as exc:
                return exc.code
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _:reserve(),range(2)))
        self.assertEqual(results.count('PUBLISH_PENDING'),1)

    def test_late_copy_after_takeover_and_withdraw_never_overwrites_winner(self):
        item = payload('worldbook',content=BOOK,attribution=RIGHTS)
        pending = threading.Event()
        resume = threading.Event()
        files = {}
        keys = []
        def store_request(method, url, **kwargs):
            if method == 'DELETE':
                files.pop(kwargs['json']['prefixes'][0], None)
            else:
                key = 'works/' + url.split('/works/')[1]
                keys.append(key)
                if len(keys) == 1:
                    pending.set()
                    if not resume.wait(8):
                        raise TimeoutError('test worker stalled')
                files[key] = kwargs['data'].read()
            return Mock(status_code=200)
        config = {'COMMUNITY_STORAGE_URL':'https://test.supabase.invalid', 'COMMUNITY_STORAGE_SECRET_KEY':'sb_secret_test',
                  'COMMUNITY_STORAGE_BUCKET':'posterflow-community-preview'}
        other = self.app.test_client()
        other.post(BASE+'/session', json={'account':'creator'})
        store = CommunityStore(self.path)
        with patch.dict(os.environ,config), patch.object(media.requests,'request',side_effect=store_request), ThreadPoolExecutor(1) as pool:
            stale = pool.submit(lambda: other.post(BASE+'/posts',json=item).status_code)
            try:
                self.assertTrue(pending.wait(5))
                with store.connect(write=True) as db:
                    db.execute('UPDATE community_posts SET lease_until=0 WHERE request_id=?',(item['request_id'],))
                result = self.author.post(BASE+'/posts',json=item)
                self.assertEqual(result.status_code,201,result.json)
                self.assertEqual(len(set(keys)),2)
                post = result.json['post']
                self.assertTrue(post['media_url'].endswith(keys[1]))
                self.assertEqual(self.author.delete(BASE+'/posts/'+post['id']).status_code,200)
            finally:
                resume.set()
            self.assertEqual(stale.result(5),409)
        self.assertEqual(files,{})
        self.assertEqual(self.guest.get(BASE+'/posts').json['posts'],[])
        with store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM community_copy_assets').fetchone()[0],0)

    def test_signed_or_credentialed_storage_base_is_never_published(self):
        for base in ('https://assets.example.invalid/?signature=private',
                     'https://test:password@assets.example.invalid/'):
            cfg = {'COMMUNITY_STORAGE_URL':base, 'COMMUNITY_STORAGE_SECRET_KEY':'test'}
            with patch.dict(os.environ,cfg), patch.object(media.requests,'request') as client:
                result = self.author.post(BASE+'/posts',json=payload('worldbook',content=BOOK,attribution=RIGHTS))
                self.assertEqual(result.status_code,503)
                client.assert_not_called()
        self.assertEqual(self.guest.get(BASE+'/posts').json['posts'],[])

    def test_cleanup_retry_and_lost_commit_response_preserve_published_copy(self):
        item = payload('worldbook',content=BOOK,attribution=RIGHTS)
        store = CommunityStore(self.path)
        with patch.object(CommunityStore,'finish',side_effect=OSError('interrupted')), \
             patch.object(media,'delete_public_media',side_effect=OSError('temporarily unavailable')):
            self.assertEqual(self.author.post(BASE+'/posts',json=item).status_code,503)
        with store.connect(write=True) as db:
            abandoned = db.execute('SELECT media_url FROM community_copy_assets').fetchone()[0]
            db.execute('UPDATE community_copy_assets SET next_try=0')
        with self.guest.get(abandoned) as response:
            self.assertEqual(response.status_code,200)
        finish = CommunityStore.finish
        def finish_then_disconnect(*args):
            finish(*args)
            raise OSError('response lost')
        with patch.object(CommunityStore,'finish',finish_then_disconnect):
            self.assertEqual(self.author.post(BASE+'/posts',json=item).status_code,503)
        replay = self.author.post(BASE+'/posts',json=item)
        self.assertEqual(replay.status_code,200)
        self.assertEqual(self.guest.get(abandoned).status_code,404)
        current = replay.json['post']['media_url']
        with self.guest.get(current) as response:
            self.assertEqual(response.status_code,200)
        self.assertEqual(self.guest.get(current,headers={'X-Forwarded-For':'203.0.113.9'}).status_code,404)
        path = BASE+'/posts/'+replay.json['post']['id']
        with patch.object(media,'delete_public_media',side_effect=OSError('temporarily unavailable')):
            self.assertEqual(self.author.delete(path).status_code,503)
        self.assertEqual(self.guest.get(path).status_code,404)
        self.assertEqual(self.reader.post(BASE+'/posts',json=payload(content='发布另一份作品')).status_code,201)
        self.assertEqual(self.guest.get(current).status_code,404)
        self.assertEqual(self.author.delete(path).status_code,200)

    def test_private_image_preview_filenames_keep_result_positions(self):
        rid = str(uuid.uuid4())
        row = dict(request_id=rid, created_at='', image_keys=['first.png', 'https://example.org/other.png',
                   '../other.png', 'last.webp', '_thumb_first.png'])
        with patch.object(sources,'owned_rows',return_value=[row]) as ledger:
            viewer = dict(id=str(uuid.uuid4()),local=False)
            result = sources.list_sources(viewer, 'image', rid)[0]
            ledger.assert_called_once_with(viewer,'image',rid)
        self.assertEqual(result['preview_filenames'],['first.png',None,None,'last.webp',None])
        self.assertEqual(result['asset_count'],5)
        self.assertNotIn('preview_filenames',sources.source_data(row,'image'))
        with self.guest.get(BASE+'/sources/demo-image') as denied, self.author.get(BASE+'/sources/demo-image') as demo:
            self.assertEqual(denied.status_code,401)
            self.assertEqual(demo.status_code,200)
            self.assertEqual(demo.data[:8],b'\x89PNG\r\n\x1a\n')

    def test_music_source_uses_the_saved_prompt_or_recorded_text_controls(self):
        row = dict(request_id=str(uuid.uuid4()),created_at='',model='flowmusic',version='lyria-3-pro',
                   generated_count=2,history_parameters={'title':'潮汐','sound_prompt':'海岸上的弦乐','lyrics':'日出，潮生'})
        source = sources.source_data(row,'music')
        self.assertIn('音乐描述：海岸上的弦乐',source['prompt'])
        self.assertIn('歌词：日出，潮生',source['prompt'])
        self.assertEqual(source['parameters']['lyrics'],'日出，潮生')
        self.assertEqual(sources.source_data({**row,'history_prompt':'原始快照'},'music')['prompt'],'原始快照')
        expired = sources.source_data({**row,'history_parameters':None},'music')
        self.assertEqual(expired['prompt'],'')
        self.assertEqual(expired['parameters'],{'version':'lyria-3-pro'})

    def test_verified_account_image_uses_only_its_original(self):
        user_id = str(uuid.uuid4())
        self.server.optional_authenticated_user.return_value = SimpleNamespace(id=user_id)
        self.server._storage_backend = Mock(return_value='supabase')
        self.server._supabase_create_signed_url = Mock(return_value='https://storage.example/original.png')
        item = payload('image',source_id=str(uuid.uuid4()), asset_index=1, prompt='假提示词', model='假模型')
        settings = {'size':'custom','custom_width':864,'custom_height':672}
        row = dict(request_id=item['source_id'], created_at='2026-11-29T10:00:00Z', model='任务模型',prompt='原提示词',
                   metadata={**settings,'private_key':'private'}, image_keys=['first.png','original.png'])
        gateway = Mock()
        def query(method, path, *, params):
            self.assertEqual(method,'GET')
            if path.endswith('/profiles'):
                self.assertEqual(params['id'],'eq.'+user_id)
                return [{'username':'甲','status':'active'}]
            self.assertEqual(params['user_id'],'eq.'+user_id)
            self.assertEqual(params['request_id'],'eq.'+item['source_id'])
            self.assertEqual(params['status'],'eq.succeeded')
            self.assertEqual(params['billing_mode'],'eq.platform')
            return [row]
        gateway._request.side_effect = query
        with patch.object(routes,'SupabaseGateway',return_value=gateway), patch.object(sources,'SupabaseGateway',return_value=gateway), \
             patch.object(media,'put_public_media',return_value='/published/asset.png') as copy:
            result = self.guest.post(BASE+'/posts',json=item)
            self.assertEqual(result.status_code,201,result.json)
        post = result.json['post']
        self.assertEqual((post['author_name'],post['model'],post['prompt'],post['parameters']),('甲','任务模型','原提示词',settings))
        self.server._supabase_create_signed_url.assert_called_once_with('posterflow/user-'+user_id+'/images/original.png')
        copy.assert_called_once_with('https://storage.example/original.png',post_id=post['id'],kind='image')

    def test_old_image_resolution_is_read_by_owner_without_inventing_unrecorded_size(self):
        uid, rid = str(uuid.uuid4()), str(uuid.uuid4())
        image = dict(request_id=rid, created_at='', provider='api.apimart.ai', model='nano-banana-pro', prompt='海面', image_keys=['one.png'], metadata={})
        with patch.object(sources,'SupabaseGateway') as gateway:
            query = gateway.return_value._request
            query.side_effect = [[image], [{'request_id':rid,'pricing_resolution':'4K'}]]
            self.assertEqual(sources.list_sources({'id':uid,'local':False},'image',rid)[0]['parameters'],{'resolution':'4K'})
            self.assertEqual(query.call_args.kwargs['params']['owner_scope'],'eq.user-'+uid)
            query.reset_mock()
            query.side_effect = [[{**image, 'metadata':{'resolution':'1K'}}]]
            self.assertEqual(sources.list_sources({'id':uid,'local':False},'image',rid)[0]['parameters'],{'resolution':'1K'})
            self.assertEqual(query.call_count,1)

    def test_music_and_video_reuse_recorded_settings_and_query_only_settled_owner_jobs(self):
        uid, rid = str(uuid.uuid4()), str(uuid.uuid4())
        viewer = dict(id=uid,local=False)
        history = dict(title='船', lyrics='原词',sound_prompt='海浪',web_search=False,tools=[{'type':'web_search'}],
                       draft_request_id='private',reference_url='private',style_weight=.7)
        row = dict(request_id=rid,created_at='2026-11-29',provider_task_id='task-id-123',generated_count=1,
                   history_prompt='标题：船\n\n歌词：原词',history_parameters=history)
        for kind in ('music','video'):
            result = {**row, **({'model':'flowmusic','version':'lyria-3.5','operation':'generate'} if kind=='music'
                               else {'model':'seedance-2.5','requested_duration':5,'resolution':'720p'})}
            with self.subTest(kind=kind), patch.object(sources,'SupabaseGateway') as gateway, \
                 patch.object(sources,'provider_outputs',return_value=[('https://example.org/movie.mp4',)]):
                gateway.return_value._request.return_value=[result]
                options = sources.list_sources(viewer,kind,rid)[0]['parameters']
                self.assertNotIn('reference_url',options)
                self.assertNotIn('draft_request_id',options)
                if kind == 'music':
                    self.assertEqual((options['title'],options['lyrics'],options['sound_prompt'],options['version']),('船','原词','海浪','lyria-3.5'))
                else:
                    self.assertTrue(options['web_search'])
                    self.assertEqual(options['duration'],5)
                filters = gateway.return_value._request.call_args.kwargs['params']
                self.assertEqual((filters['billing_status'],filters['owner_scope'],filters['status']),('eq.settled','eq.user-'+uid,'eq.completed'))
                self.assertEqual(filters['request_id'],'eq.'+rid)

    def test_audio_and_video_read_the_provider_task_without_resubmission(self):
        uid, rid, post_id = (str(uuid.uuid4()) for _ in range(3))
        viewer = dict(id=uid, local=False)
        row = dict(request_id=rid, created_at='2026-11-29', provider_task_id='provider-123', generated_count=1)
        with patch.object(sources,'owned_rows',return_value=[row]) as ledger, \
             patch.dict(os.environ,{'APIMART_MUSIC_API_KEY':'test','APIMART_VIDEO_API_KEY':'test'}), \
             patch.object(sources.music_provider,'query_music',return_value={'status':'completed','tracks':[{'audio_url':'https://example.org/song.wav'}]}) as read_song, \
             patch.object(sources.video_provider,'video_request',return_value={'data':{'id':'provider-123','status':'completed','result':{'videos':[{'url':'https://example.org/movie.mp4'}]}}}) as read_clip:
            for kind,target in [('music','https://example.org/song.wav'),('video','https://example.org/movie.mp4')]:
                writer = Mock()
                item = dict(kind=kind,source_id=rid,asset_index=0)
                sources.copy_source(self.server,writer,viewer,item,post_id)
                ledger.assert_called_with(viewer,kind,rid)
                writer.put_public_media.assert_called_once_with(target,post_id=post_id,kind=kind,alternatives=[])
            read_song.assert_called_once_with('test','provider-123')
            read_clip.assert_called_once_with('GET','/tasks/provider-123?language=zh','test')

    def test_publishing_second_track_or_video_resolves_only_that_outputs_mirrors(self):
        uid, rid, post_id = (str(uuid.uuid4()) for _ in range(3))
        viewer = dict(id=uid, local=False)
        row = dict(request_id=rid, created_at='2026-11-29', provider_task_id='provider-123', generated_count=1)
        songs = {'status':'completed','tracks':[
            {'audio_url':'https://media.example/one.mp3'}, {'audio_url':'https://media.example/two.mp3','wav_url':'https://media.example/two.wav'}]}
        video = {'data':{'id':'provider-123','status':'completed','result':{'videos':[
            {'url':'https://media.example/one.mp4'}, {'url':['https://media.example/two.mp4','https://mirror.example/two.mp4']}]}}}
        with patch.object(sources,'owned_rows',return_value=[row]) as ledger, \
             patch.dict(os.environ,{'APIMART_MUSIC_API_KEY':'test','APIMART_VIDEO_API_KEY':'test'}), \
             patch.object(sources.music_provider,'query_music',return_value=songs), \
             patch.object(sources.video_provider,'video_request',return_value=video) as provider:
            self.assertEqual(sources.list_sources(viewer,'video')[0]['asset_count'],1)
            provider.assert_not_called()
            self.assertEqual(sources.list_sources(viewer,'video',rid)[0]['asset_count'],2)
            for kind,primary,mirror in [('music','https://media.example/two.mp3','https://media.example/two.wav'),
                                        ('video','https://media.example/two.mp4','https://mirror.example/two.mp4')]:
                with self.subTest(kind=kind):
                    writer = Mock()
                    params = dict(kind=kind,source_id=rid,asset_index=1)
                    sources.copy_source(self.server,writer,viewer,params,post_id)
                    ledger.assert_called_with(viewer,kind,rid)
                    writer.put_public_media.assert_called_once_with(primary,post_id=post_id,kind=kind,alternatives=[mirror])
                    with self.assertRaises(CommunityError):
                        sources.copy_source(self.server,writer,viewer,{**params,'asset_index':2},post_id)
                    writer.put_public_media.assert_called_once()
            video['data']['status'] = 'processing'
            songs['status'] = 'failed'
            for kind in ('music','video'):
                with self.assertRaises(CommunityError):
                    sources.copy_source(self.server,Mock(),viewer,dict(kind=kind,source_id=rid,asset_index=0),post_id)
            ledger.return_value = []
            provider.reset_mock()
            with self.assertRaises(CommunityError):
                sources.copy_source(self.server,Mock(),viewer,dict(kind='video',source_id=rid,asset_index=1),post_id)
            provider.assert_not_called()

    def test_media_mirror_copies_one_valid_file_and_does_not_repeat_a_storage_write(self):
        primary, mirror = 'https://origin.example/two.mp4', 'https://mirror.example/two.mp4'
        def read(url, stream, kind, deadline):
            if url == primary:
                stream.write(b'partial')
                raise OSError('source disconnected')
            self.assertEqual(stream.tell(),0)
            stream.write(b'complete file')
            return 'mp4','video/mp4'
        def write(stream, **options):
            self.assertEqual(stream.read(),b'complete file')
            return 'public copy'
        with patch.object(media,'_read_media_file',side_effect=read) as opened, patch.object(media,'_put',side_effect=write) as uploaded:
            self.assertEqual(media.put_public_media(primary,post_id=str(uuid.uuid4()),kind='video',alternatives=[primary,mirror]),'public copy')
            self.assertEqual([c.args[0] for c in opened.call_args_list],[primary,mirror])
            uploaded.assert_called_once()
            opened.reset_mock(); uploaded.reset_mock(); uploaded.side_effect = OSError('storage unavailable')
            with self.assertRaisesRegex(OSError,'storage unavailable'):
                media.put_public_media(mirror,post_id=str(uuid.uuid4()),kind='video',alternatives=[primary])
            opened.assert_called_once(); uploaded.assert_called_once()


if __name__ == '__main__':
    unittest.main()
