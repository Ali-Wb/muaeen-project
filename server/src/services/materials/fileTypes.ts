import { fileTypeFromBuffer } from 'file-type';
import type { DocumentFileType } from '@muaeen/shared';

/**
 * Accepted uploads, decided by the file's actual content (magic bytes), never
 * only by its name or the browser's claim (FR-11, FR-12, FR-13).
 */
export type DetectedFile =
  | { kind: 'document'; fileType: DocumentFileType; mimeType: string; ext: string }
  | { kind: 'audio'; mimeType: string; ext: string };

const DOCUMENTS: Record<string, { fileType: DocumentFileType; ext: string }> = {
  'application/pdf': { fileType: 'pdf', ext: 'pdf' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { fileType: 'pptx', ext: 'pptx' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { fileType: 'docx', ext: 'docx' },
  'image/png': { fileType: 'image', ext: 'png' },
  'image/jpeg': { fileType: 'image', ext: 'jpg' },
};

const AUDIO: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/x-m4a': 'm4a',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
};

export async function detectFile(data: Buffer): Promise<DetectedFile | null> {
  const t = await fileTypeFromBuffer(data);
  if (!t) return null;
  const doc = DOCUMENTS[t.mime];
  if (doc) return { kind: 'document', ...doc, mimeType: t.mime };
  const audioExt = AUDIO[t.mime];
  if (audioExt) return { kind: 'audio', mimeType: t.mime, ext: audioExt };
  return null;
}
