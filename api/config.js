// GET /api/config → which server features are switched on (never returns keys).
import { send, config } from './_lib.js';
export default function handler(req, res) {
  send(res, 200, { ai: !!config.aiProvider(), stt: config.sttReady(), provider: config.aiProvider() || null });
}
