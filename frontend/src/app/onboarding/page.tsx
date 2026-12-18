import { redirect } from "next/navigation";
import { getRoleLandingPath, getServerSaaSContext } from "@/lib/saasServer";
import { OnboardingWizard } from "@/components/OnboardingWizard";

export default async function OnboardingPage() {
  const ctx = await getServerSaaSContext();

  if (!ctx.authenticated) {
    redirect("/login");
  }

  if (ctx.has_organization && ctx.onboarding_completed) {
    redirect(getRoleLandingPath(ctx.membership?.role));
  }

  return <OnboardingWizard initialContext={ctx} />;
}
