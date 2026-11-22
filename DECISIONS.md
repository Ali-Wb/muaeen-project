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

### D4 update (2026-11-10): free models for an account without credit

Every chat request now sends `reasoning: { enabled: false }`: the agents want a direct answer, and the free NVIDIA models otherwise spend the whole 4096-token budget thinking and return no text. A daily free-model limit reply (429 `free-models-per-day`) is a `QuotaExceededError`, like 402.

Tried live on the owner's "First Lecture.pdf" through the real agents, Guard and adapters:

| Agent | Free model | Result |
|---|---|---|
| Structure Extractor | `nvidia/nemotron-3-ultra-550b-a55b:free` | valid on attempt 1, 8.5 s, sensible Arabic topic tree |
| Summariser | same | valid on attempt 2, 39 s |
| Terminology | same | valid on attempt 1, 23 s |
| Writing Coach (questions) | same | valid on attempt 2, 27 s |
| Tutor (stream) | same | first words 1.8 s, cited c1, grounded |
| Simplifier (stream) | same | first words 3.9 s, grounded |
| Quiz Generator | same | failed twice (too few options; a string instead of an array) |
| Quiz Generator | `nvidia/nemotron-3.5-super-vl:free` | valid on attempt 2, 27 s |
| Ruling classifier | `nvidia/nemotron-3.5-lightning:free` | a personal ruling question got the FR-48 reply |
| OCR | `nvidia/nemotron-3.5-super-vl:free` | poor: one of three lines, words changed, no tashkeel |
| OCR | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | invented text |
| Study Planner, Resource Finder | — | not tried: the daily limit of 50 free requests was reached |

Unusable: `google/gemma-4-*:free` and `xingchen-agi/xing4.0-29b-a4b:free` (rate-limited upstream), `thinkingmachines/inkling-2-small:free` (refused outside coding tools), `dots-studio/dots-3-note-preview:free` (no text within 4096 tokens).

Limits: OpenRouter allows an account that never bought credit **50 free-model requests a day** (embeddings included) and 20 a minute; after buying 10 credits, 1000 a day. A course build makes several requests per topic, so free models suit a demonstration only. OCR of photos needs a paid model (`google/gemini-3.8-flash`).

## D5 — Embedding model: `openai/text-embedding-3-small`

- **Choice:** `openai/text-embedding-3-small` via OpenRouter's embeddings endpoint (listed on https://openrouter.ai/api/v1/embeddings/models, $0.02 per 1M tokens), 1536 dimensions to match `Chunk.embedding: Vector(1536)`.
- **Open:** confirm with a live call that the returned vector length is 1536 once OPENROUTER_API_KEY is set.
- **Update (2026-11-10):** the adapter now sends `dimensions: 1536` with every embeddings request, so models that can return several sizes give the size the database stores. `text-embedding-3-small` already returns 1536 and accepts the field. This makes the free `nvidia/llama-nemotron-embed-vl-1b-v2:free` usable for an OpenRouter account without credit. Checked live: 64 inputs of 1,400 Arabic characters in about 2 s, cost 0; similarity 0.86 for an Arabic question against its answer, 0.07 against an unrelated Arabic sentence, 0.34 against the same question in English (still above `RETRIEVAL_MIN_SIMILARITY` 0.3). Both real course PDFs of the owner (14 and 130 chunks) embedded without error. Other free embedders were rejected: `nvidia/nemotron-3.5-embed-8b:free` and `-1b:free` failed with provider errors on full batches, `nvidia/nemotron-3-embed-1b:free` only returns 2048, `liquid/lfm-2.5-embedding-350m:free` only 1024. Vectors from different models cannot be compared, so the model must not change once chunks are stored (re-upload the material after a change).
- **Update (2026-11-10):** HTTP 402 from OpenRouter (no credit left) is a `QuotaExceededError`, as 402 from Deepgram already was: it is not retried, and the job keeps the `quota_exceeded` code instead of `service_unavailable`, so the student is not told to "upload again in a few minutes" when waiting cannot help.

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

## D16 — Quran text import and verse detection (Guard check 3)

- **Source file:** `server/data/quran-uthmani.txt`, the Tanzil Uthmani text downloaded once on 2026-11-04 (options: pause marks, sajdah and rub-el-hizb signs, superscript alefs), committed unchanged with its copyright block; SHA-256 `4b91f9e6…e26f` is pinned in `server/src/guard/quran/tanzil.ts` and checked before every import. `npm run db:import-quran` loads all 6,236 verses; `text_uthmani` is stored exactly as in the file.
- **Basmala:** Tanzil's Uthmani text puts the basmala at the start of verse 1 of every surah except 1 and 9 (e.g. 2:1 begins "بِسْمِ ٱللَّهِ …"). It is stored as given; how verse 1 is displayed is decided with the sacred-text block.
- **Normalisation (matching only, never displayed):** NFKC; remove tashkeel, Quranic marks, small letters and tatweel; drop every alef form; a waw *directly* followed by a superscript alef is the alef's seat and is dropped (صَلَوٰة), while a waw with its own vowel stays (إِخْوَٰن, سَمَٰوَٰت); ى ی ئ → ي, ة → ه, ؤ → و, ک → ك; a word-final وه → ه (so Uthmani with its marks stripped, الصلوة, keys like الصلاة); everything else becomes a space. Dropping all alefs makes the Uthmani and ordinary spellings of very common words (ذلك, هذا, الرحمن, العالمين, إله) identical.
- **Detection:** word-bigram index → per-verse clusters of aligned hits (alignment may drift by 2 words, gaps up to 5 words) → widen to the verse's edges when within 2 words, keeping the variant with the best `verse words × similarity²` → similarity = max(letter similarity, word similarity). Thresholds (G19): similarity ≥ 0.8; a whole verse needs ≥ 3 normalised words, part of a verse ≥ 4 words. Overlapping matches: the one covering the most of the passage most closely wins (`length × similarity²`), which picks the exact verse among near-identical ones (2:136 / 3:84, 26:8 / 26:139).
- **Measured** (`npm run quran:measure`, all 6,073 verses with ≥ 3 normalised words): given exactly 100%; without tashkeel 100%; embedded in a sentence 100%; one word changed (verses of ≥ 5 words) 99.9% (misses 26:36, 27:70, 32:28); about 0.4 ms per search. Verses of 1–2 normalised words are not detected on their own (163 verses, e.g. muqatta'at); a verse of 3–4 words with one word changed is not reported (a quarter or more of it is different).
- **False positives:** none on the 10 ordinary course-text passages in the tests. To re-check on the student material in `samples/` once it exists (`samples/non-quran-text/*.txt` is picked up by the test automatically).

## D17 — Accounts and the interface foundation

- **Token check on the server:** `supabase.auth.getClaims(token)` with the secret key: asymmetric (ES256/RS256) tokens are verified locally against the project's published keys; only `role = authenticated` is accepted. Tested against a real GoTrue with an ES256 key: valid token 200; forged signature, HS256 with the legacy secret, expired token, no token and a Basic header all 401.
- **users row:** created by the sign-up trigger (D15) and again, idempotently, by the auth middleware on each request (Arch §5.2).
- **Interface language (FR-7):** remembered on the device (localStorage) and in `users.interface_lang`. A language chosen on this device wins and is written to the account; on a device with no choice yet, the account's language is applied after sign-in. The language is applied to `<html lang dir>` before the first paint.
- **Forms:** browser validation is off (`noValidate`) because its messages appear in the browser's language; every field error comes from the locale files (NFR-24). Supabase Auth errors are mapped by code to a message that says what happened and what to do.
- **Session (FR-3):** supabase-js PKCE flow with the session persisted in the browser and refreshed automatically; email links and Google sign-in return to the app, which completes the sign-in. A 401 from our API ends the local session.
- **Colours:** muted text `#595959` and raised surfaces `#eaeae8` so every text tier passes 4.5:1 on its surface (NFR-25); negative `#b3261e`.
- **Shell:** signed-out screens use a top bar and a two-column frame whose second column states the four difficulties Mu'een addresses; signed-in screens use the open-plane sidebar, which folds into a 56px top bar and a full-screen menu sheet below 760px (NFR-21).
- **API address:** the client calls `/api` on its own address (Vite proxies it in development; the API serves the built client in production, Arch §11). `VITE_API_URL` stays empty unless the API is ever hosted elsewhere; a value pointing at another origin would be blocked by the browser (found in the Phase 1 check).
- **Local test stack:** auth flows were tested end to end against Supabase's own components in Docker (`supabase/postgres`, `supabase/gotrue` with an ES256 key, Mailpit for email) behind a small gateway mapping `/auth/v1`; Google sign-in needs the real Google client and is not testable locally.

## D18 — Ingestion: extraction, repair, quality limits, chunking (G11, G12, G19)

- **Extraction:** PDF with pdf.js (`unpdf`), line by line; DOCX and PPTX with our JSZip reader (D7). PPTX slides follow the order in `presentation.xml` (not the file names) and include each slide's speaker notes. Images go to the vision model (D3) with the versioned prompt `server/prompts/ocr/v1.md`; an image with no readable text answers `[[NO_TEXT]]`.
- **Arabic repair (FR-16), tashkeel never removed:** control characters (pdf.js gives NUL for unmapped glyphs) removed; presentation forms (U+FB50–FDFF, U+FE70–FEFE) → standard letters by NFKC on those characters only; a line in visual order (many words starting with ة/ى or ending in a reversed «لا», few normal words) is reversed with each mark kept after its letter; marks split from their letter by spaces are re-attached; NFC.
- **Unusable text (FR-17), judged on the raw text before repair:** no letters → `scanned_pdf` (G12; OCR is only for images); unmapped characters > 15 % of letters → `garbled_text`; fewer than 20 letters per page → `scanned_pdf`; stray marks (after two spaces or after another mark) > 15 % of ≥ 20 marks → `garbled_text`. Checked on the generated fixtures: the pdfkit PDF (8 unmapped Latin glyphs among ~150 letters) passes; the Chromium PDF and the image-only PDF are reported. **To re-check on samples/.**
- **Chunking (provisional, G19):** about 1,200 characters with 200 overlap, cut at a sentence end or a space; a chunk never crosses a page or slide; DOCX paragraphs without page breaks are grouped and located as a paragraph range. **To be tuned by retrieval tests on samples/** once real embeddings exist.
- **Steps and resumption:** `extract` (stores chunks without embeddings), `embed` (fills only missing embeddings, 64 per call), `finish`. A retried job resumes after its last completed step and never re-embeds a chunk (CON-6, NFR-28).
- **Duplicates:** an upload whose SHA-256 matches a file already in the same course is refused (`duplicate_file`), so the same file is never processed twice (FR-63).

## D19 — Background jobs and progress (NFR-8, FR-58, Arch §11)

- A student-visible `jobs` table (migration 0012, RLS) holds each job's status, ordered steps, attempts and an error code; pg-boss carries only the job id. The API creates the row and sends the id; the worker runs it; neither calls the other.
- pg-boss queues per job kind with `heartbeatSeconds: 10`, `retryLimit: 3`, exponential backoff. A worker killed mid-job stops sending heartbeats and the job is retried by another worker; tested by `kill -9` during a step — attempt 2 resumed after the completed steps and finished.
- Failure codes: `JobFailure` (e.g. FR-17 reasons) and non-retryable provider errors fail at once; others retry, then fail with `service_unavailable` or `internal`. The document row gets `no_text` or `failed` with the code, translated in the client.
- `GET /api/jobs/:id/stream` (SSE) reads the row every second and sends `state` when it changes, starting with the current state, then `end`; any API instance can serve it and a reconnect simply starts again. The client reads it with `fetch` streaming (EventSource cannot send the Authorization header) and reconnects with backoff. Safari supports fetch streaming since 14.1; not tested here (no WebKit in this environment).
- (The ~20 s demo job used to check the progress display was removed in the final audit: not in the requirements.)
- Storage files left behind when removal fails right after a deletion are queued on an internal `storage_cleanup` queue.

## D20 — Workspaces and uploads

- `PUT /api/workspaces/:id/config` replaces the settings as a whole (UML sequence: PUT …/config). "Not in the past" (FR-51) is checked against the student's own date, from the `X-Time-Zone` header (IANA name) the client sends; hours are 0–16 per day in half-hours (FR-52); week shown Saturday first.
- One file per upload request, so each file has its own progress bar and its own answer; the client uploads two at a time. Type is decided by content (`file-type`), never by name; the client also checks extension and size first so a too-large file is refused before it is sent.
- Storage path `<user id>/<workspace id>/<file id>.<ext>`; the student's file name is kept only in the row. Signed links last 10 minutes; PDF, images and audio open in the browser, PPTX and DOCX download under their own name.
- An unknown workspace and another student's workspace answer the same 404 (FR-5).

## D21 — Agent framework (Arch §5, NFR-31..NFR-33, FR-61)

- One `Agent` interface (`getName`, `getMode`, `run`) and one abstract `BaseAgent` (template method): build the prompt from `server/prompts/<agent>/vN.md` (the shared rules in `_system/v1.md` are inserted into every prompt), call the model through the `LLMAdapter`, parse JSON, validate against the agent's zod schema, then always `guard.check`. An invalid answer is retried up to `maxRetries = 3` times with the validation error appended; then `AgentFailed`.
- Each result carries `agent`, `model` and `promptVersion` (e.g. `summariser/v1`); the orchestrator stores the model and prompt version in `agent_jobs.detail` (NFR-33).
- Agents write only `text`, `verse_ref {surah, ayahFrom, ayahTo}` and `source_quote {chunkId, start, end}` blocks. Only the Guard creates `verse` blocks (text from the verified table) and `quote` blocks (text cut from the cited chunk). An agent that writes a `verse` or `quote` block itself fails validation (G4, NFR-10).
- The Study Planner's output is checked in code against FR-60 (dates from today to the exam, minutes per day within the student's hours, known topics only, no excluded topics) — a violation is an invalid answer and is retried (G18).
- Until Phase 4 every batch agent runs on a stub model (`agents/stubs.ts`) that returns fixed valid data marked "(test data)". `STUB_AGENTS_FAIL=quiz_generator,…` makes the named agents always answer invalid JSON, to exercise FR-61/FR-62.

## D22 — Content Integrity Guard (NFR-9..NFR-11, FR-45..FR-50, G16, G17)

- Four checks in order: `validateSchema`; `resolveReferences` (verse refs → verified text, or removed if the verse does not exist; source quotes → exact text from the chunk, or removed if the chunk is not in the context or the range is invalid); `detectVerseText` (any text block containing verse-like text is split and the text replaced by the verified verse; Arabic quotations — «», "", “”, ﴿﴾ and narration formulas — not found verbatim in a cited chunk are removed with a note, G17); `filterRulingAndGrounding` (personal ruling requests get the fixed FR-48 reply; when grounding is required, an answer must say it is covered by the material and cite only chunks in the context, else the fixed "not in your material" reply).
- Ruling detection: rules first (fatwa words, a personal act in English or Arabic, versus material framing such as "according to the lecture"); unclear questions go to a small classifier model; if the classifier fails the question is treated as a ruling request (safe side).
- Streaming (`GuardStream`): the model writes text with inline markers `[[verse:S:A-B]]`, `[[quote:chunkId:start:end]]`, `[[cite:chunkId]]`, `[[covered:yes|no]]`. Text is released only up to a safe cut (sentence end outside an open marker or quotation, at most 1 500 characters held), and every released piece goes through the same checks.
- Test sets in `server/test/integrity/`: verse samples (exact, without tashkeel, embedded, one word changed), quotations, `rulings.json` (30+ ruling requests, 15+ questions about the material) and `out-of-material.json` (20+). 84 tests, all passing.

## D23 — Processing runs (FR-57..FR-63, G5, G6, NFR-6)

- A run is a `process_workspace` job with three visible steps — wait for the material, organise into topics, generate study content — and one `agent_jobs` row per agent, created with the job so the student sees all seven waiting (FR-58).
- Order: wait until no ingestion/transcription job of the course is queued or running (at most 15 minutes) → Structure Extractor → the six agents that need only the topic tree, in parallel (`Promise.all`); per-topic agents process 4 topics at a time. `AGENTS_SEQUENTIAL=true` runs agents and topics one after another, for the NFR-6 comparison.
- Results are stored as soon as each agent (and each topic) finishes. A failed Structure Extractor stops the run: job failed with `structure_failed`, workspace `failed`, the other agents marked "did not start".
- Incremental (G5): topics keep their ids (the extractor returns the existing id as the key); each topic has a `content_hash` of its chunks, and `topic_generation (topic_id, agent, content_hash)` (migration 0013) records what each per-topic agent last generated from. Only topics with no row or a changed hash are regenerated. Generated glossary terms are replaced, the student's own terms kept; a new quiz is added, older quizzes and attempts kept; a new plan version becomes current. A retried or resumed run skips completed agents and completed topics (NFR-28).
- Retry (FR-62): `POST /api/jobs/:id/retry` with the agent's job id. Only a failed agent that actually ran can be retried (an agent that never started is redone by building again). The run job is reopened and the agent alone is queued on `agent_retry`; retrying the Structure Extractor also runs the agents that did not start. Temporary provider errors are retried up to 3 times inside the run before an agent is marked failed.
- `POST /api/workspaces/:id/process` answers 202 with the job id; a run already queued or running is reused; archived courses and courses without readable material are refused (409). The same service call is what the transcription job will use after a transcript is saved (G6).

## D24 — Batch agents, Phase 4 (FR-29..FR-38, FR-42, FR-59, FR-72, G5)

- Prompts are now v2 (v1 kept, NFR-33). Every agent's rules that a schema cannot express are checked in code and a violation is retried (FR-61): both languages present (summaries, key concepts, quiz explanations), model answers in Arabic only, every quiz has MCQ, short-answer and flashcard questions with distinct options, glossary terms come from the chunk they name.
- **Structure Extractor:** chunks and topics are sent as short aliases (`c12`, `t3`), never as UUIDs, so the model cannot mistype an id and an unknown one is rejected. A chunk may belong to no topic (title slides, contents). Large courses go in batches of 150 chunks (about 200 characters of each); each batch sees every topic known so far and may continue it; the answers are merged in code. Topics are ordered by the first chunk they cover; a chapter's time is the sum of its topics'. New topics with no material are dropped; existing topics are always kept (completion marks, G5). Excluded topics stay in the tree, marked (`topics.priority`, which is the one place FR-55 is stored; the `study_configs` id arrays are not used).
- **Study time and depth (FR-53):** the extractor estimates minutes at a normal pace; the Planning service scales them by depth (quick review ×0.5, standard ×1, deep ×1.5), so changing the depth and regenerating the plan needs no new extraction.
- **Depth in the other agents:** summary length (60–120 / 120–250 / 250–450 words per language), quiz size and level (4+1+3 / 6+2+4 / 8+4+6 MCQ + short + flashcards), writing questions (1–2 / 2–3 / 3–5).
- **Terminology:** the term is stored exactly as the material writes it, tashkeel included, found by matching normalised words in the chunk; a term not in the material is dropped. Terms already in the course glossary are given to the model and dropped again in code; saving takes a per-course lock so topics processed in parallel cannot add the same term twice. Each topic's terms also become a flashcard deck (`quizzes.source = 'glossary'`, FR-36); an unused deck is replaced when terms are regenerated, a used one is kept with its attempts.

## D25 — Resource Finder and the search adapters (FR-64, FR-65, CON-6, NFR-27)

- The Resource Finder is one agent with two prompts: it writes one Arabic and one English query from the topic's title, its key concepts if known and the beginning of its material (it does not wait for the Summariser: the six agents stay parallel, Arch §5.3), searches YouTube (videos) and Tavily (articles) once per language each (4 searches per topic), then the model scores the results **by number**. Titles, links and languages always come from the search services, never from the model. Results scored below 0.4 are dropped; at most 3 per kind and language are kept.
- The language label is taken from the result's own text (Arabic if at least a third of its letters are Arabic), not from the query.
- YouTube `search.list` costs 100 of the 10 000 daily units: 2 per topic, so about 50 topics a day on the free quota. A `quotaExceeded`/`dailyLimitExceeded` answer, and Tavily 432/433, become a `QuotaExceededError` (code `quota_exceeded`): not retried, the adapter sends nothing more for an hour, the Resource Finder is marked failed with "The daily search limit is used up. Retry tomorrow.", and the other agents' results are kept (NFR-27). 429 and 5xx are retried with backoff; timeouts 15 s (YouTube) and 20 s (Tavily).
- Results are stored per topic and replaced only when the topic's material changes; viewing never searches (FR-65).

## D26 — Planning service and plan regeneration (FR-54..FR-56, FR-60, FR-76, FR-77, G18)

- `services/planning/planningService.ts` is deterministic: it lists the free minutes of every day from the student's today to the exam (no days without an exam date; minutes of sessions already completed today are taken off), the time of each remaining topic at the chosen depth, and what fits: priority topics first, then teaching order; a topic that does not fit is skipped and a later smaller one may still fit (FR-77). The agent gets this frame and only arranges the sessions.
- Every plan is checked: dates from today to the last day; per-day total ≤ that day's free minutes; activities add up to the session; no unknown, excluded or completed topic; every topic that fits is scheduled and the sessions give at least the minutes they need; no other topic starts before all priority topics have started; the preferred learning style gets the most minutes (FR-54). Any violation is invalid output and the agent is asked again with the reasons.
- The planner studies leaf topics with material (a chapter is studied through its topics). "Today" is the student's date sent with the request (`X-Time-Zone`), stored with the planner's job.
- A plan stores what it needed and what was available and the topics left out; the course page warns and suggests a lighter depth, more hours or excluding low-priority topics (FR-77). If nothing can be scheduled, no model is called.
- `POST /api/workspaces/:id/plan` runs a plan-only job (`plan_workspace`, one Study Planner row) for FR-56 and FR-76: a new version becomes current, earlier versions are kept, completed sessions of the current plan are carried into the new one as completed, completed topics are not scheduled again, the exam date is not moved. The course page offers it when the settings changed after the plan was made, or when planned sessions passed uncompleted.

## D27 — Development without keys, and the Phase 4 checks

- `USE_STUB_AGENTS=true` (development only) runs the batch agents on stub data (`agents/stubs.ts`), still through BaseAgent, the code checks and the Guard. The default is the real models.
- `npm run measure:processing -- <course id> [parallel|sequential|both]` times a full run of a course with the configured models, clearing the course's generation marks first so every agent does all its work, and prints each agent's time and whether NFR-6 is met.
- `npm run verify:generated -- <course id>` checks a processed course in the database: every studied topic has sources, a bilingual summary, key concepts, resources in both languages and of both kinds, a quiz and writing questions; the course has glossary terms; the current plan obeys FR-60; and no text block of any generated content contains Quran verse text (only verified `verse` blocks may).
- **NFR-6 times: not measured yet** — this environment has no OpenRouter, YouTube or Tavily keys and no `samples/`. With stub models the run of a small course took 12.8 s in parallel and 30.9 s sequentially; that only shows the mechanics, not real model times.

## D28 — The study environment (Arch §4.2; FR-16, FR-28..FR-37, FR-50, FR-74, FR-75)

- **Shell.** The study environment has its own editor-like frame instead of the app sidebar: a 48px top bar (product mark, Courses › course name as the h1, Course setup, language, menu), the topic tree (272px), the topic's content on the white sheet (text column up to 760px), the tutor panel (336px) and a 32px status bar. Below 1100px one pane at a time with a Topics / Study / Tutor bar at the bottom (NFR-21). Routes: `/workspaces/:id` (opens the last topic, or the first), `/workspaces/:id/topics/:topicId?tab=…&at=…`, `/workspaces/:id/setup`. A course that has not been built opens on its setup, with three steps that show their real state (NFR-23). The screen is a lazily loaded chunk (18 KB gzipped); measured 0.87 s from navigation to readable topic text on the production build locally (NFR-1).
- **Style.** The app style dealt in Phase 1 (Achromatic ledger, seed 1737063322) is kept. Face: the stone ground; the one data hue (#1d5fbf) marks progress (studied marks, the completion bar) and the dotted underline of glossary terms. Signature elements: the sacred-text block and the underlined terms. Taste lint: 0 FAIL; the inspector: 0 FAIL with two warnings kept on purpose — a third typeface (Amiri Quran, used only for verses, FR-50) and the editor pane's empty space below short text.
- **Arabic text.** Material is shown exactly as extracted, in Noto Naskh Arabic at 21px / 2.05 so tashkeel stays clear (NFR-20). The Arabic normaliser moved to `shared/` so the client underlines glossary terms with the server's matching (tashkeel ignored, a joined و ف ب ك ل allowed, the longest term wins).
- **Verses.** Verse blocks (from the Guard) are set in Amiri Quran (OFL, `@fontsource/amiri-quran`) on a quiet tone with a rule and the reference ("Al-Faatiha 1:2" / "سورة الفاتحة، الآية 2"; surah names from the Tanzil metadata, CC BY 3.0). Verses that the material itself quotes are found by the server with the Guard's verse detector when a topic is opened (consecutive ayahs merged) and shown in the same face with their reference, their words unchanged; the ornate brackets around them are styled with them. Quote blocks name the file and place. A selected passage is passed on without the references the page adds.
- **Term popover.** One popover for the page, from the course glossary loaded with the tree: hover on a mouse (closes 180 ms after leaving), tap or click or keyboard to pin it, Escape returns focus. Measured 57–132 ms; no request (FR-33, NFR-5).
- **Glossary.** Course-wide, searchable (Arabic by the normalised form, English by text), by this topic or the whole course grouped in tree order; each place links to the Source tab, which scrolls to and briefly marks that chunk. Manual terms (G8): the term and optional notes in simplified Arabic and English, optionally linked to the current topic; duplicates (whatever their tashkeel) are refused; marked "Added by you".
- **Resources.** Videos with YouTube thumbnails (a missing thumbnail leaves the plain tile) and articles with their site; language label in the interface language; opened in a new tab; read from the database only (FR-65).
- **Practice tab** shows how many questions, flashcards and writing questions are ready; answering them comes with the assessment phase. **Tutor panel** says what the tutor will do and holds a selected passage; it is built in Phase 6.
- **Progress.** Topics can be marked studied and unmarked (FR-74). The status bar shows "x of y topics studied" over the studied, not-excluded leaf topics, and the schedule as: no plan / behind (sessions dated before today not completed) / ahead (sessions dated after today completed) / on schedule — the full schedule logic comes with the plan screen (FR-75).

## D29 — On-demand agents: explanations, the tutor, writing practice (Arch §9.3–9.5)

- **Streaming format.** The Simplifier and the Tutor write plain text with markers (no JSON), streamed: `[[covered:yes|no]]` first, then `[[lang:ar]]` and the simplified-Arabic part, then `[[lang:en]]` and the English part, with `[[verse:…]]`, `[[quote:…]]` and `[[cite:<chunk id>]]` as before. The Guard's streaming mode now tracks the section, so each checked segment reaches the client as `{section, blocks}` over Server-Sent Events (POST with a streamed response; the client reads it with fetch). Consecutive text pieces of one language are joined. The model stops when the student closes the page.
- **Retrieval service** (`services/retrieval`): `findRelevant(scope, query)` embeds the query and calls `match_chunks` (own rows, the workspace, optionally one topic) and keeps chunks at or above the relevance threshold; `around(chunk)` returns a passage's own chunk and its neighbours.
- **Relevance threshold (G19, FR-68):** `RETRIEVAL_MIN_SIMILARITY`, default **0.30** cosine similarity, a starting value for `text-embedding-3-small`. **Not yet measured on `samples/`** (no keys here); to be tuned there and recorded. It is a setting so tuning needs no code change.
- **Explaining a passage (FR-27, FR-28, FR-30, FR-31, FR-63).** Selecting text in the Source tab and choosing "Explain this passage" opens the Explanation tab: the original passage on top (with any verse it quotes in the sacred-text style), the simplified Arabic and the English side by side under it as they stream in. Context: the passage's chunk, its neighbours and up to 6 related chunks of the course. Stored in `explanations` with `rich_text = {ar, en}` (each a RichText array) and cached by a SHA-256 of the passage with spaces normalised: the same passage is never explained twice.
- **The tutor (UML Figure 3; FR-48, FR-66..FR-71).** Order of steps: ruling check (the Guard's rules, then the classifier) → fixed reply, no model call; retrieval of up to 6 chunks (this topic only when the student ticks it) → nothing above the threshold gives the fixed "not covered" reply; the Tutor answers from the chunks and the last 6 turns. If the model says it is not covered, or claims an answer but cites none of the material (Guard check 4b), the fixed "not covered" reply replaces what was streamed. Citations become document + page/slide/time and open that place in the Source tab. Both messages are saved in `chat_messages` (content `{question}` / `{answer: {ar, en}, kind}`).
- **Writing practice (FR-38..FR-44).** The Writing Coach's evaluation mode is one JSON answer checked by BaseAgent and the Guard: language (summary + corrections: kind, the student's own words, the suggestion, explanations in simplified Arabic and English) and content (summary + points: correct / missing / not in the material, with both explanations), and "improvement" exactly when there is a previous attempt (checked in code). A correction that does not quote the student's words is dropped. Material: the question's topic chunks most like it, plus related chunks elsewhere. Every attempt is kept with a link to the previous one; the view shows the history, the feedback, the student's answer beside the model answer, and Revise.
- **Stub mode** (`USE_STUB_AGENTS=true`) now covers the on-demand agents (fixed bilingual text with citations, streamed in small pieces) and the ruling classifier ("not a ruling"; the Guard's own rules still apply).
- Measured locally with stub models (not real ones): first words of an explanation 0.49–0.51 s (NFR-4 limit 5 s), of a tutor answer at most 0.19 s (NFR-7 limit 4 s).


## D30 — Lectures: transcription, live recording, transcripts (Arch §9.1–9.2, Figure 6)

- **Low-confidence threshold (G19, FR-26, NFR-12): 0.75**, provisional. A segment is uncertain when the mean confidence of its words is below it. Not yet tuned: there are no recordings in `samples/`. Re-check with `npm run measure:transcription` (it reports how many segments fall below it) and adjust here.
- **Segments.** The Transcriber groups Deepgram's words into segments at a pause of 0.8 s or more, at a sentence end once a segment has 4+ words, and at 30 words or 20 s. Consecutive segments become chunks of about the usual chunk size, never splitting a segment; a chunk's location is `{kind: 'time', value: start, to: end}` (FR-23).
- **One transcript per recording, made from the whole audio.** Both uploaded and live recordings are transcribed by the same batch job (ffmpeg → FLAC → Deepgram pre-recorded API). Live text is only for following the lecture as it happens (FR-20); when the student stops, the joined audio is transcribed as one file. So the saved transcript has one time base and no gap, whatever happened to the connection (NFR-26: "transcribed in batch, so the transcript has no gap"). Figure 6 step 10 ("timestamped segments with confidence") is produced by this job a few seconds after the stop.
- **Live audio held on the device, then in the database.** The browser records ~1 s chunks (MediaRecorder, 24 kbit/s: one hour ≈ 11 MB, under MAX_UPLOAD_MB), stores each in IndexedDB before sending it, and deletes it only when the server acknowledges it. The server stores each chunk in `live_chunks` (by recording and sequence number) before acknowledging, so a reconnect can land on any API instance (NFR-34). Stop: all chunks acknowledged → the server joins them in order, refuses a gap, stores the file in Storage, deletes the chunks and queues `transcribe_recording` (then ingestion and a processing run, G6).
- **Protocol (`/api/live`).** First message `hello {token, workspaceId, recordingId?, mime, permissionConfirmed, fileName}` (the token is never in the URL); `ready {recordingId, maxSeq}`; binary frames = 4-byte sequence number + chunk; `ack {seq}`; `text {text, final}`; `notice live_text_unavailable` (recording continues); `stop` → `saved {recordingId, jobId}`. A chunk not acknowledged within 10 s, or the browser's `offline` event, counts as a dropped connection; the client reconnects with backoff up to 10 s and resends whatever is still on the device (the server ignores chunks it already has).
- **Resuming the live text.** A reconnected socket starts a new decoder primed with the container header cut from chunk 0 (WebM: before the first Cluster; MP4: before the first `moof`), so later chunks decode without repeating the first second. ffmpeg runs with small probing (`-probesize 8192 -analyzeduration 0`) so text starts within the NFR-2 limit.
- **Reload.** A recording interrupted by a reload or a closed tab stays in IndexedDB; opening the recorder (a notice in the material list points there) uploads what was recorded and saves it. The MediaRecorder itself cannot survive a reload, so at most the second being recorded at that moment is lost; recording then starts again as a new lecture.
- **Keeping the page alive.** Screen Wake Lock while recording (re-acquired when the page is visible again). On iPhone, where a page in the background is suspended, the recorder says so before starting and warns after the page was hidden. Leaving the page asks first; a confirmed leave stops and saves.
- **Correction (G9).** Correcting a segment updates it, marks it `edited`, and rebuilds the chunk around its midpoint from its segments and re-embeds it, keeping the chunk's id (and its topic link). The embedding is made first, so a failed embedding changes nothing (503, try again). Agents are not re-run.
- **Transcript view.** Arabic segments are laid out right to left even in the English interface, so the time sits beside the start of its sentence. Clicking a segment (or its time) plays from its start through a signed link fetched on first play and again when it expires (NFR-16). Search ignores tashkeel and punctuation. A citation or a Source-tab place with a time opens the transcript at that time and plays. A passage selected in a transcript is explained in a dialog; the server finds its topic from the segment's chunk.
- **NFR-3 measured without the real provider:** for a generated one-hour recording, ffmpeg took 9.7 s and the local stand-in 3.5 s (13.2 s). Deepgram's own time must be measured with a real key and the longest sample (`npm run measure:transcription`); its pre-recorded API typically takes well under a minute for an hour of audio.
- **ffmpeg in deployment:** `railpack.json` (apt package) and `nixpacks.toml` install it on Railway; `FFMPEG_PATH` overrides the program; the worker logs the version or an error at start.

## D31 — Progress, schedule status and replanning (FR-55, FR-56, FR-74..FR-77, FR-9)

- **Completion** counts the studied topics: leaf topics with material of their own that are not excluded. The status bar, the plan view and the course list use the same SQL (`services/planning/progressSql.ts`).
- **Behind** (as specified): sessions of the current plan dated before the student's today that are not complete. **Ahead**: nothing behind, and at least one session dated after today already complete. Otherwise **on schedule**; no plan → none. "Today" is the student's date from their time zone (X-Time-Zone).
- **Sessions and topics** are marked complete separately (FR-74); both can be undone.
- **Priorities are study settings.** Changing a topic's priority (from the tree or the plan view; a chapter sets all its topics) marks the plan as made with older settings, like any settings change, so the student is offered to regenerate it (FR-55, FR-56). Excluded topics are not counted in completion and are never planned.
- **Replanning** (FR-76) regenerates the plan from today to the same exam date; completed sessions are carried into the new plan and completed topics are not planned again (existing Planning service, D25/D27).
- **Not fitting** (FR-77): the warning lists the topics left out and offers the two suggestions as actions — switch to quick review, or go to the topic priorities to exclude low-priority topics — then regenerate.
- **Plan & settings view** (Arch §4.2) is its own page of the course: facts (exam, completion, schedule), the alerts above, the dated sessions (today highlighted, past ones folded, missed ones marked), topic priorities, the study settings and export. After the first build, the setup page points there for the settings.

## D32 — Plan export (FR-78)

- **PDF** with PDFKit. Arabic text uses Noto Naskh Arabic (SIL OFL, `server/assets/fonts`), shaped by fontkit (joining forms and tashkeel positioning); Latin text and digits use the PDF's built-in Helvetica. PDFKit has no bidirectional layout, so `planExport.ts` does a small bidi pass per line: runs of Arabic, of Latin/digits and of neutrals (which take the direction around them, mirrored when right to left), placed in visual order; each line's base direction is its first strong character, like `dir="auto"`, so an English topic title in an Arabic plan stays left to right. All runs share one baseline. The document is in the interface language (`services/export/exportText.ts`).
- **iCalendar** (RFC 5545): one **all-day** event per session — the plan has dates and minutes, not times of day — titled with the session's length and the course, with the topics and the reading/video/practice minutes in the description; `TRANSP:TRANSPARENT` so it does not block the calendar; CRLF lines folded at 75 octets; text escaped. Validated by parsing with ical.js in the tests (the same structure Google Calendar and Apple Calendar import).
- `GET /api/workspaces/:id/export?format=pdf|ics&lang=ar|en`; the file name carries the course title (RFC 6266 `filename*`).

## D33 — Completeness pass (Phase 9.1)

- **Account deletion (FR-6)** is `DELETE /api/me`, confirmed by typing the account's email address (in the Account page dialog and checked again on the server). The server lists the student's Storage files, deletes the Supabase Auth user with the admin API (the `public.users` row and every student table cascade from it), then removes the files; files Storage cannot remove at that moment go to the background cleanup queue. If Auth refuses, nothing is deleted and the student is told to try again. The session then ends on the device only (the account no longer exists on the server).
- **Hadith in the material (FR-50).** A quotation in the student's own text is shown in the sacred-text style when it follows an attribution to the Prophet ﷺ (رسول الله، النبي، ﷺ، صلى الله عليه وسلم، الحديث) closely in the same sentence, or is followed by its collection (رواه / أخرجه). Positions only; the text is never changed. Verses keep the Amiri Quran face; hadith use the text face, bold, on the same tinted ground, with the label "Hadith, as in your material".
- **HTTPS (NFR-13).** With `NODE_ENV=production` the API redirects plain-HTTP requests (as reported by the hosting proxy) to HTTPS with 308 and sends `Strict-Transport-Security`; local development stays on http://localhost.
- **One module per agent (NFR-31).** `server/src/agents/` has a file per agent (structureExtractor, summariser, terminology, resourceFinder, quizGenerator, writingCoachQuestions and writingCoachEvaluator — the Writing Coach's two modes —, studyPlanner, simplifier, tutor, transcriber), all behind `Agent`/`BaseAgent`; `batchAgents.ts` and `onDemandAgents.ts` only re-export them.
- **Use cases (UML Figure 1)** were each walked in the UI: sign in or register, manage course workspaces, configure study preferences, follow plan and track progress (replan schedule), take quizzes and flashcards, look up a term, export study plan, upload course material, record a live lecture (confirm lecturer permission), upload a lecture recording, generate study environment, explain a passage, practise exam writing, ask the tutor.

## D34 — UI polish pass (Phase 9.2)

- **How screens were reviewed.** An automated walkthrough visits every screen and state in both languages at 1440 px and 360 px, measures WCAG AA contrast for every visible text element against its effective background, checks for horizontal scroll and page errors, and saves screenshots; the taste inspector runs on self-contained snapshots (CSS inlined, as it cannot sign in).
- **Phone frame.** The three panes are positioned containers, so nothing inside a scrolling pane can extend the page; the page never scrolls behind the fixed frame.
- **Titles** of app screens are 24 px on phones in both languages (30 px Arabic on wider screens for the marks).
- **No study time.** When the plan has no available minutes at all, the warning says that no study hours are set and points to the settings, instead of the generic "does not fit" wording.

## D35 — Rate limits (Arch §5.1 "validation · rate limit", §14 "adapters apply rate limits")
- **Adapters:** each external service adapter starts at most N requests per minute and lets further calls wait in order (`server/src/adapters/rateLimit.ts`). Defaults: OpenRouter 120, YouTube 30, Tavily 30, Deepgram files 30 (`*_REQUESTS_PER_MINUTE`). A live Deepgram stream is never held back (it would delay live text, NFR-2). The limiter holds no student data, so the API stays stateless (NFR-34).
- **Per student:** costly actions are limited per minute, counted in PostgreSQL (`rate_limits`, RLS) rather than in memory (NFR-34). AI answers (explain, tutor, writing feedback) 20, uploads 30, starting a build/plan/retry 10 (`STUDENT_*_PER_MINUTE`). A refused request gets 429 `rate_limited` with Retry-After, and the screen says to wait a moment. Reading is not limited.
- **Why these numbers:** well above what a student does by hand (a tutor answer takes several seconds to stream), but low enough that a stuck script or double-submitting client cannot run up the model bill.

## D36 — Exact retrieval within the student's workspace (FR-41, FR-68)
- The approximate HNSW index on chunk embeddings is dropped (migration 0016). Postgres searched it before filtering by workspace, so with many other students' similar chunks the tutor could find none of the student's own. Retrieval is now an exact scan of the student's own chunks through the (workspace_id, user_id, topic_id) index: a course has hundreds to a few thousand chunks, so the scan stays well under the NFR-4 budget.

## D37 — Audit decisions on inputs
- **M4A brands (FR-12):** an MP4 container whose tracks are all sound is accepted as M4A, whatever its brand (`M4A `, `mp42`, `isom`); one with a video track is refused.
- **Resource Finder (FR-64):** search queries are written from the topic title and its material only. The Summariser runs at the same time (Arch Figure 4), so its key concepts are not an input. Prompt `resource_finder/queries/v2.md`.
- **Live text confidence (UML Figure 2, FR-26):** every live piece carries its confidence; the server flags it below the transcript threshold (0.75, D30), and the recorder marks it.

## D38 — Documented limits and readings (final audit)
- **NFR-31, two agents without `BaseAgent`.** The Transcriber calls the speech-to-text service, not a language model: there is no prompt to version and no model text to check, so it implements `Agent` directly (its provider and model are recorded like a model, NFR-32). The Resource Finder is two `BaseAgent`s (query writer, ranker), whose model output both pass the Guard; the search itself returns only links and titles from YouTube/Tavily, never model text. Each is still its own module behind the common interface.
- **FR-45/FR-50, verses in the material.** The Source tab and transcripts show the material's own words; a passage that matches a verse (D-guard thresholds) is shown in the sacred style with its reference, exactly as the material has it (FR-45 allows "exactly as it appears in the uploaded material"). A typo in a slide, or a recognition error in a transcript, stays the student's material and is not replaced; transcript words recognised with low confidence are flagged (FR-26). Text written by a model never reaches the student as a verse except as the verified text (Guard checks 2–3).
- **FR-47, hadith detection.** Hadith in the material are recognised by an attribution to the Prophet ﷺ close before a quotation, or a collection named after it (D33). A hadith quoted without either is shown as ordinary text (never altered either way); model output keeps only Arabic quotations found verbatim in the cited material (G17).
- **UML Figure 3, saved exchanges.** The figure ends a ruling request or a "not covered" question with the fixed reply. Both the question and that reply are also saved in the chat history, because FR-70 keeps the conversation of the workspace; the reply itself is exactly the fixed one.

## D39 — Additions removed (final audit, owner's decision)
The owner decided that nothing outside the requirements document stays. Removed:
- the demo job (migration 0018);
- the About page and the "page not found" page: an unknown address, or a course that is not the student's, leads to the course list; NFR-36's statement stays on sign-up and behind the status bar's study-aid button;
- the Background work panel (each file, build and plan shows its own progress, NFR-8);
- typing the email to delete the account (a plain confirmation, FR-6);
- flashcard rounds ("I knew it / still learning") and the card-source filter: cards are shown one by one with previous/next (FR-36, FR-72);
- the one-click "switch to quick review" and the jump to priorities from the "does not fit" warning, which still suggests both (FR-77);
- the list of earlier explanations: the Explanation tab shows the passage just explained, and the same passage is answered from the store (FR-63);
- next/previous between transcript matches: search highlights the matches, gives their number, and Enter shows the first (FR-25);
- archived courses being read-only: archiving files a course under Archived and nothing else (FR-10);
- the four-week plan without an exam date: the plan runs up to the exam (FR-51), and without one the student is asked to set it.
Kept as developer tooling, not product (owner's decision): stub mode (`USE_STUB_AGENTS`) and the verify/measure scripts.

## D40 — Public landing page (owner's request, 2026-11-22)

The SRD has no landing page; the owner asked for one. `/` shows it to signed-out visitors and the course list to signed-in students, so no route of the SRD changes. It adds no function: it explains the existing features and links to sign-up and sign-in. The demo passage is a fixed, hand-written sample (Ibn al-Salah's definition of the sahih hadith and the meanings of its terms), not AI output, and contains no Quran or hadith text. No component library was added (shadcn/ui would mean moving to Tailwind and rewriting every screen); the existing tokens and CSS are kept.
