
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  FiArrowLeft,
  FiBookOpen,
  FiShoppingBag,
  FiTrash2,
  FiShield,
} from "react-icons/fi";

import {
  getCart,
  removeBookFromCart,
  CART_UPDATED_EVENT,
} from "@/lib/cart";

function formatPrice(price, currency = "GHS") {
  return new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency,
  }).format(price / 100);
}

export default function CartPage() {
  const [cart, setCart] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    function syncCart() {
      setCart(getCart());
      setLoaded(true);
    }

    syncCart();

    window.addEventListener(CART_UPDATED_EVENT, syncCart);
    window.addEventListener("storage", syncCart);

    return () => {
      window.removeEventListener(CART_UPDATED_EVENT, syncCart);
      window.removeEventListener("storage", syncCart);
    };
  }, []);

  function handleRemove(bookId) {
    removeBookFromCart(bookId);
    setCart(getCart());
  }

  const subtotal = cart.reduce(
    (total, book) => total + book.price,
    0
  );

  if (!loaded) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center bg-[#F5F7FA]">
        <p className="text-sm text-[#64748B]">Loading your cart...</p>
      </div>
    );
  }

  return (
    <main className="min-h-[70vh] bg-[#F5F7FA] py-8 sm:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">

        {/* Page heading */}
        <div className="mb-8">
          <Link
            href="/books"
            className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-[#64748B] transition hover:text-[#2563EB]"
          >
            <FiArrowLeft size={16} />
            Continue shopping
          </Link>

          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-100 text-[#2563EB]">
              <FiShoppingBag size={22} />
            </div>

            <div>
              <h1 className="text-2xl font-bold text-[#172B4D] sm:text-3xl">
                Your Shopping Cart
              </h1>
              <p className="mt-1 text-sm text-[#64748B]">
                {cart.length} {cart.length === 1 ? "book" : "books"} in your cart
              </p>
            </div>
          </div>
        </div>

        {cart.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-16 text-center shadow-sm">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <FiBookOpen size={30} />
            </div>

            <h2 className="mt-5 text-xl font-bold text-[#172B4D]">
              Your cart is empty
            </h2>

            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#64748B]">
              You haven't added any books yet. Explore our collection and
              find something interesting to read.
            </p>

            <Link
              href="/books"
              className="mt-6 inline-flex items-center justify-center rounded-lg bg-[#2563EB] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1D4ED8]"
            >
              Explore books
            </Link>
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[1fr_360px]">

            {/* Cart items */}
            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
                <h2 className="font-bold text-[#172B4D]">
                  Cart items ({cart.length})
                </h2>
              </div>

              <div className="divide-y divide-slate-100">
                {cart.map((book) => (
                  <div
                    key={book.id}
                    className="flex gap-4 p-5 sm:p-6"
                  >
                    {/* Book cover */}
                    <Link
                      href={`/books/${book.slug}`}
                      className="h-32 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-100"
                    >
                      {book.coverImage?.url ? (
                        <img
                          src={book.coverImage.url}
                          alt={book.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center p-2 text-center text-xs font-semibold text-slate-500">
                          {book.title}
                        </div>
                      )}
                    </Link>

                    {/* Book information */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0">
                        <Link
                          href={`/books/${book.slug}`}
                          className="line-clamp-2 font-bold text-[#172B4D] transition hover:text-[#2563EB]"
                        >
                          {book.title}
                        </Link>

                        <p className="mt-1 text-sm text-[#64748B]">
                          By {book.author}
                        </p>

                        <div className="mt-3 flex items-center gap-2">
                          <span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-[#2563EB]">
                            {book.format || "PDF"}
                          </span>
                          <span className="text-xs text-[#64748B]">
                            Online reading
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                        <p className="font-bold text-[#172B4D]">
                          {formatPrice(book.price, book.currency)}
                        </p>

                        <button
                          type="button"
                          onClick={() => handleRemove(book.id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-red-500 transition hover:text-red-700"
                        >
                          <FiTrash2 size={15} />
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Order summary */}
            <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-bold text-[#172B4D]">
                Order Summary
              </h2>

              <div className="mt-6 space-y-4 text-sm">
                <div className="flex justify-between text-[#64748B]">
                  <span>Books ({cart.length})</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>

                <div className="flex justify-between text-[#64748B]">
                  <span>Delivery</span>
                  <span className="font-medium text-green-600">
                    Free
                  </span>
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#172B4D]">
                      Total
                    </span>
                    <span className="text-xl font-bold text-[#172B4D]">
                      {formatPrice(subtotal)}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled
                className="mt-6 w-full cursor-not-allowed rounded-lg bg-slate-300 px-5 py-3.5 text-sm font-bold text-slate-600"
              >
                Checkout coming next
              </button>

              <div className="mt-5 flex gap-3 rounded-lg bg-slate-50 p-3">
                <FiShield className="mt-0.5 shrink-0 text-green-600" size={18} />
                <p className="text-xs leading-5 text-[#64748B]">
                  Your books will be available for secure online reading
                  after a successful payment.
                </p>
              </div>

              <Link
                href="/books"
                className="mt-5 block text-center text-sm font-semibold text-[#2563EB] hover:underline"
              >
                Continue shopping
              </Link>
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}
