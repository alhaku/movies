import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Download,
  FileArchive,
  Film,
  HardDrive,
  HelpCircle,
  Lock,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
} from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/ms/Logo";
import { SiteFooter } from "@/components/ms/SiteFooter";
import { SiteHeader } from "@/components/ms/SiteHeader";
import { getPublicAndroidAppRelease } from "@/lib/android-app.functions";
import {
  ANDROID_APP_PACKAGE_NAME,
  DEFAULT_ANDROID_APP_NAME,
  DEFAULT_INSTALLATION_INSTRUCTIONS,
  formatFileSize,
  formatReleaseDate,
  type PublicAndroidAppRelease,
} from "@/lib/android-app-helpers";

export const Route = createFileRoute("/app")({
  loader: async () => {
    try {
      return await getPublicAndroidAppRelease();
    } catch {
      return { release: null };
    }
  },
  head: () => ({
    meta: [
      { title: "Download Movie Room for Android — MovieStream" },
      {
        name: "description",
        content:
          "Download the official Movie Room Android APK directly from moviestream.uk/app. Stream movies and series in HD, download for offline viewing, and pay easily in UGX.",
      },
    ],
  }),
  component: AppDownloadRoute,
});

const INSTALL_STEPS = [
  {
    step: 1,
    title: "Download the official APK",
    description:
      "Tap the Download for Android button above to download the official Movie Room APK file directly to your phone.",
  },
  {
    step: 2,
    title: "Open the downloaded file",
    description:
      "Open your browser Downloads list or your Android Files app and tap the downloaded MovieRoom .apk file.",
  },
  {
    step: 3,
    title: "Allow Install Unknown Apps",
    description:
      "If Android prompts you, tap Settings and enable Allow from this source (Install unknown apps) for your browser or file manager.",
  },
  {
    step: 4,
    title: "Install and open Movie Room",
    description:
      "Tap Install, wait a few seconds for Android to finish, then tap Open to sign in and start streaming.",
  },
] as const;

const FAQ_ITEMS = [
  {
    q: "Is the Movie Room Android APK safe to install?",
    a: "Yes — as long as you download it directly from our official page at moviestream.uk/app. Android shows an 'Install unknown apps' prompt for any app installed outside the Google Play Store.",
  },
  {
    q: "Will my subscription and watch history sync automatically?",
    a: "Yes. Sign in with the same MovieStream email or phone number and password you use on the website. Your active UGX subscription, My List, and Continue Watching progress sync automatically.",
  },
  {
    q: "How do I update Movie Room when a new version is released?",
    a: "The Movie Room app automatically notifies you when a newer version is available. Tap Update Now to download the latest APK and install it over your existing app — your account, settings, and offline downloads stay intact.",
  },
  {
    q: "What Android version do I need?",
    a: "Movie Room works on Android 7.0 (Nougat, API 24) and newer devices, including Android phones and tablets.",
  },
  {
    q: "Can I download movies to watch offline?",
    a: "Yes. Subscribers with an active Weekly, Monthly, or Yearly premium plan can download supported movies and episodes inside the Movie Room Android app for offline viewing.",
  },
] as const;

function AppDownloadRoute() {
  const { release } = Route.useLoaderData();
  return <AppDownloadPageContent release={release} />;
}

export function AppDownloadPageContent({ release }: { release: PublicAndroidAppRelease | null }) {
  const appName = release?.appName || DEFAULT_ANDROID_APP_NAME;
  const hasCustomInstructions =
    Boolean(release?.installationInstructions?.trim()) &&
    release!.installationInstructions.trim() !== DEFAULT_INSTALLATION_INSTRUCTIONS.trim();

  const releaseNotesLines = (release?.releaseNotes ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <SiteHeader />

      <main className="mx-auto max-w-[1200px] px-4 pb-16 pt-24 sm:px-6 md:pt-30">
        {/* Hero Card */}
        <section className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-card via-card to-primary/10 p-6 shadow-2xl sm:p-10">
          <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-primary/15 blur-3xl" />

          <div className="relative grid items-center gap-8 lg:grid-cols-[1.35fr_0.9fr]">
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <Logo />
                <Badge className="border-primary/40 bg-primary/15 text-primary">
                  Official Android App
                </Badge>
              </div>

              <div className="space-y-2.5">
                <h1 className="text-4xl font-bold tracking-tight sm:text-5xl md:text-6xl">
                  {appName} for Android
                </h1>
                <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                  Stream Ugandan-translated and international movies and TV series on your Android
                  phone or tablet. Enjoy adaptive HD playback, offline downloads for subscribers,
                  and fast Mobile Money payments in UGX.
                </p>
              </div>

              {release ? (
                <>
                  <div className="flex flex-wrap gap-3 text-xs sm:text-sm">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-foreground">
                      <Sparkles className="size-4 text-primary" />
                      Version <strong>v{release.versionName}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-foreground">
                      <Calendar className="size-4 text-primary" />
                      {formatReleaseDate(release.releaseDate)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background/70 px-3 py-1.5 text-foreground">
                      <FileArchive className="size-4 text-primary" />
                      {release.apkFileSizeFormatted || formatFileSize(release.apkFileSize)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Button
                      asChild
                      variant="hero"
                      size="lg"
                      className="min-h-[52px] px-7 text-base font-semibold shadow-lg shadow-primary/25"
                    >
                      <a href={release.downloadUrl} download>
                        <Download className="size-5" /> Download for Android
                      </a>
                    </Button>
                    <Button asChild variant="outline" size="lg" className="min-h-[52px]">
                      <a href="#install-guide">Installation Guide</a>
                    </Button>
                  </div>

                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <ShieldCheck className="size-4 shrink-0 text-emerald-400" />
                    Direct official HTTPS download from{" "}
                    <strong className="text-foreground">moviestream.uk/app</strong> · Package{" "}
                    <code className="text-foreground">{ANDROID_APP_PACKAGE_NAME}</code>
                  </p>
                </>
              ) : (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 size-5 shrink-0 text-amber-400" />
                    <div className="space-y-1">
                      <p className="font-semibold text-foreground">
                        Android APK release is being prepared
                      </p>
                      <p className="text-muted-foreground">
                        No published Android APK is available for download right now. Please check
                        back shortly or continue watching directly on MovieStream in your browser.
                      </p>
                      <Button asChild variant="outline" size="sm" className="mt-2">
                        <Link to="/movies">Browse Movies on Web</Link>
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right Feature Summary Card */}
            <div className="rounded-2xl border border-border bg-background/75 p-5 backdrop-blur sm:p-6">
              <div className="flex items-center gap-3 border-b border-border pb-4">
                <div className="flex size-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
                  <Smartphone className="size-6" />
                </div>
                <div>
                  <p className="font-semibold text-foreground">{appName} Android</p>
                  <p className="text-xs text-muted-foreground">
                    {release
                      ? `Latest stable build · v${release.versionName} (Build ${release.versionCode})`
                      : "Official MovieStream mobile companion"}
                  </p>
                </div>
              </div>

              <ul className="mt-4 space-y-3 text-sm text-muted-foreground">
                <li className="flex items-start gap-2.5">
                  <Film className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>Full MovieStream movies &amp; series library with adaptive HD playback.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Download className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>Offline downloads for active Weekly, Monthly, and Yearly subscribers.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>Synced Watch History, My List, and instant UGX Mobile Money upgrades.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Lock className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>Verified signed APK with automatic in-app update notifications.</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* What's New & Requirements */}
        <section className="mt-10 grid gap-6 lg:grid-cols-[1.3fr_0.9fr]">
          {/* What's New */}
          <div className="rounded-2xl border border-border bg-card p-6">
            <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
              <Sparkles className="size-5 text-primary" /> What&apos;s New
              {release && (
                <span className="text-sm font-normal text-muted-foreground">
                  in v{release.versionName}
                </span>
              )}
            </h2>
            {release && releaseNotesLines.length > 0 ? (
              <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                {releaseNotesLines.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-2.5">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
                    <span>{line.replace(/^[-•*]\s*/, "")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">
                {release
                  ? "Includes performance optimizations, Bunny Stream adaptive playback support, and stability improvements for Android devices."
                  : "Release notes will appear here as soon as the latest Movie Room APK is published."}
              </p>
            )}
          </div>

          {/* Android Installation Requirements */}
          <div className="rounded-2xl border border-border bg-card p-6">
            <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
              <HardDrive className="size-5 text-primary" /> Android Requirements
            </h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                <dt className="text-muted-foreground">Android Version</dt>
                <dd className="font-medium text-foreground">Android 7.0+ (API 24+)</dd>
              </div>
              <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                <dt className="text-muted-foreground">Download Size</dt>
                <dd className="font-medium text-foreground">
                  {release
                    ? release.apkFileSizeFormatted || formatFileSize(release.apkFileSize)
                    : "Pending release"}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                <dt className="text-muted-foreground">Recommended Free Space</dt>
                <dd className="font-medium text-foreground">
                  {release
                    ? `${formatFileSize(Math.max(100 * 1024 * 1024, release.apkFileSize * 3))} minimum`
                    : "150 MB+"}
                </dd>
              </div>
              <div className="flex items-center justify-between border-b border-border/60 pb-2.5">
                <dt className="text-muted-foreground">Package ID</dt>
                <dd className="font-mono text-xs text-foreground">{ANDROID_APP_PACKAGE_NAME}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="flex items-center gap-1.5 text-muted-foreground">
                  <Wifi className="size-3.5" /> Network
                </dt>
                <dd className="font-medium text-foreground">Wi-Fi or Mobile Data</dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Step-by-step Installation Guide */}
        <section id="install-guide" className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
              How to Install Movie Room on Android
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Follow these four quick steps to install the official Movie Room Android app safely on
              your device.
            </p>
          </div>

          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {INSTALL_STEPS.map((item) => (
              <li
                key={item.step}
                className="flex flex-col rounded-xl border border-border bg-background/70 p-5"
              >
                <span className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-sm font-bold text-primary">
                  {item.step}
                </span>
                <h3 className="mt-3 text-base font-semibold text-foreground">{item.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {item.description}
                </p>
              </li>
            ))}
          </ol>

          {hasCustomInstructions && release && (
            <div className="mt-5 rounded-xl border border-border bg-background/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Additional Release Instructions
              </p>
              <p className="mt-1.5 whitespace-pre-line text-sm text-foreground">
                {release.installationInstructions}
              </p>
            </div>
          )}

          {/* Official Security Notice */}
          <div className="mt-6 flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-foreground">Official Security Notice</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                Only download the official Movie Room Android APK from{" "}
                <strong className="text-foreground">moviestream.uk/app</strong>. Never install
                unofficial or modified APK files from third-party websites or messaging groups.
              </p>
            </div>
          </div>
        </section>

        {/* Frequently Asked Questions */}
        <section className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <h2 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <HelpCircle className="size-6 text-primary" /> Frequently Asked Questions
          </h2>
          <Accordion type="single" collapsible className="mt-4 w-full">
            {FAQ_ITEMS.map((item, index) => (
              <AccordionItem key={index} value={`faq-${index}`}>
                <AccordionTrigger className="text-left text-sm font-medium text-foreground sm:text-base">
                  {item.q}
                </AccordionTrigger>
                <AccordionContent className="text-sm leading-relaxed text-muted-foreground">
                  {item.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
