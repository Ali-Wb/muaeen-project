import { spawn } from 'node:child_process';
import { ServiceUnavailableError } from '../../adapters/errors';

/**
 * ffmpeg (G14): all audio goes through ffmpeg into the format the speech-to-text
 * provider needs — 16 kHz mono, as FLAC for a whole file and as raw 16-bit PCM
 * (linear16) for a live stream. Uploaded MP3/M4A/WAV and the browser's live
 * WebM/Opus (Chrome) or MP4/AAC (Safari) all take the same path.
 */
export const SAMPLE_RATE = 16_000;
/** Bytes of linear16 mono audio per second. */
export const PCM_BYTES_PER_SECOND = SAMPLE_RATE * 2;

let binary = process.env.FFMPEG_PATH || 'ffmpeg';
export function setFfmpegPath(path: string): void {
  binary = path;
}

/** The installed ffmpeg's version line, or null when it cannot be run (checked when a process starts). */
export function ffmpegVersion(): Promise<string | null> {
  return new Promise((resolve) => {
    const p = spawn(binary, ['-version']);
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.on('error', () => resolve(null));
    p.on('close', (code) => resolve(code === 0 ? (out.split('\n')[0] ?? 'ffmpeg') : null));
  });
}

/** "time=01:02:03.45" in ffmpeg's progress output → seconds (the last one is the total). */
function lastTime(stderr: string): number | null {
  const all = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/gu)];
  const m = all.at(-1);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Converts any audio file to 16 kHz mono FLAC; returns it with the audio's length. */
export function toFlac(input: Buffer): Promise<{ data: Buffer; durationSec: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(binary, ['-hide_banner', '-nostdin', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-sample_fmt', 's16', '-f', 'flac', 'pipe:1']);
    const out: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => out.push(d));
    p.stderr.on('data', (d: Buffer) => (err += d.toString()).length > 200_000 && (err = err.slice(-50_000)));
    p.on('error', (e) => reject(new ServiceUnavailableError('ffmpeg', `cannot run ffmpeg: ${e.message}`, false)));
    p.stdin.on('error', () => undefined); // ffmpeg may stop reading early on a bad file; the exit code says why
    p.on('close', (code) => {
      const data = Buffer.concat(out);
      const durationSec = lastTime(err);
      if (code !== 0 || !data.length || durationSec === null) return reject(new AudioUnreadable(err.split('\n').filter(Boolean).slice(-2).join(' ')));
      resolve({ data, durationSec });
    });
    p.stdin.end(input);
  });
}

/** The audio could not be decoded (damaged or not audio): not retried. */
export class AudioUnreadable extends Error {
  constructor(detail: string) {
    super(`audio could not be read: ${detail}`);
    this.name = 'AudioUnreadable';
  }
}

export interface PcmDecoder {
  write(chunk: Buffer): void;
  end(): void;
  kill(): void;
}

/**
 * A live decoder: the browser's container stream (WebM or fragmented MP4) in,
 * linear16 PCM out as it is decoded. One per live session.
 */
export function pcmDecoder(onPcm: (pcm: Buffer) => void, onExit: (code: number | null) => void): PcmDecoder {
  const p = spawn(binary, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', '+nobuffer', '-probesize', '8192', '-analyzeduration', '0', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 's16le', 'pipe:1']);
  p.stdout.on('data', (d: Buffer) => onPcm(d));
  p.stderr.on('data', () => undefined);
  p.stdin.on('error', () => undefined);
  p.on('error', () => onExit(null));
  p.on('close', (code) => onExit(code));
  return {
    write: (chunk) => {
      if (!p.stdin.destroyed) p.stdin.write(chunk);
    },
    end: () => p.stdin.end(),
    kill: () => p.kill('SIGKILL'),
  };
}
