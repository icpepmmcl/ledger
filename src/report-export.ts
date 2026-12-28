// Saves the report as a picture or a PDF, without the print window. The browser draws the report inside
// an SVG, which cannot load anything by itself, so its styles, fonts and pictures travel inside it.
import css from "./report.css?inline";
import "./report.css";
import { RECEIPTS_PER_PAGE, renderAppendixPage } from "./report-appendix.ts";
import type { Transaction } from "./transaction-history.ts";
import bona from "./assets/fonts/BonaNovaSC-Regular.ttf?url";
import serif from "./assets/fonts/InstrumentSerif-Regular.ttf?url";

const SIZE = 1920;
// Phone photos are far larger than the space a receipt gets on the page.
const RECEIPT_PIXELS = 1600;

async function dataUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}.`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fontFaces(): Promise<string> {
  const [label, body] = await Promise.all([dataUrl(bona), dataUrl(serif)]);
  const face = (family: string, source: string, range = ""): string =>
    `@font-face{font-family:"${family}";src:url(${source})${range}}`;
  return face("Bona Nova SC", label) + face("Instrument Serif", body) +
    face("Ledger Numbers", label, ";unicode-range:U+30-39,U+20B1");
}

/** One square canvas for each page of the report. */
async function draw(html: string): Promise<HTMLCanvasElement[]> {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const styles = await fontFaces() + css;
  for (const image of holder.querySelectorAll("img")) {
    const source = image.getAttribute("src")!;
    // Receipts arrive ready; the content security policy would not let them be fetched again.
    if (!source.startsWith("data:")) image.setAttribute("src", await dataUrl(source));
  }
  const canvases: HTMLCanvasElement[] = [];
  for (const page of holder.children) {
    const markup = new XMLSerializer().serializeToString(page);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><foreignObject width="100%" height="100%">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" class="print-report" style="display:block"><style><![CDATA[${styles}]]></style>${markup}</div></foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    // Some browsers finish loading the fonts only after the first drawing, so draw once more.
    await new Promise((resolve) => setTimeout(resolve, 100));
    context.drawImage(image, 0, 0);
    canvases.push(canvas);
  }
  return canvases;
}

const toBlob = (canvas: HTMLCanvasElement, type: string): Promise<Blob> => new Promise((resolve, reject) =>
  canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not create the image.")), type, 0.95));

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveImage(html: string, name: string): Promise<void> {
  const pages = await draw(html);
  for (const [index, canvas] of pages.entries()) {
    download(await toBlob(canvas, "image/png"), `${name}${pages.length > 1 ? `-page-${index + 1}` : ""}.png`);
  }
}

/** A PDF with one square page per picture: just enough of the format to hold JPEG images. */
export function pdfOfImages(images: readonly Uint8Array[], pixels: number): Blob {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array): void => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, ...body: (string | Uint8Array)[]): void => {
    offsets[id] = length;
    write(`${id} 0 obj\n`);
    body.forEach(write);
    write("\nendobj\n");
  };
  // 8 inches square.
  const points = 576;
  const content = `q ${points} 0 0 ${points} 0 0 cm /Page Do Q`;
  write("%PDF-1.4\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, index) => `${3 + index * 3} 0 R`).join(" ")}] >>`);
  images.forEach((jpeg, index) => {
    const id = 3 + index * 3;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${points} ${points}] /Resources << /XObject << /Page ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${pixels} /Height ${pixels} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg, "\nendstream");
  });
  const table = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  offsets.slice(1).forEach((offset) => write(`${String(offset).padStart(10, "0")} 00000 n \n`));
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

async function shrink(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, RECEIPT_PIXELS / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

export type Receipts = {
  entries: readonly Transaction[];
  load: (transaction: Transaction) => Promise<Blob>;
};

const jpeg = async (canvas: HTMLCanvasElement): Promise<Uint8Array> =>
  new Uint8Array(await (await toBlob(canvas, "image/jpeg")).arrayBuffer());

/** The report, then its receipts from a new page. Returns how many receipts could not be loaded. */
export async function savePdf(html: string, name: string, receipts: Receipts, progress: (text: string) => void): Promise<number> {
  progress("Drawing the report");
  const images: Uint8Array[] = [];
  for (const canvas of await draw(html)) images.push(await jpeg(canvas));
  const { entries } = receipts;
  const pages = Math.ceil(entries.length / RECEIPTS_PER_PAGE);
  let missing = 0;
  // One page at a time, so only its receipts are held in memory.
  for (let page = 0; page < pages; page += 1) {
    const chosen = entries.slice(page * RECEIPTS_PER_PAGE, (page + 1) * RECEIPTS_PER_PAGE);
    const ready: { transaction: Transaction; image: string | null }[] = [];
    for (const [index, transaction] of chosen.entries()) {
      progress(`Adding receipt ${page * RECEIPTS_PER_PAGE + index + 1} of ${entries.length}`);
      try {
        ready.push({ transaction, image: await shrink(await receipts.load(transaction)) });
      } catch (error) {
        console.error("Could not add a receipt to the report.", error);
        missing += 1;
        ready.push({ transaction, image: null });
      }
    }
    const [canvas] = await draw(renderAppendixPage(ready, page + 1, pages));
    images.push(await jpeg(canvas));
  }
  progress("Saving the file");
  download(pdfOfImages(images, SIZE), `${name}.pdf`);
  return missing;
}
