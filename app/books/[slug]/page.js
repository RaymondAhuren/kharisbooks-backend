
import { notFound } from "next/navigation";

import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";

import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import BookDetails from "@/components/books/BookDetails";

export const dynamic = "force-dynamic";

export default async function BookDetailsPage({ params }) {
  const { slug } = await params;

  if (
    typeof slug !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  ) {
    notFound();
  }

  await dbConnect();

  const book = await Book.findOne({
    slug,
    status: "published",
    processingStatus: "ready",
    format: "PDF",
  })
    .select(
      "title slug author description category coverImage price currency format language pages publisher publishedAt isbn previewEnabled previewPageLimit isFeatured totalSales averageRating totalReviews"
    )
    .lean();

  if (!book) {
    notFound();
  }

  const related = await Book.find({
    _id: { $ne: book._id },
    category: book.category,
    status: "published",
    processingStatus: "ready",
    format: "PDF",
  })
    .select(
      "title slug author coverImage price currency format averageRating totalReviews"
    )
    .sort({ publishedOn: -1 })
    .limit(4)
    .lean();

  const serialize = (item) => ({
    id: item._id.toString(),
    title: item.title,
    slug: item.slug,
    author: item.author,
    description: item.description,
    category: item.category,
    coverImage: {
      url: item.coverImage?.url || "",
    },
    price: item.price,
    currency: item.currency || "GHS",
    format: item.format,
    language: item.language,
    pages: item.pages,
    publisher: item.publisher,
    publishedAt: item.publishedAt?.toISOString() || null,
    isbn: item.isbn,
    previewEnabled: item.previewEnabled,
    previewPageLimit: item.previewPageLimit,
    isFeatured: Boolean(item.isFeatured),
    totalSales: item.totalSales || 0,
    averageRating: item.averageRating || 0,
    totalReviews: item.totalReviews || 0,
  });

  const bookData = serialize(book);
  const relatedBooks = related.map(serialize);

  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      <Header />

      <main>
        <BookDetails
          book={bookData}
          relatedBooks={relatedBooks}
        />
      </main>

      <Footer />
    </div>
  );
}
