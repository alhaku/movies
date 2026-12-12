import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CATALOGUE_PROVIDERS,
  PROVIDER_SCOPED_QUERY_KEYS,
  getProviderMismatchCopy,
  isCatalogueSelectionExemptPath,
  isNonTranslatedOnlyPath,
  isTranslatedOnlyPath,
  isValidContentPreference,
  parseContentPreference,
  type ContentPreference,
} from "./content-preference";
import {
  ProviderAccessDeniedError,
  assertProviderAccessForUserId,
  buildProviderDeniedJsonResponse,
  clearContentPreferenceCacheForTests,
  getUserContentPreference,
  isProviderAccessDeniedError,
  setContentPreferenceStoreForTests,
  setUserContentPreference,
} from "./content-preference.server";

describe("Dual API Catalogue System — preference validation & provider metadata", () => {
  it("accepts only translated and non_translated preference values", () => {
    expect(isValidContentPreference("translated")).toBe(true);
    expect(isValidContentPreference("non_translated")).toBe(true);
    expect(isValidContentPreference("both")).toBe(false);
    expect(isValidContentPreference("softwatch")).toBe(false);
    expect(isValidContentPreference("yocinema")).toBe(false);
    expect(isValidContentPreference(null)).toBe(false);
    expect(isValidContentPreference(undefined)).toBe(false);

    expect(parseContentPreference("translated")).toBe("translated");
    expect(parseContentPreference("non_translated")).toBe("non_translated");
    expect(parseContentPreference("invalid")).toBeNull();
  });

  it("assigns SoftWatch exclusively to Translated Movies and YOCINEMA exclusively to Non-Translated Movies", () => {
    expect(CATALOGUE_PROVIDERS.translated.title).toBe("Translated Movies");
    expect(CATALOGUE_PROVIDERS.translated.providerName).toBe("SoftWatch");
    expect(CATALOGUE_PROVIDERS.translated.providerLine).toBe("Powered by SoftWatch.");

    expect(CATALOGUE_PROVIDERS.non_translated.title).toBe("Non-Translated Movies");
    expect(CATALOGUE_PROVIDERS.non_translated.providerName).toBe("YOCINEMA");
    expect(CATALOGUE_PROVIDERS.non_translated.providerLine).toBe("Powered by YOCINEMA.");
  });

  it("classifies translated-only and non-translated-only routes without overlap", () => {
    // Translated (SoftWatch) routes
    expect(isTranslatedOnlyPath("/movie/some-movie")).toBe(true);
    expect(isTranslatedOnlyPath("/series/some-series")).toBe(true);
    expect(isTranslatedOnlyPath("/categories")).toBe(true);
    expect(isTranslatedOnlyPath("/watch/some-movie")).toBe(true);
    expect(isTranslatedOnlyPath("/watch/episode/ep-123")).toBe(true);
    expect(isTranslatedOnlyPath("/watch/title/axis-123")).toBe(false);

    // Non-Translated (YOCINEMA) routes — includes Nigerian/Nollywood and Sports
    expect(isNonTranslatedOnlyPath("/originals")).toBe(true);
    expect(isNonTranslatedOnlyPath("/nollywood")).toBe(true);
    expect(isNonTranslatedOnlyPath("/title/inception-2010")).toBe(true);
    expect(isNonTranslatedOnlyPath("/watch/title/inception-2010")).toBe(true);
    expect(isNonTranslatedOnlyPath("/sports")).toBe(true);
    expect(isNonTranslatedOnlyPath("/sports/match-99")).toBe(true);
    expect(isNonTranslatedOnlyPath("/movie/some-movie")).toBe(false);

    // Onboarding & auth/admin paths are exempt from selection redirect loop
    expect(isCatalogueSelectionExemptPath("/choose-catalogue")).toBe(true);
    expect(isCatalogueSelectionExemptPath("/auth")).toBe(true);
    expect(isCatalogueSelectionExemptPath("/admin/users")).toBe(true);
    expect(isCatalogueSelectionExemptPath("/")).toBe(false);
    expect(isCatalogueSelectionExemptPath("/movies")).toBe(false);
    expect(isCatalogueSelectionExemptPath("/originals")).toBe(false);
  });

  it("covers both SoftWatch and YOCINEMA query keys for cache invalidation on preference switch", () => {
    // SoftWatch keys
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("homepage")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("catalog-search-infinite")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("quick-search")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("stream")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("stream-ep")).toBe(true);

    // YOCINEMA keys (movies, series, Nigerian/Nollywood, Sports, playback)
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-home")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-browse")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-search")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-nollywood")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-stream")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-sports-feed")).toBe(true);
    expect(PROVIDER_SCOPED_QUERY_KEYS.has("axis-sports-live")).toBe(true);
  });

  it("provides clear mismatch copy without exposing internal provider names to users", () => {
    const translatedCopy = getProviderMismatchCopy("translated").description;
    const nonTranslatedCopy = getProviderMismatchCopy("non_translated").description;
    expect(translatedCopy).toContain("Translated Movies");
    expect(nonTranslatedCopy).toContain("Non-Translated Movies");
    expect(translatedCopy).not.toMatch(/SoftWatch|YOCINEMA/i);
    expect(nonTranslatedCopy).not.toMatch(/SoftWatch|YOCINEMA/i);
  });
});

describe("Dual API Catalogue System — strict backend provider enforcement", () => {
  const store = new Map<string, ContentPreference | null>();

  beforeEach(() => {
    store.clear();
    store.set("user-translated", "translated");
    store.set("user-nontranslated", "non_translated");
    store.set("user-unset", null);

    setContentPreferenceStoreForTests({
      get: (uid) => store.get(uid) ?? null,
      set: (uid, pref) => {
        store.set(uid, pref);
      },
    });
  });

  afterEach(() => {
    setContentPreferenceStoreForTests(null);
    clearContentPreferenceCacheForTests();
  });

  it("allows translated users on SoftWatch and blocks them with 403 on YOCINEMA", async () => {
    await expect(
      assertProviderAccessForUserId("user-translated", "translated", {
        requireChosen: true,
        contextLabel: "softwatch-playback",
      }),
    ).resolves.toBe("translated");

    let caught: unknown = null;
    try {
      await assertProviderAccessForUserId("user-translated", "non_translated", {
        requireChosen: true,
        contextLabel: "yocinema-playback",
      });
    } catch (err) {
      caught = err;
    }

    expect(isProviderAccessDeniedError(caught)).toBe(true);
    expect(caught).toBeInstanceOf(ProviderAccessDeniedError);
    const denied = caught as ProviderAccessDeniedError;
    expect(denied.status).toBe(403);
    expect(denied.code).toBe("PROVIDER_MISMATCH");
    expect(denied.requiredProvider).toBe("non_translated");
    expect(denied.currentPreference).toBe("translated");

    const response = buildProviderDeniedJsonResponse(denied);
    expect(response.status).toBe(403);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body["ok"]).toBe(false);
    expect(body["code"]).toBe("PROVIDER_MISMATCH");
  });

  it("allows non-translated users on YOCINEMA (movies, series, Nigerian, Sports) and blocks them with 403 on SoftWatch", async () => {
    await expect(
      assertProviderAccessForUserId("user-nontranslated", "non_translated", {
        requireChosen: true,
        contextLabel: "yocinema-nollywood-and-sports",
      }),
    ).resolves.toBe("non_translated");

    await expect(
      assertProviderAccessForUserId("user-nontranslated", "translated", {
        requireChosen: true,
        contextLabel: "softwatch-stream",
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "PROVIDER_MISMATCH",
      requiredProvider: "translated",
      currentPreference: "non_translated",
    });
  });

  it("blocks playback when an authenticated user has not chosen a catalogue yet", async () => {
    await expect(
      assertProviderAccessForUserId("user-unset", "translated", {
        requireChosen: true,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "CATALOGUE_SELECTION_REQUIRED",
      currentPreference: null,
    });

    await expect(
      assertProviderAccessForUserId("user-unset", "non_translated", {
        requireChosen: true,
      }),
    ).rejects.toMatchObject({
      status: 403,
      code: "CATALOGUE_SELECTION_REQUIRED",
      currentPreference: null,
    });
  });

  it("applies preference changes immediately on the backend without stale provider access", async () => {
    // Initially translated -> allowed on SoftWatch, blocked on YOCINEMA
    expect(await getUserContentPreference("user-translated")).toBe("translated");
    await expect(
      assertProviderAccessForUserId("user-translated", "non_translated", { requireChosen: true }),
    ).rejects.toMatchObject({ status: 403, code: "PROVIDER_MISMATCH" });

    // Switch preference to non_translated (Settings action, no logout)
    const saved = await setUserContentPreference("user-translated", "non_translated");
    expect(saved.preference).toBe("non_translated");
    expect(await getUserContentPreference("user-translated")).toBe("non_translated");

    // Immediately allowed on YOCINEMA and immediately blocked on SoftWatch
    await expect(
      assertProviderAccessForUserId("user-translated", "non_translated", { requireChosen: true }),
    ).resolves.toBe("non_translated");
    await expect(
      assertProviderAccessForUserId("user-translated", "translated", { requireChosen: true }),
    ).rejects.toMatchObject({ status: 403, code: "PROVIDER_MISMATCH" });

    // Rejects invalid values
    await expect(
      setUserContentPreference("user-translated", "mixed" as unknown as ContentPreference),
    ).rejects.toThrow(/Invalid catalogue preference/i);
  });
});
