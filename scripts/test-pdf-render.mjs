
import fs from "node:fs/promises";
import path from "node:path";

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";

// ==========================================
// CONFIGURATION
// ==========================================

const inputPath = process.argv[2];

const outputDirectory = path.resolve(
  "scripts/pdf-test-output"
);

const RENDER_SCALE = 1.5;
const WEBP_QUALITY = 82;

// ==========================================
// VALIDATE INPUT
// ==========================================

if (!inputPath) {
  console.error("Please provide a PDF file path.");
  process.exit(1);
}

// ==========================================
// MAIN PDF RENDERING FUNCTION
// ==========================================

async function testPdfRendering() {
  let loadingTask;

  try {
    // ======================================
    // 1. READ PDF
    // ======================================

    console.log("Reading PDF...");

    const pdfBuffer = await fs.readFile(inputPath);

    const pdfData = new Uint8Array(pdfBuffer);

    console.log("PDF loaded successfully.");

    // ======================================
    // 2. OPEN PDF
    // ======================================

    loadingTask = getDocument({
      data: pdfData,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });

    const pdfDocument = await loadingTask.promise;

    console.log(
      `Total pages: ${pdfDocument.numPages}`
    );

    // ======================================
    // 3. PREPARE OUTPUT DIRECTORY
    // ======================================

    await fs.rm(outputDirectory, {
      recursive: true,
      force: true,
    });

    await fs.mkdir(outputDirectory, {
      recursive: true,
    });

    // ======================================
    // 4. RENDER FIRST PAGE ONLY
    // ======================================

    const pageNumber = 1;

    console.log("Rendering first page...");

    const page = await pdfDocument.getPage(pageNumber);

    try {
      const viewport = page.getViewport({
        scale: RENDER_SCALE,
      });

      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);

      // ==================================
      // CREATE CANVAS
      // ==================================

      const canvas = createCanvas(width, height);

      const context = canvas.getContext("2d");

      // ==================================
      // RENDER PDF PAGE
      // ==================================

      await page.render({
        canvas,
        canvasContext: context,
        viewport,
        background: "#ffffff",
      }).promise;

      console.log("PDF page rendered successfully.");

      // ==================================
      // CONVERT CANVAS TO PNG
      // ==================================

      const pngBuffer = await canvas.encode("png");

      // ==================================
      // OPTIMIZE USING SHARP
      // ==================================

      const webpBuffer = await sharp(pngBuffer)
        .webp({
          quality: WEBP_QUALITY,
          effort: 4,
        })
        .toBuffer();

      // ==================================
      // SAVE IMAGE
      // ==================================

      const outputPath = path.join(
        outputDirectory,
        "page-0001.webp"
      );

      await fs.writeFile(outputPath, webpBuffer);

      const imageInfo = await sharp(webpBuffer).metadata();

      console.log("\nRendering test successful.");

      console.log({
        pageNumber,
        width: imageInfo.width,
        height: imageInfo.height,
        format: imageInfo.format,
        sizeKB: (webpBuffer.length / 1024).toFixed(2),
        outputPath,
      });
    } finally {
      page.cleanup();
    }
  } finally {
    // Clean up PDF.js loading resources.

    if (loadingTask) {
      await loadingTask.destroy();
    }
  }
}

// ==========================================
// RUN
// ==========================================

testPdfRendering().catch((error) => {
  console.error("\nPDF rendering failed:");
  console.error(error);

  process.exitCode = 1;
});
