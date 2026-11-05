import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createDeepgramAdapter } from '../adapters/speechToText';
import { LOW_CONFIDENCE, Transcriber } from '../agents/transcriber';
import { loadConfigOrExit } from '../config';
import { setFfmpegPath, toFlac } from '../services/audio/ffmpeg';
import { wordErrorRate, type WerResult } from '../services/transcription/wer';

/**
 * npm run measure:transcription [-- --dir <folder>] [--out <report.md>]
 *
 * NFR-12 and NFR-3: every audio file in samples/ (mp3, m4a, wav, webm) that has
 * a reference transcript beside it (same name, .txt) is transcribed exactly as
 * the transcription job does it (ffmpeg to FLAC, then the configured
 * speech-to-text provider, then segmenting). The word error rate is measured
 * after normalising tashkeel and punctuation, and the time taken is recorded
 * (NFR-3: a one-hour lecture within fifteen minutes). The result is written to
 * reports/transcription-accuracy.md. Uses the real provider and its credit.
 */
const config = loadConfigOrExit('worker');
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const root = path.resolve(import.meta.dirname, '../../..');
const dir = path.resolve(arg('--dir') ?? path.join(root, 'samples'));
const out = path.resolve(arg('--out') ?? path.join(root, 'reports/transcription-accuracy.md'));
const AUDIO = /\.(mp3|m4a|wav|webm)$/iu;

setFfmpegPath(config.stt.ffmpegPath);
const stt = createDeepgramAdapter({ apiKey: config.stt.deepgram.apiKey, model: config.stt.deepgram.model, language: config.stt.language, baseUrl: config.stt.deepgram.baseUrl });
const transcriber = new Transcriber(stt, `deepgram/${config.stt.deepgram.model}`);

interface Row {
  file: string;
  minutes: number;
  seconds: { ffmpeg: number; provider: number };
  result: WerResult | null;
  segments: number;
  lowConfidence: number;
  note?: string;
}

const files = existsSync(dir) ? readdirSync(dir).filter((f) => AUDIO.test(f)).sort() : [];
const rows: Row[] = [];
for (const file of files) {
  const refPath = path.join(dir, file.replace(AUDIO, '.txt'));
  if (!existsSync(refPath)) {
    console.log(`skip ${file}: no reference ${path.basename(refPath)}`);
    continue;
  }
  console.log(`transcribing ${file} …`);
  const t0 = performance.now();
  const flac = await toFlac(readFileSync(path.join(dir, file)));
  const t1 = performance.now();
  const r = await transcriber.run({ data: { audio: flac.data, mimeType: 'audio/flac' }, context: { chunks: [] } });
  const t2 = performance.now();
  const row: Row = { file, minutes: flac.durationSec / 60, seconds: { ffmpeg: (t1 - t0) / 1000, provider: (t2 - t1) / 1000 }, result: null, segments: 0, lowConfidence: 0 };
  if (r.status === 'ok') {
    const text = r.output.segments.map((s) => s.text).join(' ');
    row.result = wordErrorRate(readFileSync(refPath, 'utf8'), text);
    row.segments = r.output.segments.length;
    row.lowConfidence = r.output.segments.filter((s) => s.lowConfidence).length;
  } else row.note = 'transcriber failed';
  rows.push(row);
  console.log(`  ${row.minutes.toFixed(1)} min, WER ${row.result ? (row.result.wer * 100).toFixed(1) + '%' : '—'}, ${(row.seconds.ffmpeg + row.seconds.provider).toFixed(1)} s`);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const total = rows.reduce((a, r) => ({ ref: a.ref + (r.result?.referenceWords ?? 0), err: a.err + (r.result ? r.result.wer * r.result.referenceWords : 0) }), { ref: 0, err: 0 });
const lines = [
  '# Transcription accuracy (NFR-12) and speed (NFR-3)',
  '',
  `Measured ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with \`npm run measure:transcription\`.`,
  `Provider: Deepgram \`${config.stt.deepgram.model}\`, language \`${config.stt.language}\` (DECISIONS.md D1)${config.stt.deepgram.baseUrl.includes('api.deepgram.com') ? '' : ` — **at ${config.stt.deepgram.baseUrl}, not the real provider: these numbers say nothing about accuracy**`}.`,
  `Audio: ${path.relative(root, dir) || '.'}/ — each file with a reference transcript of the same name (.txt).`,
  '',
  'Word error rate = (substitutions + deletions + insertions) / reference words, after removing tashkeel, tatweel and punctuation and unifying أ/إ/آ/ا, ى/ي and ة/ه in both texts. Low-confidence segments are those below ' +
    `${LOW_CONFIDENCE} mean word confidence (FR-26).`,
  '',
];
if (!rows.length) {
  lines.push(
    `**No measurement yet:** ${files.length ? 'no audio file in the folder has a reference .txt beside it.' : 'the folder has no audio files.'}`,
    '',
    'To measure: put lecture recordings (mp3, m4a, wav or webm) in `samples/`, each with a careful reference transcript of the same name (e.g. `lecture-1.mp3` and `lecture-1.txt`), set `DEEPGRAM_API_KEY`, and run `npm run measure:transcription`. Use the longest recording for NFR-3.',
  );
} else {
  lines.push('| File | Length | Reference words | WER | Sub / Del / Ins | Segments (low confidence) | ffmpeg | Provider | Total |', '|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const w = r.result;
    lines.push(
      `| ${r.file} | ${r.minutes.toFixed(1)} min | ${w?.referenceWords ?? '—'} | ${w ? pct(w.wer) : (r.note ?? '—')} | ${w ? `${w.substitutions} / ${w.deletions} / ${w.insertions}` : '—'} | ${r.segments} (${r.lowConfidence}) | ${r.seconds.ffmpeg.toFixed(1)} s | ${r.seconds.provider.toFixed(1)} s | ${(r.seconds.ffmpeg + r.seconds.provider).toFixed(1)} s |`,
    );
  }
  const longest = rows.reduce((a, b) => (b.minutes > a.minutes ? b : a));
  const t = longest.seconds.ffmpeg + longest.seconds.provider;
  lines.push(
    '',
    `**Overall WER:** ${total.ref ? pct(total.err / total.ref) : '—'} over ${total.ref} reference words.`,
    '',
    `**NFR-3:** the longest recording (${longest.minutes.toFixed(1)} min) took ${t.toFixed(1)} s to transcribe; scaled to one hour that is about ${((t / longest.minutes) * 60 / 60).toFixed(1)} min (limit 15 min). Chunking and embedding add a few seconds per hour of audio.`,
  );
}
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, lines.join('\n') + '\n');
console.log(`report written to ${path.relative(root, out)}`);
