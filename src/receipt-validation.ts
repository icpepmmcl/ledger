export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const RECEIPT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function receiptFilename(transactionId: string, type: string): string {
  switch (type) {
    case "image/jpeg": return `${transactionId}.jpg`;
    case "image/png": return `${transactionId}.png`;
    case "image/webp": return `${transactionId}.webp`;
    default: throw new Error("Choose a JPEG, PNG or WebP receipt up to 10 MB. PDF uploads are temporarily unavailable.");
  }
}

export function receiptType(bytes: Uint8Array): string | null {
  const startsWith = (signature: number[]): boolean =>
    signature.every((value, index) => bytes[index] === value);

  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  return null;
}
