-- Extend the existing private-bucket hourly cleaner to expired Seed Audio inputs.
-- Keep the same 12-hour cutoff, bucket and deletion limits as other reference uploads.
do $$
declare
  definition text := pg_catalog.pg_get_functiondef('private.prune_image_reference_copies(boolean)'::regprocedure);
  old_pattern constant text := '^posterflow/(image-reference-[a-f0-9]{64}/references/[0-9]{10}-[a-f0-9]{32}[.](png|jpg|webp|gif)|reference-upload-parts/[a-f0-9]{64}/[0-3][.]part)$';
  new_pattern constant text := '^posterflow/(image-reference-[a-f0-9]{64}/references/[0-9]{10}-[a-f0-9]{32}[.](png|jpg|webp|gif)|reference-upload-parts/[a-f0-9]{64}/[0-3][.]part|seed-audio-[a-f0-9]{64}/references/[0-9]{10}-[a-f0-9]{32}[.](mp3|wav|m4a|flac|ogg|mp4|mov|webm|jpg|jpeg|png|webp|gif|srt))$';
begin
  if (length(definition)-length(replace(definition,old_pattern,'')))/length(old_pattern) <> 2 then
    raise exception 'Unexpected reference retention predicates';
  end if;
  execute replace(definition,old_pattern,new_pattern);
end;
$$;
