// Gets a Google Drive refresh token for the receipt service.
// Usage: npm run google-auth -- "C:\path\to\client_secret.json"
// Nothing is saved to disk. The token is printed once: put it in the GOOGLE_REFRESH_TOKEN Edge Function secret.

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const SCOPE = "https://www.googleapis.com/auth/drive";
const TIMEOUT_MS = 5 * 60_000;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readClient(path) {
  if (!path) fail('Pass the downloaded OAuth client file: npm run google-auth -- "C:\\path\\to\\client_secret.json"');
  let file;
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`Could not read the client file: ${error.message}`);
  }
  const client = file.installed;
  if (!client?.client_id || !client?.client_secret) {
    fail("This is not a Desktop app OAuth client file. Download the Desktop app client from Google Cloud Console.");
  }
  return client;
}

const client = readClient(process.argv[2]);
const state = randomBytes(16).toString("hex");
const verifier = randomBytes(32).toString("base64url");
let redirectUri = "";

async function exchange(code) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: client.client_id,
      client_secret: client.client_secret,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`${body.error}: ${body.error_description ?? "token exchange failed"}`);
  if (!body.refresh_token) throw new Error("Google returned no refresh token. Remove the app at myaccount.google.com/permissions and run this again.");
  return body.refresh_token;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", redirectUri);
  // Ignores favicon requests and anything that did not come from this run's sign-in.
  if (url.pathname !== "/" || url.searchParams.get("state") !== state) {
    response.writeHead(404).end();
    return;
  }
  let message = "Done. Close this tab and return to the terminal.";
  try {
    const code = url.searchParams.get("code");
    if (!code) throw new Error(`Google did not authorize the request: ${url.searchParams.get("error") ?? "no code"}`);
    const token = await exchange(code);
    console.log(`\nGOOGLE_REFRESH_TOKEN:\n${token}\n\nSet it in Supabase under Edge Functions > Secrets. Do not commit or share it.`);
  } catch (error) {
    message = "Authorization failed. See the terminal.";
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
  response.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end(message);
  clearTimeout(timeout);
  server.close();
});

const timeout = setTimeout(() => {
  console.error("Timed out waiting for the sign-in. Run the script again.");
  process.exitCode = 1;
  server.close();
  server.closeAllConnections();
}, TIMEOUT_MS);

server.listen(0, "127.0.0.1", () => {
  redirectUri = `http://127.0.0.1:${server.address().port}`;
  const consent = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  consent.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    // Both are needed for Google to return a refresh token, including for an account that authorized before.
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  console.log(`Open this link and sign in with the organization account:\n\n${consent}\n`);
});
