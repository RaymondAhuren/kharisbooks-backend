
import "server-only";

import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import {
  GetObjectCommand,
} from "@aws-sdk/client-s3";

import dbConnect from "../lib/dbConnect.js";
import Book from "../models/Book.js";
import s3Client, {
  B2_BUCKET_NAME,
} from "../lib/storage/b2Worker.js";

// The pages we want to investigate.
// These are PDF page numbers, starting from 1.
const TARGET_PAGES = [4, 6];

const BOOK_SLUG = "computer-science-syllabus-aeb749f6";

function printSeparator() {
  console.log("\n" + "=".repeat(100) + "\n");
}

function cleanText(value) {
  return String(value ?? "")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .trim();
}

async function downloadPdf(fileKey) {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: B2_BUCKET_NAME,
      Key: fileKey,
    })
  );

  const chunks = [];

  for await (const chunk of response.Body) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

function getImageOperatorNames() {
  const names = new Map();

  for (const [name, value] of Object.entries(OPS)) {
    if (name.toLowerCase().includes("image")) {
      names.set(value, name);
    }
  }

  return names;
}

async function inspectPage(pdfDocument, pageNumber) {
  printSeparator();

  console.log(`INSPECTING PDF PAGE ${pageNumber}`);

  const page = await pdfDocument.getPage(pageNumber);

  const viewport = page.getViewport({ scale: 1 });

  console.log("\nPAGE DIMENSIONS");
  console.log({
    width: viewport.width.toFixed(2),
    height: viewport.height.toFixed(2),
  });

  // Extract text without combining it into paragraphs.
  const textContent = await page.getTextContent({
    includeMarkedContent: true,
  });

  const textItems = textContent.items.filter(
    (item) => typeof item.str === "string" && item.str.trim()
  );

  // Convert each item into useful layout information.
  const positionedItems = textItems.map((item, index) => {
    const transform = item.transform || [];

    const x = transform[4] || 0;
    const pdfY = transform[5] || 0;

    // PDF coordinates start from the bottom.
    // Convert Y to a top-down position.
    const y = viewport.height - pdfY;

    const fontSize = Math.hypot(
      transform[0] || 0,
      transform[1] || 0
    );

    const style = textContent.styles?.[item.fontName] || {};

    return {
      index: index + 1,
      text: cleanText(item.str),
      x,
      y,
      width: item.width || 0,
      height: item.height || 0,
      fontSize,
      fontName: item.fontName || "unknown",
      fontFamily: style.fontFamily || "unknown",
      direction: item.dir || "unknown",
      hasEOL: Boolean(item.hasEOL),
    };
  });

  // Sort by vertical position, then horizontal position.
  positionedItems.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 2) {
      return a.y - b.y;
    }

    return a.x - b.x;
  });

  console.log("\nEXTRACTED TEXT ITEMS");
  console.log(`Total text items: ${positionedItems.length}`);

  for (const item of positionedItems) {
    console.log(
      [
        `#${item.index}`,
        `X=${item.x.toFixed(1)}`,
        `Y=${item.y.toFixed(1)}`,
        `W=${item.width.toFixed(1)}`,
        `H=${item.height.toFixed(1)}`,
        `FONT=${item.fontSize.toFixed(1)}`,
        `FONT_NAME=${item.fontName}`,
        `FONT_FAMILY=${item.fontFamily}`,
        `EOL=${item.hasEOL}`,
        `TEXT="${item.text}"`,
      ].join(" | ")
    );
  }

  // Show where text starts horizontally.
  // This helps us identify possible table columns.
  const xGroups = new Map();

  for (const item of positionedItems) {
    const xPosition = Math.round(item.x / 10) * 10;

    xGroups.set(
      xPosition,
      (xGroups.get(xPosition) || 0) + 1
    );
  }

  console.log("\nHORIZONTAL TEXT POSITION GROUPS");

  for (const [x, count] of [...xGroups.entries()].sort(
    (a, b) => a[0] - b[0]
  )) {
    console.log(`X approximately ${x}: ${count} text items`);
  }

  // Inspect PDF drawing operations for image objects.
  const operatorList = await page.getOperatorList();
  const imageNames = getImageOperatorNames();

  const imageOperations = [];

  for (let i = 0; i < operatorList.fnArray.length; i++) {
    const operator = operatorList.fnArray[i];
    const name = imageNames.get(operator);

    if (name) {
      imageOperations.push({
        operation: name,
        arguments: operatorList.argsArray[i],
      });
    }
  }

  console.log("\nIMAGE OPERATOR INFORMATION");
  console.log(`Possible image operations: ${imageOperations.length}`);

  for (const [index, operation] of imageOperations.entries()) {
    console.log({
      index: index + 1,
      operation: operation.operation,
      arguments: operation.arguments,
    });
  }

  console.log("\nPAGE INSPECTION COMPLETE");

  page.cleanup();
}

async function main() {
  let loadingTask;

  try {
    await dbConnect();

    console.log("Connected to MongoDB.");

    const book = await Book.findOne({
      slug: BOOK_SLUG,
    })
      .select("title fileKey")
      .lean();

    if (!book) {
      throw new Error("Book not found in MongoDB.");
    }

    if (!book.fileKey) {
      throw new Error("The book does not have an original PDF file key.");
    }

    console.log(`Book: ${book.title}`);
    console.log("Downloading original PDF from Backblaze B2...");

    const pdfBuffer = await downloadPdf(book.fileKey);

    if (
      pdfBuffer.length < 5 ||
      pdfBuffer.subarray(0, 5).toString() !== "%PDF-"
    ) {
      throw new Error("Downloaded file is not a valid PDF.");
    }

    console.log(
      `Downloaded PDF: ${(pdfBuffer.length / 1024 / 1024).toFixed(2)} MB`
    );

    loadingTask = getDocument({
      data: new Uint8Array(pdfBuffer),
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
    });

    const pdfDocument = await loadingTask.promise;

    console.log(`Total PDF pages: ${pdfDocument.numPages}`);

    for (const pageNumber of TARGET_PAGES) {
      if (pageNumber > pdfDocument.numPages) {
        console.log(`Page ${pageNumber} does not exist. Skipping.`);
        continue;
      }

      await inspectPage(pdfDocument, pageNumber);
    }

    console.log("\nDIAGNOSTIC FINISHED SUCCESSFULLY.");
  } catch (error) {
    console.error("\nDIAGNOSTIC FAILED:");
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (loadingTask) {
      await loadingTask.destroy();
    }
  }
}

main();
