
import dbConnect from "@/lib/dbConnect";
import Book from "@/models/Book";

import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";

import HeroSection from "./HeroSection";
import BookSections from "./BookSections";

const PUBLIC_FILTER = {
  status: "published",
  processingStatus: "ready",
};

const BOOK_FIELDS = [
  "title",
  "slug",
  "author",
  "description",
  "category",
  "coverImage",
  "price",
  "currency",
  "format",
  "pages",
  "isFeatured",
  "averageRating",
  "totalReviews",
  "totalSales",
  "publishedOn",
  "createdAt",
].join(" ");

function serializeBook(book) {
  return {
    id: book._id.toString(),
    title: book.title,
    slug: book.slug,
    author: book.author,
    description: book.description,
    category: book.category,
    coverImage: {
      url: book.coverImage?.url || "",
    },
    price: book.price,
    currency: book.currency || "GHS",
    format: book.format,
    pages: book.pages,
    isFeatured: Boolean(book.isFeatured),
    averageRating: book.averageRating || 0,
    totalReviews: book.totalReviews || 0,
    totalSales: book.totalSales || 0,
  };
}

export default async function HomePage() {
  let featuredBooks = [];
  let exploreBooks = [];

  try {
    await dbConnect();

    const [featured, explore] = await Promise.all([
      // Only books manually selected by the admin.
      Book.find({
        ...PUBLIC_FILTER,
        isFeatured: true,
      })
        .select(BOOK_FIELDS)
        .sort({ publishedOn: -1, createdAt: -1 })
        .limit(10)
        .lean(),

      // The 12 most recently published books.
      Book.find(PUBLIC_FILTER)
        .select(BOOK_FIELDS)
        .sort({ publishedOn: -1, createdAt: -1 })
        .limit(12)
        .lean(),
    ]);

    featuredBooks = featured.map(serializeBook);
    exploreBooks = explore.map(serializeBook);
  } catch (error) {
    console.error("Homepage book fetching error:", error);
  }

  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      <Header />

      <main>
        {/* Existing introduction section */}
       <HeroSection books={exploreBooks.slice(0, 4)} />

        {/* Featured carousel and Explore Books grid */}
        <BookSections
          featuredBooks={featuredBooks}
          exploreBooks={exploreBooks}
        />
      </main>

      <Footer />
    </div>
  );
}
