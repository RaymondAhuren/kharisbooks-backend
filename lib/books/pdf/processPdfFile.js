
import "server-only";

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";

import {
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";

import s3Client, {
  B2_BUCKET_NAME,
} from "../../storage/b2Worker.js";

import {
  encryptBookAsset,
} from "../../security/bookAssetEncryption.js";

// ==========================================
// CONFIGURATION
// ==========================================

const RENDER_SCALE = 1.5;
const WEBP_QUALITY = 82;

const MAX_SOURCE_SIZE = 100 * 1024 * 1024;
const MAX_PDF_PAGES = 2000;
const MAX_PROCESSING_ATTEMPTS = 3;

const MAX_PAGE_DIMENSION = 10000;
const MAX_PAGE_PIXELS = 50_000_000;

const MAX_MANIFEST_SIZE = 10 * 1024 * 1024;
const MAX_PAGE_CONTENT_SIZE = 5 * 1024 * 1024;

const DELETE_BATCH_SIZE = 1000;

// ==========================================
// CHECK PROCESSING OWNERSHIP
// ==========================================

function assertCanContinue(shouldContinue) {
  if (!shouldContinue()) {
    throw new Error(
      "PDF processing stopped because the worker lost its job lock."
    );
  }
}

// ==========================================
// DOWNLOAD ORIGINAL PDF FROM B2
// ==========================================

async function downloadOriginalPdf(fileKey) {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: B2_BUCKET_NAME,
      Key: fileKey,
    })
  );

  if (!response.Body) {
    throw new Error("Original PDF file is empty.");
  }

  if (
    Number.isFinite(response.ContentLength) &&
    response.ContentLength > MAX_SOURCE_SIZE
  ) {
    throw new Error("PDF exceeds the 100 MB size limit.");
  }

  const bytes = await response.Body.transformToByteArray();

  try {
    if (!bytes || bytes.length === 0) {
      throw new Error("Downloaded PDF is empty.");
    }

    if (bytes.length > MAX_SOURCE_SIZE) {
      throw new Error("PDF exceeds the 100 MB size limit.");
    }

    if (
      Number.isFinite(response.ContentLength) &&
      bytes.length !== response.ContentLength
    ) {
      throw new Error(
        "Downloaded PDF size does not match B2 metadata."
      );
    }

    const signature = Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      5
    ).toString("ascii");

    if (signature !== "%PDF-") {
      throw new Error("The uploaded file is not a valid PDF.");
    }

    return Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength
    );
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}

// ==========================================
// UPLOAD ENCRYPTED ASSET
// ==========================================

async function uploadEncryptedAsset({
  key,
  encryptedBuffer,
  assetType,
}) {
  if (!Buffer.isBuffer(encryptedBuffer)) {
    throw new Error("Invalid encrypted asset buffer.");
  }

  if (encryptedBuffer.length === 0) {
    throw new Error("Cannot upload an empty encrypted asset.");
  }

  await s3Client.send(
    new PutObjectCommand({
      Bucket: B2_BUCKET_NAME,
      Key: key,
      Body: encryptedBuffer,
      ContentLength: encryptedBuffer.length,
      ContentType: "application/octet-stream",

      Metadata: {
        encryption: "aes-256-gcm",
        assettype: assetType,
      },
    })
  );
}

// ==========================================
// DELETE INCOMPLETE ASSETS
// ==========================================

async function deleteUploadedAssets(uploadedKeys) {
  if (!uploadedKeys.length) return;

  const uniqueKeys = [...new Set(uploadedKeys)];

  console.log(
    `Cleaning up ${uniqueKeys.length} incomplete assets from B2...`
  );

  for (
    let index = 0;
    index < uniqueKeys.length;
    index += DELETE_BATCH_SIZE
  ) {
    const batch = uniqueKeys.slice(
      index,
      index + DELETE_BATCH_SIZE
    );

    try {
      const result = await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: B2_BUCKET_NAME,
          Delete: {
            Objects: batch.map((key) => ({ Key: key })),
            Quiet: true,
          },
        })
      );

      if (result.Errors?.length) {
        console.error(
          "Some incomplete assets could not be deleted:",
          result.Errors.map((item) => ({
            key: item.Key,
            code: item.Code,
          }))
        );
      }
    } catch (error) {
      console.error(
        "Could not delete an incomplete asset batch:",
        error.message
      );
    }
  }

  console.log("Incomplete asset cleanup finished.");
}

// ==========================================
// FILE NAMES
// ==========================================

function getPageFileName(pageNumber) {
  return `page-${String(pageNumber).padStart(4, "0")}`;
}

// ==========================================
// EXTRACT STRUCTURED TEXT FROM A PAGE
// ==========================================

async function extractPageContent(page, pageNumber) {
  const viewport = page.getViewport({ scale: 1 });

  const textContent = await page.getTextContent({
    includeMarkedContent: true,
  });

  const textItems = [];

  for (const item of textContent.items) {
    // Marked-content entries do not contain normal text.
    if (
      !item ||
      typeof item.str !== "string" ||
      !item.str.trim()
    ) {
      continue;
    }

    const transform = item.transform || [];

    const pdfX = Number(transform[4]) || 0;
    const pdfY = Number(transform[5]) || 0;

    // Convert PDF coordinates into top-left-based
    // coordinates used by the reader.
    const [x, y] = viewport.convertToViewportPoint(
      pdfX,
      pdfY
    );

    const fontSize = Math.hypot(
      Number(transform[0]) || 0,
      Number(transform[1]) || 0
    );

    const fontStyle =
      textContent.styles?.[item.fontName] || {};

    textItems.push({
      text: item.str,

      // Position and dimensions in PDF points.
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      width: Number((item.width || 0).toFixed(2)),
      height: Number((item.height || 0).toFixed(2)),

      fontSize: Number(fontSize.toFixed(2)),

      fontName: item.fontName || null,
      fontFamily: fontStyle.fontFamily || null,

      direction: item.dir || "ltr",
      hasEOL: Boolean(item.hasEOL),
    });
  }

  // Sort items into approximate visual reading order.
  // This is diagnostic ordering, not final paragraph reconstruction.
  textItems.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2) {
      return a.y - b.y;
    }

    return a.x - b.x;
  });

  return {
    version: 1,
    pageNumber,

    dimensions: {
      width: Number(viewport.width.toFixed(2)),
      height: Number(viewport.height.toFixed(2)),
    },

    rotation: page.rotate || 0,

    textItemCount: textItems.length,
    textItems,
  };
}

// ==========================================
// ENCRYPT AND UPLOAD PAGE CONTENT
// ==========================================

async function uploadPageContent({
  pageContent,
  pageNumber,
  processedPrefix,
  uploadedKeys,
}) {
  let contentBuffer = null;
  let encryptedBuffer = null;

  try {
    contentBuffer = Buffer.from(
      JSON.stringify(pageContent),
      "utf8"
    );

    if (contentBuffer.length > MAX_PAGE_CONTENT_SIZE) {
      throw new Error(
        `Structured content for page ${pageNumber} exceeds the 5 MB limit.`
      );
    }

    encryptedBuffer = encryptBookAsset(contentBuffer);

    if (!Buffer.isBuffer(encryptedBuffer)) {
      throw new Error(
        `Page ${pageNumber} content encryption failed.`
      );
    }

    const fileName = getPageFileName(pageNumber);

    const contentKey =
      `${processedPrefix}content/${fileName}.json.enc`;

    // Register before upload so failed uploads can be cleaned.
    uploadedKeys.push(contentKey);

    await uploadEncryptedAsset({
      key: contentKey,
      encryptedBuffer,
      assetType: "pdf-page-content",
    });

    return {
      key: contentKey,
      size: encryptedBuffer.length,
    };
  } finally {
    if (contentBuffer) contentBuffer.fill(0);
    if (encryptedBuffer) encryptedBuffer.fill(0);
  }
}

// ==========================================
// PROCESS PDF FILE
// ==========================================

export async function processPdfFile({
  bookId,
  assetVersion,
  attempt,
  sourceFileKey,
  processedPrefix,
  shouldContinue = () => true,
}) {
  // ======================================
  // 1. VALIDATE INPUT
  // ======================================

  if (!bookId || !sourceFileKey || !processedPrefix) {
    throw new Error("Missing PDF processing information.");
  }

  if (!/^[a-fA-F0-9]{24}$/.test(bookId)) {
    throw new Error("Invalid book ID.");
  }

  if (!Number.isInteger(assetVersion) || assetVersion < 1) {
    throw new Error("Invalid asset version.");
  }

  if (
    !Number.isInteger(attempt) ||
    attempt < 1 ||
    attempt > MAX_PROCESSING_ATTEMPTS
  ) {
    throw new Error("Invalid processing attempt.");
  }

  if (typeof shouldContinue !== "function") {
    throw new Error("Invalid processing continuation check.");
  }

  // Original PDF storage location.
  if (!/^books\/[a-zA-Z0-9-]+\.pdf$/.test(sourceFileKey)) {
    throw new Error("Invalid original PDF storage key.");
  }

  const expectedPrefix =
    `processed/books/${bookId}/v${assetVersion}/attempt-${attempt}/`;

  if (processedPrefix !== expectedPrefix) {
    throw new Error("Invalid processed asset directory.");
  }

  const uploadedKeys = [];

  let loadingTask = null;
  let pdfData = null;
  let pdfBuffer = null;

  let processingCompleted = false;

  try {
    assertCanContinue(shouldContinue);

    // ======================================
    // 2. DOWNLOAD ORIGINAL PDF
    // ======================================

    console.log(`Downloading PDF for book ${bookId}...`);

    pdfBuffer = await downloadOriginalPdf(sourceFileKey);

    assertCanContinue(shouldContinue);

    console.log(
      `Downloaded ${(pdfBuffer.length / 1024 / 1024).toFixed(2)} MB.`
    );

    // ======================================
    // 3. OPEN PDF
    // ======================================

    pdfData = new Uint8Array(pdfBuffer);

    loadingTask = getDocument({
      data: pdfData,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });

    const pdfDocument = await loadingTask.promise;

    assertCanContinue(shouldContinue);

    const totalPages = pdfDocument.numPages;

    if (!Number.isInteger(totalPages) || totalPages < 1) {
      throw new Error("PDF contains no readable pages.");
    }

    if (totalPages > MAX_PDF_PAGES) {
      throw new Error(
        `PDF exceeds the maximum limit of ${MAX_PDF_PAGES} pages.`
      );
    }

    console.log(`PDF contains ${totalPages} pages.`);

    // ======================================
    // 4. PREPARE MANIFEST
    // ======================================

    const manifest = {
      version: 2,
      bookId,
      assetVersion,
      attempt,
      format: "PDF",
      pageCount: totalPages,
      contentFormat: "structured-pdf-page-v1",
      pages: [],
      createdAt: new Date().toISOString(),
    };

    let totalUploadedBytes = 0;

    // ======================================
    // 5. PROCESS EVERY PAGE
    // ======================================

    for (
      let pageNumber = 1;
      pageNumber <= totalPages;
      pageNumber++
    ) {
      assertCanContinue(shouldContinue);

      console.log(
        `Processing page ${pageNumber}/${totalPages}...`
      );

      const page = await pdfDocument.getPage(pageNumber);

      let canvas = null;
      let pngBuffer = null;
      let webpBuffer = null;
      let encryptedImage = null;

      try {
        assertCanContinue(shouldContinue);

        // ----------------------------------
        // A. EXTRACT STRUCTURED TEXT
        // ----------------------------------

        const pageContent = await extractPageContent(
          page,
          pageNumber
        );

        assertCanContinue(shouldContinue);

        const contentAsset = await uploadPageContent({
          pageContent,
          pageNumber,
          processedPrefix,
          uploadedKeys,
        });

        totalUploadedBytes += contentAsset.size;

        // Release the temporary object reference.
        // The uploaded encrypted content remains in B2.
        pageContent.textItems.length = 0;

        // ----------------------------------
        // B. RENDER ORIGINAL PAGE IMAGE
        // ----------------------------------

        const viewport = page.getViewport({
          scale: RENDER_SCALE,
        });

        const width = Math.ceil(viewport.width);
        const height = Math.ceil(viewport.height);

        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width < 1 ||
          height < 1 ||
          width > MAX_PAGE_DIMENSION ||
          height > MAX_PAGE_DIMENSION ||
          width * height > MAX_PAGE_PIXELS
        ) {
          throw new Error(
            `Page ${pageNumber} exceeds the allowed rendering dimensions.`
          );
        }

        canvas = createCanvas(width, height);

        const context = canvas.getContext("2d");

        await page.render({
          canvas,
          canvasContext: context,
          viewport,
          background: "#ffffff",
        }).promise;

        assertCanContinue(shouldContinue);

        // ----------------------------------
        // C. CONVERT TO PNG
        // ----------------------------------

        pngBuffer = await canvas.encode("png");

        assertCanContinue(shouldContinue);

        // ----------------------------------
        // D. OPTIMIZE TO WEBP
        // ----------------------------------

        webpBuffer = await sharp(pngBuffer)
          .webp({
            quality: WEBP_QUALITY,
            effort: 4,
          })
          .toBuffer();

        assertCanContinue(shouldContinue);

        // ----------------------------------
        // E. ENCRYPT PAGE IMAGE
        // ----------------------------------

        encryptedImage = encryptBookAsset(webpBuffer);

        if (!Buffer.isBuffer(encryptedImage)) {
          throw new Error(
            `Page ${pageNumber} image encryption failed.`
          );
        }

        // ----------------------------------
        // F. UPLOAD PAGE IMAGE
        // ----------------------------------

        const fileName = getPageFileName(pageNumber);

        const pageKey =
          `${processedPrefix}pages/${fileName}.webp.enc`;

        uploadedKeys.push(pageKey);

        assertCanContinue(shouldContinue);

        await uploadEncryptedAsset({
          key: pageKey,
          encryptedBuffer: encryptedImage,
          assetType: "pdf-page",
        });

        totalUploadedBytes += encryptedImage.length;

        // ----------------------------------
        // G. ADD PAGE TO MANIFEST
        // ----------------------------------

        manifest.pages.push({
          pageNumber,

          // Existing visual page asset.
          key: pageKey,
          width,
          height,
          size: encryptedImage.length,

          // New structured content asset.
          contentKey: contentAsset.key,
          contentSize: contentAsset.size,
        });

        console.log(
          `Page ${pageNumber} image and structured content uploaded.`
        );
      } finally {
        if (pngBuffer) pngBuffer.fill(0);
        if (webpBuffer) webpBuffer.fill(0);
        if (encryptedImage) encryptedImage.fill(0);

        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }

        page.cleanup();
      }
    }

    // ======================================
    // 6. ENCRYPT AND UPLOAD MANIFEST
    // ======================================

    assertCanContinue(shouldContinue);

    let manifestBuffer = null;
    let encryptedManifest = null;

    try {
      manifestBuffer = Buffer.from(
        JSON.stringify(manifest),
        "utf8"
      );

      if (manifestBuffer.length > MAX_MANIFEST_SIZE) {
        throw new Error(
          "PDF manifest exceeds the allowed size."
        );
      }

      assertCanContinue(shouldContinue);

      encryptedManifest = encryptBookAsset(manifestBuffer);

      if (!Buffer.isBuffer(encryptedManifest)) {
        throw new Error("Manifest encryption failed.");
      }

      const manifestKey =
        `${processedPrefix}manifest.json.enc`;

      uploadedKeys.push(manifestKey);

      assertCanContinue(shouldContinue);

      await uploadEncryptedAsset({
        key: manifestKey,
        encryptedBuffer: encryptedManifest,
        assetType: "pdf-manifest",
      });

      totalUploadedBytes += encryptedManifest.length;

      console.log("Encrypted manifest uploaded.");
    } finally {
      if (manifestBuffer) manifestBuffer.fill(0);
      if (encryptedManifest) encryptedManifest.fill(0);
    }

    // ======================================
    // 7. FINAL OWNERSHIP CHECK
    // ======================================

    assertCanContinue(shouldContinue);

    processingCompleted = true;

    console.log(
      `PDF processing completed for book ${bookId}.`
    );

    // ======================================
    // 8. RETURN RESULTS
    // ======================================

    return {
      bookId,
      assetVersion,
      attempt,
      format: "PDF",

      pageCount: totalPages,

      // Every page now has two assets:
      // 1. Encrypted visual page.
      // 2. Encrypted structured page content.
      // Plus the encrypted manifest.
      assetCount: totalPages * 2 + 1,

      processedPrefix,

      manifestKey:
        `${processedPrefix}manifest.json.enc`,

      totalUploadedBytes,
    };
  } catch (error) {
    console.error(
      `PDF processing failed for book ${bookId}:`,
      error.message
    );

    if (!processingCompleted) {
      await deleteUploadedAssets(uploadedKeys);
    }

    throw error;
  } finally {
    // ======================================
    // 9. RELEASE PDF.JS RESOURCES
    // ======================================

    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch (error) {
        console.error(
          "PDF.js cleanup warning:",
          error.message
        );
      }
    }

    if (pdfBuffer && pdfBuffer.length > 0) {
      pdfBuffer.fill(0);
    }

    pdfData = null;
  }
}
