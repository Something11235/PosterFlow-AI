import uuid
import unittest
from datetime import datetime, timedelta, timezone
from tests import test_community as base
from backend.community_store import CommunityStore

B=base.BASE

class DiscoverTests(unittest.TestCase):
    setUp=base.CommunityTests.setUp
    make_app=base.CommunityTests.make_app

    def prepare(self):
        self.admin=self.app.test_client()
        self.admin.post(B+'/session',json={'account':'admin'})
        a=self.author.post(B+'/posts',json=base.payload(content='安静的车站')).json['post']
        b=self.reader.post(B+'/posts',json=base.payload(content='都市')).json['post']
        return a['id'],b['id']

    def curate(self,c,action,status=200,**values):
        response=c.put(B+'/curation',json={'action':action,**values})
        self.assertEqual(response.status_code,status,response.json)
        return response.json
    def feed(self,feed,client=None,**params):
        response=(client or self.reader).get(B+'/discover',query_string={'feed':feed,**params})
        self.assertEqual(response.status_code,200,response.json)
        self.assertNotIn("demo-",str(response.json))
        return response.json

    def test_adult_label_publishing_and_retries(self):
        for malformed in (1, 'true', None):
            item=base.payload(content='山间',adult=malformed)
            self.assertEqual(self.author.post(B+'/posts',json=item).status_code,400)
        item=base.payload(content='山间')
        for field in ('adult_locked','can_moderate'):
            self.assertEqual(self.author.post(B+'/posts',json={**item,field:True}).status_code,400)
        prior=self.author.post(B+'/posts',json=item).json['post']
        self.assertIs(prior['adult'],False)
        self.assertIs(prior['adult_locked'],False)
        self.assertEqual(self.author.post(B+'/posts',json={**item,'adult':False}).status_code,200)
        self.assertEqual(self.author.post(B+'/posts',json={**item,'adult':True}).status_code,409)
        data=base.payload(content='夜色',adult=True)
        post=self.author.post(B+'/posts',json=data).json['post']
        self.assertIs(post['adult'],True)
        self.assertIs(post['adult_locked'],False)
        self.curate(self.author,'adult',post=post['id'],active=False)
        self.assertIs(self.author.post(B+'/posts',json=data).json['post']['adult'],False)
        self.curate(self.author,'adult',post=post['id'],active=True)
        saved=self.make_app().test_client().get(B+'/posts/'+post['id']).json['post']
        self.assertEqual(saved,dict(post,is_mine=False))

    def test_adult_flag_is_post_metadata_for_every_category(self):
        examples=[base.payload(kind,source_id=str(uuid.uuid4())) for kind in ('image','music','video')]
        examples.extend([
            base.payload('prompt',content='海上日出'),
            base.payload('character',content=base.CARD,attribution=base.RIGHTS),
            base.payload('worldbook',content=base.BOOK,attribution=base.RIGHTS),
            base.payload('game',content=base.GAME,cover=base.jpeg()),
            base.payload('3d',content=base.SCENE,cover=base.jpeg()),
            base.payload('workflow',content={'format':'posterflow-workflow-1',
                'nodes':[dict(type='prompt',x=0,y=0,text='海面'),dict(type='image',x=300,y=0)],
                'edges':[[0,1]]}),
        ])
        for sample in examples:
            with self.subTest(kind=sample['kind']):
                original=base.routes.publication(sample)
                self.assertEqual(base.routes.publication({**sample,'adult':True}),dict(original,adult=True))
                self.assertEqual(base.routes.publication({**sample,'adult':False}),original)

    def test_adult_feed_filters_before_pagination(self):
        a,b=self.prepare()
        self.curate(self.author,'adult',post=a,active=True)
        self.curate(self.admin,'adult',post=b,active=True)
        self.reader.put(B+'/posts/'+a+'/save',json={'active':True})
        self.reader.post(B+'/posts',json=base.payload(content='无标签'))

        def page(client=self.guest,**params):
            response=client.get(B+'/posts',query_string={'sort':'adult',**params})
            self.assertEqual(response.status_code,200,response.json)
            return [row['id'] for row in response.json['posts']],response.json['has_more']

        self.assertEqual(len(self.guest.get(B+'/posts').json['posts']),3)
        self.assertEqual(page(limit=1),([b],True))
        self.assertEqual(page(offset=1,limit=1),([a],False))
        self.assertEqual(page(kind='prompt',q='海边'),([b,a],False))
        self.assertEqual(page(kind='video'),([],False))
        self.assertEqual(page(q='无匹配'),([],False))
        self.assertEqual(page(self.reader,scope='saved'),([a],False))
        self.assertEqual(page(self.reader,scope='mine'),([b],False))
        self.admin.post(B+'/moderation/post/'+a,json={'hidden':True,'reason':'检查'})
        self.assertEqual(page(),([b],False))
        self.reader.delete(B+'/posts/'+b)
        self.assertEqual(page(),([],False))

    def test_adult_label_admin_lock_permissions_and_feeds(self):
        post,_=self.prepare()
        path=B+'/posts/'+post
        self.curate(self.guest,'adult',401,post=post,active=True)
        self.curate(self.reader,'adult',403,post=post,active=True)
        self.curate(self.reader,'adult',400,post=post,active=True,admin=True)
        self.curate(self.admin,'adult',400,post=post,active='false')
        self.curate(self.admin,'adult',400,post=post)
        self.curate(self.author,'adult',post=post,active=True)
        for _ in range(2):
            self.assertEqual(self.curate(self.admin,'adult',post=post,active=True),
                             dict(ok=True,adult=True,adult_locked=True))
        for active in (False,True):
            self.curate(self.author,'adult',403,post=post,active=active)
        self.curate(self.admin,'feature',post=post,active=True)
        self.curate(self.reader,'follow',post=post,active=True)
        self.reader.put(path+'/save',json={'active':True})
        for posts in (self.feed('featured')['posts'],self.feed('following')['posts'],
                      self.feed('rank')['posts'],self.feed('author',post=post)['posts'],
                      self.guest.get(B+'/posts?q=海边').json['posts'],
                      self.reader.get(B+'/posts?scope=saved').json['posts'],
                      [self.guest.get(path).json['post']]):
            row=next(p for p in posts if p['id']==post)
            self.assertIs(row['adult'],True)
            self.assertIs(row['adult_locked'],True)
        manage=B+'/moderation/post/'+post
        self.admin.post(manage,json={'hidden':True,'reason':'检查'})
        self.curate(self.admin,'adult',404,post=post,active=False)
        hidden=self.admin.get(B+'/moderation').json['items'][0]
        self.assertIs(hidden['adult'],True)
        self.assertIs(hidden['adult_locked'],True)
        self.assertNotIn('document',hidden)
        self.admin.post(manage,json={'hidden':False})
        self.assertEqual(self.curate(self.admin,'adult',post=post,active=False),
                         dict(ok=True,adult=False,adult_locked=False))
        self.curate(self.author,'adult',post=post,active=True)
        self.curate(self.author,'private',post=post)
        self.assertIs(self.feed('private',self.author)['posts'][0]['adult'],True)
        self.curate(self.admin,'adult',404,post=post,active=True)

    def test_theme_membership_private_and_moderation(self):
        a,b=self.prepare()
        when=(datetime.now(timezone.utc)+timedelta(days=1)).isoformat()
        entry=dict(title="雨后",deadline=when)
        self.curate(self.reader,'theme',403,**entry)
        theme=self.curate(self.admin,'theme',**entry)['id']
        collection=self.curate(self.author,'collection',title="系列一")['id']
        self.curate(self.reader,'membership',403,post=a,group=collection,active=True)
        for group in (theme,collection):
            self.curate(self.author,'membership',post=a,group=group,active=True)
            self.assertEqual(self.feed('group',group=group)['posts'][0]['id'],a)
        self.curate(self.reader,'feature',403,post=a,active=True)
        self.curate(self.admin,'feature',post=a,active=True)
        self.assertEqual(self.feed('featured')['posts'][0]['id'],a)
        with CommunityStore(self.path).connect(write=True) as con:
            con.execute("update community_groups set deadline='2025-01-01T00:00:00+00:00' where id=?",(theme,))
        self.curate(self.reader,'membership',409,post=b,group=theme,active=True)
        self.admin.post(B+'/moderation/post/'+a,json={'hidden':True,'reason':'检查'})
        self.assertEqual(self.feed('featured')['posts'],[])
        self.assertEqual(self.feed('group',group=collection)['posts'],[])
        self.admin.post(B+'/moderation/post/'+a,json={'hidden':False,'reason':'恢复'})
        self.curate(self.reader,'private',404,post=a)
        self.curate(self.author,'private',post=a)
        self.assertEqual(self.feed('private',self.author)['posts'][0]['content'],'安静的车站')
        self.assertEqual(self.feed('private')['posts'],[])
        self.assertEqual(self.feed('group',group=theme)['posts'],[])
        self.assertEqual(self.reader.get(B+'/posts/'+a).status_code,404)
        self.assertEqual(self.feed('featured')['posts'],[])
    def test_relationship_and_ranking(self):
        a,b=self.prepare()
        self.curate(self.guest,'follow',401,post=a,active=True)
        self.curate(self.author,'follow',400,post=a,active=True)
        for _ in range(2):
            self.curate(self.reader,'follow',post=a,active=True)
            self.curate(self.author,'follow',post=b,active=True)
            self.reader.put(B+'/posts/'+a+'/like',json={'active':True})
            self.reader.post(B+'/posts/'+a+'/comments',json={'text':'新的留言'})
        self.assertEqual(self.feed('author',post=a)['profile']['followers'],1)
        self.assertEqual(self.feed('following')['posts'][0]['id'],a)
        self.assertEqual(len(self.feed('notices',self.author)['notices']),3)
        self.assertEqual(self.feed('rank',days=7)['posts'][0]['score'],2)
        self.author.put(B+'/posts/'+b+'/like',json={'active':True})
        self.author.post(B+'/posts/'+b+'/comments',json={'text':'你好'})
        self.assertEqual([r['rank'] for r in self.feed('rank',days=7)['posts']],[1,1])
        self.assertEqual(self.reader.get(B+'/discover?feed=rank&days=11').status_code,400)
        self.curate(self.reader,'follow',post=a,active=False)
        self.assertEqual(self.feed('following')['posts'],[])
        self.reader.delete(B+'/posts/'+b)
        self.assertEqual(self.feed('rank',days=30)['posts'][0]['id'],a)
        self.assertEqual(len(self.feed('rank',days=30)['posts']),1)
