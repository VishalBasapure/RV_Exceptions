import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#EEE5D4] p-6 text-xs text-[#15392D]">
      <h1 className="font-mono-num text-xl font-bold text-[#15392D]">404 · Route Not Found</h1>
      <p className="mt-2 text-[#5C7065]">The requested control-tower page does not exist.</p>
      <Link
        href="/overview"
        className="mt-4 rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
      >
        Return to Control Tower
      </Link>
    </div>
  );
}
