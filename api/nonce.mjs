// Vercel function: GET /api/nonce?key=<keyHash>. See api.mjs.
import { handleNonce, json } from "../dist/api.bundle.mjs"; // built by `npm run bundle` (see vercel.json)

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "GET only" });
  try { await handleNonce(req, res); } catch (e) { if (!res.headersSent) json(res, 500, { error: "server error" }); }
}
