import { MAX_RECEIPT_BYTES, RECEIPT_TYPES, receiptMonth, receiptType } from "./drive.ts";

const UPLOAD_ERROR = "Choose a valid JPEG, PNG or WebP receipt up to 10 MB.";

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  trashed?: boolean;
  size?: string;
  appProperties?: Record<string, string>;
};

class RequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

function uuid(value: FormDataEntryValue | null): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new RequestError("Invalid receipt request.", 400);
  }
  return value;
}

function cors(origin: string | null): Headers {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin && origin === required("LEDGER_ALLOWED_ORIGIN")) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

async function readForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;") || !request.body) {
    throw new RequestError("Invalid receipt request.", 400);
  }
  const limit = MAX_RECEIPT_BYTES + 1024 * 1024;
  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new RequestError("The receipt is too large.", 413);
    }
    chunks.push(new Uint8Array(value));
  }
  try {
    return await new Response(new Blob(chunks), { headers: { "Content-Type": contentType } }).formData();
  } catch {
    throw new RequestError("Invalid receipt request.", 400);
  }
}

// Expected rejections from the database (P0001 for business rules, 42501 for access) keep their
// message. Anything else is a server failure: the outcome is unknown, so the app offers a safe retry.
async function rpc(name: string, args: Record<string, unknown>, token: string, key: string): Promise<unknown> {
  const response = await fetch(`${required("SUPABASE_URL")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
    if (typeof body?.message === "string" && body.code === "P0001") throw new RequestError(body.message, 400);
    if (typeof body?.message === "string" && body.code === "42501") throw new RequestError(body.message, 403);
    if (response.status === 401 || response.status === 403) throw new RequestError("You cannot perform this receipt action.", 403);
    throw new RequestError("The ledger could not confirm the receipt. Retry the same request.", 502);
  }
  return response.status === 204 ? null : await response.json();
}

async function googleToken(): Promise<string> {
  const body = new URLSearchParams({
    client_id: required("GOOGLE_CLIENT_ID"),
    client_secret: required("GOOGLE_CLIENT_SECRET"),
    refresh_token: required("GOOGLE_REFRESH_TOKEN"),
    grant_type: "refresh_token",
  });
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body });
  if (!response.ok) throw new RequestError("The organization Drive connection is unavailable. Contact an administrator.", 503);
  const data = await response.json();
  if (typeof data.access_token !== "string") throw new Error("Google returned an invalid token response.");
  return data.access_token;
}

async function driveFetch(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return await fetch(`https://www.googleapis.com${path}`, { ...init, headers });
}

async function metadata(id: string, token: string): Promise<DriveFile | null> {
  const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,trashed,size,appProperties`, token);
  if (response.status === 404) return null;
  if (!response.ok) throw new RequestError("Could not access the receipt in Drive.", 502);
  const file: DriveFile = await response.json();
  if (!file.id || !file.name || !file.mimeType || file.trashed) return null;
  return file;
}

// metadata() reports trashed files as missing, so a retry needs this check to explain why.
async function isTrashed(id: string, token: string): Promise<boolean> {
  const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(id)}?fields=trashed`, token);
  if (!response.ok) return false;
  const file = await response.json();
  return file.trashed === true;
}

async function reservedId(key: string, token: string): Promise<string> {
  const generated = await driveFetch("/drive/v3/files/generateIds?count=1&space=drive&type=files", token);
  if (!generated.ok) throw new RequestError("Could not prepare the Drive upload.", 502);
  const data = await generated.json();
  const id = data.ids?.[0];
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("Invalid generated Drive ID.");
  const service = required("SUPABASE_SERVICE_ROLE_KEY");
  const reserved = await rpc("ledger_reserve_drive_id", { p_key: key, p_drive_id: id }, service, service);
  if (typeof reserved !== "string") throw new Error("Invalid reserved Drive ID.");
  return reserved;
}

async function ensureFolder(parent: string, name: string, key: string, token: string): Promise<string> {
  const id = await reservedId(key, token);
  let file = await metadata(id, token);
  if (!file) {
    const response = await driveFetch("/drive/v3/files?fields=id", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id, name, mimeType: "application/vnd.google-apps.folder", parents: [parent], appProperties: { ledgerKey: key },
      }),
    });
    // 409 means another request created the folder first; the verification below decides whether it is ours.
    if (!response.ok && response.status !== 409) throw new RequestError("Could not create the receipt folder.", 502);
    file = await metadata(id, token);
  }
  if (!file || file.mimeType !== "application/vnd.google-apps.folder" || file.name !== name ||
      !file.parents?.includes(parent) || file.appProperties?.ledgerKey !== key) {
    throw new RequestError("The receipt folder could not be verified.", 409);
  }
  return id;
}

async function insideRoot(file: DriveFile, root: string, token: string): Promise<boolean> {
  let current = file;
  const visited = new Set<string>();
  for (let depth = 0; depth < 30; depth++) {
    if (current.id === root) return true;
    if (visited.has(current.id) || !current.parents || current.parents.length !== 1) return false;
    visited.add(current.id);
    const parent = await metadata(current.parents[0], token);
    if (!parent || parent.mimeType !== "application/vnd.google-apps.folder") return false;
    current = parent;
  }
  return false;
}

function validateFile(file: DriveFile): void {
  const size = Number(file.size);
  if (!RECEIPT_TYPES.has(file.mimeType) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_RECEIPT_BYTES ||
      !file.name.trim() || [...file.name].length > 255) {
    throw new RequestError(UPLOAD_ERROR, 400);
  }
}

async function upload(file: File, parent: string, requestId: string, transactionId: string, actor: string, token: string): Promise<DriveFile> {
  if (file.size <= 0 || file.size > MAX_RECEIPT_BYTES || !file.name.trim() || [...file.name].length > 255) {
    throw new RequestError(UPLOAD_ERROR, 400);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = receiptType(bytes);
  if (!mimeType || file.type !== mimeType) throw new RequestError("The receipt file type does not match its contents.", 400);
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((value) => value.toString(16).padStart(2, "0")).join("");
  const id = await reservedId(`file:${actor}:${requestId}`, token);
  const signature = `${transactionId}:${digest}`;
  let existing = await metadata(id, token);
  if (!existing) {
    const boundary = `ledger_${crypto.randomUUID().replaceAll("-", "")}`;
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({ id, name: file.name, parents: [parent], mimeType,
        appProperties: { ledgerSignature: signature, ledgerActor: actor } }),
      `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
      bytes,
      `\r\n--${boundary}--\r\n`,
    ]);
    const response = await driveFetch("/upload/drive/v3/files?uploadType=multipart&fields=id", token, {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
    });
    if (!response.ok && response.status !== 409) throw new RequestError("Could not upload the receipt. Retry the same file.", 502);
    existing = await metadata(id, token);
    if (!existing && await isTrashed(id, token)) {
      throw new RequestError("That receipt was moved to the Drive trash. Choose the file again to upload it as a new receipt.", 409);
    }
  }
  if (!existing || existing.name !== file.name || existing.mimeType !== mimeType || !existing.parents?.includes(parent) ||
      existing.appProperties?.ledgerSignature !== signature || existing.appProperties?.ledgerActor !== actor) {
    throw new RequestError("This request was already used for a different receipt.", 409);
  }
  validateFile(existing);
  return existing;
}

Deno.serve(async (request: Request): Promise<Response> => {
  let headers = new Headers({ "Cache-Control": "no-store" });
  try {
    const origin = request.headers.get("origin");
    headers = cors(origin);
    if (origin && origin !== required("LEDGER_ALLOWED_ORIGIN")) throw new RequestError("Origin is not allowed.", 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") throw new RequestError("Method not allowed.", 405);
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) throw new RequestError("Sign in to use receipts.", 401);
    const userToken = authorization.slice(7);
    const anon = required("SUPABASE_ANON_KEY");
    const userResponse = await fetch(`${required("SUPABASE_URL")}/auth/v1/user`, {
      headers: { apikey: anon, Authorization: `Bearer ${userToken}` },
    });
    if (!userResponse.ok) throw new RequestError("Sign in to use receipts.", 401);
    const user = await userResponse.json();
    const actor = uuid(typeof user.id === "string" ? user.id : null);
    const contentLength = Number(request.headers.get("content-length"));
    if (contentLength > MAX_RECEIPT_BYTES + 1024 * 1024) throw new RequestError("The receipt is too large.", 413);
    const form = await readForm(request);
    const action = form.get("action");
    const transactionId = uuid(form.get("transactionId"));
    if (action !== "view" && action !== "upload") throw new RequestError("Invalid receipt action.", 400);
    const token = await googleToken();
    const root = required("GOOGLE_DRIVE_LEDGER_FOLDER_ID");
    if (!/^[A-Za-z0-9_-]+$/.test(root)) throw new Error("Invalid Drive folder configuration.");
    if (action === "view") {
      const versionId = form.get("versionId");
      if (versionId !== null && (typeof versionId !== "string" || !/^[1-9]\d{0,18}$/.test(versionId))) {
        throw new RequestError("Invalid receipt version.", 400);
      }
      const result = await rpc("ledger_receipt_file", {
        p_transaction_id: transactionId, p_edit_id: versionId,
      }, userToken, anon);
      if (!result || typeof result !== "object" || !("fileId" in result) || typeof result.fileId !== "string") {
        throw new Error("Invalid receipt response.");
      }
      const file = await metadata(result.fileId, token);
      if (!file || !await insideRoot(file, root, token)) throw new RequestError("The receipt is no longer available in the Ledger folder.", 404);
      // Older receipts in other formats stay in Drive but are not served by the ledger.
      if (!RECEIPT_TYPES.has(file.mimeType)) {
        throw new RequestError("This receipt is in a format the ledger no longer opens. The file remains in Google Drive.", 415);
      }
      validateFile(file);
      const response = await driveFetch(`/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, token);
      if (!response.ok || !response.body) throw new RequestError("Could not read the receipt in Drive.", 502);
      headers.set("Content-Type", "application/octet-stream");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
      headers.set("Access-Control-Expose-Headers", "Content-Disposition");
      return new Response(response.body, { headers });
    }
    const requestId = uuid(form.get("requestId"));
    const context = await rpc("ledger_receipt_context", {
      p_transaction_id: transactionId, p_request_id: requestId,
    }, userToken, anon);
    if (!context || typeof context !== "object" || !("date" in context) || typeof context.date !== "string" ||
        !("hasReceipt" in context) || typeof context.hasReceipt !== "boolean" ||
        !("replay" in context) || typeof context.replay !== "boolean") {
      throw new Error("Invalid transaction context.");
    }
    const rawReason = form.get("reason");
    if (rawReason !== null && typeof rawReason !== "string") throw new RequestError("Invalid receipt reason.", 400);
    const reason = rawReason?.trim() ?? "";
    if (reason.length > 500 || (context.hasReceipt && !context.replay && !reason)) {
      throw new RequestError("Enter a reason for changing the receipt (up to 500 characters).", 400);
    }
    const input = form.get("file");
    if (!(input instanceof File)) throw new RequestError("Select a receipt file.", 400);
    if (input.size <= 0 || input.size > MAX_RECEIPT_BYTES || !RECEIPT_TYPES.has(input.type) ||
        receiptType(new Uint8Array(await input.slice(0, 12).arrayBuffer())) !== input.type) {
      throw new RequestError(UPLOAD_ERROR, 400);
    }
    const date = receiptMonth(context.date);
    const receipts = await ensureFolder(root, "Receipts", `receipts:${root}`, token);
    const year = await ensureFolder(receipts, date.year, `year:${root}:${date.year}`, token);
    const month = await ensureFolder(year, date.month, `month:${root}:${date.year}:${date.month}`, token);
    const file = await upload(input, month, requestId, transactionId, actor, token);
    const signature = `upload:${file.appProperties!.ledgerSignature}`;
    const service = required("SUPABASE_SERVICE_ROLE_KEY");
    await rpc("ledger_commit_receipt", {
      p_request_id: requestId, p_actor: actor, p_transaction_id: transactionId,
      p_file_id: file.id, p_file_name: file.name, p_mime_type: file.mimeType, p_signature: signature, p_reason: reason,
    }, service, service);
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify({ ok: true }), { headers });
  } catch (error) {
    if (!(error instanceof RequestError)) console.error("Receipt operation failed.", error);
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify({
      error: error instanceof RequestError ? error.message : "The receipt service is unavailable. Contact an administrator.",
    }), { status: error instanceof RequestError ? error.status : 500, headers });
  }
});
