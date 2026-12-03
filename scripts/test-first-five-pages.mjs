
import mongoose from "mongoose";
import sharp from "sharp";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";

import dbConnect from "../lib/dbConnect.js";
import Book from "../models/Book.js";

// PDF.js needs these browser-like objects in Node.js.
globalThis.DOMMatrix ??= DOMMatrix;
globalThis.ImageData ??= ImageData;
globalThis.Path2D ??= Path2D;

// Existing KharisBooks book.
const BOOK_ID = "6ae6f1b11293743873aacf1d";

const PAGE_LIMIT = 5;
const OUTPUT_DIR = path.resolve("scripts/output/first-five");

// Use the worker's B2 credentials, with regular B2 credentials
// as a fallback for reading the original PDF.
const s3 = new S3Client({
  endpoint: process.env.B2_ENDPOINT,
  region: process.env.B2_REGION,
  credentials: {
    accessKeyId:
      process.env.B2_WORKER_ACCESS_KEY_ID ||
      process.env.B2_ACCESS_KEY_ID,
    secretAccessKey:
      process.env.B2_WORKER_SECRET_ACCESS_KEY ||
      process.env.B2_SECRET_ACCESS_KEY,
  },
});

function elapsed(start) {
  return Number(process.hrtime.bigint() - start) / 1e9;
}

async function main() {
  const totalStart = process.hrtime.bigint();

  await mkdir(OUTPUT_DIR, { recursive: true });
  await dbConnect();

  try {
    console.log("\nFinding book...");

    const book = await Book.findById(BOOK_ID).lean();

    if (!book) {
      throw new Error("Book was not found.");
    }

    if (book.format !== "PDF") {
      throw new Error("This test only supports PDF books.");
    }

    console.log(`Book: ${book.title}`);
    console.log(`Source: ${book.fileKey}`);

    // 1. Download the original PDF from B2.
    console.log("\nDownloading PDF from B2...");

    const downloadStart = process.hrtime.bigint();

    const response = await s3.send(
      new GetObjectCommand({
        Bucket: process.env.B2_BUCKET_NAME,
        Key: book.fileKey,
      })
    );

    const pdfBuffer = Buffer.from(
      await response.Body.transformToByteArray()
    );

    const downloadTime = elapsed(downloadStart);

    console.log(
      `Downloaded ${(pdfBuffer.length / 1024 / 1024).toFixed(2)} MB`
    );
    console.log(`Download time: ${downloadTime.toFixed(2)} seconds`);

    // 2. Open the PDF.
    const pdfStart = process.hrtime.bigint();

    const loadingTask = getDocument({
      data: new Uint8Array(pdfBuffer),
      useSystemFonts: true,
      isEvalSupported: false,
    });

    const pdf = await loadingTask.promise;

    console.log(`PDF contains ${pdf.numPages} pages.`);

    const pagesToProcess = Math.min(PAGE_LIMIT, pdf.numPages);

    // 3. Render and optimise only the first five pages.
    let renderTime = 0;
    let outputTime = 0;
    let totalOutputBytes = 0;

    for (let pageNumber = 1; pageNumber <= pagesToProcess; pageNumber++) {
      const pageStart = process.hrtime.bigint();

      const page = await pdf.getPage(pageNumber);

      // Same general approach as our existing PDF renderer.
      const viewport = page.getViewport({ scale: 1.5 });

      const canvas = createCanvas(
        Math.ceil(viewport.width),
        Math.ceil(viewport.height)
      );

      const context = canvas.getContext("2d");

      const renderStart = process.hrtime.bigint();

      await page.render({
        canvasContext: context,
        viewport,
      }).promise;

      const currentRenderTime = elapsed(renderStart);
      renderTime += currentRenderTime;

      // Convert the rendered page into an optimised WebP image.
      const pngBuffer = canvas.toBuffer("image/png");

      const outputPath = path.join(
        OUTPUT_DIR,
        `page-${String(pageNumber).padStart(4, "0")}.webp`
      );

      const outputStart = process.hrtime.bigint();

      await sharp(pngBuffer)
        .webp({ quality: 80 })
        .toFile(outputPath);

      const currentOutputTime = elapsed(outputStart);
      outputTime += currentOutputTime;

      const { size } = await sharp(outputPath).metadata().then(async (metadata) => {
        const fs = await import("node:fs/promises");
        const stat = await fs.stat(outputPath);
        return { size: stat.size, metadata };
      });

      totalOutputBytes += size;

      console.log(
        `Page ${pageNumber}: ` +
        `render ${currentRenderTime.toFixed(2)}s | ` +
        `optimise ${currentOutputTime.toFixed(2)}s | ` +
        `${(size / 1024).toFixed(1)} KB`
      );

      page.cleanup();
    }

    await loadingTask.destroy();

    const pdfOpenAndSetupTime = elapsed(pdfStart);

    console.log("\n========== BENCHMARK RESULTS ==========");
    console.log(`Pages processed: ${pagesToProcess}`);
    console.log(`PDF download: ${downloadTime.toFixed(2)} seconds`);
    console.log(`PDF open and setup: ${pdfOpenAndSetupTime.toFixed(2)} seconds`);
    console.log(`Rendering: ${renderTime.toFixed(2)} seconds`);
    console.log(`WebP optimisation: ${outputTime.toFixed(2)} seconds`);
    console.log(
      `Average rendering time per page: ${(renderTime / pagesToProcess).toFixed(2)} seconds`
    );
    console.log(
      `Average total conversion time per page: ${((renderTime + outputTime) / pagesToProcess).toFixed(2)} seconds`
    );
    console.log(
      `Total image size: ${(totalOutputBytes / 1024 / 1024).toFixed(2)} MB`
    );
    console.log(`Total elapsed time: ${elapsed(totalStart).toFixed(2)} seconds`);
    console.log(`Images saved in: ${OUTPUT_DIR}`);
    console.log("=======================================\n");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("\nTEST FAILED:", error);
  process.exitCode = 1;
});
