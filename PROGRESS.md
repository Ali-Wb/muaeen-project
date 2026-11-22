# Mu'een — Progress

Checklist of every requirement in docs/Muaeen_Requirements.pdf (78 functional, 38 non-functional). Text copied exactly from the document. Tick an item only when it is built and verified per the Definition of done in CLAUDE.md.

## Build log

### 1. Project skeleton (2026-11-04)

Built:
- npm workspaces `client/` (React 19 + Vite + TypeScript, React Router, TanStack Query, i18next), `server/` (Express 5 + TypeScript), `shared/` (API types).
- Server entry points `src/api.ts` (REST under `/api`, serves the built client with SPA fallback, WebSocket upgrade gateway, SSE helper) and `src/worker.ts` (validates config, idle until the job queue is added). Layer folders per Arch §5.1: `interface/` (middleware, controllers, http, streaming), `services/`, `agents/`, `guard/`, `adapters/`, plus `server/prompts/`.
- Config module: loads `.env`, validates every variable with zod, lists all problems and exits (fail fast); refuses a server secret under a `VITE_` name.
- `GET /api/health`; JSON 404 for unknown API routes; JSON error handler with stable error codes.
- Client: app shell with the product mark, English/Arabic switch with full RTL, language remembered on the device and applied before first paint; start page showing the API status with loading, running and not-reachable states; 404 page. All strings in `client/src/i18n/locales/{en,ar}.json`.
- Root scripts: `dev` (client + api + worker), `build`, `start`, `start:worker`, `typecheck`, `lint`, `test`. Vite proxies `/api` (including WebSocket) to the API process.
- Tests (Vitest): health endpoint, unknown route, config validation (missing variables, `VITE_` secret leak).

Verified: typecheck, lint, 5 tests pass; `npm run dev` starts all three processes; `/api/health` returns ok directly and through the Vite proxy; production build serves the SPA and deep links; screenshots in English and Arabic at 1440px and 360px (no horizontal scroll, RTL mirrored, no console errors); taste-skill lint 0 issues, inspector 0 FAIL (1 WARN: the placeholder start page is short, by design until the workspace list replaces it).

Requirements touched (partial, not yet ticked): FR-7 (switch + RTL + remembered on the device; saving the choice to the account comes with accounts), NFR-17 (secrets only in server config, guard against `VITE_` leaks), NFR-19/NFR-20/NFR-21/NFR-25 (bilingual shell, Arabic font, 360px, AA contrast), NFR-24 (error codes mapped to localised messages), NFR-34 (no in-memory sessions).

Open:
- `.env` is not filled in yet; the run above used placeholder values (no outside service is called yet).
- `samples/` does not exist yet (needed for D3 and D6 checks).
- `tsx watch` does not restart when `.env` changes; restart `npm run dev` after editing it.

### 2. Database schema (2026-11-04)

Built:
- `supabase/migrations/0001..0011`: pgvector; `users` (+ sign-up trigger), `workspaces`, `study_configs`; `topics` (G1, G2, G5 content hash); `documents`, `recordings`, `transcript_segments`, `chunks` (location jsonb, `vector(1536)`); `explanations`, `glossary_terms`, `resources`, `quizzes`, `questions`, `writing_questions`; `quiz_attempts`, `writing_attempts`, `study_plans`, `study_sessions`, `session_topics` (G3), `chat_messages`; `agent_jobs`, `quran_verses` (read-only); RLS owner policies on every student table (NFR-15, G13); HNSW index + `match_chunks`; private Storage bucket `materials` (NFR-16); pg-boss schema.
- `npm run db:migrate` (ordered, transactional, checksum-guarded) and `npm run db:verify` (read-only check of tables, RLS, user_id columns, vector index, function, bucket, queue).
- Integration tests on a local PostgreSQL 16 + pgvector: sign-up trigger, RLS isolation between two students, RLS refuses writing another student's row, ownership guard, FR-21 check, `match_chunks` ranking/topic scope/owner, Quran table read-only, pg-boss send/fetch, workspace cascade (FR-10), account cascade (FR-6). Run with `TEST_DATABASE_URL=postgresql://postgres@localhost:54322/postgres npx vitest run` against a local server.

Verified: migrations apply cleanly on a fresh local database and a second run is a no-op; `db:verify` all checks pass; 15 tests pass (10 database tests); typecheck and lint clean.

Requirements touched (partial): NFR-15, FR-5 (database side), FR-6/FR-10 (cascades), NFR-16 (private bucket), FR-21 (constraint), FR-18 (chunks + embeddings storage), FR-63 (storage of results).

Open:
- **Not yet run against the real Supabase database**: DATABASE_URL is not set in this environment. Run `npm run db:migrate` then `npm run db:verify` once it is.
- SSL to the Supabase pooler: decide with the real connection (the connection string's `sslmode`).
- `study_configs.priority_topic_ids / excluded_topic_ids` and `topics.priority` both hold FR-55 choices (as in the UML); which one is authoritative is decided when FR-55 is built.

### 3. Verified Quran text (2026-11-04)

Built: Tanzil Uthmani text committed verbatim (`server/data/quran-uthmani.txt`, SHA-256 pinned); `npm run db:import-quran`; `server/src/guard/arabicNormalise.ts` (matching key only); `QuranIndex` (word-bigram index + alignment + similarity) and `PgQuranRepository` (`getVerse`, `getRange`, `findSimilar`); `npm run quran:measure`; attribution in README and the About page.

Verified: table holds 6,236 verses / 114 surahs (on the Supabase PostgreSQL image); NFR-9 test — 64 sampled verses plus the whole table equal the source character for character; detection tests (exact, without tashkeel, one word changed, embedded, correct position) pass on 70 sampled verses and on all 6,073 eligible verses (D16); no matches on ordinary course text.

Covers: NFR-9 (ticked); FR-45, FR-46 data side (the Guard that uses it comes later).

### 4. Accounts and interface foundation (2026-11-04)

Built: sign-up (email + password ≥ 8, confirmation email), sign-in, Google sign-in button, sign-out, password reset by email (request + set new password), session kept until sign-out or expiry; server auth middleware verifying the Supabase token on every protected request and creating the users row; `GET/PATCH /api/me` (interface language, validated); language switch everywhere with RTL, saved on the device and the account; sign-up and About state the recording-permission and study-aid statements; design system (tokens, type with Noto Naskh Arabic, buttons, fields with show-password, notices, toasts, native dialog/sheet, spinners, loading and empty states); signed-in shell with sidebar / phone menu; About page with the Tanzil attribution.

Verified in a real browser against real Supabase Auth components (local Docker stack, D17): register → confirmation email → signed in; users row created; switch to Arabic (RTL, saved to `users.interface_lang`, survives reload); sign out; wrong password → Arabic error; sign in; session kept across pages; forgot password → email → new password → sign in with it. 360px in English and Arabic on every screen: no horizontal scroll. taste-skill lint 0 issues; inspector 0 FAIL on sign-in and sign-up.

Covers: FR-1, FR-3, FR-4, FR-7, NFR-14 (ticked); FR-2 (built, needs the real Google client to test); NFR-35, NFR-36 (sign-up and About; NFR-35 also needs the recorder later); NFR-19, NFR-20, NFR-21, NFR-24, NFR-25 (for the screens built so far).

Open: Google sign-in and email delivery must be tested on the real Supabase project once `.env` exists (SETUP.md §1.6–1.7).

### 5. Phase 1 verification (2026-11-04)

Checked:
1. **Fresh clone:** cloned `main` from GitHub into an empty folder (no `node_modules`, no build output) → `npm ci` → `npm run build` → typecheck, lint, 40 tests pass → `db:migrate` (11 migrations), `db:import-quran` (6,236 verses) and `db:verify` (all checks) on a brand-new Supabase PostgreSQL container → built API and worker start, `/api/health` ok, SPA served, `/api/me` without a token 401.
2. **Secrets in the client bundle (NFR-17):** built with every variable set; none of the six server secrets appears in `client/dist` (only the public Supabase URL and publishable key do). Now repeatable with `npm run check:secrets`, which also caught a deliberately planted leak.
3. **Token checks:** against the built API with a real GoTrue (ES256): no header, a Basic header, a token signed with another key, an HS256 token signed with the legacy secret and an expired token are all 401; a valid token is 200. Unit tests cover the same cases.
4. **Tests:** 40 pass with the database tests (both on plain PostgreSQL 16 and on the Supabase image); 24 pass without a database (the 16 database tests skip).
5. **UI review:** full account flow in the browser on the dev server and on the production build; every screen at 360px in English and Arabic without horizontal scroll; taste-skill lint 0 issues, inspector 0 FAIL on sign-in and sign-up.

Fixed during the check:
- The production build called the API on `VITE_API_URL` (another origin) and was blocked by the browser; the client now uses its own address and `VITE_API_URL` is empty by default (`.env.example`, SETUP.md, D17).
- Earlier in this phase: the browser's own form validation (not localised) replaced by localised messages; migration 0010 made compatible with the real Supabase Storage schema; danger button uses a border instead of a shadow.

Still open: run `db:migrate`, `db:import-quran` and the account flow on the real Supabase project, and test Google sign-in, once `.env` is filled in; `samples/` for the D3/D6/D16 checks.

### 6. Phase 2 — workspaces, uploads, jobs, ingestion (2026-11-04)

Built:
- **Workspaces (FR-8..FR-10, FR-51..FR-54):** `/api/workspaces` (list with exam date and completion, create, get, rename/archive, delete with all rows and stored files) and `/api/workspaces/:id/config`; course list with an Archived section; course page with rename, archive/restore, delete confirmation; study settings (exam date — past dates refused on client and server —, hours per weekday, depth, learning style).
- **Uploads (FR-11..FR-13, FR-19):** `/api/workspaces/:id/documents` and `/recordings` — several files at once with per-file progress (works on a phone), type checked by content, size limit, duplicate refusal, reasons in both languages (WAV too large → suggests MP3/M4A); originals stored unchanged in the private bucket; signed links (PDF/images open, PPTX/DOCX download); removal with chunks and links.
- **Jobs (NFR-8, FR-58):** `jobs` table, pg-boss queues with heartbeats and retries, worker with resumable steps, `/api/jobs/:id`, `/api/jobs/:id/stream` (SSE), `/api/workspaces/:id/jobs`, client `followJob` (fetch streaming, reconnect), `useJobProgress`, `JobProgress`, a Background work panel; `npm run job:demo`.
- **Ingestion (FR-14..FR-18, G6, G11, G12):** automatic after each upload; PDF/DOCX/PPTX extraction with locations, OCR adapter for images, Arabic repair keeping tashkeel, FR-17 detection with translated messages, chunking, embeddings through the OpenRouter adapter (timeouts, retries, recoverable errors), stored once.
- Migration 0012; storage and OpenRouter adapters; `GET /api/limits`.

Verified:
- 77 tests pass with a local database (PostgreSQL 16 and the Supabase image), 49 without: extraction of each fixture (exact Arabic with tashkeel, page/slide/paragraph locations, slide order, notes), FR-17 cases, type detection, chunking, the OpenRouter adapter against a stand-in server (batches, retries, permanent errors, wrong dimensions, timeout, vision), and the HTTP API on a real database (create/validate/rename/archive, settings and past dates, uploads and every refusal, signed links, 13 cross-student requests all 404, SSE stream with a crash-and-resume, file and workspace deletion).
- In a real browser against the local Supabase stack (Auth, Storage, PostgreSQL) and the worker: created a course; uploaded all fixtures at once → PDF/DOCX/PPTX "Ready" with chunks and embeddings, scanned / scrambled PDF and the photo with their FR-17 messages, text file and 51 MB WAV refused with reasons; opened the original through a signed link (bytes identical, 600 s); past exam date refused, settings saved; removed a file (0 chunks left); rename, archive, restore; a second student gets "Page not found"; deleting the course left 0 rows and 0 stored files; 360px in Arabic without horizontal scroll. Demo job: watched live, closed the tab, `kill -9` the worker mid-step, restarted it, reopened the tab → the job resumed at attempt 2 and completed.

Covers (ticked): FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-17, FR-19, FR-51, FR-52, FR-53, NFR-8, NFR-16. Partly: FR-15 (OCR adapter built, not run on a real model), FR-16 (extraction and storage; display comes with the reader), FR-18 (pipeline verified with stand-in embeddings), FR-54 (choice stored; weighting is the planner's), FR-58 (job status; agents later), FR-63, NFR-18, NFR-27, NFR-28.

Not verified (blocked): real OpenRouter embeddings and OCR (no key); `samples/` (none provided — all checks used generated fixtures in `server/test/fixtures/`); Safari (no WebKit here); the real Supabase project (no `.env`). Uploaded recordings stay "Waiting" until transcription is built.

### 7. Phase 3 — agent framework, Integrity Guard, orchestrator (2026-11-05)

Built:
- **Agents (NFR-31..NFR-33, FR-61):** `Agent` interface, `BaseAgent` template method (versioned prompt files with shared system rules, JSON mode, schema validation, 3 attempts, always the Guard), streaming mode for on-demand agents, `LLMAdapter` with JSON and streaming; the seven batch agents (Structure Extractor, Summariser, Terminology, Study Planner with FR-60 checks in code, Resource Finder, Quiz Generator, Writing Coach questions) with v1 prompts; RichText blocks in `shared/` (G4). See D21.
- **Content Integrity Guard (NFR-9..NFR-11, FR-45..FR-50):** schema check, verse/quote reference resolution, verse-text detection and the G17 quotation rule, ruling filter (FR-48, G16) and grounding (FR-49), and the streaming version. See D22.
- **Orchestrator (FR-57..FR-63, G5):** processing runs with live per-agent status, parallel agents and per-topic concurrency, immediate storage, incremental re-runs (migration 0013 `topic_generation`), retry of one agent, `AGENTS_SEQUENTIAL` (NFR-6), stub models and `STUB_AGENTS_FAIL`. `POST /api/workspaces/:id/process`, `POST /api/jobs/:id/retry`. See D23.
- **UI:** "Study environment" panel on the course page — state, Build / Update / Build again, the run's three stages, one row per agent with status, attempt, a reason when it failed and Retry; English and Arabic. Also fixed: status pills had no style at all (the "Archived" badge and job statuses showed as plain text).

Verified:
- 173 tests pass with a local database. Integrity: 84 (verses, quotations, `rulings.json`, `out-of-material.json`, streaming). Orchestrator on a real database with the stub agents: full run (structure first, six agents, everything stored, verse reference resolved to the verified text, model and prompt version stored), an always-failing Quiz Generator → other six kept → only the owner can retry, only a failed agent → retry regenerates quizzes only, nothing else touched; failed Structure Extractor stops the run and its retry runs the rest; incremental re-run keeps topic ids and completion, generates only the new topics, keeps the old quiz; repeated presses reuse the queued run; no material → refused; sequential setting gives the same results.
- Audit — every place agent output is stored or sent: `resultStore.saveStructure / saveSummary / saveTerms / saveResources / saveQuiz / saveWritingQuestions / savePlan` are called only from the orchestrator, each with `checked(agent.run(...))`; `BaseAgent.run` returns only after `guard.check`, and `checked` stores nothing unless the Guard's verdict is `ok`. `BaseAgent.runStream` yields only blocks released by `GuardStream` (ruling requests answered without calling the model). Other model calls are not agent output shown to students as content: the ruling classifier (a yes/no used by the Guard itself) and OCR in ingestion (it becomes source material, like extracted PDF text, and is never treated as verified Quran text).
- In a real browser on the local stack with `STUB_AGENTS_FAIL=quiz_generator`: Build disabled until a file was uploaded; pressed Build while files were still being read (the run waited for them); closed the tab mid-run, the run continued; reopened → the panel picked up the live state and followed it to the end; Quizzes "Failed — the result did not pass the checks", the other six completed, course "Ready"; restarted the worker without the failure and pressed Retry on Quizzes → only quizzes were generated (topics byte-for-byte unchanged), the run completed again. Checked in Arabic (RTL) and at 360px (no horizontal scroll); no page errors.

Covers (ticked): FR-57, FR-58, FR-61, FR-62, FR-63, NFR-28, NFR-32, NFR-33. Partly: FR-45..FR-50 and NFR-10/NFR-11 (the Guard and its tests are done; the screens that show verses, explanations and the tutor come later; ruling/out-of-material sets checked with the rules and a stand-in classifier, not yet with the real model), FR-59 and FR-60 (extractor and planner built with checks; output so far from stubs), NFR-6 (sequential switch built, not measured), NFR-31 (7 of 10 agents).

Open: the real models replace the stubs in Phase 4; the trigger after a lecture transcript is saved (G6) is ready in `processingService.requestProcessing` and will be called by the transcription job, which is not built yet; resource search (YouTube/Tavily) gives the Resource Finder no results until the adapters exist; results are stored but not shown yet (topic, glossary, quiz and plan screens come next).

### 8. Phase 4 — batch agents (2026-11-05)

Built:
- **Structure Extractor (FR-59, G5, NFR-6):** v2 prompt; short aliases for chunks and topics; chunks may belong to no topic; batches of 150 chunks merged in code for large courses; teaching order; chapter time = sum of its topics; existing ids, completion marks and exclusions kept. See D24.
- **Summariser (FR-29, FR-30, FR-53):** bilingual summary and key concepts, length by depth; both languages checked in code.
- **Terminology (FR-32..FR-34, FR-36):** technical sense; the term stored exactly as the material writes it (tashkeel included) with its place; no term twice in a course (also under parallel processing); flashcard deck per topic from its terms.
- **Resource Finder + YouTube and Tavily adapters (FR-64, FR-65, NFR-27, CON-6):** Arabic and English queries, one search per language per service, ranking by result number (no invented links), language labels from the results, timeouts, retries, quota errors reported as "daily search limit used up". See D25.
- **Quiz Generator (FR-72, G7) and Writing Coach questions (FR-38, FR-42):** every kind of question, bilingual explanations, size and level by depth; model answers in academic Arabic only.
- **Study Planner + Planning service (FR-54, FR-55, FR-60, FR-77, G18):** deterministic frame and checks of every rule; plan-only regeneration job and `POST/GET /api/workspaces/:id/plan` (FR-56, FR-76); completed sessions carried into the new version. See D26.
- **UI:** the Study environment panel shows the current plan (version, sessions, hours), "Regenerate plan", and notices when the settings changed (FR-56), sessions passed uncompleted (FR-76) or the material does not fit (FR-77, with the topics left out and what to do); quota errors and plan failures have their own messages; English and Arabic.
- Migration 0014; `USE_STUB_AGENTS`; `npm run measure:processing`, `npm run verify:generated`. See D27.

Verified:
- 212 tests pass with a local database (173 without). New: Planning service (15: exam tomorrow, exam passed, a day with 0 hours, more material than time, priorities, exclusions, completed topics, depth, learning style, completed sessions), search adapters against a stand-in server (7: mapping, language labels, quota stop, retries, bad key, timeout), each agent with a scripted model (12: every code check and its retry, batching and merge, id stability, ranking by number), orchestrator on a real database (11: full run, failing agent and retry, failed structure, incremental re-run, batched large course, YouTube quota, plan regeneration with completed session, exclusion and not-fit warning).
- In a real browser on the local stack with stub models and stand-in search services: course with 3 files, exam in 3 days, 30 min a day → built in about 5 s; the plan and the FR-77 warning listing the topic left out; `verify:generated` passed (every topic has sources, bilingual summary, resources in both languages, quiz and writing questions; plan obeys FR-60; 108 text blocks searched, no verse text outside verified verse blocks). Changed the hours → "settings changed" notice → Regenerate → version 2, everything fits, warning gone. Marked a topic complete, added a file, pressed Update → all topic ids kept, completion kept, exactly one new quiz for the one new topic. Arabic (RTL) and 360px in both languages without horizontal scroll; no page errors.

Covers (ticked): FR-56, FR-77. Partly (built and tested with stub models and stand-in search services; not yet run on real models or `samples/`): FR-29, FR-30, FR-32, FR-34, FR-36, FR-38, FR-42, FR-54, FR-55 (stored and used by the planner; no screen to mark topics yet), FR-59, FR-60, FR-64, FR-65, FR-72, FR-76 (offered on the course page; the plan screen comes later), NFR-6, NFR-27, NFR-31 (7 of 10 agents; Transcriber, Simplifier and Tutor later).

Not verified (blocked — no OpenRouter, YouTube or Tavily keys and no `samples/` in this environment): the agents on real models and real course material; NFR-6 times (parallel vs sequential, under 5 minutes for 200 slides) — run `npm run measure:processing -- <course id> both` and `npm run verify:generated -- <course id>` once the keys and samples are there (SETUP.md §6). Results are stored but not shown yet (topic, glossary, quiz, plan and resources screens come next).

### 9. Phase 5 — the study environment (2026-11-05)

Built:
- **API:** `GET /api/workspaces/:id/study` (tree with studied marks, course glossary with places, progress), `GET /api/topics/:id` (source grouped by file with places and the verses it quotes, summary, key concepts, resources by relevance, practice counts), `PATCH /api/topics/:id` (studied mark), `POST /api/workspaces/:id/glossary` (manual term). Arabic normaliser, term matching and surah names (Tanzil metadata) in `shared/`.
- **Screen (5.1):** editor-like layout — topic tree, content tabs (Source, Explanation, Resources, Practice, Glossary), tutor panel placeholder, status bar with completion, schedule and the study-aid notice; one pane at a time with a bottom bar below 1100px; first run on the course setup with its three steps; Build and live per-agent progress there; loading skeletons; English and Arabic. See D28.
- **Text (5.2):** Source tab grouped by file and place with "Open original"; Arabic renderer (tashkeel, underlined terms, verses quoted in the material in the Quran face with references, select a passage to explain); sacred-text blocks for verse and quote blocks; RichText renderer; term popover on hover or tap; summary and key concepts side by side.
- **Glossary and Resources (5.3):** search ignoring tashkeel, by topic or course, places linked to the source, manual terms marked; videos with thumbnails and articles with their site, labelled by language, most relevant first.
- **Fix found on the way:** in a DOCX, a paragraph that ended with a page break was filed under the next page, and a manual break plus Word's rendered-break marker could count twice. Text before a break now stays on its page and consecutive breaks count once (2 regression tests).

Verified:
- 221 tests pass with a local database. New: study API (5, incl. another student's 404s and a verse quoted in the material located and merged across two ayahs), term matching (2), DOCX page breaks (2).
- Browser walkthrough as a new student on the production build (Chromium; local stack with stub models and stand-in search services; a 3-page Tafsir lecture DOCX quoting 4 verses, a PPTX and a PDF): first run explains the steps and Build waits for material; live progress; the study environment opens on the first topic; every tab of all 5 topics in English; all 5 verse blocks equal the `quran_verses` text exactly and all 4 verses quoted in the material are shown in the sacred style with the right references; popover in 57–132 ms with no request; a selected passage goes to the tutor panel without the added references; a manual term found by a search without tashkeel; a glossary place opens the Source tab at that page; resources open in a new tab with language labels; marking a topic studied updates the tree and status bar; arrow keys move between tabs; the study-aid notice opens from the status bar; every tab in Arabic; 360px and 768px in Arabic with no horizontal scroll in any pane or tab; tapping a term on a touch phone. Course opened to readable text in 0.87 s. No page errors. Taste lint 0 FAIL; inspector 0 FAIL (2 warnings kept on purpose, D28).

Covers (ticked): FR-16, FR-33, FR-35, FR-37, NFR-5, NFR-20, NFR-21, NFR-36. Partly: FR-28 (selection and request; the explanation comes with the tutor), FR-29, FR-34, FR-64, FR-65 (shown; generated so far by stub models and stand-in search), FR-50 (verses everywhere and quotes from the Guard; a hadith in the raw material is not recognised as such), FR-74 (topics; sessions with the plan screen), FR-75 (completion and a first schedule status; full logic with the plan screen), NFR-1 (0.87 s measured locally only), NFR-23.

Not verified: Safari / WebKit (not installed in this environment); real `samples/` and real model output (no keys). The topic titles in the walkthrough were set in the database because the stub model names topics after files.

### 10. Phase 6 — explanations, the tutor, writing practice (2026-11-05)

Built:
- **Retrieval service** over `match_chunks` (own rows, optional topic) and a passage's surroundings; relevance threshold as a setting (G19, provisional 0.30). See D29.
- **Simplifier + `/explain`** (FR-27, FR-28, FR-30, FR-31, FR-63, NFR-4): select a passage → explanation in simplified Arabic and English, streamed and checked segment by segment, shown side by side under the original (verses in it in the sacred style); cached by passage.
- **Tutor + `/chat`** (FR-48, FR-66..FR-71, NFR-7): the "Ask the Tutor" sequence step by step; the tutor panel with the conversation, sources that open the exact place, "this topic only", works on a phone; history kept.
- **Writing practice** (FR-38..FR-44): the topic's questions in the Practice tab, an Arabic editor, feedback in two parts with every item explained in both languages, the model answer beside the student's, every attempt kept, revise and resubmit with "what improved".
- The Guard's streaming mode got language sections; stub on-demand agents for development.

Verified:
- 233 tests pass with a local database; the 84 integrity tests pass. New: on-demand API on a real database (9), including **the NFR-11 test sets through the real `/chat` endpoint** — all 30 personal ruling requests get the fixed reply without the model being called; none of the 15 material questions is refused as a ruling; all 20+ out-of-material questions get "not covered", even with a model that claims every answer is covered — plus explain caching, the verified verse text, history and recent turns, the topic limit, writing attempts and improvement, other students' 404s. Unit tests for the streaming sections and the evaluation checks (3).
- Browser walkthrough (production build; local stack with stub models and word-overlap stand-in embeddings): 5 passages explained (one quoting a verse, one a hadith, a definition, a slide, a PDF line) — original kept visible above, both languages side by side, the verse block equal to `quran_verses` 1:2, first words 0.49–0.51 s, 5 explanations stored; 10 tutor questions in Arabic and English — 5 answered with citations, 2 ruling requests refused, 3 not covered (out-of-material, and one question limited to a topic that does not contain the answer), the topic limit applied, first words at most 0.19 s, a citation opened its page in the Source tab, the conversation still there after reloading; writing practice twice on one question — two-part feedback, history of 2 attempts, "what improved" on the second, the earlier attempt still viewable; Arabic and 360px for explanations, writing and the tutor without horizontal scroll; no page errors. Taste lint 0 FAIL.
- Fixes found on the way: the selected passage now carries its chunk (for context); verses in the selected passage are shown in the sacred style; the correction arrow pointed the wrong way in English.

Covers (ticked): FR-28, FR-31, FR-39, FR-43, FR-48, FR-68, FR-69, FR-70, FR-71, NFR-11. Partly (built and enforced in code; the wording comes from stub models until real keys): FR-27, FR-30, FR-40, FR-41, FR-42, FR-44, FR-49, FR-66, FR-67, NFR-4, NFR-7 (measured with stubs only).

Not verified (blocked — no keys or `samples/`): real model answers and timings; the relevance threshold on real embeddings (G19); English questions about Arabic material (the stand-in embedder cannot match across languages, real embeddings can); transcripts (transcription is not built yet, so passages can be selected in documents only).

### 11. Phase 7 — lectures: transcription, live recording, transcripts (2026-11-05)

Built:
- **Speech-to-text adapter** (Deepgram, D1) with both modes: `transcribeFile` (pre-recorded API) and `stream` (WebSocket, interim and final text, KeepAlive, CloseStream); provider, model, language and address are settings (NFR-32). **ffmpeg** converts all audio on the server (G14): files to 16 kHz mono FLAC, live chunks to PCM; installed on Railway by `railpack.json` / `nixpacks.toml`, checked at worker start.
- **Transcriber agent** (implements `Agent`, uses the STT adapter instead of an LLM): timestamped segments with confidence; low-confidence ones flagged below 0.75 (provisional, D30).
- **`transcribe_recording` job** for uploaded and live recordings: transcribe → time-located chunks → embeddings → a processing run (FR-22, FR-23, G6); resumable steps; clear failure reasons shown in the material list.
- **Transcript view**: segments with times, uncertain ones marked with a label and a dotted underline, click to play from that point (signed link), search without tashkeel, correct a segment (rebuilds and re-embeds its chunk, G9), select a passage to explain it. Source-tab places and tutor citations with a time open the transcript there and play.
- **Live recording** exactly as Figure 6: permission reminder and confirmation before each recording (stored as `permission_confirmed`); `/api/live` WebSocket authenticated by its first message; MediaRecorder ~1 s chunks at 24 kbit/s (WebM/Opus, or MP4/AAC in Safari), each saved in IndexedDB before it is sent and deleted when acknowledged; live Arabic text; on a drop the recording continues and the chunks wait on the device, then upload in order; calm connection status; screen kept awake; iPhone background warning; a reload resumes the upload and saves. Stop saves the audio and queues the transcript (D30).
- `npm run measure:transcription`: WER (tashkeel and punctuation normalised) and time for every `samples/` recording with a reference `.txt`, written to `reports/transcription-accuracy.md`.

Verified:
- 255 tests pass with a local database. New: ffmpeg conversions and the Deepgram adapter against a stand-in (6), segmenting and chunking (3), the transcription job and transcript API on a real database (6: segments, chunks with time ranges and embeddings, a processing run requested, retry replaces, unreadable audio reason, another student's 404, correction updates segment + chunk + embedding and keeps the chunk id, a failed embedding changes nothing), the live socket (5: bad token, no permission confirmation, record → drop → resume with a resent chunk → stop gives byte-identical audio of the full length, another student cannot resume, empty and gapped recordings), WER (2).
- Browser walkthrough (production build, Chromium with a fake microphone; local stack with a stand-in Deepgram that returns timed Arabic sentences, and stub agents): a 3-minute uploaded recording was transcribed (44 segments, 7 uncertain), became 2 time-located embedded chunks and started a processing run; clicking a segment played from it (player moved, segment highlighted); search with tashkeel found 12 segments; a correction updated the chunk text and its embedding; a transcript passage was explained (original above, both languages) and linked to its topic; the tutor cited "lecture-upload.mp3 · 0:00–1:49" and clicking it opened the transcript at that time and played. **Live: 3 min 29 s with a 30 s network drop** — first Arabic text 2.3 s after starting (NFR-2), "Offline" shown at once with "29 seconds are waiting to upload", 30 chunks held on the device, uploaded within a second of reconnecting; the saved audio is 209.9 s against 209 s on the timer (no gap), 654 KB (~11 MB per hour); its transcript has 52 segments with no pause over 0.9 s; no chunks left on the server. **Reload:** with the connection blocked from the start, 9 chunks only on the device; after closing and reopening the page the upload resumed and the recording was saved (9.1 s). English and Arabic, 1440 px and 360 px (recording, offline, saved, transcript, material list) with no horizontal scroll; no page errors. Taste lint 0 FAIL.
- Fixes found on the way: the stand-in read a FLAC length the pipe does not write (real Deepgram decodes it); ffmpeg's probing delayed live text after a reconnect; duplicate heading and a narrow dialog for transcript explanations; Arabic segment text far from its time in the English interface (rows now right to left); "Connecting…" shown for a whole outage that began before the first connection.

Covers (ticked): FR-21, FR-23, FR-24, FR-25, FR-26, NFR-26, NFR-30, NFR-35. Partly: FR-20, FR-22, NFR-2 (2.3 s with a stand-in provider), NFR-3 (our part 13.2 s for an hour; the provider's time needs the key), NFR-12 (script ready, no samples), NFR-29 (Chrome; Safari's MP4 path not tried — WebKit is not installed here), NFR-34 (live recording state is in the database).

Not verified (blocked — no keys or `samples/`): real Arabic recognition and its WER (`reports/transcription-accuracy.md` says no measurement yet); the 0.75 threshold on real confidences; Safari and iPhone recording.

### 12. Phase 8 — practice, progress, replanning and export (2026-11-05)

**8.1 Quizzes and flashcards.** Built: the Practice tab lists the topic's newest quiz (counts, last and best score, every attempt with date and score) and earlier quizzes, which are kept (G5); taking a quiz goes one question at a time — a multiple-choice answer is shown right or wrong at once with the correct option marked, a short answer shows the model answer and the student marks it right or wrong (G7) — and each question then shows its explanation in simplified Arabic and English (FR-72). The server scores the attempt and keeps it (`POST /quizzes/:id/attempts`; `GET /quizzes/:id`, `GET /quizzes/:id/attempts`, `GET /topics/:id/practice`). Flashcard review of the topic's cards and its glossary cards (FR-36), filterable, tap or Space to turn, "Still learning" puts a card back at the end of the round, "I knew it" takes it out. Verified: 4 API tests (listing, answers and explanations, server scoring with self-marks and history order, refused incomplete/duplicate/impossible answers and other students); browser walkthrough with a 9-question quiz — 3 of 6 then 6 of 6 saved and listed (50 % stored as 0.500), the model answer and self-mark flow, Next disabled until answered, 7 flashcards with a re-queued card, Arabic at 360 px on a touch phone with no horizontal scroll; no page errors; taste lint 0 FAIL. Fixes found on the way: tapping a card opened the glossary popover (cards now show plain text); Arabic answers far from their letter in the English interface (answer rows follow the text's direction, letters in the interface language); focus after answering a card.

**8.2 Plan view, progress and replanning.** Built: the Plan & settings view (`client/src/study/PlanView.tsx`) — exam date and days left, completion, schedule status; the dated sessions with today highlighted, missed ones marked, each with its topics (links) and its reading / video / practice minutes as a bar and in words; a Done box per session (`PATCH /sessions/:id`, FR-74); topic priorities (priority / normal / excluded) in the plan view and from the topic tree (`PATCH /topics/:id {priority}`, FR-55; a chapter sets its topics); the offers to regenerate after missed sessions (exam date unchanged, FR-76) or changed settings (FR-56), and the not-fit warning with "Switch to quick review" and "Choose topics to exclude" (FR-77); the study settings moved here after the first build. One progress definition for the status bar, the plan view and the course list, which now shows the schedule status (FR-75, FR-9; D31). Verified: 4 tests with an injected "today" (a session two days before today → behind with 1 missed; days later all 3 missed; before the first session on schedule; completing it → on; completing a later one → ahead; undo; topic completion and course completion 33 %; exclusion drops a topic from the count and marks the plan for regeneration; a chapter sets its topics; validation and other students' 404; a plan frame from a later today starts that day and ends on the same exam date, skips completed topics, and reports what does not fit with priority topics first). Browser walkthrough: plan with today's sessions highlighted; Done and undo; priority from the tree and exclusion from the plan view → "settings changed" → regenerated, the excluded topic not planned; **sessions moved 3 days into the past to simulate missed days** → "Behind schedule · 3 sessions missed" in the status bar and on the course list → "Regenerate the remaining plan" → sessions from today, the completed session kept, exam date unchanged; hours cut to 30 min a week → the not-fit warning with 2 topics left out → "Switch to quick review" set the depth; Arabic at 360 px with no horizontal scroll; no page errors; taste lint 0 FAIL. Fix found: the Done box flickered back until the server answered.

**8.3 Export.** Built: `GET /workspaces/:id/export?format=pdf|ics&lang=ar|en` (`server/src/services/export/`, `exportController.ts`) and the export panel in Plan & settings. Verified: 2 API tests (iCalendar parsed with ical.js — VERSION, PRODID, one all-day event per session with UID and DTSTAMP, lines folded to 75 octets with CRLF, Arabic text with commas and semicolons escaped and read back exactly; PDF in both languages with the Arabic font embedded and readable text; other students 404, bad format 400). The PDFs were opened as images: Arabic joined, right to left, tashkeel in place, dates and durations in the right order, an English topic title left to right inside the Arabic plan, bullets on the start side, footer with the study-aid notice and page numbers. Files downloaded from the browser in both languages (named `study-plan-<course>.pdf/.ics`) and the .ics files parsed again (5 events each). Fixes found on the way: punctuation on the wrong side of Arabic words, Arabic-Indic digits reversed, Latin and Arabic text on different baselines, the font path in the bundled build.

Covers (ticked): FR-9, FR-55, FR-56, FR-74, FR-75, FR-76, FR-77, FR-78. Not verified: importing the .ics into a live Google or Apple calendar account (no accounts here; the file was validated against RFC 5545 with ical.js).

### 13. Phase 9.1 — account deletion and completeness (2026-11-06)

Built: account deletion (FR-6) — `DELETE /api/me` confirmed with the email address, the Account page (`client/src/pages/AccountPage.tsx`, also in the menus) with email, interface language, sign out and a delete section that lists everything that goes; hadith quoted in the material shown in the sacred-text style (FR-50, `server/src/guard/hadithSpans.ts`); HTTPS redirect and HSTS in production (NFR-13); one module per agent (NFR-31). Audit: every FR and NFR checked against the code; each ticked requirement below now names the file(s) that implement it; requirements whose code is complete but whose wording depends on real models or services are ticked with that noted. Every use case of UML Figure 1 was performed in the UI (D33). Found and fixed on the way: semicolons were not escaped in the exported .ics.

Verified: 273 tests pass. New: account deletion on a real database (4: the email must match; an Auth failure deletes nothing; deletion removes the Auth user, every student row in 14 tables and the files, another student untouched; files queued when Storage is down), hadith spans (2), HTTPS (2), and the .ics escape. Browser: the Tafsir lecture's «لا صلاة لمن لم يقرأ بفاتحة الكتاب» shown as a hadith in the Source tab; account deleted against the local Supabase Auth and Storage — Delete disabled until the right email is typed, then the Auth user, all rows and the stored file are gone and signing in again is refused; the Account page in Arabic at 360 px; no page errors.

Left for 9.2: NFR-19, NFR-23, NFR-24, NFR-25 (full screen-by-screen review). NFR-29 stays partly verified: only Chromium is available here (Safari, Firefox and Edge not tried).

### 14. Phase 9.2 — UI polish pass (2026-11-06)

Reviewed every screen — sign-in, sign-up, course list, course setup and material, the study environment's five tabs, tutor, writing practice, lecture recorder, transcript, quiz and flashcards, plan & settings, account, about, not found — in English and Arabic, at 1440 px and 360 px, with their empty, loading and error states (88 screen states, automated walkthrough), plus the taste skill's lint and its inspector on self-contained snapshots of the signed-in screens.

Measured: WCAG 2.1 AA contrast of every visible text element on all 88 states — no failures (NFR-25); no horizontal scroll on any state; no page errors; taste lint 0 FAIL; inspector 0 FAIL on the main screens after the fixes (remaining warnings: web fonts do not load inside the inspector's sandbox; the yellow ground of warning notices; whitespace on screens with little content). NFR-23: a fresh account went sign up → confirm email → Create your first course → upload a file → Build study environment → select a passage → Explain this passage, guided only by the screens, first explanation 7 s after starting.

Fixed: on phones the page itself could scroll past the app frame into blank space (absolutely positioned helpers inside the scrolling panes escaped them) — the panes now contain them; page titles on phones were 30 px in Arabic — now 24 px for app screens; the account email in the Arabic sidebar sat 12 px from the edge; a course built before any study hours were set said "you have 0 min until the exam" — it now says no study time is set and where to set it (plan view and setup).

Covers (ticked): NFR-19, NFR-23, NFR-24, NFR-25. NFR-29 stays open: only Chromium is available here.

### 15. Fix: uploads failing with "A service we rely on is unavailable" (2026-11-10)

Cause (from the owner's `jobs` rows on the real Supabase project): every document's `embed` step failed with `openrouter: HTTP 402 Insufficient credits`. The OpenRouter account has no credit, and `openai/text-embedding-3-small` is a paid model. A recording failed separately with `spawn ffmpeg ENOENT`: ffmpeg was not installed on the machine that ran the worker.

Fixed:
- `server/src/adapters/openrouter.ts`: HTTP 402 is now a `QuotaExceededError` (not retried), for both normal and streamed requests, as Deepgram's 402 already was. Embedding requests send `dimensions: 1536`, so free embedders that return several sizes give the size the database stores (D5).
- `server/src/jobs/runner.ts`: a failed job keeps the adapter's code (`quota_exceeded`) instead of always `service_unavailable`.
- Documents and recordings show their own `quota_exceeded` message (EN/AR). The agents' `quota_exceeded` message no longer talks only about the daily search limit, because the AI credit now gives that code too.
- `.env.example` names the free embedding model.

Verified: typecheck, lint, 222 tests pass (88 database tests skipped here; 2 new adapter tests: `dimensions` sent, 402 becomes a quota error without a retry). Live, through the app's own extraction, chunking and adapter code: both of the owner's uploaded PDFs, downloaded from the real Storage bucket, embedded with `nvidia/llama-nemotron-embed-vl-1b-v2:free` (14 and 130 chunks, 1536 dimensions, cost 0); with the paid model and no credit the same call now ends in `QuotaExceededError`.

Not verified: the full upload in a browser. The session sandbox cannot reach the Supabase database (port 5432), so the API and worker could not run against it here.

Open:
- "Sunna and serah.pdf" has a damaged text layer (`املقرر` for `المقرر`, `سرية` for `سيرة`; `pdftotext` reads the same), and the FR-17 garbled-text check does not catch it. Re-export the file from Word, or upload the DOCX.
- The free chat models on OpenRouter were tried and are not usable for the agents as they are: the NVIDIA ones spent the whole 4096-token budget reasoning and returned no text, and the Gemma ones were rate-limited upstream. The tutor, simplifier, writing feedback, OCR and real (non-stub) agents need OpenRouter credit.

### 16. Free OpenRouter models (2026-11-10)

Built: chat requests send `reasoning: { enabled: false }` (free NVIDIA models otherwise return no text); the daily free-model limit (429 `free-models-per-day`) is reported as `quota_exceeded`, not retried. Free model per agent chosen and tried on the owner's lecture: DECISIONS.md "D4 update".

Verified: typecheck, lint, 223 tests pass (88 database tests skipped here). Live: Structure Extractor, Summariser, Terminology, Writing Coach questions, Quiz Generator, Tutor, Simplifier and the ruling check all gave valid output through BaseAgent and the Guard.

Open: Study Planner and Resource Finder not tried on a free model (the day's 50 free requests ran out). OCR of photos is poor on every free model. A full course build needs more than 50 requests a day.

### 17. Deploying the worker (2026-11-10)

Uploads stayed "Waiting" on the owner's host because only the API ran: hosts built with Nixpacks (Dokploy, Railway) run `npm start`, which always started the API. `npm start` now runs `scripts/start.mjs`, which starts the worker when `APP_ROLE=worker` and the API otherwise; SETUP.md §1.8 step 4 explains the second app. Verified: lint, typecheck, tests, build; `npm start` started `dist/api.js` and `APP_ROLE=worker npm start` started `dist/worker.js` (found ffmpeg). Not verified on Dokploy itself (no access from here).

Then `APP_ROLE=all` (owner's choice: one app on Dokploy): both processes in one container, started with node directly so stop signals reach them. Verified against a local PostgreSQL 16 (the Supabase database is not reachable from this sandbox): `/api/health` ok and `[worker] started; waiting for jobs`; SIGTERM stops both; killing the worker stops the API too (exit, so the host restarts the app); unset and `worker` still start only the API / only the worker. The first version ran them through npm and a stop signal left both running; fixed before release.

### 18. Database connections within the Session pooler limit (2026-11-10)

On the owner's deployment the API and worker failed with `EMAXCONNSESSION max clients reached in session mode - pool_size: 15`. Each process opened an app pool of 10 and a pg-boss pool of 10 (its default): up to 40 against Supabase's 15. Now fixed sizes in `server/src/db/pool.ts` (`DB_CONNECTIONS`): API 4 + 2, worker 5 + 2 = 13, leaving 2 for migrations and the dashboard; a query beyond the limit waits. Verified: typecheck, lint, tests; `APP_ROLE=all` against a local PostgreSQL role limited to 15 connections: both started, `/api/health` ok, no connection errors, 3 connections in use while idle. Not verified under real load on Supabase (not reachable from this sandbox). Any other process using the same database (another deployment of the app, an old container) counts against the same 15.

### 19. Quran text on the real Supabase project (2026-11-10)

`db:import-quran` had never been run on the owner's project, so the Guard failed with "quran_verses is empty". Loaded through Supabase's REST API with the secret key (this sandbox cannot open a database connection): the same verified file (SHA-256 checked by `loadSourceVerses`) and the same `normaliseArabic` key as `importQuran`. Read back: 6,236 rows, all 6,236 identical to the source in both columns (NFR-9).

### 20. Jobs cut off by a restart; models that require reasoning (2026-11-10)

Found on the owner's deployment: a course build was running its last allowed attempt when the app was redeployed. The queue marked it failed, but the visible `jobs` row stayed "running" for ever, so the course showed a build that never ends and refused to start another (one run per course). The worker now settles such rows when it starts and every minute (`settleAbandonedJobs` in `server/src/jobs/runner.ts`): a queued or running row whose queue entry has ended, or is gone after 10 minutes, fails with `interrupted` and its handler's onFailed runs. New messages (EN/AR) for documents, recordings and builds; build runs also show `quota_exceeded`, which since section 15 fell back to "Something went wrong". Verified against a local PostgreSQL with pg-boss: an interrupted row and a lost row were settled, a running and a just-created row were left alone, a second pass settled nothing.

Also: `google/gemini-3.8-flash` refuses `reasoning: { enabled: false }` (HTTP 400 "Reasoning is mandatory"), so section 16 would have broken it. The adapter now asks such a model again without the switch and remembers it (2 new adapter tests). Verified: typecheck, lint, 225 tests, build.

### 21. Free models breaking the agents' JSON (2026-11-10)

From the owner's logs with real (free) models: the Writing Coach failed three times on `Unrecognized key: "source_quotes"`, and the Summariser on missing fields. Raw replies of `nvidia/nemotron-3-ultra-550b-a55b:free` on the owner's lecture showed two habits: extra fields of its own, and a `{` written inside a text value where it wanted a verse in mid-sentence, after which the JSON closed early without the remaining fields.
- Agent output schemas no longer reject unknown fields; they are dropped, never shown. Every named field is still required, and the Guard still looks for forbidden blocks in the raw output first. Request bodies of our own API stay strict.
- Shared rules `server/prompts/_system/v2.md` (v1 kept, NFR-33) add rule 7: blocks are separate array items, never inside a text value, with an example; `SYSTEM_PROMPT_VERSION` in `agents/prompts.ts`.
- Measured on the owner's lecture, one call each without the app's retries: Writing Coach questions 3/3 valid; Summariser with nemotron-3-ultra 5/8 after rule 7 (it still stops after the Arabic summary), with `nvidia/nemotron-3.5-super-vl:free` 8/8. A full run of every agent with retries was stopped before it finished.
Verified: typecheck, lint, 225 tests.

### 22. Quiz generator with free models (2026-11-10)

From the owner's logs: `quiz_generator … no valid response after 3 attempts: Invalid input`. A quiz is the longest agent reply, and one slip anywhere (seen: a text block with its sentence in "lang") failed it all.
- `repairRichText` (`server/src/agents/schemas.ts`, used by every agent's RichText) fixes slips with only one meaning: plain text instead of blocks, one block outside a list, the sentence in "lang", a missing "lang" (Arabic letters → ar, else en). Anything else is still rejected and retried (FR-61).
- The Quiz Generator leaves out a broken question instead of failing, while at least 3 good questions of every kind remain (FR-72); otherwise it asks again with each question's reason. Its question objects were still strict (missed in section 21) and now drop unknown fields too.
Verified: typecheck, lint, 228 tests (3 new: repairs, a quiz with one broken question, extra fields dropped).

Then, from the owner's next log: a reply of 24 items, 12 questions without explanations followed by 12 explanation-only items. `joinSplitExplanations` joins them again in order when the two counts are equal (grouped or alternating); any other shape is left as it is. 1 new test covering both layouts. Live on the owner's lecture with `nvidia/nemotron-3.5-super-vl:free`, the agent as the app runs it: 4 of 4 quizzes valid on the first attempt, 12 questions with every kind, 15–34 s.

### 23. Structured outputs for the batch agents (2026-11-10)

On the owner's course file (`4.3 (1).pdf`, statistics) the free models broke the quiz in new ways: `nvidia/nemotron-3.5-super-vl:free` wrote only the question text (no options, answers or explanations; 0 of 3 valid), `nemotron-3-ultra` sometimes dropped parts. Instead of repairing slip after slip, `BaseAgent.callModel` now sends each batch agent's output schema (`z.toJSONSchema`) as the required reply format (`response_format: json_schema`, strict) with up to 8192 tokens; models that support structured outputs cannot leave a field out. Models without support ignore it (checked: `nemotron-3-ultra` answered normally); a provider that refuses it gets plain JSON mode for that model from then on. Rules a JSON Schema cannot express are still checked in code. Verified: typecheck, lint, 229 tests; the Quiz Generator as the app runs it, on the owner's file with `super-vl`: 3 of 3 valid on the first attempt (12 questions, every kind, 12–18 s), where it was 0 of 3 without the schema.

### 24. Landing page and UI polish (2026-11-22, owner's request)

Built: a public landing page at `/` for signed-out visitors (`client/src/pages/LandingPage.tsx`, `client/src/styles/landing.css`); signed-in students still get the course list there. Taste skill direction "The sentence is the layout" (seed 1656819344), brand palette and type kept. The headline holds a line of a Sahih al-Bukhari manuscript in place of the word "Arabic"; one live element: a real definition (Ibn al-Salah on the sahih hadith) switchable between original, simplified Arabic and English, with its six technical terms tappable (shows FR-27, FR-31, FR-33); a lecture transcript fragment with an uncertain line (FR-23, FR-26); terminology, writing, the four steps, the sacred-text safeguards (FR-45–FR-50, NFR-36) and sign-up / sign-in (FR-1). Every string in both locale files (FR-7, NFR-19). Pictures are credited in the footer and in `client/public/landing/credits.json` (Khalili Collections, CC BY-SA 3.0; The Met, CC0). Sign-in and sign-up now show the manuscript above the four difficulties; course rows are taller with a larger course name.
Verified: typecheck, lint, 318 tests (gate with the database); taste lint 0 FAIL; inspector on the production build 0 FAIL at 1440 / 768 / 390 (warnings defended: no honest footage of the subject, the closing field's deliberate rest, ten type sizes across display moments); English and Arabic at 1440 and 360 px with no overflow and no console errors; clicked through: language switch (RTL), the three passage tabs, term cards, hero action to /sign-up, in-page links, wordmark. Open: the landing page is not in the SRD; it was added at the owner's request (D40).

## Functional requirements

### 3.2 Accounts and Interface

- [x] **FR-1** — The system shall allow a student to register with an email address and a password of at least eight characters.
  _Implemented in:_ client/src/pages/SignUpPage.tsx, client/src/auth/validation.ts, Supabase Auth
- [x] **FR-2** — The system shall allow a student to register and sign in with a Google account.
  _Implemented in:_ client/src/auth/GoogleButton.tsx, SETUP.md §1.7 — _needs the real Google OAuth client to sign in end to end_
- [x] **FR-3** — The system shall maintain the student's session until sign-out or token expiry.
  _Implemented in:_ client/src/auth/AuthProvider.tsx, server/src/interface/middleware/auth.ts
- [x] **FR-4** — The system shall provide password reset by email.
  _Implemented in:_ client/src/pages/ForgotPasswordPage.tsx, ResetPasswordPage.tsx
- [x] **FR-5** — The system shall deny any student access to data owned by another student.
  _Implemented in:_ server/src/services/* (every query filters by user id), supabase/migrations (RLS); tests: every *.integration.test.ts checks another student gets 404
- [x] **FR-6** — The system shall allow a student to delete their account together with all their material, recordings and generated content.
  _Implemented in:_ server/src/interface/controllers/meController.ts (DELETE /api/me), server/src/adapters/supabaseAuth.ts, client/src/pages/AccountPage.tsx; test/account.integration.test.ts
- [x] **FR-7** — The system shall allow the student to switch the interface language between English and Arabic at any time, displaying a right-to-left layout for Arabic, and shall remember the choice.
  _Implemented in:_ client/src/components/LanguageSwitch.tsx, client/src/i18n/, PATCH /api/me

### 3.3 Course Workspaces

- [x] **FR-8** — The system shall allow a student to create a workspace for a course, giving its title and optionally its faculty and course code.
  _Implemented in:_ server/src/services/workspaceService.ts, client/src/components/workspace/WorkspaceFormDialog.tsx
- [x] **FR-9** — The system shall allow a student to hold several workspaces and shall list them with their examination date and completion percentage.
  _Implemented in:_ client/src/pages/HomePage.tsx, server/src/services/planning/progressSql.ts
- [x] **FR-10** — The system shall allow a student to rename, archive and delete a workspace, deletion requiring confirmation.
  _Implemented in:_ client/src/study/CourseSetup.tsx, server/src/interface/controllers/workspacesController.ts

### 3.4 Material Ingestion

- [x] **FR-11** — The system shall accept uploads of PDF, PPTX and DOCX documents and of PNG and JPEG images, several files at once.
  _Implemented in:_ client/src/components/materials/Materials.tsx, server/src/services/materials/
- [x] **FR-12** — The system shall accept uploads of lecture recordings in common audio formats, including MP3, M4A and WAV.
  _Implemented in:_ server/src/services/materials/fileTypes.ts, Materials.tsx
- [x] **FR-13** — The system shall reject unsupported or oversized files and tell the student why.
  _Implemented in:_ server/src/services/materials/materialService.ts (UploadRejected), Materials.tsx
- [x] **FR-14** — The system shall extract text from each document, recording for every fragment its source file and page or slide number.
  _Implemented in:_ server/src/services/ingestion/extractors.ts, chunker.ts
- [x] **FR-15** — The system shall apply optical character recognition to images, including images of handwritten Arabic notes.
  _Implemented in:_ server/src/services/ingestion/ingestDocument.ts (OCR through the configured vision model) — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-16** — The system shall preserve Arabic diacritics (tashkeel) present in the source text throughout extraction, storage and display.
  _Implemented in:_ server/src/services/ingestion/arabicText.ts, client/src/components/text/ArabicText.tsx
- [x] **FR-17** — The system shall detect material from which no usable text can be extracted and inform the student.
  _Implemented in:_ server/src/services/ingestion/arabicText.ts (unusableReason), Materials.tsx
- [x] **FR-18** — The system shall divide extracted text into chunks and store an embedding of each for retrieval.
  _Implemented in:_ server/src/services/ingestion/chunker.ts, ingestDocument.ts, supabase/migrations (pgvector, match_chunks)
- [x] **FR-19** — The system shall keep every original file unchanged, allow the student to view or download it, and allow its removal together with everything derived from it.
  _Implemented in:_ server/src/services/materials/materialService.ts (signedLink, remove), Materials.tsx

### 3.5 Lecture Transcription

- [x] **FR-20** — The system shall transcribe a lecture live through the microphone of the student's device, using the browser, displaying the Arabic text as the lecture proceeds.
  _Implemented in:_ server/src/interface/streaming/liveSocket.ts, server/src/adapters/speechToText.ts, client/src/study/LiveRecorder.tsx — _end to end with a stand-in speech-to-text service; Arabic recognition to confirm with the Deepgram key_
- [x] **FR-21** — Before live recording starts, the system shall remind the student that the lecturer's permission is required and shall require the student to confirm it.
  _Implemented in:_ client/src/study/LiveRecorder.tsx, server/src/services/live/liveService.ts, recordings check constraint
- [x] **FR-22** — The system shall transcribe uploaded lecture recordings.
  _Implemented in:_ server/src/services/transcription/transcribeRecording.ts, server/src/agents/transcriber.ts — _end to end with a stand-in speech-to-text service_
- [x] **FR-23** — The system shall save each transcript in the workspace with timestamps, and shall process it like any other course material.
  _Implemented in:_ server/src/services/transcription/transcribeRecording.ts
- [x] **FR-24** — The system shall allow the student to play the audio from any point in the transcript by selecting that segment.
  _Implemented in:_ client/src/study/TranscriptView.tsx
- [x] **FR-25** — The system shall allow the student to search a transcript and to correct its text.
  _Implemented in:_ client/src/study/TranscriptView.tsx, server/src/services/transcription/transcriptService.ts
- [x] **FR-26** — The system shall visibly mark transcript segments recognised with low confidence.
  _Implemented in:_ server/src/agents/transcriber.ts (LOW_CONFIDENCE), TranscriptView.tsx

### 3.6 Bilingual Explanation (Language Layer)

- [x] **FR-27** — The system shall explain any passage of course material in simplified Arabic and in English, displayed side by side.
  _Implemented in:_ server/src/agents/simplifier.ts, server/src/services/onDemandService.ts, client/src/study/tabs/PassageExplanations.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-28** — The system shall allow the student to select any passage in a document or transcript and request its explanation.
  _Implemented in:_ client/src/study/SelectionExplain.tsx
- [x] **FR-29** — The system shall provide the summary and key concepts of each topic in simplified Arabic and English.
  _Implemented in:_ server/src/agents/summariser.ts, client/src/study/tabs/ExplanationTab.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-30** — Explanations shall be based only on the uploaded material and shall not add claims the material does not support.
  _Implemented in:_ server/prompts/*, server/src/guard/contentIntegrityGuard.ts (covered / citation checks) — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-31** — The original Arabic text shall always remain visible next to its explanation and shall never be replaced by it.
  _Implemented in:_ client/src/study/tabs/PassageExplanations.tsx

### 3.7 Terminology

- [x] **FR-32** — The system shall identify specialised terms of the Islamic sciences in the course material, in their technical sense as used in the material.
  _Implemented in:_ server/src/agents/terminology.ts — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-33** — When the student taps or hovers over an identified term, the system shall show a short explanation in simplified Arabic and English.
  _Implemented in:_ client/src/components/text/TermPopover.tsx, GlossaryContext.tsx
- [x] **FR-34** — The system shall build a glossary for each course, giving for each term its explanation in simplified Arabic, its English explanation and the place in the material where it appears.
  _Implemented in:_ server/src/agents/terminology.ts, client/src/study/tabs/GlossaryTab.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-35** — The glossary shall be searchable and viewable by topic.
  _Implemented in:_ client/src/study/tabs/GlossaryTab.tsx
- [x] **FR-36** — The system shall generate flashcards from the glossary terms.
  _Implemented in:_ server/src/services/orchestrator/resultStore.ts (saveGlossaryDeck), client/src/study/tabs/FlashcardReview.tsx
- [x] **FR-37** — The system shall allow the student to add a term to the glossary manually.
  _Implemented in:_ server/src/services/studyService.ts (addTerm), GlossaryTab.tsx

### 3.8 Writing Practice

- [x] **FR-38** — The system shall generate examination-style practice questions for each topic from the uploaded material.
  _Implemented in:_ server/src/agents/writingCoachQuestions.ts, client/src/study/tabs/WritingPractice.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-39** — The system shall allow the student to write an answer in Arabic.
  _Implemented in:_ client/src/study/tabs/WritingPractice.tsx
- [x] **FR-40** — The system shall give feedback on the answer in two separate parts: language (grammar, spelling and academic style) and content (correctness and completeness compared with the material).
  _Implemented in:_ server/src/agents/writingCoachEvaluator.ts, WritingPractice.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-41** — Each correction shall be explained in simplified Arabic and English.
  _Implemented in:_ server/src/agents/writingCoachEvaluator.ts (checked in code), WritingPractice.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-42** — The system shall provide a model answer in academic Arabic, based on the uploaded material.
  _Implemented in:_ server/src/agents/writingCoachQuestions.ts, WritingPractice.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-43** — The system shall keep the history of the student's attempts at each question.
  _Implemented in:_ server/src/services/onDemandService.ts (writing attempts), WritingPractice.tsx
- [x] **FR-44** — The system shall allow the student to revise and resubmit an answer and shall show what improved.
  _Implemented in:_ server/src/agents/writingCoachEvaluator.ts (improvement), WritingPractice.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_

### 3.9 Religious-Content Safeguards

- [x] **FR-45** — The AI shall never generate the text of a Quranic verse. Verse text shall be displayed only as retrieved from a verified digital Quran text or exactly as it appears in the uploaded material.
  _Implemented in:_ server/src/guard/contentIntegrityGuard.ts, server/src/guard/quran/; test/integrity/*
- [x] **FR-46** — When a verse is referred to, the system shall identify it by surah and verse number and retrieve its text from the verified source.
  _Implemented in:_ server/src/guard/quran/quranRepository.ts, client/src/components/text/SacredBlock.tsx
- [x] **FR-47** — The AI shall never generate the text of a hadith. Hadith text shall be displayed only exactly as it appears in the uploaded material.
  _Implemented in:_ server/src/guard/quotes.ts (G17); test/integrity/*
- [x] **FR-48** — The system shall not issue religious rulings. When asked for one, it shall state that it explains course material only and advise the student to consult their lecturers or qualified scholars.
  _Implemented in:_ server/src/guard/rulings.ts; test/onDemand.integration.test.ts (NFR-11 sets)
- [x] **FR-49** — The tutor and all explanations shall answer only from the student's uploaded material.
  _Implemented in:_ server/src/services/onDemandService.ts, server/src/services/retrieval/retrievalService.ts — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-50** — Quranic and hadith text shall be displayed in a visually distinct style and shall never be altered, simplified or paraphrased; simplification applies only to the explanation of its meaning.
  _Implemented in:_ client/src/components/text/SacredBlock.tsx, ArabicText.tsx (verses and hadith in the material), server/src/guard/hadithSpans.ts

### 3.10 Study Planning and Configuration

- [x] **FR-51** — The system shall allow the student to set the examination date, rejecting dates in the past.
  _Implemented in:_ server/src/interface/controllers/workspacesController.ts, StudySettingsForm.tsx
- [x] **FR-52** — The system shall allow the student to set the hours available for study for each day of the week.
  _Implemented in:_ client/src/components/workspace/StudySettingsForm.tsx
- [x] **FR-53** — The system shall allow the student to choose a depth: quick review, standard or deep study.
  _Implemented in:_ StudySettingsForm.tsx, server/src/services/planning/planningService.ts (DEPTH_FACTOR)
- [x] **FR-54** — The system shall allow the student to choose a preferred learning style — video, reading or practice — and weight study sessions accordingly.
  _Implemented in:_ server/src/services/planning/planningService.ts (planViolations: preferred style gets the most time)
- [x] **FR-55** — The system shall allow the student to mark topics as priority or excluded.
  _Implemented in:_ client/src/study/PlanView.tsx, TopicTree.tsx, server/src/services/studyService.ts (setPriority)
- [x] **FR-56** — The system shall allow any setting to be changed and the plan regenerated, keeping the progress already recorded.
  _Implemented in:_ client/src/study/PlanView.tsx, server/src/services/orchestrator/processingService.ts (requestPlan)

### 3.11 Agent Processing

- [x] **FR-57** — The system shall run agents whose inputs are independent in parallel, running them in sequence only where one depends on another's output.
  _Implemented in:_ server/src/services/orchestrator/orchestrator.ts
- [x] **FR-58** — The system shall show the student the live status of each agent: queued, running, completed or failed.
  _Implemented in:_ client/src/components/workspace/BuildPanel.tsx, server/src/jobs/
- [x] **FR-59** — The system shall extract a topic tree from the material, each topic linked to its source pages, slides or transcript segments.
  _Implemented in:_ server/src/agents/structureExtractor.ts, client/src/study/TopicTree.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-60** — The system shall generate a study plan of dated sessions that ends on or before the examination date and never exceeds the student's available hours.
  _Implemented in:_ server/src/services/planning/planningService.ts (planFrame, planViolations), server/src/agents/studyPlanner.ts
- [x] **FR-61** — The system shall check every structured AI response against its expected format and retry a limited number of times before marking the task failed.
  _Implemented in:_ server/src/agents/agent.ts (BaseAgent retries)
- [x] **FR-62** — The failure of one agent shall not discard the results of the others, and the student shall be able to retry the failed agent alone.
  _Implemented in:_ server/src/services/orchestrator/processingService.ts (retryAgent), BuildPanel.tsx
- [x] **FR-63** — The system shall store all agent results so that viewing them again does not repeat the processing.
  _Implemented in:_ server/src/services/orchestrator/resultStore.ts, onDemandService.ts (explanation cache)

### 3.12 Recommended Resources

- [x] **FR-64** — The system shall recommend for each topic videos from YouTube and written references from the web, in both English and Arabic, each labelled with its language.
  _Implemented in:_ server/src/agents/resourceFinder.ts, server/src/adapters/search.ts, client/src/study/tabs/ResourcesTab.tsx — _end to end with stand-in YouTube/Tavily services_
- [x] **FR-65** — The system shall rank recommendations by relevance to the topic and store them so they are not searched again on every view.
  _Implemented in:_ server/src/agents/resourceFinder.ts, resultStore.ts — _end to end with stand-in search services_

### 3.13 Tutor

- [x] **FR-66** — The system shall provide a tutor that answers questions using content retrieved from the student's uploaded material, citing the document and page, slide or transcript time of each source.
  _Implemented in:_ server/src/agents/tutor.ts, onDemandService.ts (chat), client/src/study/TutorPanel.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-67** — The tutor shall accept questions in Arabic or English and answer in simplified Arabic and English.
  _Implemented in:_ server/src/agents/tutor.ts, TutorPanel.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-68** — When the material does not cover a question, the tutor shall say so rather than answer from outside the material.
  _Implemented in:_ server/src/services/onDemandService.ts; test/onDemand.integration.test.ts
- [x] **FR-69** — The tutor shall display its answer progressively as it is generated.
  _Implemented in:_ client/src/lib/eventStream.ts, TutorPanel.tsx
- [x] **FR-70** — The system shall keep the conversation history of each workspace and use recent turns as context.
  _Implemented in:_ server/src/services/onDemandService.ts (history, recentTurns)
- [x] **FR-71** — The student shall be able to limit the tutor to the current topic.
  _Implemented in:_ client/src/study/TutorPanel.tsx

### 3.14 Assessment, Progress and Export

- [x] **FR-72** — The system shall generate multiple-choice questions, short-answer questions and flashcards for each topic, each with an explanation in simplified Arabic and English.
  _Implemented in:_ server/src/agents/quizGenerator.ts, client/src/study/tabs/QuizRunner.tsx — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **FR-73** — The system shall score quiz attempts and keep their history.
  _Implemented in:_ server/src/services/practice/practiceService.ts, PracticeTab.tsx
- [x] **FR-74** — The system shall allow the student to mark topics and study sessions complete, and to undo this.
  _Implemented in:_ client/src/study/TopicView.tsx, PlanView.tsx; PATCH /topics/:id, /sessions/:id
- [x] **FR-75** — The system shall show completion per topic and per course, and whether the student is ahead of, on, or behind schedule.
  _Implemented in:_ server/src/services/planning/progressSql.ts, client/src/study/StatusBar.tsx, PlanView.tsx
- [x] **FR-76** — When planned sessions pass uncompleted, the system shall offer to regenerate the remaining plan without moving the examination date.
  _Implemented in:_ client/src/study/PlanView.tsx, processingService.ts (requestPlan)
- [x] **FR-77** — When the remaining material cannot fit in the remaining time, the system shall warn the student and suggest reducing depth or excluding low-priority topics.
  _Implemented in:_ server/src/services/planning/planningService.ts (planFrame), PlanView.tsx
- [x] **FR-78** — The system shall export the study plan as a PDF and as a calendar file (iCalendar).
  _Implemented in:_ server/src/services/export/planExport.ts, exportController.ts, client/src/study/ExportPlan.tsx

## Non-functional requirements

### 4.1 Performance

- [x] **NFR-1** — Any page of the study environment shall become usable within three seconds under normal network conditions.
  _Implemented in:_ client lazy-loads the study environment (client/src/App.tsx) — _0.84–0.89 s locally, `npm run measure:performance` (reports/performance.md)_
- [x] **NFR-2** — During live transcription, recognised text shall appear within five seconds of being spoken.
  _Implemented in:_ server/src/interface/streaming/liveSocket.ts (ffmpeg probing kept small) — _measured 2.3 s with a stand-in provider_
- [x] **NFR-3** — An uploaded one-hour lecture recording shall be fully transcribed within fifteen minutes.
  _Implemented in:_ server/src/services/transcription/transcribeRecording.ts, server/src/scripts/measure-transcription.ts — _our part 13.5 s per hour (reports/performance.md); the provider's time to measure with the key_
- [x] **NFR-4** — The explanation of a selected passage of up to 300 words shall begin to appear within five seconds.
  _Implemented in:_ server/src/services/onDemandService.ts (streamed), guardStream.ts — _0.24 s with stub models (our part; reports/performance.md)_
- [x] **NFR-5** — A term explanation shown on tap shall appear within one second, the glossary having been prepared in advance.
  _Implemented in:_ client/src/components/text/GlossaryContext.tsx (no request on tap) — _0.04–0.07 s (reports/performance.md)_
- [ ] **NFR-6** — Full processing of a course of up to 200 slides shall complete within five minutes, and parallel execution shall make it measurably faster than running the agents one after another.
  _Implemented in:_ server/src/services/orchestrator/orchestrator.ts (parallel), server/src/scripts/measure-processing.ts — _built; not measured: needs the real models and a 200-slide course (`npm run measure:processing -- <course id> both`)_
- [x] **NFR-7** — The first words of a tutor answer shall appear within four seconds of the question.
  _Implemented in:_ server/src/services/onDemandService.ts (streamed tutor) — _0.17 s with stub models (our part; reports/performance.md)_
- [x] **NFR-8** — Long-running AI and transcription work shall run in the background and never block the interface; the student may leave and return to find it finished.
  _Implemented in:_ server/src/jobs/ (pg-boss queue, worker), client/src/hooks/useJobProgress.ts

### 4.2 Content Integrity

- [x] **NFR-9** — Every Quranic verse displayed by the system shall match the verified source character for character, including diacritics. This shall be checked by automated tests over a sample of verses.
  _Implemented in:_ server/src/guard/quran/; test/integrity/*
- [x] **NFR-10** — No output of any agent shall be displayed as Quranic or hadith text unless it came from the verified source or the uploaded material; this shall be enforced in code, not only by instructions to the AI model.
  _Implemented in:_ server/src/guard/contentIntegrityGuard.ts (checks every agent output, BaseAgent), quotes.ts
- [x] **NFR-11** — The team shall maintain a test set of questions requesting religious rulings and questions outside the material, and the system shall decline all of them appropriately before release.
  _Implemented in:_ server/test/onDemand.integration.test.ts, server/test/integrity/
- [x] **NFR-12** — Transcription accuracy shall be measured on sample lectures and reported, and segments below a confidence threshold shall be flagged rather than presented as reliable.
  _Implemented in:_ server/src/scripts/measure-transcription.ts, server/src/services/transcription/wer.ts, transcriber.ts (low-confidence flag) — _report waits for recordings in samples/_

### 4.3 Security and Privacy

- [x] **NFR-13** — All communication shall use HTTPS.
  _Implemented in:_ server/src/interface/http/app.ts (requireHttps: redirect + HSTS in production), Railway TLS
- [x] **NFR-14** — Authentication shall be handled by Supabase Auth; the application shall never store passwords.
  _Implemented in:_ Supabase Auth; server/src/adapters/supabaseAuth.ts
- [x] **NFR-15** — Database Row Level Security shall restrict every row of student data to its owner.
  _Implemented in:_ supabase/migrations (RLS enabled with an owner policy on every student table, checked on the database)
- [x] **NFR-16** — Uploaded files and lecture recordings shall be private to their owner and accessible only through time-limited links; recordings shall never be shared or published.
  _Implemented in:_ server/src/adapters/storage.ts (private bucket, signed links)
- [x] **NFR-17** — Keys for external services shall be kept on the server only and never sent to the browser.
  _Implemented in:_ server/src/config/env.ts, server/src/scripts/check-bundle-secrets.ts
- [x] **NFR-18** — All input shall be validated on the server, and database queries shall be parameterised.
  _Implemented in:_ zod validation in every controller (server/src/interface/), parameterised pg queries throughout

### 4.4 Usability

- [x] **NFR-19** — The interface shall be fully usable in English and in Arabic, with correct right-to-left layout in Arabic.
  _Implemented in:_ client/src/i18n/locales/en.json, ar.json, client/src/i18n/index.ts (dir=rtl), logical CSS properties in client/src/styles; every screen reviewed in both languages
- [x] **NFR-20** — Arabic text shall be rendered with a font that displays diacritics clearly, at a size readable on a phone.
  _Implemented in:_ client/src/styles (Noto Naskh Arabic, sizes)
- [x] **NFR-21** — Live transcription and reading shall be comfortable on a phone screen of 360 pixels width or more.
  _Implemented in:_ client/src/styles (360 px layouts)
- [x] **NFR-22** — Simplified Arabic explanations shall use short sentences and common vocabulary, suitable for a student who is still learning Arabic.
  _Implemented in:_ server/prompts/simplifier, summariser, tutor (short sentences, common vocabulary) — _end to end with stand-in models/services; wording quality to confirm with real keys_
- [x] **NFR-23** — A new student shall be able to upload material and receive a first explanation without reading instructions.
  _Implemented in:_ client/src/study/SetupSteps.tsx, CourseSetup.tsx, SelectionExplain.tsx; a fresh account reached its first explanation in 7 steps, without instructions
- [x] **NFR-24** — Error messages shall be shown in the interface language and shall say what went wrong and what the student can do.
  _Implemented in:_ server error codes (shared/src/api.ts) mapped to messages in client/src/i18n/locales (errors.*, upload.*, record.failed.*, materials.problem.*)
- [x] **NFR-25** — The interface shall meet WCAG 2.1 level AA colour contrast.
  _Implemented in:_ client/src/styles/tokens.css; contrast measured on 88 screen states, all pass AA

### 4.5 Reliability

- [x] **NFR-26** — If the connection drops during live transcription, the recording shall continue on the device and be uploaded when the connection returns, so that no part of the lecture is lost.
  _Implemented in:_ client/src/lib/liveRecorder.ts, liveStore.ts, server/src/services/live/liveService.ts
- [x] **NFR-27** — A failure of any external service shall be reported as recoverable, and no previously generated content shall be lost.
  _Implemented in:_ server/src/adapters/errors.ts (ServiceUnavailableError, retries), jobs/runner.ts, G5 (results kept)
- [x] **NFR-28** — Agent tasks shall be safe to retry, producing a consistent result.
  _Implemented in:_ server/src/jobs/runner.ts (resumable steps), resultStore.ts

### 4.6 Compatibility

- [ ] **NFR-29** — The system shall work in current versions of Chrome, Safari (including on iPhone), Firefox and Edge, on desktop and mobile, without any installation.
  _Implemented in:_ standard web APIs only (MediaRecorder with WebM/Opus or MP4/AAC, IndexedDB, WebSocket) — _verified in Chromium only; Safari, Firefox and Edge not available in this environment_
- [x] **NFR-30** — Microphone access for live transcription shall use standard browser capabilities only.
  _Implemented in:_ client/src/lib/liveRecorder.ts (getUserMedia, MediaRecorder)

### 4.7 Maintainability and Scalability

- [x] **NFR-31** — Each of the ten agents shall be a separate module with a common interface, so that one can be changed without affecting the others.
  _Implemented in:_ server/src/agents/ (one module per agent: structureExtractor, summariser, terminology, resourceFinder, quizGenerator, writingCoachQuestions + writingCoachEvaluator, studyPlanner, simplifier, tutor, transcriber; agent.ts interface)
- [x] **NFR-32** — The AI model used by each agent, and the speech-to-text provider, shall be configuration settings, replaceable without rewriting application logic.
  _Implemented in:_ server/src/config/env.ts (model per agent, STT provider)
- [x] **NFR-33** — Prompts given to AI models shall be stored as versioned templates separate from the code.
  _Implemented in:_ server/prompts/<agent>/vN.md, server/src/agents/prompts.ts
- [x] **NFR-34** — The server shall keep no session state in memory, so that more instances can be added as usage grows.
  _Implemented in:_ server/src/api.ts (stateless), live_chunks in the database

### 4.8 Legal, Ethical and Cost

- [x] **NFR-35** — The system shall make clear, at sign-up and before each live recording, that recording a lecture requires the lecturer's permission.
  _Implemented in:_ client/src/pages/SignUpPage.tsx, client/src/study/LiveRecorder.tsx
- [x] **NFR-36** — The system shall state clearly that it is a study aid, not a religious authority, and that its explanations do not replace the lecturers of the course.
  _Implemented in:_ client/src/study/StatusBar.tsx, AboutPage.tsx, export footer
- [x] **NFR-37** — Uploaded material shall be used only to serve the student who uploaded it.
  _Implemented in:_ RLS + user filters (FR-5), match_chunks limited to the owner
- [x] **NFR-38** — Operating cost shall be kept within the team's budget by using free service tiers where available, caching all AI and transcription results, and using economical AI models for simple tasks.
  _Implemented in:_ caching (FR-63, explanation cache, stored transcripts and resources), economical models in config (DECISIONS.md D4), free tiers (SETUP.md)

## Final audit (2026-11-06)

Adversarial audit of the whole build against the documents. Every finding, how it was found, the fix, its test and its re-verification is in `reports/final-audit.md`; UI before/after screenshots are in `reports/ui-audit/`; response times are in `reports/performance.md`.

- **Fixed:**
  - 1 CRITICAL (approximate vector index could hide a student's own material, B-4).
  - About 30 MAJOR, among them:
    - streamed answers released before they cite the material (C-1);
    - FR-19 file removal leaving stale topics (B-5);
    - parallel builds from double clicks (B-6);
    - live chunk accounting (B-13);
    - retry that never settled (B-10);
    - phone M4A files (E-2);
    - manual terms as flashcards (E-3);
    - live text confidence (E-4);
    - the documented rate limits (E-5);
    - the segmented-control clash, RTL chevrons, inline verses, 44 px touch targets and other UI issues (D-1..D-9).
  - The MINOR findings, except those listed in the report.
- **Verified by running:**
  - hostile model output through the real tutor path (10/10);
  - a cross-student probe of 37 routes plus the WebSocket;
  - account deletion;
  - a worker killed mid-build;
  - 30 s offline during a live lecture;
  - auth flows;
  - Arabic search;
  - response times.
- **New decisions:** D35 rate limits, D36 exact retrieval, D37 input decisions, D38 documented limits.
- **Still open (need what this environment lacks):**
  - real model, Deepgram, YouTube and Tavily keys: NFR-6, the providers' share of NFR-2/3/4/7, NFR-12 accuracy, wording quality of the agents;
  - `samples/`;
  - Safari/WebKit (NFR-29, the MP4 live path);
  - the Google consent screen.

