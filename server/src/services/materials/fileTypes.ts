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

/**
 * The handler types of an MP4's tracks ('soun', 'vide', …), read from their
 * `hdlr` boxes. Phone recorders write M4A audio with the generic `isom` or
 * `mp42` brand, which content sniffing reports as video/mp4.
 */
function mp4TrackKinds(data: Buffer): Set<string> {
  const kinds = new Set<string>();
  for (let at = data.indexOf('hdlr'); at >= 4; at = data.indexOf('hdlr', at + 4)) {
    // box: size(4) 'hdlr'(4) version+flags(4) pre_defined(4) handler_type(4)
    if (at + 16 <= data.length) kinds.add(data.toString('latin1', at + 12, at + 16));
  }
  return kinds;
}

export async function detectFile(data: Buffer): Promise<DetectedFile | null> {
  const t = await fileTypeFromBuffer(data);
  if (!t) return null;
  if (t.mime === 'video/mp4') {
    // FR-12: an MP4 with only sound tracks is an M4A recording; one with a video track is refused.
    const kinds = mp4TrackKinds(data);
    return kinds.has('soun') && !kinds.has('vide') ? { kind: 'audio', mimeType: 'audio/mp4', ext: 'm4a' } : null;
  }
  const doc = DOCUMENTS[t.mime];
  if (doc) return { kind: 'document', ...doc, mimeType: t.mime };
  const audioExt = AUDIO[t.mime];
  if (audioExt) return { kind: 'audio', mimeType: t.mime, ext: audioExt };
  return null;
}
