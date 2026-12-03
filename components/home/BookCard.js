
import Link from "next/link";
import { FiStar, FiBookOpen } from "react-icons/fi";

function formatPrice(price, currency = "GHS") {
  return new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency,
  }).format((price || 0) / 100);
}

export default function BookCard({ book, showFeaturedBadge = false }) {
  const rating = Number(book.averageRating || 0);
  const reviews = Number(book.totalReviews || 0);

  return (
    <Link
      href={`/books/${book.slug}`}
      className="group block w-[155px] shrink-0 sm:w-[175px] md:w-[185px]"
    >
      <div className="relative aspect-[3/4] overflow-hidden rounded-md bg-[#F1F3F6]">
        {book.coverImage?.url ? (
          <img
            src={book.coverImage.url}
            alt={`Cover of ${book.title}`}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-[#64748B]">
            <FiBookOpen size={30} />
            <span className="text-xs">No cover available</span>
          </div>
        )}

        {showFeaturedBadge && book.isFeatured && (
          <span className="absolute left-2 top-2 rounded-sm bg-[#F59E0B] px-2 py-1 text-[10px] font-bold text-[#172B4D]">
            FEATURED
          </span>
        )}
      </div>

      <div className="pt-3">
        <h3 className="line-clamp-2 min-h-10 text-sm font-semibold leading-5 text-[#172B4D] group-hover:text-[#2563EB]">
          {book.title}
        </h3>

        <p className="mt-1 truncate text-xs text-[#64748B]">
          {book.author}
        </p>

        {rating > 0 && (
          <div className="mt-2 flex items-center gap-1 text-xs">
            <span className="font-semibold text-[#172B4D]">
              {rating.toFixed(1)}
            </span>
            <FiStar
              size={13}
              className="fill-[#F59E0B] text-[#F59E0B]"
            />
            {reviews > 0 && (
              <span className="text-[#64748B]">
                ({reviews.toLocaleString()})
              </span>
            )}
          </div>
        )}

        <p className="mt-2 text-sm font-bold text-[#172B4D]">
          {formatPrice(book.price, book.currency)}
        </p>

        <p className="mt-1 text-[11px] text-[#64748B]">
          {book.format || "PDF"} · Read online
        </p>
      </div>
    </Link>
  );
}
