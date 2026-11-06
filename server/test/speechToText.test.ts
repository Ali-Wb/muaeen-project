import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { QuotaExceededError } from '../src/adapters/errors';
import { createDeepgramAdapter, type LivePiece } from '../src/adapters/speechToText';
import { AudioUnreadable, PCM_BYTES_PER_SECOND, pcmDecoder, toFlac } from '../src/services/audio/ffmpeg';

/** The speech-to-text adapter against a stand-in Deepgram, and the ffmpeg conversions (G14). */
const tone = (seconds: number, format: string, extra: string[] = []) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, ...extra, '-f', format, 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });

describe('ffmpeg (G14)', () => {
  it('turns any audio into 16 kHz mono FLAC and measures its length', async () => {
    for (const [format, extra] of [['mp3', []], ['wav', []], ['adts', ['-c:a', 'aac']]] as const) {
      const out = await toFlac(tone(3, format, [...extra]));
      expect(out.data.subarray(0, 4).toString()).toBe('fLaC');
      expect(out.durationSec).toBeGreaterThan(2.8);
      expect(out.durationSec).toBeLessThan(3.3);
    }
  });

  it('refuses something that is not audio', async () => {
    await expect(toFlac(Buffer.from('not audio at all'))).rejects.toBeInstanceOf(AudioUnreadable);
  });

  it('decodes a browser-style WebM/Opus stream arriving in pieces into PCM', async () => {
    const webm = tone(2, 'webm', ['-c:a', 'libopus', '-b:a', '24k']);
    const pcm: Buffer[] = [];
    const exited = new Promise<number | null>((resolve) => {
      const dec = pcmDecoder((d) => pcm.push(d), resolve);
      const step = Math.ceil(webm.length / 4);
      for (let i = 0; i < webm.length; i += step) dec.write(webm.subarray(i, i + step));
      dec.end();
    });
    expect(await exited).toBe(0);
    const seconds = Buffer.concat(pcm).length / PCM_BYTES_PER_SECOND;
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(2.2);
  });
});

describe('Deepgram adapter (D1)', () => {
  let server: Server;
  let base = '';
  const seen: { auth?: string; query?: string; type?: string; bytes?: number; live: number; closeStream: boolean } = { live: 0, closeStream: false };
  let status = 200;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let n = 0;
      req.on('data', (c: Buffer) => (n += c.length));
      req.on('end', () => {
        Object.assign(seen, { auth: req.headers.authorization, query: req.url, type: req.headers['content-type'], bytes: n });
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            metadata: { duration: 2.5 },
            results: { channels: [{ alternatives: [{ words: [{ word: 'الحمد', punctuated_word: 'الحمد', start: 0.1, end: 0.6, confidence: 0.97 }, { word: 'لله', punctuated_word: 'لله.', start: 0.6, end: 1.0, confidence: 0.6 }] }] }] },
          }),
        );
      });
    });
    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws, req) => {
      seen.auth = req.headers.authorization;
      seen.query = req.url;
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          if (JSON.parse(data.toString()).type === 'CloseStream') {
            seen.closeStream = true;
            ws.close();
          }
          return;
        }
        seen.live += (data as Buffer).length;
        ws.send(JSON.stringify({ type: 'Results', is_final: false, start: 0, duration: 1, channel: { alternatives: [{ transcript: 'الحمد', confidence: 0.8 }] } }));
        ws.send(JSON.stringify({ type: 'Results', is_final: true, start: 0, duration: 1, channel: { alternatives: [{ transcript: 'الحمد لله', confidence: 0.9 }] } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const adapter = () => createDeepgramAdapter({ apiKey: 'dg', model: 'nova-3', language: 'ar', baseUrl: base, requestsPerMinute: 1000 });

  it('transcribes a file: model and language from the settings, words with times and confidence', async () => {
    const r = await adapter().transcribeFile(Buffer.from('fLaC....'), 'audio/flac');
    expect(seen.auth).toBe('Token dg');
    expect(seen.type).toBe('audio/flac');
    expect(new URLSearchParams(seen.query!.split('?')[1]).get('model')).toBe('nova-3');
    expect(new URLSearchParams(seen.query!.split('?')[1]).get('language')).toBe('ar');
    expect(r).toEqual({ durationSec: 2.5, words: [{ text: 'الحمد', start: 0.1, end: 0.6, confidence: 0.97 }, { text: 'لله.', start: 0.6, end: 1.0, confidence: 0.6 }] });
  });

  it('a used-up credit is a clear quota error', async () => {
    status = 402;
    try {
      await expect(adapter().transcribeFile(Buffer.from('x'), 'audio/flac')).rejects.toBeInstanceOf(QuotaExceededError);
    } finally {
      status = 200;
    }
  });

  it('streams PCM and returns interim and final text', async () => {
    const pieces: LivePiece[] = [];
    const s = await adapter().stream((p) => pieces.push(p), (e) => {
      throw e;
    });
    expect(new URLSearchParams(seen.query!.split('?')[1]).get('encoding')).toBe('linear16');
    s.send(Buffer.alloc(PCM_BYTES_PER_SECOND));
    await new Promise((r) => setTimeout(r, 100));
    await s.finish();
    expect(seen.live).toBe(PCM_BYTES_PER_SECOND);
    expect(seen.closeStream).toBe(true);
    expect(pieces.map((p) => [p.text, p.final])).toEqual([
      ['الحمد', false],
      ['الحمد لله', true],
    ]);
  });
});
