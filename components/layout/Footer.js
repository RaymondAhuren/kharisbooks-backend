
import Link from "next/link";
import { FiBookOpen } from "react-icons/fi";

export default function Footer() {
  return (
    <footer className="mt-12 bg-[#172B4D] text-white">
      <div className="mx-auto flex max-w-[1500px] flex-col justify-between gap-7 px-4 py-9 sm:flex-row sm:px-6 lg:px-8">
        <div>
          <Link href="/" className="flex items-center gap-2">
            <FiBookOpen size={23} />
            <span className="text-lg font-bold">KharisBooks</span>
          </Link>

          <p className="mt-3 max-w-sm text-sm leading-6 text-slate-300">
            Discover books, explore new ideas and enjoy reading online.
          </p>
        </div>

        <div>
          <h3 className="text-sm font-semibold">Quick links</h3>
          <div className="mt-3 flex flex-col gap-2 text-sm text-slate-300">
            <Link href="/books" className="hover:text-white">
              Browse books
            </Link>
            <Link href="/login" className="hover:text-white">
              Sign in
            </Link>
          </div>
        </div>
      </div>

      <div className="border-t border-white/10 px-4 py-5 text-center text-xs text-slate-300">
        © {new Date().getFullYear()} KharisBooks. All rights reserved.
      </div>
    </footer>
  );
}
