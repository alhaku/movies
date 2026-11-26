import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { AppDownloadPageContent } from "@/routes/app";
import type { PublicAndroidAppRelease } from "@/lib/android-app-helpers";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  Link: ({
    to,
    children,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    search: _search,
    ...rest
  }: {
    to: string;
    children: ReactNode;
    activeOptions?: unknown;
    activeProps?: unknown;
    search?: unknown;
    [key: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ cancelQueries: vi.fn(), clear: vi.fn() }),
  useQuery: () => ({ data: undefined, isFetching: false }),
  queryOptions: <T,>(opts: T) => opts,
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: null, isAdmin: false }),
}));

vi.mock("@/components/ms/Premium", () => ({
  PremiumCrown: () => null,
  usePremium: () => false,
}));

const sampleRelease: PublicAndroidAppRelease = {
  id: "11111111-1111-1111-1111-111111111111",
  packageName: "com.moviestream.app",
  appName: "Movie Stream",
  versionName: "2.1.0",
  versionCode: 3,
  apkFileSize: 28_412_928,
  apkFileSizeFormatted: "27.1 MB",
  releaseNotes: "• Added Bunny Stream adaptive player\n• Improved offline download reliability",
  releaseDate: "2026-11-23",
  installationInstructions: "1. Download\n2. Open\n3. Allow unknown apps\n4. Install",
  downloadUrl: "/api/app/download",
  updatedAt: "2026-11-23T12:00:00Z",
};

describe("Public /app Android Download Page", () => {
  it("renders Movie Stream branding, version info, download CTA, installation guide, security notice, and FAQ", () => {
    render(<AppDownloadPageContent release={sampleRelease} />);

    expect(screen.getByRole("heading", { name: /Movie Stream for Android/i })).toBeInTheDocument();
    expect(screen.getAllByText(/v2\.1\.0/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/27\.1 MB/i).length).toBeGreaterThan(0);

    const downloadLink = screen.getByRole("link", { name: /Download for Android/i });
    expect(downloadLink).toHaveAttribute("href", "/api/app/download");

    expect(screen.getByText(/Added Bunny Stream adaptive player/i)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /How to Install Movie Stream on Android/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/moviestream\.uk\/app/i).length).toBeGreaterThan(0);
    expect(
      screen.getByRole("heading", { name: /Frequently Asked Questions/i }),
    ).toBeInTheDocument();
  });

  it("shows a clean empty state without a fake download button when no APK is published", () => {
    render(<AppDownloadPageContent release={null} />);

    expect(screen.getByText(/Android APK release is being prepared/i)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Download for Android/i })).not.toBeInTheDocument();
  });
});
