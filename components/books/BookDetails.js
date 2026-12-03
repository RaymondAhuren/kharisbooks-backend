
"use client";

import {  useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { addBookToCart } from "@/lib/cart";
import {
  FiArrowLeft,
  FiBookOpen,
  FiShoppingCart,
  FiStar,
  FiFileText,
  FiGlobe,
  FiUser,
  FiCheck,
} from "react-icons/fi";

function formatPrice(price, currency = "GHS") {
  return new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency,
  }).format((price || 0) / 100);
}

function RelatedBook({ book }) {
  return (
    <Link
      href={`/books/${book.slug}`}
      className="group block"
    >
      <div className="aspect-[3/4] overflow-hidden rounded-lg bg-[#E9EDF3]">
        {book.coverImage?.url ? (
          <img
            src={book.coverImage.url}
            alt={book.title}
            className="h-full w-full object-cover transition group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-xs text-[#64748B]">
            {book.title}
          </div>
        )}
      </div>

      <h3 className="mt-3 line-clamp-2 text-sm font-semibold text-[#172B4D] group-hover:text-[#2563EB]">
        {book.title}
      </h3>

      <p className="mt-1 truncate text-xs text-[#64748B]">
        {book.author}
      </p>

      <p className="mt-2 text-sm font-bold text-[#172B4D]">
        {formatPrice(book.price, book.currency)}
      </p>
    </Link>
  );
}

export default function BookDetails({ book, relatedBooks = [] }) {
  const router = useRouter();

//   const [showPreview, setShowPreview] = useState(false);
  const [cartMessage, setCartMessage] = useState("");
  const [addingToCart, setAddingToCart] = useState(false);

 
function addToCart(redirect = false) {
  try {
    setAddingToCart(true);
    setCartMessage("");

    const result = addBookToCart(book);

    if (redirect) {
      router.push("/cart");
      return;
    }

    if (result.alreadyAdded) {
      setCartMessage("This book is already in your cart.");
    } else {
      setCartMessage("Book added to your cart.");
    }
  } catch (error) {
    console.error("Add to cart error:", error);
    setCartMessage("Unable to add this book to your cart.");
  } finally {
    setAddingToCart(false);
  }
}


  return (
    <>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">

        <Link
          href="/books"
          className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-[#64748B] hover:text-[#2563EB]"
        >
          <FiArrowLeft />
          Back to books
        </Link>

        {/* Main book information */}
        <div className="grid gap-8 rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-8 lg:grid-cols-[340px_1fr] lg:gap-12">

          {/* Book cover */}
          <div className="mx-auto w-full max-w-[300px]">
            <div className="overflow-hidden rounded-lg bg-[#F1F3F6] shadow-md">
              {book.coverImage?.url ? (
                <img
                  src={book.coverImage.url}
                  alt={`Cover of ${book.title}`}
                  className="aspect-[3/4] w-full object-cover"
                />
              ) : (
                <div className="flex aspect-[3/4] items-center justify-center p-6 text-center text-[#64748B]">
                  <FiBookOpen size={40} />
                </div>
              )}
            </div>

            {book.isFeatured && (
              <span className="mt-3 inline-block rounded bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E]">
                FEATURED BOOK
              </span>
            )}
          </div>

          {/* Book information */}
          <div className="flex flex-col">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
              {book.category}
            </p>

            <h1 className="mt-2 text-2xl font-bold leading-tight text-[#172B4D] sm:text-3xl lg:text-4xl">
              {book.title}
            </h1>

            <p className="mt-3 flex items-center gap-2 text-sm text-[#64748B]">
              <FiUser size={15} />
              By {book.author}
            </p>

            {book.averageRating > 0 && (
              <div className="mt-4 flex items-center gap-2 text-sm">
                <span className="font-bold text-[#172B4D]">
                  {Number(book.averageRating).toFixed(1)}
                </span>

                <FiStar className="fill-[#F59E0B] text-[#F59E0B]" />

                <span className="text-[#64748B]">
                  ({book.totalReviews} reviews)
                </span>
              </div>
            )}

            <div className="my-6 border-t border-[#E2E8F0]" />

            <p className="text-2xl font-bold text-[#172B4D]">
              {formatPrice(book.price, book.currency)}
            </p>

            <p className="mt-2 text-xs text-[#64748B]">
              Digital PDF · Read online
            </p>

            {/* Purchase actions */}
            <div className="mt-6 flex flex-col gap-3 sm:max-w-sm">

              {book.previewEnabled && (
  <Link
    href={`/books/${book.slug}/preview`}
    className="flex items-center justify-center gap-2 rounded-lg border border-[#2563EB] px-5 py-3 font-semibold text-[#2563EB] transition hover:bg-blue-50"
  >
    <FiBookOpen />
    Read Sample
  </Link>
)}

              <button
                onClick={() => addToCart(true)}
                disabled={addingToCart}
                className="rounded-lg bg-[#2563EB] px-5 py-3 font-semibold text-white transition hover:bg-[#1D4ED8] disabled:opacity-60"
              >
                {addingToCart ? "Please wait..." : "Buy Now"}
              </button>

              <button
                onClick={() => addToCart(false)}
                disabled={addingToCart}
                className="flex items-center justify-center gap-2 rounded-lg border border-[#CBD5E1] px-5 py-3 font-semibold text-[#172B4D] transition hover:bg-[#F1F5F9] disabled:opacity-60"
              >
                <FiShoppingCart />
                Add to Cart
              </button>

              {cartMessage && (
                <p className="flex items-center gap-2 text-sm text-green-700">
                  <FiCheck />
                  {cartMessage}
                </p>
              )}
            </div>

            {/* Additional information */}
            <div className="mt-8 grid grid-cols-2 gap-4 border-t border-[#E2E8F0] pt-6 sm:grid-cols-3">

              <div>
                <p className="text-xs text-[#64748B]">Format</p>
                <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-[#172B4D]">
                  <FiFileText />
                  PDF
                </p>
              </div>

              <div>
                <p className="text-xs text-[#64748B]">Pages</p>
                <p className="mt-1 text-sm font-semibold text-[#172B4D]">
                  {book.pages || "Not specified"}
                </p>
              </div>

              <div>
                <p className="text-xs text-[#64748B]">Language</p>
                <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-[#172B4D]">
                  <FiGlobe />
                  {book.language || "English"}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Description */}
        <section className="mt-10 rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-8">
          <h2 className="text-xl font-bold text-[#172B4D]">
            About this book
          </h2>

          <p className="mt-4 whitespace-pre-line text-sm leading-7 text-[#64748B]">
            {book.description}
          </p>

          <div className="mt-6 grid gap-4 border-t border-[#E2E8F0] pt-5 sm:grid-cols-2">

            {book.publisher && (
              <div>
                <p className="text-xs text-[#64748B]">Publisher</p>
                <p className="mt-1 text-sm font-semibold text-[#172B4D]">
                  {book.publisher}
                </p>
              </div>
            )}

            {book.isbn && (
              <div>
                <p className="text-xs text-[#64748B]">ISBN</p>
                <p className="mt-1 text-sm font-semibold text-[#172B4D]">
                  {book.isbn}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Related books */}
        {relatedBooks.length > 0 && (
          <section className="mt-12">
            <h2 className="text-xl font-bold text-[#172B4D]">
              You May Also Like
            </h2>

            <div className="mt-6 grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4">
              {relatedBooks.map((item) => (
                <RelatedBook key={item.id} book={item} />
              ))}
            </div>
          </section>
        )}
      </div>

      
    </>
  );
}
