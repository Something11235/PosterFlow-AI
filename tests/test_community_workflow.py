import copy
import unittest
import uuid
from tests import test_community as base

B = base.BASE


def share():
    return dict(title='色彩练习', kind='workflow', request_id=str(uuid.uuid4()), content={
        'format': 'posterflow-workflow-1',
        'nodes': [dict(type='reference', x=0, y=0, assetKind='image'),
                  dict(type='image', x=290, y=0, model='retired-v1', params={'size':'16:9'}),
                  dict(type='video', x=580, y=0), dict(type='prompt', x=0, y=200, text='水面涟漪')],
        'edges': [[0,1], [1,2], [3,1]]})


class WorkflowTests(unittest.TestCase):
    setUp = base.CommunityTests.setUp
    make_app = base.CommunityTests.make_app

    def test_video_reference_directly_to_frame_and_generation(self):
        row = share()
        data = row["content"]
        data["nodes"] += [dict(type='reference', assetKind='video', x=-550, y=0),
                          dict(type='frame', x=-280, y=0)]
        data["edges"] += [[4, 5], [5, 1], [5, 2]]
        response = self.author.post(B+'/posts', json=row)
        self.assertLess(response.status_code, 300)
        self.assertEqual(response.json['post']['content'], data)
        for index, kind in [(4, 'image'), (4, 'audio'), (4, 'document')]:
            bad = copy.deepcopy(row)
            bad['request_id'] = str(uuid.uuid4())
            bad['content']['nodes'][index]['assetKind'] = kind
            self.assertEqual(self.author.post(B+'/posts', json=bad).status_code, 400)
        for link in [[2, 5], [5, 4], [5, 0]]:
            bad = copy.deepcopy(row)
            bad['request_id'] = str(uuid.uuid4())
            bad['content']['edges'].append(link)
            self.assertEqual(self.author.post(B+'/posts', json=bad).status_code, 400)

    def test_copy_and_revoke(self):
        raw = share()
        item = self.author.post(B+'/posts', json=raw).json['post']
        path = B+'/posts/'+item['id']
        self.assertEqual(self.reader.get(path).json['post']['content'], raw['content'])
        self.assertEqual(self.reader.get(B+'/posts?kind=workflow').json['posts'][0]['id'], item['id'])
        self.assertEqual(self.author.post(B+'/posts', json=raw).json['post']['id'], item['id'])
        self.assertLess(self.author.delete(path).status_code, 300)
        self.assertEqual(self.reader.get(path).status_code, 404)
        self.assertEqual(self.reader.get(B+'/posts?kind=workflow').json['posts'], [])

    def test_reject_extra_fields_unsafe_text_and_cycles(self):
        raw = share()
        cases = []
        for change in [dict(assetId='private'), dict(type='unknown'), dict(run={'id':'task'}),
                       dict(params={'link_url':'https://example.org'}), dict(params={'size':[]}),
                       dict(params={'resolution':'sk-123456789'}), dict(params={'custom_subtitle':'private'})]:
            bad = copy.deepcopy(raw)
            bad['content']['nodes'][1].update(change)
            cases.append(bad)
        for text in ['https://test.invalid/?sig=abc', 'api_key=private', 'sk-123456789', r'C:\Users\secret',
                     'data:abc', 'blob:abc', 'Bearer abc', 'a'*200]:
            bad = copy.deepcopy(raw)
            bad['content']['nodes'][-1]['text'] = text
            cases.append(bad)
        for edge in [[0,1], [1,1], [1,0], [22,1], [True,1]]:
            bad = copy.deepcopy(raw)
            bad['content']['edges'].append(edge)
            cases.append(bad)
        bad = copy.deepcopy(raw)
        bad['content']['nodes'].append(dict(type='frame', x=800, y=0))
        bad['content']['edges'] += [[2,4],[4,1]]
        cases.extend([bad, {**raw, 'owner':'private'}, {**raw,'title':'sk-123456789'}])
        for item in cases:
            with self.subTest(item=item):
                self.assertEqual(self.author.post(B+'/posts',json=item).status_code,400)
        self.assertEqual(self.reader.get(B+'/posts?kind=workflow').json['posts'], [])
