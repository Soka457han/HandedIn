// Vercel function: POST /api/handin. See api.mjs.
import { handleHandIn, json, sameOriginPost } from "../dist/api.bundle.mjs"; // built by `npm run bundle` (see vercel.json)
// Keeps the function running after a 202 "pending" reply until the send settles. A no-op off Vercel.
import { waitUntil } from "@vercel/functions";

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  if (!sameOriginPost(req, "https")) return json(res, 403, { error: "forbidden" });
  try { await handleHandIn(req, res, { waitUntil }); } catch (e) { if (!res.headersSent) json(res, 400, { error: "bad request" }); }
}
