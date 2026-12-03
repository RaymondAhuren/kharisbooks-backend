
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import {
  FiArrowLeft,
  FiBookOpen,
  FiChevronLeft,
  FiChevronRight,
  FiAlertCircle,
  FiLoader,
} from "react-icons/fi";

// ==========================================
// PREVIEW CACHE
// ==========================================

// Keeps successfully loaded page images in memory.
// This cache survives when the reader component unmounts,
// as long as the browser page remains open.

const previewCache = new Map();

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT = 15000;

// ==========================================
// PREVIEW READER
// ==========================================

export default function BookPreviewReader({ book }) {
  const [page, setPage] = useState(1);
  const [retryCount, setRetryCount] = useState(0);

  const [previewLimit, setPreviewLimit] = useState(null);
  const [imageUrl, setImageUrl] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let currentObjectUrl = null;

    const cacheKey = `${book.slug}:${page}`;

    async function loadPage() {
      setLoading(true);
      setError("");
      setImageUrl("");

      // ======================================
      // 1. CHECK MEMORY CACHE
      // ======================================

      const cachedBlob = previewCache.get(cacheKey);

      if (cachedBlob) {
        currentObjectUrl = URL.createObjectURL(cachedBlob);

        if (!cancelled) {
          setImageUrl(currentObjectUrl);
          setLoading(false);
        }

        return;
      }

      // ======================================
      // 2. FETCH WITH AUTOMATIC RETRIES
      // ======================================

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (cancelled) return;

        const controller = new AbortController();

        let timedOut = false;

        const timeoutId = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, REQUEST_TIMEOUT);

        try {
          const response = await fetch(
            `/api/books/${encodeURIComponent(book.slug)}/preview/${page}`,
            {
              cache: "no-store",
              signal: controller.signal,
            }
          );

          clearTimeout(timeoutId);

          if (!response.ok) {
            const data = await response.json().catch(() => ({}));

            const requestError = new Error(
              data.message || "Unable to load this sample page."
            );

            requestError.status = response.status;

            throw requestError;
          }

          const limit = Number(
            response.headers.get("X-Preview-Limit")
          );

          if (Number.isInteger(limit) && limit > 0) {
            setPreviewLimit(limit);
          }

          const imageBlob = await response.blob();

          if (!imageBlob.type.startsWith("image/")) {
            throw new Error(
              "The preview page returned an invalid image."
            );
          }

          if (cancelled) return;

          // Save the successful response in memory.
          previewCache.set(cacheKey, imageBlob);

          currentObjectUrl = URL.createObjectURL(imageBlob);

          setImageUrl(currentObjectUrl);
          setLoading(false);

          return;
        } catch (err) {
          clearTimeout(timeoutId);

          if (cancelled) return;

          const shouldRetry =
            timedOut ||
            !err.status ||
            err.status === 429 ||
            err.status >= 500;

          // Do not retry permanent errors such as 403 or 404.
          if (!shouldRetry || attempt === MAX_ATTEMPTS) {
            setError(
              timedOut
                ? "The request took too long. Please try again."
                : err.message || "Unable to load this sample page."
            );

            setLoading(false);
            return;
          }

          // Wait before retrying.
          await new Promise((resolve) =>
            setTimeout(resolve, attempt * 1000)
          );
        }
      }
    }

    loadPage();

    return () => {
      cancelled = true;

      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
      }
    };
  }, [book.slug, page, retryCount]);

  const progress =
    previewLimit > 0 ? (page / previewLimit) * 100 : 0;

  return (
    <main className="min-h-screen bg-[#E9EDF3]">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex min-h-[70px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link
            href={`/books/${book.slug}`}
            className="flex shrink-0 items-center gap-2 text-sm font-semibold text-[#64748B] transition hover:text-[#2563EB]"
          >
            <FiArrowLeft size={19} />
            <span className="hidden sm:inline">Back to book</span>
            <span className="sm:hidden">Back</span>
          </Link>

          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate text-sm font-bold text-[#172B4D] sm:text-base">
              {book.title}
            </h1>

            <p className="truncate text-xs text-[#64748B]">
              By {book.author}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-xs font-semibold text-[#2563EB]">
            <FiBookOpen size={16} />
            <span>Sample</span>
          </div>
        </div>

        <div className="h-1 bg-slate-100">
          <div
            className="h-full bg-[#2563EB] transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
      </header>

      <section className="mx-auto flex w-full max-w-[1600px] flex-col items-center px-2 py-4 sm:px-4 sm:py-6">
        <div className="mb-5 flex w-full max-w-3xl items-center justify-between">
          <p className="text-sm font-semibold text-[#172B4D]">
            Sample preview
          </p>

          <p className="text-xs font-medium text-[#64748B]">
            {previewLimit
              ? `Page ${page} of ${previewLimit}`
              : `Page ${page}`}
          </p>
        </div>

        <div className="flex min-h-[500px] w-full max-w-3xl items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white shadow-md sm:min-h-[700px]">
          {loading && (
            <div className="flex flex-col items-center gap-3 p-6 text-center">
              <FiLoader
                size={30}
                className="animate-spin text-[#2563EB]"
              />

              <p className="text-sm text-[#64748B]">
                Loading sample page...
              </p>

              <p className="text-xs text-[#94A3B8]">
                Please wait a moment.
              </p>
            </div>
          )}

          {!loading && error && (
            <div className="flex max-w-md flex-col items-center p-8 text-center">
              <FiAlertCircle size={35} className="text-red-500" />

              <h2 className="mt-4 font-bold text-[#172B4D]">
                Unable to load page
              </h2>

              <p className="mt-2 text-sm leading-6 text-[#64748B]">
                {error}
              </p>

              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="mt-5 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D4ED8]"
              >
                Try again
              </button>
            </div>
          )}

          {!loading && imageUrl && (
            <img
              src={imageUrl}
              alt={`Sample page ${page} of ${book.title}`}
              draggable="false"
              className="block max-h-[80vh] max-w-full select-none object-contain"
            />
          )}
        </div>

        <div className="mt-6 flex w-full max-w-3xl items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
          <button
            type="button"
            onClick={() => setPage((current) => current - 1)}
            disabled={page <= 1 || loading}
            className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-semibold text-[#172B4D] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 sm:px-5"
          >
            <FiChevronLeft size={19} />
            <span className="hidden sm:inline">Previous</span>
          </button>

          <div className="text-center">
            <p className="text-sm font-bold text-[#172B4D]">
              {previewLimit ? `${page} / ${previewLimit}` : page}
            </p>

            <p className="text-[11px] text-[#64748B]">
              Sample pages
            </p>
          </div>

          <button
            type="button"
            onClick={() => setPage((current) => current + 1)}
            disabled={!previewLimit || page >= previewLimit || loading}
            className="flex items-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40 sm:px-5"
          >
            <span className="hidden sm:inline">Next</span>
            <FiChevronRight size={19} />
          </button>
        </div>

        <p className="mt-5 max-w-xl text-center text-xs leading-5 text-[#64748B]">
          You are viewing a free sample of this book. Purchase the
          book to access the complete reading experience.
        </p>

        <Link
          href={`/books/${book.slug}`}
          className="mt-4 text-sm font-semibold text-[#2563EB] hover:underline"
        >
          View book details
        </Link>
      </section>
    </main>
  );
}
