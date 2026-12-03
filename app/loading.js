export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading KharisBooks"
      className="flex min-h-[70vh] flex-col items-center justify-center bg-[#F5F7FA]"
    >
      <div className="relative flex h-16 w-16 items-center justify-center">
        <div className="absolute h-16 w-16 animate-spin rounded-full border-4 border-[#DBEAFE] border-t-[#2563EB]" />

        <span className="text-lg font-bold text-[#172B4D]">
          K
        </span>
      </div>

      <p className="mt-5 text-sm font-semibold text-[#172B4D]">
        KharisBooks
      </p>

      <p className="mt-1 text-xs text-[#64748B]">
        Preparing your books...
      </p>
    </div>
  );
}