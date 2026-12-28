-- Existing moderation, publication and ownership policies also apply to sanitized graphs.
alter table private.community_posts
  drop constraint community_posts_kind_check,
  add constraint community_posts_kind_check check (
    kind in ('image','music','video','character','worldbook','prompt','3d','game','workflow')
  );
