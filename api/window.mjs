// Vercel function: GET /api/window?address=0x…. See api.mjs.
import { handleWindow, json } from "../dist/api.bundle.mjs"; // built by `npm run bundle` (see vercel.json)

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "GET only" });
  try { await handleWindow(req, res); } catch (e) { if (!res.headersSent) json(res, 500, { error: "server error" }); }
}
