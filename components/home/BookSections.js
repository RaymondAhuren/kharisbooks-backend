
"use client";

import Link from "next/link";
import { Swiper, SwiperSlide } from "swiper/react";
import { Autoplay, Navigation } from "swiper/modules";

import "swiper/css";
import "swiper/css/navigation";

import BookCard from "./BookCard";

function FeaturedBooks({ books }) {
  if (!books.length) return null;

  return (
    <section id="featured" className="mb-12">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#172B4D] sm:text-2xl">
            Featured Books
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Handpicked books from our collection.
          </p>
        </div>

        <Link
          href="/books?featured=true"
          className="shrink-0 text-sm font-semibold text-[#2563EB] hover:underline"
        >
          See more
        </Link>
      </div>

      <div className="featured-books-slider">
        <Swiper
          modules={[Navigation, Autoplay]}
          navigation
          spaceBetween={16}
          slidesPerView={2}
          loop={books.length > 5}
          autoplay={
            books.length > 5
              ? {
                  delay: 4500,
                  disableOnInteraction: false,
                  pauseOnMouseEnter: true,
                }
              : false
          }
          breakpoints={{
            480: {
              slidesPerView: 2.2,
              spaceBetween: 16,
            },
            640: {
              slidesPerView: 3,
              spaceBetween: 18,
            },
            768: {
              slidesPerView: 4,
              spaceBetween: 20,
            },
            1024: {
              slidesPerView: 5,
              spaceBetween: 20,
            },
          }}
        >
          {books.map((book) => (
            <SwiperSlide key={book.id} className="!h-auto">
              <BookCard book={book} />
            </SwiperSlide>
          ))}
        </Swiper>
      </div>
    </section>
  );
}

function ExploreBooks({ books }) {
  return (
    <section id="books">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#172B4D] sm:text-2xl">
            Explore Books
          </h2>
          <p className="mt-1 text-sm text-[#64748B]">
            Discover books from our collection.
          </p>
        </div>

        <Link
          href="/books"
          className="shrink-0 text-sm font-semibold text-[#2563EB] hover:underline"
        >
          See all books
        </Link>
      </div>

      {books.length > 0 ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {books.map((book) => (
            <BookCard key={book.id} book={book} />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white px-5 py-12 text-center">
          <h3 className="font-semibold text-[#172B4D]">
            No books available yet
          </h3>
          <p className="mt-2 text-sm text-[#64748B]">
            Please check back soon.
          </p>
        </div>
      )}
    </section>
  );
}

export default function BookSections({
  featuredBooks = [],
  exploreBooks = [],
}) {
  return (
    <div className="mx-auto max-w-[1500px] space-y-12 px-4 py-10 sm:px-6 lg:px-8">
      <FeaturedBooks books={featuredBooks} />
      <ExploreBooks books={exploreBooks} />
    </div>
  );
}
