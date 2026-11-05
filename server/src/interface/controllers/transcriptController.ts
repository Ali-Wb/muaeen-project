import { Router } from 'express';
import { z } from 'zod';
import { SEGMENT_TEXT_MAX } from '@muaeen/shared';
import { ServiceUnavailableError } from '../../adapters/errors';
import type { TranscriptService } from '../../services/transcription/transcriptService';
import { currentUser } from '../middleware/auth';
import { badRequest, issues, notFound, uuidParam } from '../http/validation';
import { wrap } from '../http/wrap';

const correctionBody = z.strictObject({ text: z.string().trim().min(1).max(SEGMENT_TEXT_MAX) });

/** /api/recordings/:id/transcript and /segments/:segmentId (FR-24..FR-26, G9). */
export function transcriptRoutes(transcripts: TranscriptService): Router {
  const r = Router();
  r.get('/:id/transcript', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const t = id.success ? await transcripts.transcript(currentUser(res).id, id.data) : null;
    if (!t) return notFound(res, 'Recording not found');
    res.json(t);
  }));
  r.patch('/:id/segments/:segmentId', wrap(async (req, res) => {
    const id = uuidParam.safeParse(req.params.id);
    const segmentId = uuidParam.safeParse(req.params.segmentId);
    if (!id.success || !segmentId.success) return notFound(res, 'Segment not found');
    const body = correctionBody.safeParse(req.body);
    if (!body.success) return badRequest(res, issues(body.error));
    try {
      const seg = await transcripts.correctSegment(currentUser(res).id, id.data, segmentId.data, body.data.text);
      if (!seg) return notFound(res, 'Segment not found');
      res.json(seg);
    } catch (err) {
      // The corrected chunk needs a new embedding; without it nothing is changed.
      if (err instanceof ServiceUnavailableError) return void res.status(503).json({ error: { code: 'service_unavailable', message: 'The embedding service is unavailable; try again' } });
      throw err;
    }
  }));
  return r;
}
