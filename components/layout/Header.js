
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  FiBookOpen,
  FiShoppingCart,
  FiUser,
  FiMenu,
  FiX,
  FiSearch,
} from "react-icons/fi";

import { getCart, CART_UPDATED_EVENT } from "@/lib/cart";

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);

  // Keep the header cart count updated.
  useEffect(() => {
    function updateCartCount() {
      const cart = getCart();
      setCartCount(cart.length);
    }

    // Get the current cart count when the header loads.
    updateCartCount();

    // Listen for cart changes in the current tab.
    window.addEventListener(CART_UPDATED_EVENT, updateCartCount);

    // Listen for cart changes from other tabs.
    window.addEventListener("storage", updateCartCount);

    return () => {
      window.removeEventListener(CART_UPDATED_EVENT, updateCartCount);
      window.removeEventListener("storage", updateCartCount);
    };
  }, []);

  return (
    <header className="sticky top-0 z-50 bg-[#172B4D] text-white shadow-sm">
      <div className="mx-auto flex min-h-[70px] max-w-[1500px] items-center gap-4 px-4 sm:px-6 lg:px-8">

        {/* Logo */}
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <FiBookOpen size={25} />
          <span className="text-xl font-bold tracking-tight">
            KharisBooks
          </span>
        </Link>

        {/* Desktop search */}
        <form
          action="/books"
          method="GET"
          className="mx-auto hidden max-w-2xl flex-1 md:flex"
        >
          <input
            type="search"
            name="search"
            placeholder="Search books, authors..."
            className="h-11 w-full rounded-l-md border-0 bg-white px-4 text-sm text-[#172B4D] outline-none placeholder:text-slate-400"
          />

          <button
            type="submit"
            aria-label="Search books"
            className="flex h-11 w-12 items-center justify-center rounded-r-md bg-[#F59E0B] text-[#172B4D] transition hover:bg-[#E99A06]"
          >
            <FiSearch size={20} />
          </button>
        </form>

        {/* Desktop navigation */}
        <nav className="ml-auto hidden shrink-0 items-center gap-6 md:flex">
          <Link
            href="/login"
            className="flex items-center gap-2 text-sm font-medium transition hover:text-[#FBBF24]"
          >
            <FiUser size={19} />
            Account
          </Link>

          {/* Desktop cart */}
          <Link
            href="/cart"
            aria-label={`Shopping cart, ${cartCount} books`}
            className="relative flex items-center gap-2 text-sm font-medium transition hover:text-[#FBBF24]"
          >
            <FiShoppingCart size={20} />
            Cart

            {cartCount > 0 && (
              <span className="absolute -right-3 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#F59E0B] px-1 text-[10px] font-bold text-[#172B4D]">
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </Link>
        </nav>

        {/* Mobile controls */}
        <div className="ml-auto flex items-center gap-5 md:hidden">

          {/* Mobile cart */}
          <Link
            href="/cart"
            aria-label={`Shopping cart, ${cartCount} books`}
            className="relative"
          >
            <FiShoppingCart size={22} />

            {cartCount > 0 && (
              <span className="absolute -right-2 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#F59E0B] px-1 text-[10px] font-bold text-[#172B4D]">
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </Link>

          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <FiX size={23} /> : <FiMenu size={23} />}
          </button>
        </div>
      </div>

      {/* Mobile search */}
      <div className="border-t border-white/10 px-4 py-3 md:hidden">
        <form action="/books" method="GET" className="flex">
          <input
            type="search"
            name="search"
            placeholder="Search books, authors..."
            className="h-10 min-w-0 flex-1 rounded-l-md bg-white px-3 text-sm text-[#172B4D] outline-none"
          />

          <button
            type="submit"
            aria-label="Search books"
            className="rounded-r-md bg-[#F59E0B] px-4 text-[#172B4D]"
          >
            <FiSearch size={18} />
          </button>
        </form>
      </div>

      {/* Mobile menu */}
      {menuOpen && (
        <nav className="border-t border-white/10 px-4 py-4 md:hidden">
          <div className="flex flex-col gap-4">
            <Link
              href="/books"
              onClick={() => setMenuOpen(false)}
              className="text-sm hover:text-[#FBBF24]"
            >
              Browse all books
            </Link>

            <Link
              href="/login"
              onClick={() => setMenuOpen(false)}
              className="text-sm hover:text-[#FBBF24]"
            >
              My account
            </Link>

            <Link
              href="/cart"
              onClick={() => setMenuOpen(false)}
              className="text-sm hover:text-[#FBBF24]"
            >
              Shopping Cart ({cartCount})
            </Link>
          </div>
        </nav>
      )}

      {/* Desktop secondary navigation */}
      <div className="hidden border-t border-white/10 bg-[#20395F] md:block">
        <nav className="mx-auto flex max-w-[1500px] items-center gap-7 px-4 py-2.5 text-xs font-medium text-white/90 sm:px-6 lg:px-8">
          <Link href="/#featured" className="hover:text-[#FBBF24]">
            Featured
          </Link>

          <Link href="/#books" className="hover:text-[#FBBF24]">
            Explore Books
          </Link>

          <Link href="/books" className="hover:text-[#FBBF24]">
            Browse All Books
          </Link>
        </nav>
      </div>
    </header>
  );
}
