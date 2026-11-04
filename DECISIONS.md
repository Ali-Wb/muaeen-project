# Mu'een — Implementation Decisions

Every implementation choice the documents in docs/ leave open is recorded here, with the reason and (where relevant) the samples/ test that justified it.

## D1 — Speech-to-text provider (Arch §10.4): Deepgram Nova-3

- **Choice:** Deepgram, model `nova-3`, language `ar`. Streaming over WebSocket for live lectures (FR-20, NFR-2); pre-recorded API for uploaded recordings (FR-22, NFR-3).
- **Why:** supports Arabic in both streaming and pre-recorded modes; returns per-word `start`, `end` and a calibrated per-word `confidence` (FR-23, FR-26, NFR-12); official JavaScript SDK usable from Node; $200 free credit with no card and no expiry (~700 h of pre-recorded audio), which covers the whole project (NFR-38). Pay-as-you-go after that: $0.0077/min streaming, $0.0043/min pre-recorded (deepgram.com/pricing, checked 2026-11-04).
- **Alternatives considered:** Speechmatics (only one whose docs name MSA explicitly; $100 credit; $0.40/h real-time, $0.38/h batch) — runner-up. Soniox (cheapest, $0.12/h real-time, $0.10/h async; confidence per sub-word token; no free credit found).
- **Open:** transcription accuracy on classical Arabic lectures is not published by any provider; it is measured on samples/ (NFR-12, G19). The provider sits behind `SpeechToTextAdapter` and is selected by `STT_PROVIDER` (NFR-32).

## D2 — Verified Quran text (Arch §10.4): Tanzil Uthmani

- **Choice:** Tanzil Quran Text, version 1.1 (February 2021), type **Uthmani**, imported once into `quran_verses.text_with_tashkeel`. The `normalised_text` column is computed by our import script (diacritics and Quranic marks removed) and is used only by the Integrity Guard for detection, never displayed.
- **Why:** authoritative (produced and monitored by Tanzil's specialists, Uthmani text similar to the Medina Mushaf), full tashkeel, downloadable once as a file, licence allows use in any application.
- **Licence terms (tanzil.net/docs/text_license):** Creative Commons Attribution 3.0; copying and distributing verbatim copies is allowed, but changing the text is not allowed; the source (Tanzil Project) must be clearly indicated and a link made to tanzil.net; the copyright notice must be included in all verbatim copies and in files derived from the text.
- **How we comply:** the downloaded file is stored unchanged with its copyright notice; the import keeps the text byte-for-byte; the app shows "Quran text: Tanzil Project" with a link to https://tanzil.net wherever verse text is displayed (e.g. footer of the sacred-text block / about page).
- **Alternatives considered:** Tanzil Simple (same licence, modern spelling); KFGQPC Hafs text via Quranic Universal Library (licence per resource unclear; the Complex's font licence forbids reproduction without written approval).
- **Who downloads:** the student downloads the file from tanzil.net/download (the form requires accepting the Terms of Use), see SETUP.md.

## D3 — OCR for images, including handwriting (FR-15): vision model through OpenRouter

- **Choice:** a vision-capable model through the existing OpenRouter adapter, `google/gemini-3.8-flash` (config `MODEL_OCR`), prompted to transcribe verbatim with tashkeel and never correct or complete text.
- **Why:** Tesseract 5.3.4 (both `tessdata_fast` and `tessdata_best` Arabic) was tested on a cleanly printed, fully vocalised Arabic image: unvocalised text came out almost correctly, but vocalised lines were garbled (e.g. "الدَّرْسُ الثَّالِثُ … أَقْسَامُ الحُكْمِ التَّكْلِيفِيِّ خَمْسَةٌ" → "درس اثلث (3 دمددمة): أَهْسَام الحم اد"). Handwriting would be harder still.
- **Open:** side-by-side test of Tesseract vs the vision model on the photos in samples/ once samples/ and the OpenRouter key exist. Any Quran verse in OCR output is still handled by the Integrity Guard.

## D4 — OpenRouter models per agent (NFR-32, NFR-38)

All IDs verified on https://openrouter.ai/api/v1/models on 2026-11-04; all support structured outputs. Prices per 1M tokens (input/output).

| Agent | Config variable | Model | Price | Reason |
|---|---|---|---|---|
| Structure Extractor | `MODEL_STRUCTURE_EXTRACTOR` | `google/gemini-3.8-flash` | $0.825 / $4.125 | Long input (a whole course), mid-priced |
| Summariser | `MODEL_SUMMARISER` | `google/gemini-3.8-flash` | same | Batch, bilingual |
| Terminology | `MODEL_TERMINOLOGY` | `google/gemini-3.8-flash` | same | Batch |
| Quiz Generator | `MODEL_QUIZ_GENERATOR` | `google/gemini-3.8-flash` | same | Batch |
| Study Planner | `MODEL_STUDY_PLANNER` | `anthropic/claude-haiku-5.5` | $0.10 / $0.50 | Simple task; output validated in code (G18) |
| Resource Finder | `MODEL_RESOURCE_FINDER` | `anthropic/claude-haiku-5.5` | same | Query writing and ranking |
| Ruling classifier (Guard check 4) | `MODEL_RULING_CLASSIFIER` | `anthropic/claude-haiku-5.5` | same | Yes/no classification |
| Writing Coach | `MODEL_WRITING_COACH` | `anthropic/claude-sonnet-5.5` | $2 / $10 | Nuanced academic-Arabic feedback |
| Simplifier | `MODEL_SIMPLIFIER` | `anthropic/claude-sonnet-5.5` | same | Simplified Arabic quality (NFR-22), streamed |
| Tutor | `MODEL_TUTOR` | `anthropic/claude-sonnet-5.5` | same | Grounded answers with citations, streamed |
| OCR (D3) | `MODEL_OCR` | `google/gemini-3.8-flash` | same as above | Vision input |

- The Transcriber agent uses the speech-to-text provider (D1), not an OpenRouter model.
- Arabic quality is not benchmarked by these providers; models are re-checked on samples/ (G19) and can be swapped in .env without code changes.

## D5 — Embedding model: `openai/text-embedding-3-small`

- **Choice:** `openai/text-embedding-3-small` via OpenRouter's embeddings endpoint (listed on https://openrouter.ai/api/v1/embeddings/models, $0.02 per 1M tokens), 1536 dimensions to match `Chunk.embedding: Vector(1536)`.
- **Open:** confirm with a live call that the returned vector length is 1536 once OPENROUTER_API_KEY is set.

## D6 — PDF text extraction: unpdf (pdf.js) + mark re-attachment

- **Choice:** `unpdf` (pdf.js) `getTextContent`, then a cleanup that re-attaches Arabic combining marks separated from their letter by whitespace; NFC normalisation; no presentation forms were produced in tests.
- **Why (test on generated PDFs):** on a pdfkit-made PDF, pdf.js + cleanup returned the vocalised Arabic exactly. On a Chromium-made PDF every extractor failed (pdf.js: 7/32 words; poppler `pdftotext` kept all marks but attached them to the wrong letters, e.g. الِفْقُه for الفِقْهُ).
- **Open:** extraction quality depends on the program that produced the PDF; confirm on the PDFs in samples/. Scanned PDFs without a text layer follow G12.

## D7 — PPTX and DOCX extraction: JSZip + own XML reader

- **Choice:** `jszip` to open the file and a small reader over `ppt/slides/slideN.xml` (`<a:t>`) and `word/document.xml` (`<w:t>`).
- **Why:** exact Arabic in tests, and it gives the slide number and the DOCX page from `w:lastRenderedPageBreak` / `w:br w:type="page"` / `w:pageBreakBefore`, else paragraph number (FR-14, G11). `mammoth` returned exact text but no page information.

## D8 — Job queue: pg-boss

- **Choice:** `pg-boss` 12.x (MIT).
- **Why:** queue stored in PostgreSQL (Arch §10.2, §11); needs PostgreSQL 13+ (Supabase qualifies) and Node ≥ 22.12. Connects through the Supabase Session pooler.

## D9 — Plan PDF export: HTML rendered to PDF by Chromium (Playwright)

- **Choice:** render the plan as an HTML page and print it with Playwright's Chromium (`page.pdf`).
- **Why:** the only tested option that renders Arabic with tashkeel and mixed Arabic/English correctly. pdfkit crashed in fontkit with Amiri + tashkeel; with Noto Naskh it shaped Arabic but had no bidi ordering and no font fallback ("(Lesson 3)" became empty boxes). pdfmake is built on pdfkit.
- **Cost:** Chromium must be present in the server image on Railway.

## D10 — iCalendar export: ical-generator

- **Choice:** `ical-generator` 11.x (MIT).
- **Why:** standard, dependency-free; tested that Arabic titles with tashkeel are preserved in `SUMMARY`.

## D11 — Supabase API keys: publishable / secret keys in the documented variable names

- **Choice:** `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` hold the **publishable** key (`sb_publishable_…`); `SUPABASE_SERVICE_ROLE_KEY` holds the **secret** key (`sb_secret_…`).
- **Why:** Supabase is deprecating the legacy `anon` and `service_role` JWT keys by the end of 2026 (supabase.com/docs/guides/api/api-keys). The new keys are the documented replacements with the same roles (publishable → `anon`/`authenticated`, secret → `service_role`).

## D12 — Auth email delivery: custom SMTP

- **Choice:** configure custom SMTP in Supabase Auth (SETUP.md §1.6).
- **Why:** without it, Supabase's default email service only delivers to members of the project's team and is limited to 2 messages per hour, so registration confirmation and password reset (FR-1, FR-4) would not reach students.

## D13 — Interface style and typefaces

- **Style:** taste skill app style **Achromatic ledger** (seed 1737063322): chrome without colour, near-black primary action, one hue (`#1d5fbf`) reserved for the main data element, tight radii (8 / 6), no shadows at rest. Chosen over "Editorial greeting" because Mu'een is used in long reading sessions where the course text, not the chrome, must carry the colour. Face: a stone ground (`#f4f3f1`, like a book page) instead of `#f8f8f8`.
- **Typefaces:** one stack for both languages, `Geist` then `Noto Naskh Arabic`, self-hosted through `@fontsource` (no font CDN). Geist has no Arabic glyphs, so Arabic letters fall through to Noto Naskh Arabic, whose tashkeel is clear (NFR-20), while Latin words inside Arabic text stay in Geist. Arabic interface text is set larger (body 17px / 30px line height) than Latin (14px / 20px) so the marks above and below the letters stay legible on a phone.
- Tokens live in `client/src/styles/tokens.css`.

## D14 — Tooling versions

- **TypeScript 6.0.x**, not 7.x: `typescript-eslint` 8.72 supports TypeScript `<6.1.0` only.
- npm workspaces (`shared`, `server`, `client`); the server is run with `tsx` in development and bundled with `tsup` (two entry points, `dist/api.js` and `dist/worker.js`); the client with Vite; tests with Vitest; lint with ESLint + typescript-eslint.

## D15 — Database schema conventions

- **Migrations:** plain SQL files in `supabase/migrations/NNNN_name.sql`, applied in order by `npm run db:migrate` (our own small runner, `server/src/db/migrator.ts`). Each file runs in its own transaction; applied files are recorded with a SHA-256 checksum in `public.schema_migrations`, and the runner refuses to continue if an applied file was edited (add a new file instead). `npm run db:verify` is a read-only check of the result.
- **Fixed value sets** use `text` + `check` constraints rather than PostgreSQL enum types, so a later migration can extend a list with one statement.
- **Ownership:** every student table has `user_id` and an owner-only RLS policy (NFR-15, G13). Child tables reference `(workspace_id, user_id)` → `workspaces (id, user_id)`, so a row can never sit in one student's workspace while carrying another student's id (FR-5). All foreign keys cascade, so deleting the auth user or a workspace deletes everything below it (FR-6, FR-10); generated content that only *points* at something optional (a chunk's topic, an explanation's chunk, a chat's topic scope) uses `on delete set null`.
- **users rows** are created by a trigger on `auth.users` when a student registers (email or Google).
- **FR-21 in the database:** a `live` recording cannot be stored without `permission_confirmed = true`.
- **RichText (G4):** every AI-generated text column is `jsonb` (summaries, key concepts, explanations, glossary explanations, question prompts/options/answers/explanations, writing questions and feedback, chat content). Student-written text (a writing answer) stays `text`.
- **Vector index:** HNSW with cosine distance on `chunks.embedding` (IVFFlat needs existing rows to build its lists; HNSW works from the first row). `match_chunks(workspace_id, user_id, query_embedding, match_count, topic_id)` returns `similarity = 1 − cosine distance`.
- **Storage:** private bucket `materials`, file size limit 50 MB (G10); no storage policies, so only the server can read or write and students get signed links (NFR-16).
- **Job queue:** pg-boss's own schema (`pgboss`) is migration `0011_job_queue.sql`, generated from `getConstructionPlans('pgboss')` for pg-boss 12.38.0. Later pg-boss versions migrate it themselves on start.
- **Testing:** `supabase/local/supabase-shim.sql` imitates the parts of Supabase the migrations use (API roles, `auth.users`, `auth.uid()`, `storage.buckets`) on a plain local PostgreSQL; `server/src/db/schema.integration.test.ts` runs only when `TEST_DATABASE_URL` points at localhost.
