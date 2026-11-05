# Mu'een — مُعين

A web study environment that helps international students of the Islamic sciences at the Islamic University of Madinah overcome the Arabic language barrier in their courses: reading, lectures, terminology and writing.

University Software Engineering project (Semester 481) — Ali Hajem · Mohammed Trawli · Instructor: Dr. Ahmed Alkhodre.

- Specification: [`docs/`](docs) (requirements, architecture, UML). Rules for contributors: [`CLAUDE.md`](CLAUDE.md).
- Setting up the services: [`SETUP.md`](SETUP.md). Decisions the documents left open: [`DECISIONS.md`](DECISIONS.md). Progress per requirement: [`PROGRESS.md`](PROGRESS.md).

## Run it

```bash
npm install
cp .env.example .env        # then fill it in, see SETUP.md
npm run db:migrate          # create the tables in Supabase
npm run db:import-quran     # load the verified Quran text
npm run dev                 # client (5173) + API (3000) + worker
```

Other scripts: `npm run job:demo -w server -- <workspace id>` (a 20 s test job), `npm run build`, `npm start` (API, serves the built client), `npm run start:worker`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run db:verify`, `npm run check:secrets` (after a build), `npm run quran:measure`.

Database integration tests run against a local PostgreSQL with pgvector: `TEST_DATABASE_URL=postgresql://postgres@localhost:54322/postgres npm test`.

## Quran text

The Quran text is the **Tanzil Quran Text** (Uthmani, version 1.1), Copyright (C) 2007–2026 Tanzil Project, licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/). Source: [Tanzil Project — tanzil.net](https://tanzil.net). It is included verbatim, without changes, with its copyright notice, in [`server/data/quran-uthmani.txt`](server/data/quran-uthmani.txt). Check for updates at <https://tanzil.net/updates/>.

The surah names in [`shared/src/surahs.ts`](shared/src/surahs.ts) come from the **Tanzil Quran Metadata** (quran-data.js, version 1.0), Copyright (C) 2008–2009 Tanzil.info, licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).

The application never lets an AI model write Quran or hadith text; verses are shown only from this verified text (FR-45, FR-47, NFR-10).
