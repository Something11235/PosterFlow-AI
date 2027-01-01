"""Community transactions over the existing server-only Supabase Data API."""
import hashlib

if __package__:
    from .community_store import CommunityError, encoded
    from .supabase_service import SupabaseError, SupabaseGateway
else:
    from community_store import CommunityError, encoded
    from supabase_service import SupabaseError, SupabaseGateway


class SupabaseCommunityStore:
    def __init__(self, gateway=None):
        self.gateway = gateway

    def _rpc(self, operation, **arguments):
        try:
            gateway = self.gateway or SupabaseGateway()
            return gateway.rpc('pf_community_' + operation, {'p_' + k: v for k, v in arguments.items()})
        except SupabaseError as exc:
            errors = {
                'PFC06': ('COMMUNITY_FORBIDDEN', '没有权限修改这项内容。', 403),
                'PFC07': ('THEME_CLOSED', '活动已截止。', 409),
                'PFC08': ('SELF_FOLLOW', '不能关注自己。', 400),
                'PFC05': ('INVALID_MODERATION', '无效的管理操作或处理原因。', 400),
                'PFC01': ('POST_NOT_FOUND', '作品不存在或已撤回。', 404),
                'PFC02': ('REQUEST_CONFLICT', '此发布编号已经用于另一份作品。', 409),
                'PFC03': ('POST_WITHDRAWN', '原作品已撤回，请重新发起发布。', 410),
                'PFC04': ('PUBLISH_PENDING', '作品正在发布，请稍后使用同一编号重试。', 409),
            }
            if exc.code in errors:
                raise CommunityError(*errors[exc.code]) from exc
            raise

    def reserve(self, viewer, item):
        result = self._rpc('reserve', owner=viewer['id'], author=viewer['name'], request=item['request_id'],
                           fingerprint=hashlib.sha256(encoded(item).encode()).hexdigest(), kind=item['kind'],
                           title=item['title'], description=item['description'])
        return result['id'], result['claim']

    def stage_asset(self, post_id, claim, url):
        self._rpc('stage', post=post_id, claim=claim, url=url)

    def finish(self, post_id, claim, media_url, document):
        self._rpc('finish', post=post_id, claim=claim, url=media_url, document=document)

    def release(self, post_id, claim, url=''):
        self._rpc('release', post=post_id, claim=claim, url=url)

    def abandoned_assets(self, post_id=None):
        return self._rpc('abandoned', post=post_id)

    def cleaned_asset(self, claim, revision):
        self._rpc('cleaned', claim=claim, revision=revision)

    def clear_withdrawn_url(self, post_id):
        self.cleaned_asset('withdraw:' + post_id, post_id)

    def list_posts(self, viewer, kind, query, scope, sort, offset, limit):
        posts = self._rpc('list', viewer=viewer or None, kind=kind, query=query, scope=scope, sort=sort,
                          offset=offset, limit=limit+1)
        return posts[:limit], len(posts) > limit

    def discover(self, viewer, options, kind, query, offset, limit):
        return self._rpc('discover', viewer=viewer or None, opts=options, kind=kind, query=query,
                         offset=offset, limit=limit)

    def curate(self, viewer, action, **options):
        return self._rpc('curate', actor=viewer['id'], name=viewer['name'], admin=viewer['can_moderate'],
                         opts={**options, 'action':action})

    def detail(self, post_id, viewer):
        result = self._rpc('detail', post=post_id, viewer=viewer or None)
        if result is None:
            raise CommunityError('POST_NOT_FOUND', '作品不存在或已撤回。', 404)
        return result

    def react(self, post_id, owner, reaction, active):
        self._rpc('react', post=post_id, owner=owner, reaction=reaction, active=active)

    def comment(self, post_id, viewer, text):
        self._rpc('comment', post=post_id, owner=viewer['id'], author=viewer['name'], text=text)

    def withdraw(self, post_id, owner):
        return self._rpc('withdraw', post=post_id, owner=owner)

    def moderate(self, kind, target_id, admin_id, hidden, reason):
        self._rpc('moderate', kind=kind, target=target_id, admin=admin_id, hidden=hidden, reason=reason)

    def list_moderation(self, offset, limit):
        return self._rpc('moderation_list', offset=offset, limit=limit+1)
