-- Interactive posts use the existing public copy, moderation and reaction lifecycle.
-- Only the data document and a JPEG cover are published.
alter table private.community_posts
  drop constraint community_posts_kind_check,
  add constraint community_posts_kind_check check (
    kind in ('image', 'music', 'video', 'character', 'worldbook', 'prompt', '3d', 'game')
  );
