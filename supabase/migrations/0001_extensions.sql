-- Extensions used by Mu'een.
-- pgvector provides the vector type and similarity search for retrieval (FR-18, Arch §6).
-- Supabase keeps extensions in the `extensions` schema.
create schema if not exists extensions;
create extension if not exists vector with schema extensions;
