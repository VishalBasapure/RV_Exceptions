import { redirect } from "next/navigation";
import { getRoleLandingPath, getServerSaaSContext } from "@/lib/saasServer";

export default async function HomePage() {
  const ctx = await getServerSaaSContext();

  if (!ctx.authenticated) {
    redirect("/login");
  }

  if (ctx.migration_required || !ctx.has_organization || !ctx.onboarding_completed) {
    redirect("/onboarding");
  }

  redirect(getRoleLandingPath(ctx.membership?.role));
}
