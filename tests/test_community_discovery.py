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
