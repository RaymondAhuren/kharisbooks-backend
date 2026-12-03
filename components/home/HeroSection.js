
"use client";

import Link from "next/link";
import { Swiper, SwiperSlide } from "swiper/react";
import { Autoplay, EffectCoverflow, Navigation, Pagination } from "swiper/modules";
import { FiArrowRight } from "react-icons/fi";

import "swiper/css";
import "swiper/css/effect-coverflow";
import "swiper/css/navigation";
import "swiper/css/pagination";

export default function HeroSection({ books = [] }) {
  const sliderBooks = books.slice(0, 4);

  return (
    <section className="overflow-hidden bg-[#EEF1F5]">
      <div className="mx-auto grid max-w-7xl items-center gap-6 px-4 py-7 sm:px-6 md:grid-cols-2 md:gap-8 md:py-10 lg:px-8">

        {/* Short introduction */}
        <div>
          <h1 className="max-w-md text-3xl font-bold leading-tight tracking-tight text-[#172B4D] sm:text-4xl lg:text-5xl">
            Find your next great read.
          </h1>

          <Link
            href="#books"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#1D4ED8]"
          >
            Explore books
            <FiArrowRight size={16} />
          </Link>
        </div>

        {/* Book carousel */}
        <div className="relative min-w-0">
          {sliderBooks.length > 0 ? (
            <Swiper
              modules={[Autoplay, EffectCoverflow, Navigation, Pagination]}
              effect="coverflow"
              centeredSlides
              slidesPerView="auto"
              loop={sliderBooks.length > 2}
              grabCursor
              navigation
              pagination={{ clickable: true }}
              autoplay={{
                delay: 4000,
                disableOnInteraction: false,
                pauseOnMouseEnter: true,
              }}
              coverflowEffect={{
                rotate: 0,
                stretch: 0,
                depth: 100,
                modifier: 2,
                slideShadows: false,
              }}
              className="hero-book-slider"
            >
              {sliderBooks.map((book) => (
                <SwiperSlide
                  key={book.id}
                  className="!w-[160px] sm:!w-[190px]"
                >
                  <Link href={`/books/${book.slug}`} className="group block">
                    <div className="overflow-hidden rounded-xl bg-white shadow-lg transition duration-300 group-hover:-translate-y-1">
                      {book.coverImage?.url ? (
                        <img
                          src={book.coverImage.url}
                          alt={`Cover of ${book.title}`}
                          className="aspect-[3/4] w-full object-cover"
                        />
                      ) : (
                        <div className="flex aspect-[3/4] items-center justify-center bg-[#E3E8EF] p-4 text-center font-semibold text-[#172B4D]">
                          {book.title}
                        </div>
                      )}
                    </div>

                    <div className="mt-3 text-center">
                      <h3 className="line-clamp-1 text-xs font-bold text-[#172B4D]">
                        {book.title}
                      </h3>
                      <p className="mt-1 truncate text-xs text-[#64748B]">
                        {book.author}
                      </p>
                    </div>
                  </Link>
                </SwiperSlide>
              ))}
            </Swiper>
          ) : (
            <div className="flex min-h-[220px] items-center justify-center text-sm text-[#64748B]">
              Discover books at KharisBooks.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
