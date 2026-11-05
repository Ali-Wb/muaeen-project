# Transcription accuracy (NFR-12) and speed (NFR-3)

Measured 2026-11-05 20:51 UTC with `npm run measure:transcription`.
Provider: Deepgram `nova-3`, language `ar` (DECISIONS.md D1) — **at http://localhost:4013, not the real provider: these numbers say nothing about accuracy**.
Audio: samples/ — each file with a reference transcript of the same name (.txt).

Word error rate = (substitutions + deletions + insertions) / reference words, after removing tashkeel, tatweel and punctuation and unifying أ/إ/آ/ا, ى/ي and ة/ه in both texts. Low-confidence segments are those below 0.75 mean word confidence (FR-26).

**No measurement yet:** the folder has no audio files.

To measure: put lecture recordings (mp3, m4a, wav or webm) in `samples/`, each with a careful reference transcript of the same name (e.g. `lecture-1.mp3` and `lecture-1.txt`), set `DEEPGRAM_API_KEY`, and run `npm run measure:transcription`. Use the longest recording for NFR-3.
