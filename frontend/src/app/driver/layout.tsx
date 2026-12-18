import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getServerSaaSContext } from "@/lib/saasServer";

export default async function DriverLayout({ children }: { children: ReactNode }) {
  const ctx = await getServerSaaSContext();

  if (!ctx.authenticated) {
    redirect("/login");
  }

  if (ctx.migration_required || !ctx.has_organization || !ctx.onboarding_completed) {
    redirect("/onboarding");
  }

  return <>{children}</>;
}
