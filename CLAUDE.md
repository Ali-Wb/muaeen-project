# Mu'een — rules for every session

## Source of truth
- docs/Muaeen_Requirements.pdf (FR-1..FR-78, NFR-1..NFR-38), docs/Muaeen_Architecture.pdf, docs/Muaeen_UML_Diagrams.pdf.
- Build exactly what they specify. Nothing missing, nothing added. If something is unclear, ask me; do not invent features.
- Reference requirement IDs (e.g. FR-27) in code comments where a requirement is implemented.

## Priorities
- This is a university project, not a product. Priority is: works correctly, no bugs, polished UI.
- Do NOT add scalability or security hardening beyond what the documents state. Implement the documented security/scalability requirements (NFR-13..18, NFR-34) in the simplest correct way.
- Prefer simple, boring, well-known libraries.

## Fixed decisions (resolutions of gaps in the documents)
- G1 Workspace–Topic multiplicity is 0..* (the UML 1..* is an error).
- G2 topics table has summary_simplified_ar, summary_en, key_concepts columns (FR-29, FR-63).
- G3 session_topics join table; study_sessions.activities stores minutes per reading/video/practice (FR-54).
- G4 All AI-generated text is stored as RichText JSON blocks; verse references and source quotes are blocks (implements SacredTextRef / VerseReference / SourceQuote).
- G5 Processing is incremental: existing topics keep their IDs; only new or changed topics are regenerated; old quizzes and attempts are kept.
- G6 Extraction + embedding run automatically after each upload. The agent pipeline runs when the student presses "Build study environment" and automatically after a lecture transcript is saved.
- G7 MCQ auto-scored; short answers are self-marked by the student after seeing the model answer.
- G8 Manual glossary term: student enters the term and optional own notes (simplified Arabic / English).
- G9 Transcript corrections update the segment and its chunk + embedding; agents are not re-run automatically.
- G10 Max upload size 50 MB per file (config value MAX_UPLOAD_MB).
- G11 DOCX location = page from Word's stored page breaks, else paragraph number.
- G12 Scanned PDFs without a text layer are reported per FR-17; OCR is for images (FR-15).
- G13 RLS policies on every student table (NFR-15) AND every server query filters by the authenticated user id (FR-5).
- G14 Server pipes all audio through ffmpeg into the format the speech-to-text provider needs.
- G15 TypeScript everywhere.
- G16 Personal ruling requests get the fixed FR-48 reply; questions about what the material says are answered from the material.
- G17 Arabic quotations in agent text not found verbatim in the cited source are removed (FR-47, NFR-10).
- G18 Study Planner output is validated in code against FR-60; violations count as invalid output and are retried (FR-61).
- G19 Numeric thresholds are chosen, tested on samples/, and recorded in DECISIONS.md.

## Architecture (do not deviate)
- client/: React single-page app (Vite + TypeScript). Holds no API keys and no business rules.
- server/: Node.js + Express + TypeScript. Two entry points from the same code: api (REST, SSE, WebSocket, on-demand agents) and worker (job queue, ingestion, batch transcription, orchestrator, batch agents).
- Supabase: PostgreSQL + pgvector, Storage (private bucket), Auth (email + Google). The browser uses supabase-js ONLY to sign in; everything else goes through our server.
- External services only through adapters in server/src/adapters: OpenRouter (LLM + embeddings), speech-to-text, YouTube Data API v3, Tavily.
- Job queue lives in PostgreSQL.
- Ten agents, one interface (Agent), one abstract base class (BaseAgent) that always passes output through ContentIntegrityGuard.
- Agent prompts are versioned template files in server/prompts/<agent>/vN.md (NFR-33). Model per agent comes from config (NFR-32).

## UI
- Use the taste skill (design-taste-frontend) for every screen you design or change, including its browser check of your own output. No generic or sloppy UI.
- Interface switchable English/Arabic with full RTL (FR-7, NFR-19). Every user-facing string goes through the localisation files; no hard-coded text.
- Must work at 360px phone width (NFR-21) and meet WCAG 2.1 AA contrast (NFR-25).
- Arabic font must show tashkeel clearly (NFR-20).

## Definition of done (for every prompt)
1. Typecheck and lint pass; all tests pass.
2. Start the app and actually exercise the feature in a browser (use samples/ files where relevant). Fix every bug you find.
3. Check both English and Arabic (RTL) and a 360px-wide viewport for any UI you touched.
4. Update PROGRESS.md: what was built, which FR/NFR IDs it covers, anything left open.
5. Commit with a clear message.
