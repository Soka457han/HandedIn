// server.mjs - the Handed In website on your own machine: http://localhost:5173
// The relay pays from ~/.config/handedin/relay.env (or RELAY_MNEMONIC). The public site runs the same API
// (api.mjs) as Vercel functions; see api/ and vercel.json.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { json, handleState, handleNonce, handleHandIn, handleVerify, handleDrill, sameOriginPost } from "./api.mjs";

const PORT = Number(process.env.PORT ?? 5173);
const HOST = "127.0.0.1";
// The page and its script (built into web/ by npm run bundle).
const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/student.js": ["student.js", "text/javascript; charset=utf-8"] };
const POSTS = { "/api/handin": handleHandIn, "/api/verify": handleVerify, "/api/drill": handleDrill };

// Only this page may call the API: the browser must be on localhost, and a POST must be same-origin JSON.
// Without this, any website you visit could make the relay spend test QOR.
function allowed(req) {
  const host = req.headers.host ?? "";
  if (host !== `localhost:${PORT}` && host !== `${HOST}:${PORT}`) return false;
  return req.method !== "POST" || sameOriginPost(req, "http");
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (!allowed(req)) return json(res, 403, { error: `forbidden: open the page at http://localhost:${PORT}` });
  try {
    if (req.method === "GET" && FILES[url.pathname]) {
      const [file, type] = FILES[url.pathname];
      res.writeHead(200, { "content-type": type, "cache-control": "no-store", "x-frame-options": "DENY", "x-content-type-options": "nosniff" });
      return res.end(readFileSync(new URL(`web/${file}`, import.meta.url)));
    }
    if (req.method === "GET" && url.pathname === "/api/state") return handleState(req, res);
    if (req.method === "GET" && url.pathname === "/api/nonce") return await handleNonce(req, res);
    if (req.method === "POST" && POSTS[url.pathname]) return await POSTS[url.pathname](req, res);
    json(res, 404, { error: "not found" });
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: "bad request" }); // malformed or oversized JSON
  }
});

server.listen(PORT, HOST, () => console.log(`Handed In website: http://localhost:${PORT}`));
