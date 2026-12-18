import { Suspense } from "react";
import { LandingHome } from "@/components/LandingHome";

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  return <LandingHome initialError={params.error ?? null} />;
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense fallback={<LandingHome />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
