create table public.usage_notice_versions (
    version text primary key,
    document_text text not null,
    content_sha256 text not null,
    published_at timestamptz not null default now(),
    check (document_text::jsonb ->> 'version' = version),
    check (content_sha256 = encode(sha256(convert_to(document_text, 'UTF8')), 'hex'))
);

create table public.usage_notice_receipts (
    user_id uuid not null references auth.users(id) on delete cascade,
    version text not null references public.usage_notice_versions(version),
    accepted_at timestamptz not null default clock_timestamp(),
    primary key (user_id, version)
);

alter table public.usage_notice_versions enable row level security;
alter table public.usage_notice_receipts enable row level security;
revoke all on public.usage_notice_versions, public.usage_notice_receipts from public, anon, authenticated, service_role;
grant select on public.usage_notice_versions, public.usage_notice_receipts to service_role;
grant insert (user_id, version) on public.usage_notice_receipts to service_role;

create function public.guard_usage_notice_history() returns trigger
language plpgsql set search_path = '' as $function$
begin
    raise exception 'Published notice versions and recorded acceptance times are immutable';
end;
$function$;
revoke all on function public.guard_usage_notice_history() from public, anon, authenticated, service_role;
create trigger usage_notice_versions_immutable before update or delete or truncate on public.usage_notice_versions
    for each statement execute function public.guard_usage_notice_history();
create trigger usage_notice_receipts_immutable before update on public.usage_notice_receipts
    for each row execute function public.guard_usage_notice_history();

insert into public.usage_notice_versions(version, document_text, content_sha256)
values ('2026-11-29.1', $document${"version":"2026-11-29.1","title":"免责声明","intro":"使用工作台前，请确认以下三项声明。","agreement":"我已阅读并同意本声明","sections":[{"title":"生成内容","summary":"AI 输出可能包含错误或虚构信息。平台不保证其准确性或适合特定用途。","detail":"PosterFlow AI 提供创作工具。生成的文本、图像、音视频和演示稿仅供参考，涉及专业判断时应另行核实。"},{"title":"素材与授权","summary":"用户应对其提交、改编或公开使用的素材享有相应权利。生成或下载作品不等于获得第三方商用授权。","detail":"角色卡、世界书、参考图、音乐等素材仍受原有权利及授权条件约束。使用真人肖像、声音或私人资料时，应尊重当事人的合法权益。"},{"title":"使用责任","summary":"用户对自己利用本站实施的侵权、欺诈等行为依法承担相应责任。平台仍承担依法应由其承担的责任。","detail":"请勿利用本站侵害未成年人、泄露他人隐私或散发骚扰广告。公开传播生成内容时，应遵守适用的 AI 内容标识要求。"}],"feedback":{"title":"侵权与其他反馈","text":"权利人可提交作品链接、涉嫌侵权的位置及理由，平台将依法处理。涉及身份或权属证明时，可先通过站内 QQ 交流群联系维护者，约定私下提交方式。","label":"提交公开反馈","url":"https://github.com/Something11235/PosterFlow-AI/issues"},"license":{"label":"软件许可","url":"https://github.com/Something11235/PosterFlow-AI/blob/main/LICENSE","text":"PosterFlow AI 项目源码采用 PolyForm Noncommercial 1.0.0 许可。"}}$document$, '2798077a8c7ce84ed7ea3ce30ec3662acbe6a6c621e852c0a15d9983f1b15757');

create function public.account_usage_notice(p_user_id uuid, p_version text, p_digest text, p_accept boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $function$
declare
    acceptance_time timestamptz;
begin
    if not exists (select 1 from public.usage_notice_versions where version = p_version and content_sha256 = p_digest) then
        return null;
    end if;
    if p_accept then
        insert into public.usage_notice_receipts (user_id, version)
        values (p_user_id, p_version) on conflict (user_id, version) do nothing;
    end if;
    select accepted_at into acceptance_time from public.usage_notice_receipts
        where user_id = p_user_id and version = p_version;
    return jsonb_build_object('user_id', p_user_id, 'version', p_version, 'accepted_at', acceptance_time);
end;
$function$;

revoke all on function public.account_usage_notice(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.account_usage_notice(uuid, text, text, boolean) to service_role;
notify pgrst, 'reload schema';
