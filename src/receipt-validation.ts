export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
export const RECEIPT_UPLOAD_ERROR = "Choose a JPEG, PNG or WebP receipt up to 10 MB.";

// Drive file name for a receipt, e.g. "Membership dues v2 - 3f2a9c1e-….jpg".
// The transaction ID stays in the name so Drive search finds the receipt by the copied ID.
// The version counts uploads for the transaction, so the highest number is the current receipt.
export function receiptFilename(transactionId: string, type: string, title = "", version = 1): string {
  const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
  if (!extension) throw new Error(RECEIPT_UPLOAD_ERROR);
  // Drive accepts most characters, but slashes and control characters would break the name.
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150).trim();
  if (!base) return `${transactionId}.${extension}`;
  return `${base} v${Math.max(1, Math.floor(version))} - ${transactionId}.${extension}`;
}

export function receiptType(bytes: Uint8Array): string | null {
  const startsWith = (signature: number[]): boolean =>
    signature.every((value, index) => bytes[index] === value);

  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}
