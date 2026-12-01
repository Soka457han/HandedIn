// Vercel function: POST /api/verify. See api.mjs.
import { handleVerify, json, sameOriginPost, errText } from "../dist/api.bundle.mjs"; // built by `npm run bundle` (see vercel.json)

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  if (!sameOriginPost(req, "https")) return json(res, 403, { error: "forbidden" });
  try { await handleVerify(req, res); } catch (e) { if (!res.headersSent) json(res, 400, { error: errText(e) }); }
}
