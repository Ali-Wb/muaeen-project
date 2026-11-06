# Performance (NFR-1 to NFR-7)

Measured 2026-11-06 during the final audit, on the local stack (production client build served by the API, PostgreSQL + pgvector, Supabase Auth and Storage in containers, one worker).

**What these numbers are and are not.** This environment has no OpenRouter, Deepgram, YouTube or Tavily keys. The language models and the speech-to-text provider are local stand-ins that answer at once, so each time below is **Mu'een's own part** of the path: retrieval, the Integrity Guard's streaming checks, the database, the network hop and the browser. It does not include the time the real model or provider takes. With the real services, add their time to the first token or result and re-run the same commands (SETUP.md §6).

## How to measure

```bash
npm run measure:performance -- <app url> <email> <password> <course id> [runs]   # NFR-1, NFR-4, NFR-5, NFR-7
npm run measure:transcription -- [--dir <folder>]                                # NFR-3 (and NFR-12)
npm run measure:processing -- <course id> both                                    # NFR-6
```

`measure:performance` signs in as the student and times what the student meets:
- the study environment and plan in a fresh browser until the topic text / plan title is on screen;
- a tap on a glossary term until its explanation shows;
- the first checked part of an explanation (random passages of 20–300 words, so the cache is not what is timed; cached answers are reported separately);
- the first checked part of a tutor answer (questions made from the topic's own words; fixed replies are counted separately).

Each step is run 5 times; the table gives the median and the slowest run.

## Results

### Stub agents (the app as run locally)

| Requirement | What | Limit | Median | Slowest | Met | Note |
|---|---|---|---|---|---|---|
| NFR-1 | study environment usable (topic text on screen, cold browser) | 3.00 s | 0.84 s | 0.89 s | yes |  |
| NFR-1 | plan page usable (cold browser, after the study page) | 3.00 s | 0.84 s | 0.86 s | yes |  |
| NFR-5 | term explanation shown after a tap | 1.00 s | 0.05 s | 0.06 s | yes |  |
| NFR-4 | explanation of a passage (≤ 300 words) starts to appear | 5.00 s | 0.24 s | 0.24 s | yes | 2 new explanations timed; 3 passages were already explained (cache) |
| NFR-7 | first words of a tutor answer appear | 4.00 s | 0.17 s | 0.18 s | yes | 5 of 5 were answers from the material (others: fixed replies) |

### Real on-demand agents and streaming Guard, with a scripted model that answers at once

| Requirement | What | Limit | Median | Slowest | Met | Note |
|---|---|---|---|---|---|---|
| NFR-1 | study environment usable (topic text on screen, cold browser) | 3.00 s | 0.84 s | 0.86 s | yes |  |
| NFR-1 | plan page usable (cold browser, after the study page) | 3.00 s | 0.85 s | 0.86 s | yes |  |
| NFR-5 | term explanation shown after a tap | 1.00 s | 0.05 s | 0.06 s | yes |  |
| NFR-4 | explanation of a passage (≤ 300 words) starts to appear | 5.00 s | 0.02 s | 0.02 s | yes | 1 new explanations timed; 4 passages were already explained (cache) |
| NFR-7 | first words of a tutor answer appear | 4.00 s | 0.01 s | 0.02 s | yes | 5 of 5 were answers from the material (others: fixed replies) |

### Other requirements

| Requirement | Limit | Measured here | Met (our part) | Still to measure |
|---|---|---|---|---|
| NFR-2 live text | 5 s | 2.3 s, 2.3 s, 2.3 s from "Start recording" to the first Arabic text (browser, fake microphone, stand-in Deepgram streaming one piece a second) | yes | the real provider's streaming delay |
| NFR-3 one-hour recording | 15 min | 13.5 s for a 60-minute MP3: ffmpeg to FLAC, segmenting, chunks and embeddings (`measure:transcription` with the stand-in) | yes | Deepgram's processing time for one hour (pre-recorded API, typically well under a minute) |
| NFR-6 200 slides | 5 min, parallel faster than sequential | not measurable here: with instant stub models both modes take seconds and say nothing about parallelism | — | `measure:processing -- <course id> both` on a 200-slide course with the real models |

## Notes

- NFR-1 was measured on the local network. The client is split: the study screen is a lazily loaded chunk of about 18 KB gzipped (D28), and the page waits on one API call for the topic tree and one for the topic.
- NFR-4 and NFR-7 include the Guard holding back a streamed answer until it cites the material (audit C-1). With an instant model that wait is the time to the model's first citation marker, a few hundred characters at most. With a real model it adds the time to generate the first cited sentence, which is why the prompts ask for a citation after every sentence.
- Nothing slow was found in our part. The slowest step is the explanation's first part with stub agents (0.24 s): one embedding call, retrieval of the surroundings and the first checked segment.
