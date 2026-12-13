insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'wge-training-archives',
  'wge-training-archives',
  false,
  52428800,
  array['application/json','application/gzip']::text[]
);
