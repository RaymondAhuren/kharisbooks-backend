
import { notFound } from "next/navigation";

import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";
import BookPreviewReader from "@/components/books/BookPreviewReader";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }) {
  const { slug } = await params;

  await dbConnect();

  const book = await Book.findOne({
    slug,
    status: "published",
    processingStatus: "ready",
    format: "PDF",
  })
    .select("title")
    .lean();

  return {
    title: book
      ? `Read Sample: ${book.title}`
      : "Book Sample",
  };
}

export default async function BookPreviewPage({ params }) {
  const { slug } = await params;

  await dbConnect();

  const book = await Book.findOne({
    slug,
    status: "published",
    processingStatus: "ready",
    format: "PDF",
    previewEnabled: true,
  })
    .select("title slug author")
    .lean();

  if (!book) {
    notFound();
  }

  const serializedBook = {
    title: book.title,
    slug: book.slug,
    author: book.author,
  };

  return <BookPreviewReader book={serializedBook} />;
}
