"""Work-sharing API for the local workbench, using its existing account identity."""
import base64
import ipaddress
import math
import os
import sqlite3
import uuid
from pathlib import Path
from urllib.parse import urlsplit

from flask import Blueprint, current_app, jsonify, request, send_file
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.local import LocalProxy

if __package__:
    from . import community_sources as sources, spatial_projects as spatial, community_discovery as discovery
    from . import community_workflow as workflow
    from .image_analysis import prepare_jpeg
    from .community_store import CommunityError, CommunityStore, encoded
    from .community_supabase import SupabaseCommunityStore
    from .supabase_service import SupabaseGateway
else:
    import community_discovery as discovery
    import community_workflow as workflow
    import community_sources as sources
    import spatial_projects as spatial
    from image_analysis import prepare_jpeg
    from community_store import CommunityError, CommunityStore, encoded
    from community_supabase import SupabaseCommunityStore
    from supabase_service import SupabaseGateway


KINDS = sources.MEDIA | {'character','worldbook','prompt','workflow', *spatial.KINDS}
COOKIE = 'community_local_session'
ACCOUNTS = {'creator': '本地创作者', 'reader': '本地读者', 'admin': '本地管理员'}
MAX_BODY = 384 * 1024
# Allow JSON escaping, the cover and metadata for up to 100 UTF-8 file names.
MAX_SOURCE_BODY = 2 * spatial.SOURCE_BYTES + 210000 + 48 * 1024
PARAMETERS = set('size custom_width custom_height count quality strength aspect_ratio resolution style seed version duration length bpm generate_audio return_last_frame nsfw_check draft output_format watermark omni_reference_task_type generation_type task audio safety_tolerance custom instrumental negative_tags operation auto_lyrics style_weight weirdness_constraint audio_weight vocal_gender variety audio_format web_search'.split())
BOOK_FIELDS = set('name description version entries extensions'.split())
ENTRY_FIELDS = set('id uid key keys keysecondary secondary_keys name comment content constant selective order insertion_order enabled disable position extensions'.split())
CARD_FIELDS = set('name description personality scenario first_mes mes_example creator_notes system_prompt post_history_instructions alternate_greetings tags creator character_version extensions character_book'.split())


def invalid(message):
    return CommunityError('INVALID_COMMUNITY_INPUT', message)


def text_field(value, limit, label, *, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise invalid(f'{label}需为{1 if required else 0}至{limit}字的文字。')
    return value.strip()


def identifier(value):
    try:
        return str(uuid.UUID(str(value)))
    except (TypeError, ValueError):
        raise invalid('任务或发布编号无效。') from None


def checked_object(value, fields):
    if not isinstance(value, dict) or set(value) - fields:
        raise invalid('提交的字段不受支持，请使用工作台导出的公开资料。')
    return value


def text_list(value, label):
    if not isinstance(value,list) or not all(isinstance(v,str) for v in value):
        raise invalid(f'{label}应为文字列表。')


def validate_book(value, *, embedded=False):
    checked_object(value, BOOK_FIELDS)
    for key in ('name','description','version'):
        if key in value:
            text_field(value[key], 32000, '世界书资料')
    entries = value.get('entries')
    if isinstance(entries, dict) and all(key.isascii() and key.isdecimal() for key in entries):
        entries = list(entries.values())
    if not isinstance(entries, list) or len(entries) > 30 or not entries and not embedded:
        raise invalid('世界书应包含 1 至 30 条设定。')
    if value.get('extensions', {}) != {}:
        raise invalid('世界书不支持扩展附件。')
    for entry in entries:
        checked_object(entry, ENTRY_FIELDS)
        text_field(entry.get('content'), 32000, '世界书条目', required=True)
        for key in ('key','keys','keysecondary','secondary_keys'):
            if key in entry:
                text_list(entry[key], '世界书关键词')
        for key in ('enabled','disable','constant','selective'):
            if key in entry and type(entry[key]) is not bool:
                raise invalid('世界书开关格式无效。')
        for key in ('id','uid','name','comment','position','order','insertion_order'):
            if key in entry and type(entry[key]) not in (str,int):
                raise invalid('世界书条目格式无效。')
        if entry.get('extensions', {}) != {}:
            raise invalid('世界书条目不支持扩展附件。')


def validate_card(value):
    if isinstance(value, dict) and 'spec' in value:
        checked_object(value, {'spec','spec_version','data'})
        if value['spec'] not in {'chara_card_v2','chara_card_v3'}:
            raise invalid('角色卡版本无效。')
        card = value.get('data')
    else:
        card = value
    checked_object(card, CARD_FIELDS)
    text_field(card.get('name'), 120, '角色名称', required=True)
    for key in card.keys() - {'alternate_greetings','tags','character_book','extensions'}:
        text_field(card[key], 64000, '角色卡资料')
    for key in ('alternate_greetings','tags'):
        if key in card:
            text_list(card[key], '角色卡资料')
    if 'character_book' in card:
        validate_book(card['character_book'], embedded=True)
    ext = checked_object(card.get('extensions', {}), {'depth_prompt'})
    if 'depth_prompt' in ext:
        depth = checked_object(ext['depth_prompt'], {'prompt','depth','role'})
        if type(depth.get('depth',0)) is not int or not isinstance(depth.get('role',''),str) or not isinstance(depth.get('prompt',''),str):
            raise invalid('角色卡深度提示格式无效。')
    return card


def validate_document_values(value, depth=0):
    if depth > 9:
        raise invalid('资料嵌套过深。')
    if isinstance(value, dict):
        for child in value.values():
            validate_document_values(child, depth+1)
    elif isinstance(value, list):
        if len(value) > 128:
            raise invalid('资料清单过长。')
        for child in value:
            validate_document_values(child, depth+1)
    elif isinstance(value, str):
        if len(value) > 64000 or any(v in value.lower() for v in ('data:image/', 'data:audio/', 'data:video/', 'base64,', 'blob:', 'file://')):
            raise invalid('公开资料只能包含文字设定，请移除嵌入文件或本地媒体。')
    elif not isinstance(value, (int,bool)) and value is not None and not (isinstance(value, float) and math.isfinite(value)):
        raise invalid('资料内容格式无效。')


def attribution(value):
    checked_object(value, {'original','author','platform','url','adapter','permission_confirmed'})
    if type(value.get('original')) is not bool or value.get('permission_confirmed') is not True:
        raise invalid('请核实署名、来源和公开使用授权后再发布。')
    original = value['original']
    author = text_field(value.get('author'), 100, '原作者', required=True)
    platform = text_field(value.get('platform', ''), 100, '来源平台', required=not original)
    url = text_field(value.get('url',''), 2048, '原作品链接', required=not original)
    if url:
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in ('https','http') or not parsed.hostname or parsed.username or parsed.password or any(ord(c)<33 or c=='\\' for c in url):
                raise ValueError()
        except ValueError:
            raise invalid('请填写完整的原作品网页链接。') from None
    return dict(original=original, author=author, platform=platform or '作者原创', url=url,
                adapter=text_field(value.get('adapter',''), 100, '改编者'), permission_confirmed=True)


def public_book_file(post_id, kind, title, content, credit):
    """Portable card/book metadata. Never copy internal rights confirmations into the file."""
    base = request.host_url.rstrip('/')
    if local_request():
        origin = urlsplit(request.headers.get('Origin') or request.referrer or '')
        if origin.scheme in ('http','https') and is_loopback(origin.hostname) and not origin.username and not origin.password:
            base = f'{origin.scheme}://{origin.netloc}'
    else:
        base = (os.getenv('PUBLIC_BASE_URL') or base).rstrip('/')
    credit = credit or {}
    source = dict(originalCreator=credit.get('author',''), adapter=credit.get('adapter',''),
                  platform=credit.get('platform','') if credit.get('url') else 'PosterFlow 作品广场',
                  url=credit.get('url') or f'{base}/?area=community&post={post_id}', originalTitle=title)
    wrapped = kind == 'character' and 'spec' in content
    data = content['data'] if wrapped else content
    data = {**data, 'extensions': {**data.get('extensions', {}), 'posterflow_source': source}}
    return {**content, 'data':data} if wrapped else data


def publication(raw):
    # The label belongs to the post, never to a media source or exported file.
    # Keep the original request fingerprint for unmarked publications.
    if not isinstance(raw, dict) or type(raw.get('adult', False)) is not bool:
        raise invalid('请选择有效的 R18 标记。')
    item = publication_content({key: value for key, value in raw.items() if key != 'adult'})
    if raw.get('adult'):
        item['adult'] = True
    return item


def publication_content(raw):
    if isinstance(raw, dict) and raw.get('kind') == 'workflow':
        checked_object(raw, {'kind', 'title', 'description', 'content', 'request_id'})
        title = text_field(raw.get('title'), 120, '标题', required=True)
        desc = text_field(raw.get('description', ''), 1600, '简介')
        try:
            return dict(kind='workflow', request_id=identifier(raw.get('request_id')),
                        title=workflow.public_text(title, 120), description=workflow.public_text(desc, 1600),
                        content=workflow.check_workflow(raw.get('content')))
        except ValueError as exc:
            raise invalid(str(exc)) from None
    if isinstance(raw, dict) and raw.get("kind") in spatial.KINDS:
        checked_object(raw, {"kind", "title", "description", "content", "request_id", "cover", "remix_of", "public_prompt"})
        kind = raw["kind"]
        try:
            document = spatial.check_project(kind, raw.get("content"))
            cover = raw.get("cover")
            if not isinstance(cover, str) or len(cover) > 210000:
                raise ValueError()
            cover = prepare_jpeg(cover)
        except (TypeError, ValueError, RecursionError):
            raise invalid("请从工作台发布有效的工程和预览图。") from None
        item = dict(kind=kind, request_id=identifier(raw.get("request_id")),
                    title=text_field(raw.get("title"), 120, "标题", required=True),
                    description=text_field(raw.get("description", ""), 1600, "简介"),
                    content=document, cover=cover,
                    remix_of=identifier(raw["remix_of"]) if "remix_of" in raw else None)
        # Keep the original request fingerprint when no prompt is shared.
        if "public_prompt" in raw:
            prompt = text_field(raw["public_prompt"], 32000, "提示词")
            validate_document_values(prompt)
            if prompt:
                item["prompt"] = prompt
        return item
    checked_object(raw, {'kind','title','description','prompt','model','parameters','content','attribution',
                         'request_id','source_id','asset_index'})
    kind = raw.get('kind')
    if not isinstance(kind,str) or kind not in KINDS:
        raise invalid('请选择作品分类。')
    item = dict(kind=kind, request_id=identifier(raw.get('request_id')),
                title=text_field(raw.get('title'),120,'标题',required=True),
                description=text_field(raw.get('description',''),1600,'简介'))
    if kind in sources.MEDIA:
        if 'content' in raw:
            raise invalid('请从本人已完成的生成任务中选择媒体原件。')
        index = raw.get('asset_index', 0)
        if type(index) is not int or not 0 <= index < 64:
            raise invalid('请选择有效的生成结果。')
        item.update(source_id=identifier(raw.get('source_id')), asset_index=index)
    else:
        value = raw.get('content')
        if kind == 'prompt':
            value = text_field(value, 32000, '提示词', required=True)
            validate_document_values(value)
        else:
            if not isinstance(value, dict):
                raise invalid('请提供导出的角色卡或世界书 JSON。')
            validate_document_values(value)
            if len(encoded(value).encode()) > 256*1024:
                raise invalid('公开资料超过 256 KiB，请精简文字设定。')
            if kind == 'character':
                validate_card(value)
            else:
                validate_book(value)
        item['content'] = value
        params = raw.get('parameters', {})
        checked_object(params, PARAMETERS)
        for v in params.values():
            if not isinstance(v,(bool,str,int,float)) or isinstance(v,str) and len(v)>4000 or isinstance(v,float) and not math.isfinite(v):
                raise invalid('同款参数仅支持简短文字、数字和开关。')
        item.update(prompt=text_field(raw.get('prompt', value if kind == 'prompt' else ''),32000,'提示词'),
                    model=text_field(raw.get('model',''),120,'模型名称'), parameters=params)
    if kind in {'character','worldbook'} or raw.get('attribution') is not None:
        item['attribution'] = attribution(raw.get('attribution'))
    return item


def is_loopback(host):
    if host == 'localhost':
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def local_request():
    if os.getenv('VERCEL') or not is_loopback(request.remote_addr) or not is_loopback(urlsplit(request.host_url).hostname):
        return False
    forwarded = request.headers.get('X-Forwarded-For','').split(',')
    return all(not part.strip() or is_loopback(part.strip()) for part in forwarded)


def media_adapter():
    if __package__:
        from . import community_media
    else:
        import community_media
    return community_media


def create_community_blueprint(server):
    bp = Blueprint('community', __name__, url_prefix='/api/community')
    data_mode = os.environ.get('COMMUNITY_DB_BACKEND', 'supabase' if os.getenv('VERCEL') else 'sqlite')
    if data_mode not in {'sqlite', 'supabase'}:
        raise ValueError('COMMUNITY_DB_BACKEND must be sqlite or supabase')
    default_store = (SupabaseCommunityStore() if data_mode == 'supabase' else
                     CommunityStore(os.getenv('COMMUNITY_DB_PATH') or Path(__file__).parent/'history'/'community'/'community.sqlite3'))

    def test_project():
        if (data_mode == 'supabase' and os.getenv('POSTERFLOW_COMMUNITY_PREVIEW') == '1'
                and os.getenv('COMMUNITY_LOCAL_DEMO') == '1' and local_request()):
            return current_app.extensions.get('community_preview', {})
        return {}

    store = LocalProxy(lambda: test_project().get('store', default_store))

    def demo_viewer(account):
        if account not in ACCOUNTS:
            return None
        user_id = test_project().get('accounts', {}).get(account) if data_mode == 'supabase' else 'demo-' + account
        return dict(id=identifier(user_id) if data_mode == 'supabase' else user_id, name=ACCOUNTS[account],
                    local=True, can_moderate=account == 'admin')

    def demo_enabled():
        return bool(test_project()) or (data_mode == 'sqlite' and os.getenv('COMMUNITY_LOCAL_DEMO') == '1' and local_request())

    @bp.before_request
    def local_guard():
        local = local_request()
        if not local and (data_mode != 'supabase' or os.getenv('COMMUNITY_ENABLED') != '1'):
            raise CommunityError('COMMUNITY_LOCAL_ONLY', '作品广场目前仅开放本地预览。', 404)
        if 'post_id' in (request.view_args or {}):
            request.view_args['post_id'] = identifier(request.view_args['post_id'])
        if request.method in {'POST','PUT','DELETE'}:
            request.max_content_length = MAX_SOURCE_BODY if request.endpoint == 'community.publish' else MAX_BODY
            if request.content_length and request.content_length > request.max_content_length:
                raise CommunityError('CONTENT_TOO_LARGE','发布内容超过限制。',413)
            origin = request.headers.get('Origin')
            if origin:
                try:
                    parts = urlsplit(origin)
                    allowed = origin.rstrip('/') == request.host_url.rstrip('/') or (
                        local and parts.scheme in ('http','https') and is_loopback(parts.hostname))
                except ValueError:
                    allowed = False
                if not allowed:
                    raise CommunityError('ORIGIN_FORBIDDEN', '请求来源不受支持。', 403)

    @bp.after_request
    def headers(response):
        response.headers['Cache-Control'] = 'private, no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    @bp.errorhandler(Exception)
    def failed(error):
        if all(hasattr(error, key) for key in ('message','code','status')):
            return jsonify(error=error.message, code=error.code), error.status
        if isinstance(error, RequestEntityTooLarge):
            return jsonify(error='发布内容超过限制。',code='CONTENT_TOO_LARGE'), 413
        if isinstance(error, sqlite3.Error):
            current_app.logger.error('Community database unavailable: %s', type(error).__name__)
        else:
            current_app.logger.error('Community request failed: %s', type(error).__name__)
        return jsonify(error='广场服务暂时不可用，请稍后重试。', code='COMMUNITY_UNAVAILABLE'), 503

    def viewer(required=False, *, profile=False):
        user = server.optional_authenticated_user()
        if not user and demo_enabled():
            account = test_project().get('sessions', default_store).local_session(request.cookies.get(COOKIE, ''))
            if account in ACCOUNTS:
                return demo_viewer(account)
        if not user:
            if required:
                raise CommunityError('AUTH_REQUIRED', '请登录后再进行此操作。', 401)
            return None
        name = '工作台用户'
        can_moderate = False
        if profile:
            rows = SupabaseGateway()._request('GET','/rest/v1/profiles', params={
                'id':'eq.'+user.id, 'select':'username,status,role', 'limit':'1'}) or []
            if not rows or rows[0].get('status') != 'active':
                raise CommunityError('ACCOUNT_UNAVAILABLE', '当前账号不可使用广场。', 403)
            name = rows[0]['username']
            can_moderate = server.is_admin_account(user.id, rows[0])
        return dict(id=user.id, name=name, local=False, can_moderate=can_moderate)

    def require_moderator():
        who = viewer(required=True, profile=True)
        if not who['can_moderate']:
            raise CommunityError('ADMIN_REQUIRED', '此操作需要社区管理员权限。', 403)
        return who

    def session_data(who):
        return jsonify(local_enabled=demo_enabled(), data_mode=data_mode, storage_mode=media_adapter().storage_mode(),
                       viewer=who, can_moderate=bool(who and who['can_moderate']))

    def body():
        raw = request.get_json(silent=True)
        if not isinstance(raw, dict):
            raise invalid('请提交 JSON 对象。')
        if len(request.get_data()) > MAX_BODY:
            content = raw.get('content')
            if not isinstance(content, dict) or not spatial.source_format(raw.get('kind'), content.get('mode')):
                raise CommunityError('CONTENT_TOO_LARGE','发布内容超过限制。',413)
        return raw

    @bp.route('/session', methods=['GET','POST','DELETE'])
    def session():
        if request.method == 'GET':
            return session_data(viewer(profile=True))
        if not demo_enabled():
            raise CommunityError('LOCAL_SESSION_DISABLED', '本地体验账号尚未开启。', 403)
        account = None
        if request.method == 'POST':
            raw = checked_object(body(), {'account', 'only_if_missing'})
            account = raw.get('account')
            if not isinstance(account,str) or account not in ACCOUNTS:
                raise invalid('请选择有效的本地体验账号。')
            only_if_missing = raw.get('only_if_missing', False)
            if type(only_if_missing) is not bool or (only_if_missing and account != 'creator'):
                raise invalid('默认身份设置无效。')
            current = viewer(profile=True)
            if current and (only_if_missing or not current['local']):
                return session_data(current)
        token = test_project().get('sessions', default_store).change_session(request.cookies.get(COOKIE, ''), account)
        response = session_data(demo_viewer(account))
        if account:
            response.set_cookie(COOKIE, token, httponly=True, samesite='Strict', path='/api/community')
        else:
            response.delete_cookie(COOKIE, path='/api/community', httponly=True, samesite='Strict')
        return response

    @bp.get('/sources')
    def get_sources():
        who = viewer(required=True, profile=True)
        kind = request.args.get('kind')
        if kind not in sources.MEDIA:
            raise invalid('请选择图片、音乐或视频分类。')
        source_id = request.args.get('source_id')
        source_id = identifier(source_id) if source_id else None
        if source_id and kind == 'video' and not who['local']:
            server.enforce_rate_limit('video-query',who['id'],60,60)
        return jsonify(sources=sources.list_sources(who, kind, source_id))

    @bp.get('/sources/demo-image')
    def demo_image():
        if not viewer(required=True)['local']:
            raise CommunityError('SOURCE_UNAVAILABLE', '本地示例图片不可用。', 404)
        media = media_adapter()
        return send_file(media.ROOT / 'scripts/community-preview-assets' / media.DEMO_FILES['image'])

    def pagination(default_limit):
        try:
            offset, limit = int(request.args.get('offset',0)), int(request.args.get('limit',default_limit))
            if not 0 <= offset <= 1000000 or not 1 <= limit <= 50:
                raise ValueError()
        except ValueError:
            raise invalid('分页参数无效。') from None
        return offset, limit

    @bp.get('/moderation')
    def list_moderation():
        require_moderator()
        offset, limit = pagination(20)
        rows = store.list_moderation(offset, limit)
        return jsonify(items=rows[:limit], has_more=len(rows) > limit)

    @bp.post('/moderation/<kind>/<target_id>')
    def moderate(kind, target_id):
        who = require_moderator()
        if kind not in {'post', 'comment'}:
            raise invalid('只能管理作品和评论。')
        raw = checked_object(body(), {'hidden', 'reason'})
        hidden = raw.get('hidden')
        if type(hidden) is not bool:
            raise invalid('请指定隐藏或恢复。')
        reason = text_field(raw.get('reason', ''), 300, '处理原因', required=hidden)
        store.moderate(kind, identifier(target_id), who['id'], hidden, reason)
        return jsonify(success=True)

    @bp.get('/discover')
    def discover():
        info = discovery.validate_options(request.args, identifier, text_field, invalid)
        private = info['feed'] in ('private', 'notices', 'following')
        who = viewer(required=private, profile=private)
        kind = request.args.get('kind') or None
        if kind and kind not in KINDS:
            raise invalid('请选择作品分类。')
        offset, limit = pagination(24)
        return jsonify(store.discover(who['id'] if who else '', info, kind,
                                      text_field(request.args.get('q',''),160,'搜索词'), offset, limit))

    @bp.put('/curation')
    def curate():
        who = viewer(required=True, profile=True)
        raw = checked_object(body(), {'action','title','deadline','post','group','active'})
        info = discovery.validate_options(raw, identifier, text_field, invalid, write=True)
        if info['action'] in ('theme','feature') and not who['can_moderate']:
            raise CommunityError('ADMIN_REQUIRED', '此操作需要社区管理员权限。', 403)
        server.enforce_rate_limit('community-curate', who['id'], 60, 60)
        result = store.curate(who, **info)
        if info['action'] == 'private':
            return finish_withdrawal(info['post'], result.get('url'))
        return jsonify(result)

    @bp.get('/posts')
    def get_posts():
        kind, scope, sort = request.args.get('kind'), request.args.get('scope','all'), request.args.get('sort','latest')
        if kind in ('all',''):
            kind = None
        if kind and kind not in KINDS or scope not in {'all','mine','saved'} or sort not in {'latest','popular','adult'}:
            raise invalid('作品筛选条件无效。')
        who = viewer(required=scope!='all')
        offset, limit = pagination(24)
        posts, more = store.list_posts(who['id'] if who else '', kind, text_field(request.args.get('q',''),160,'搜索词'), scope, sort, offset, limit)
        return jsonify(posts=posts, has_more=more)

    def clean_abandoned_copies(post_id=None):
        for asset in store.abandoned_assets(post_id):
            try:
                media_adapter().delete_public_media(asset['media_url'], post_id=asset['post_id'])
                store.cleaned_asset(asset['claim'], asset['revision'])
            except Exception as error:
                current_app.logger.warning('Abandoned community copy cleanup deferred: %s', type(error).__name__)

    @bp.post('/posts')
    def publish():
        who = viewer(required=True, profile=True)
        item = publication(body())
        post_id, claim = store.reserve(who, item)
        if claim:
            pending_url = ''

            def stage(url):
                nonlocal pending_url
                store.stage_asset(post_id, claim, url)
                pending_url = url

            try:
                server.enforce_rate_limit('community-publish',who['id'],24,60)
                clean_abandoned_copies()
                kind = item['kind']
                media_url = ''
                document = {k: item.get(k) for k in ('attribution','content','prompt','model','parameters')}
                if item.get('adult'):
                    document['adult'] = True
                with media_adapter().publishing(post_id, claim, stage):
                    if kind in sources.MEDIA:
                        media_url, source = sources.copy_source(server, media_adapter(), who, item, post_id)
                        document.update({k: source[k] for k in ('prompt','model','parameters')})
                    elif kind in spatial.KINDS:
                        # Take attribution from the source post, never from a client-supplied author.
                        if item["remix_of"]:
                            original = store.detail(item["remix_of"], "")["post"]
                            if original["kind"] != kind:
                                raise invalid("原作与当前作品的类型不匹配。")
                            document["remix"] = {k: original[k] for k in ("id", "author_name", "title")}
                        cover = base64.b64decode(item["cover"].split(",", 1)[1], validate=True)
                        media_url = media_adapter().put_public_bytes(cover, post_id=post_id, kind="image")
                    elif kind in {'character','worldbook'}:
                        portable = public_book_file(post_id, kind, item['title'], item['content'], item['attribution'])
                        media_url = media_adapter().put_public_json(portable, post_id=post_id, kind=kind)
                store.finish(post_id, claim, media_url, document)
            except Exception as error:
                store.release(post_id, claim, pending_url)
                clean_abandoned_copies(post_id)
                if isinstance(error, (ValueError, OSError)):
                    raise CommunityError('MEDIA_COPY_FAILED', '未能保存公开副本，请检查原文件和广场存储配置后重试。', 503) from error
                raise
        return jsonify(post=store.detail(post_id,who['id'])['post']), 201 if claim else 200

    @bp.get('/posts/<post_id>')
    def detail(post_id):
        who = viewer()
        return jsonify(store.detail(post_id, who['id'] if who else ''))

    @bp.get('/posts/<post_id>/file')
    def download_book(post_id):
        # Build from the current public record so older posts also download with credits.
        post = store.detail(post_id, '')['post']
        if post['kind'] not in {'character','worldbook'}:
            raise CommunityError('FILE_UNAVAILABLE', '此作品没有可下载的设定文件。', 404)
        response = jsonify(public_book_file(post_id, post['kind'], post['title'], post['content'], post['attribution']))
        response.headers['Content-Disposition'] = 'attachment'
        return response

    @bp.put('/posts/<post_id>/like', defaults={'reaction':'like'})
    @bp.put('/posts/<post_id>/save', defaults={'reaction':'save'})
    def reaction(post_id, reaction):
        who = viewer(required=True, profile=True)
        active = checked_object(body(), {'active'}).get('active')
        if type(active) is not bool:
            raise invalid('请指定点赞或收藏状态。')
        store.react(post_id,who['id'],reaction,active)
        return jsonify(post=store.detail(post_id,who['id'])['post'])

    @bp.post('/posts/<post_id>/comments')
    def comment(post_id):
        who = viewer(required=True, profile=True)
        message = text_field(checked_object(body(), {'text'}).get('text'),1000,'评论',required=True)
        server.enforce_rate_limit('community-comment',who['id'],30,60)
        store.comment(post_id,who,message)
        return jsonify(store.detail(post_id,who['id'])), 201

    @bp.delete('/posts/<post_id>')
    def withdraw(post_id):
        who = viewer(required=True, profile=True)
        return finish_withdrawal(post_id, store.withdraw(post_id,who['id']))

    def finish_withdrawal(post_id, url):
        if url:
            try:
                media_adapter().delete_public_media(url, post_id=post_id)
            except Exception as error:
                raise CommunityError('WITHDRAW_CLEANUP_PENDING', '作品已从广场撤回，公开文件尚待清理，请重试撤回。', 503) from error
            store.clear_withdrawn_url(post_id)
        clean_abandoned_copies(post_id)
        return jsonify(success=True)

    return bp
