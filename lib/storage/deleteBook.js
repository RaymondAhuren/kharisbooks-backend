
import "server-only";

import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";

import s3Client, { B2_BUCKET_NAME } from "./b2.js";
import cloudinary from "./cloudinary.js";

// ==========================================
// DELETE ORIGINAL EBOOK FROM B2
// ==========================================

export async function deleteBookFile(fileKey) {
  if (typeof fileKey !== "string" || !fileKey.trim()) {
    throw new Error("A valid ebook storage key is required.");
  }

  if (!/^books\/[a-zA-Z0-9-]+\.(pdf|epub)$/i.test(fileKey)) {
    throw new Error("Invalid ebook storage key.");
  }

  await s3Client.send(
    new DeleteObjectCommand({
      Bucket: B2_BUCKET_NAME,
      Key: fileKey,
    })
  );

  return {
    success: true,
    fileKey,
  };
}

// ==========================================
// DELETE COVER FROM CLOUDINARY
// ==========================================

export async function deleteBookCover(publicId) {
  if (typeof publicId !== "string" || !publicId.trim()) {
    throw new Error("A valid cover public ID is required.");
  }

  if (!/^kharisbooks\/covers\/[a-zA-Z0-9-]+$/.test(publicId)) {
    throw new Error("Invalid cover public ID.");
  }

  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: "image",
    invalidate: true,
  });

  if (!["ok", "not found"].includes(result.result)) {
    throw new Error("Cloudinary could not delete the cover image.");
  }

  return {
    success: true,
    publicId,
  };
}

// ==========================================
// DELETE ALL PROCESSED BOOK ASSETS FROM B2
// ==========================================

export async function deleteProcessedBookAssets(bookId) {
  if (!/^[a-f\d]{24}$/i.test(bookId)) {
    throw new Error("Invalid book ID.");
  }

  const prefix = `processed/books/${bookId}/`;
  let continuationToken;

  do {
    const result = await s3Client.send(
      new ListObjectsV2Command({
        Bucket: B2_BUCKET_NAME,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );

    const objects = (result.Contents || [])
      .filter(
        (object) =>
          object.Key && object.Key.startsWith(prefix)
      )
      .map((object) => ({ Key: object.Key }));

    if (objects.length > 0) {
      const deletion = await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: B2_BUCKET_NAME,
          Delete: {
            Objects: objects,
            Quiet: false,
          },
        })
      );

      if (deletion.Errors?.length) {
        throw new Error(
          `Failed to delete ${deletion.Errors.length} processed assets.`
        );
      }
    }

    continuationToken = result.IsTruncated
      ? result.NextContinuationToken
      : undefined;

  } while (continuationToken);

  return {
    success: true,
    bookId,
  };
}