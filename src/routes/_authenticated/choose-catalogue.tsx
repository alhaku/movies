import { createFileRoute, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { CatalogueSelectionScreen } from "@/components/ms/CatalogueSelectionScreen";
import { useAuth } from "@/hooks/use-auth";
import { sanitizeAuthRedirect } from "@/lib/auth-guard";
import {
  CATALOGUE_PROVIDERS,
  isNonTranslatedOnlyPath,
  isTranslatedOnlyPath,
  type ContentPreference,
} from "@/lib/content-preference";

export const Route = createFileRoute("/_authenticated/choose-catalogue")({
  validateSearch: (s: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: sanitizeAuthRedirect(s["redirect"]),
  }),
  head: () => ({
    meta: [
      { title: "Choose Your Catalogue — MovieStream" },
      {
        name: "description",
        content: "Select Translated Movies (SoftWatch) or Non-Translated Movies (YOCINEMA) on MovieStream.",
      },
    ],
  }),
  component: ChooseCataloguePage,
});

function resolveSafePostSelectionHref(
  redirect: string | undefined,
  preference: ContentPreference,
): string {
  const clean = sanitizeAuthRedirect(redirect);
  if (!clean || clean === "/choose-catalogue" || clean.startsWith("/choose-catalogue?")) {
    return "/";
  }
  const pathname = clean.split("?")[0] ?? "/";
  if (preference === "translated" && isNonTranslatedOnlyPath(pathname)) {
    return "/";
  }
  if (preference === "non_translated" && isTranslatedOnlyPath(pathname)) {
    return "/";
  }
  return clean;
}

function ChooseCataloguePage() {
  const search = Route.useSearch();
  const router = useRouter();
  const { contentPreference, setContentPreference } = useAuth();

  async function handleSelect(preference: ContentPreference) {
    const ok = await setContentPreference(preference);
    if (!ok) return;
    const provider = CATALOGUE_PROVIDERS[preference];
    toast.success(`${provider.title} selected (${provider.providerName}).`);
    const target = resolveSafePostSelectionHref(search.redirect, preference);
    await router.invalidate();
    await router.navigate({ href: target, replace: true });
  }

  return (
    <CatalogueSelectionScreen
      currentPreference={contentPreference}
      onSelected={handleSelect}
    />
  );
}
