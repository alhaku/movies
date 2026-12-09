import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  HardDrive,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  createApkUploadTarget,
  deleteAndroidAppRelease,
  getAdminAndroidAppData,
  markLatestAndroidAppRelease,
  saveAndroidAppRelease,
  togglePublishAndroidAppRelease,
} from "@/lib/android-app.functions";
import {
  ANDROID_APP_PACKAGE_NAME,
  DEFAULT_ANDROID_APP_NAME,
  DEFAULT_INSTALLATION_INSTRUCTIONS,
  formatFileSize,
  formatReleaseDate,
  hasValidApkMagicBytes,
  MAX_APK_FILE_SIZE_BYTES,
  validateApkFilename,
  validateApkFileSize,
  validateVersionCode,
  validateVersionName,
  type AndroidAppRelease,
} from "@/lib/android-app-helpers";

export const Route = createFileRoute("/_authenticated/admin/android-app")({
  head: () => ({
    meta: [
      { title: "Android App Management — MovieStream Admin" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminAndroidAppPage,
});

type ReleaseFormState = {
  id?: string;
  appName: string;
  versionName: string;
  versionCode: string;
  releaseDate: string;
  releaseNotes: string;
  installationInstructions: string;
  isPublished: boolean;
  isLatest: boolean;
  apkStoragePath: string;
  apkStorageProvider: "r2" | "supabase" | "external";
  apkFileUrl: string;
  apkFileName: string;
  apkFileSize: number;
};

function makeEmptyForm(suggestedVersionCode: number): ReleaseFormState {
  return {
    appName: DEFAULT_ANDROID_APP_NAME,
    versionName: suggestedVersionCode <= 2 ? "2.0.0" : `2.${suggestedVersionCode - 2}.0`,
    versionCode: String(suggestedVersionCode),
    releaseDate: new Date().toISOString().slice(0, 10),
    releaseNotes: "",
    installationInstructions: DEFAULT_INSTALLATION_INSTRUCTIONS,
    isPublished: true,
    isLatest: true,
    apkStoragePath: "",
    apkStorageProvider: "supabase",
    apkFileUrl: "",
    apkFileName: "",
    apkFileSize: 0,
  };
}

function releaseToForm(r: AndroidAppRelease): ReleaseFormState {
  return {
    id: r.id,
    appName: r.app_name || DEFAULT_ANDROID_APP_NAME,
    versionName: r.version_name,
    versionCode: String(r.version_code),
    releaseDate: r.release_date,
    releaseNotes: r.release_notes,
    installationInstructions: r.installation_instructions || DEFAULT_INSTALLATION_INSTRUCTIONS,
    isPublished: r.is_published,
    isLatest: r.is_latest,
    apkStoragePath: r.apk_storage_path,
    apkStorageProvider: r.apk_storage_provider,
    apkFileUrl: r.apk_file_url,
    apkFileName: r.apk_file_name,
    apkFileSize: r.apk_file_size,
  };
}

function uploadFileWithProgress(params: {
  url: string;
  file: File;
  headers: Record<string, string>;
  onProgress: (pct: number, loaded: number, total: number) => void;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", params.url, true);

    for (const [key, value] of Object.entries(params.headers)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
        params.onProgress(pct, ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress(100, params.file.size, params.file.size);
        resolve();
      } else {
        let detail = `HTTP ${xhr.status}`;
        if (xhr.responseText) {
          try {
            const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
            detail = parsed.message || parsed.error || xhr.responseText.slice(0, 200);
          } catch {
            detail = xhr.responseText.slice(0, 200);
          }
        }
        if (xhr.status === 413 || detail.toLowerCase().includes("maximum allowed size")) {
          reject(
            new Error(
              "APK exceeds Supabase Storage's project file size limit (usually 50 MB on Free plan). Increase the global file size limit in Supabase Storage settings or configure Cloudflare R2 (supports up to 300 MB).",
            ),
          );
          return;
        }
        reject(new Error(`APK upload failed (${xhr.status}): ${detail}`));
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          "Network error while uploading the APK. If using Cloudflare R2, verify bucket CORS allows PUT from this origin.",
        ),
      );
    };

    xhr.onabort = () => reject(new Error("APK upload was cancelled."));
    xhr.send(params.file);
  });
}

function AdminAndroidAppPage() {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<ReleaseFormState>(() => makeEmptyForm(2));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadState, setUploadState] = useState<{
    uploading: boolean;
    percent: number;
    loadedBytes: number;
    totalBytes: number;
    error: string | null;
    completed: boolean;
  }>({
    uploading: false,
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    error: null,
    completed: false,
  });
  const [deleteTarget, setDeleteTarget] = useState<AndroidAppRelease | null>(null);

  const query = useQuery({
    queryKey: ["admin", "android-app"],
    queryFn: () => getAdminAndroidAppData(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const releases = useMemo(() => query.data?.releases ?? [], [query.data?.releases]);
  const analytics = query.data?.analytics;
  const storageProvider = query.data?.storageProvider ?? "supabase";
  const schemaReady = query.data?.schemaReady ?? true;
  const setupSql = query.data?.setupSql ?? null;

  const highestVersionCode = useMemo(
    () => releases.reduce((max, r) => Math.max(max, r.version_code), 0),
    [releases],
  );

  const downloadCountsByRelease = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of analytics?.downloadsByVersion ?? []) {
      if (row.releaseId) map.set(row.releaseId, row.downloads);
    }
    return map;
  }, [analytics?.downloadsByVersion]);

  function openNewDialog() {
    const nextCode = Math.max(2, highestVersionCode + 1);
    setForm(makeEmptyForm(nextCode));
    setSelectedFile(null);
    setUploadState({
      uploading: false,
      percent: 0,
      loadedBytes: 0,
      totalBytes: 0,
      error: null,
      completed: false,
    });
    setDialogOpen(true);
  }

  function openEditDialog(rel: AndroidAppRelease) {
    setForm(releaseToForm(rel));
    setSelectedFile(null);
    setUploadState({
      uploading: false,
      percent: 0,
      loadedBytes: 0,
      totalBytes: 0,
      error: null,
      completed: Boolean(rel.apk_storage_path || rel.apk_file_url),
    });
    setDialogOpen(true);
  }

  async function handleFilePicked(file: File | null) {
    setUploadState({
      uploading: false,
      percent: 0,
      loadedBytes: 0,
      totalBytes: 0,
      error: null,
      completed: false,
    });
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const nameCheck = validateApkFilename(file.name);
    if (!nameCheck.ok) {
      setSelectedFile(null);
      setUploadState((s) => ({ ...s, error: nameCheck.error }));
      toast.error(nameCheck.error);
      return;
    }

    const sizeCheck = validateApkFileSize(file.size);
    if (!sizeCheck.ok) {
      setSelectedFile(null);
      setUploadState((s) => ({ ...s, error: sizeCheck.error }));
      toast.error(sizeCheck.error);
      return;
    }

    try {
      const headerBuf = await file.slice(0, 4).arrayBuffer();
      if (!hasValidApkMagicBytes(headerBuf)) {
        const msg =
          "This file does not have a valid Android APK/ZIP signature. Please select a genuine compiled .apk file.";
        setSelectedFile(null);
        setUploadState((s) => ({ ...s, error: msg }));
        toast.error(msg);
        return;
      }
    } catch {
      const msg = "Could not read the selected APK file. Please try selecting it again.";
      setSelectedFile(null);
      setUploadState((s) => ({ ...s, error: msg }));
      toast.error(msg);
      return;
    }

    setSelectedFile(file);
    setForm((prev) => ({
      ...prev,
      apkFileName: nameCheck.sanitized,
      apkFileSize: file.size,
    }));
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const verNameCheck = validateVersionName(form.versionName);
      if (!verNameCheck.ok) throw new Error(verNameCheck.error);
      const verCodeCheck = validateVersionCode(Number(form.versionCode));
      if (!verCodeCheck.ok) throw new Error(verCodeCheck.error);

      let apkStoragePath = form.apkStoragePath;
      let apkStorageProvider = form.apkStorageProvider;
      let apkFileUrl = form.apkFileUrl;
      let apkFileName = form.apkFileName;
      let apkFileSize = form.apkFileSize;

      if (selectedFile) {
        setUploadState({
          uploading: true,
          percent: 2,
          loadedBytes: 0,
          totalBytes: selectedFile.size,
          error: null,
          completed: false,
        });

        try {
          const target = await createApkUploadTarget({
            data: {
              fileName: selectedFile.name,
              fileSize: selectedFile.size,
              versionName: verNameCheck.value,
              versionCode: verCodeCheck.value,
            },
          });

          await uploadFileWithProgress({
            url: target.uploadUrl,
            file: selectedFile,
            headers: target.headers,
            onProgress: (percent, loadedBytes, totalBytes) => {
              setUploadState((prev) => ({
                ...prev,
                uploading: true,
                percent,
                loadedBytes,
                totalBytes,
              }));
            },
          });

          apkStoragePath = target.storagePath;
          apkStorageProvider = target.provider;
          apkFileUrl = target.publicFileUrl;
          apkFileName = target.sanitizedFileName;
          apkFileSize = selectedFile.size;

          setUploadState((prev) => ({
            ...prev,
            uploading: false,
            percent: 100,
            completed: true,
          }));
        } catch (err) {
          const message = err instanceof Error ? err.message : "APK upload failed";
          setUploadState((prev) => ({
            ...prev,
            uploading: false,
            error: message,
            completed: false,
          }));
          throw err;
        }
      }

      if (!apkStoragePath && !apkFileUrl) {
        throw new Error("Please select an Android .apk file to upload.");
      }

      return saveAndroidAppRelease({
        data: {
          id: form.id,
          appName: form.appName.trim() || DEFAULT_ANDROID_APP_NAME,
          versionName: verNameCheck.value,
          versionCode: verCodeCheck.value,
          releaseDate: form.releaseDate,
          releaseNotes: form.releaseNotes,
          installationInstructions: form.installationInstructions,
          apkStoragePath,
          apkStorageProvider,
          apkFileUrl,
          apkFileName,
          apkFileSize,
          isPublished: form.isPublished,
          isLatest: form.isPublished && form.isLatest,
        },
      });
    },
    onSuccess: (saved) => {
      toast.success(
        form.id
          ? `Updated Movie Stream v${saved.version_name} (code ${saved.version_code}).`
          : `Uploaded Movie Stream v${saved.version_name} (code ${saved.version_code}).`,
      );
      setDialogOpen(false);
      setSelectedFile(null);
      void qc.invalidateQueries({ queryKey: ["admin", "android-app"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not save Android release");
    },
  });

  const publishMutation = useMutation({
    mutationFn: (vars: { id: string; isPublished: boolean }) =>
      togglePublishAndroidAppRelease({ data: vars }),
    onSuccess: (updated) => {
      toast.success(
        updated.is_published
          ? `Published v${updated.version_name}`
          : `Unpublished v${updated.version_name}`,
      );
      void qc.invalidateQueries({ queryKey: ["admin", "android-app"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not update publish status");
    },
  });

  const markLatestMutation = useMutation({
    mutationFn: (id: string) => markLatestAndroidAppRelease({ data: { id } }),
    onSuccess: (updated) => {
      toast.success(`v${updated.version_name} is now marked as the latest public release.`);
      void qc.invalidateQueries({ queryKey: ["admin", "android-app"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not mark version as latest");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAndroidAppRelease({ data: { id } }),
    onSuccess: () => {
      toast.success("APK release deleted from database and file storage.");
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ["admin", "android-app"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not delete APK release");
    },
  });

  const parsedVersionCode = Number(form.versionCode);
  const versionCodeTooLow =
    !form.id &&
    highestVersionCode > 0 &&
    Number.isInteger(parsedVersionCode) &&
    parsedVersionCode <= highestVersionCode;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Android App Management
            </h1>
            <Badge variant="outline" className="border-primary/40 bg-primary/10 text-primary">
              {ANDROID_APP_PACKAGE_NAME}
            </Badge>
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Upload signed Movie Stream Android APK releases, manage public availability on{" "}
            <span className="font-medium text-foreground">/app</span>, and monitor download
            analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button asChild variant="outline" size="sm">
            <Link to="/app" target="_blank" rel="noreferrer">
              <ExternalLink className="size-4" /> Public Download Page
            </Link>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            type="button"
            variant="hero"
            size="sm"
            onClick={openNewDialog}
            disabled={!schemaReady}
          >
            <Plus className="size-4" /> Upload New APK
          </Button>
        </div>
      </div>

      {/* Storage backend bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
        <div className="flex items-center gap-2.5">
          <HardDrive className="size-4 text-primary" />
          <span>
            Active APK Storage:{" "}
            <strong className="text-foreground">
              {storageProvider === "r2"
                ? "Cloudflare R2 Object Storage"
                : "Supabase Storage (android-apks bucket)"}
            </strong>
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {storageProvider === "r2"
            ? "Direct presigned HTTPS uploads & signed download links enabled."
            : "Configure R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY & R2_BUCKET_NAME in server secrets to switch to Cloudflare R2."}
        </span>
      </div>

      {/* Schema setup notice (only if DATABASE_URL isn't available to auto-create tables) */}
      {!schemaReady && setupSql && (
        <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                One-time database table setup required
              </h2>
              <p className="text-sm text-muted-foreground">
                The <code className="text-foreground">android_app_releases</code> and{" "}
                <code className="text-foreground">android_apk_downloads</code> tables have not been
                created in Supabase yet (and automatic setup via{" "}
                <code className="text-foreground">DATABASE_URL</code> is unavailable). Run the SQL
                below once in your Supabase SQL Editor, then click Refresh.
              </p>
            </div>
          </div>
          <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-background/90 p-3 text-xs text-muted-foreground">
            {setupSql}
          </pre>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(setupSql);
              toast.success("SQL copied to clipboard");
            }}
          >
            <Copy className="size-4" /> Copy Setup SQL
          </Button>
        </div>
      )}

      {/* Download Analytics */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <BarChart3 className="size-5 text-primary" /> APK Download Analytics
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Info className="size-3.5" />
            Tracks confirmed APK download requests served by MovieStream (distinct from completed
            device installations).
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">
              Total APK Downloads
            </p>
            <p className="mt-2 text-3xl font-bold text-foreground">
              {(analytics?.totalDownloads ?? 0).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">All-time download requests</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Today</p>
            <p className="mt-2 text-3xl font-bold text-foreground">
              {(analytics?.downloadsToday ?? 0).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Since 00:00 UTC</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">This Week</p>
            <p className="mt-2 text-3xl font-bold text-foreground">
              {(analytics?.downloadsThisWeek ?? 0).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Last 7 days</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">This Month</p>
            <p className="mt-2 text-3xl font-bold text-foreground">
              {(analytics?.downloadsThisMonth ?? 0).toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">Last 30 days</p>
          </div>
          <div className="rounded-xl border border-primary/40 bg-primary/5 p-4">
            <p className="text-xs uppercase tracking-wider text-primary">Latest Release</p>
            <p className="mt-2 text-3xl font-bold text-foreground">
              {(analytics?.latestReleaseStats?.downloads ?? 0).toLocaleString()}
            </p>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {analytics?.latestReleaseStats
                ? `v${analytics.latestReleaseStats.versionName} · ${analytics.latestReleaseStats.downloadsToday} today`
                : "No published release yet"}
            </p>
          </div>
        </div>

        {/* Downloads by app version breakdown */}
        {(analytics?.downloadsByVersion.length ?? 0) > 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-foreground">Downloads by App Version</h3>
            <div className="space-y-2.5">
              {analytics!.downloadsByVersion.map((stat) => {
                const pct =
                  analytics!.totalDownloads > 0
                    ? Math.round((stat.downloads / analytics!.totalDownloads) * 100)
                    : 0;
                return (
                  <div
                    key={`${stat.versionCode}-${stat.versionName}`}
                    className="space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">
                          v{stat.versionName}
                        </span>
                        <span className="text-muted-foreground">
                          (code {stat.versionCode})
                        </span>
                        {stat.isLatest && (
                          <Badge className="bg-primary/20 text-[10px] text-primary">Latest</Badge>
                        )}
                      </div>
                      <span className="font-medium text-foreground">
                        {stat.downloads.toLocaleString()} downloads ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${Math.max(pct, stat.downloads > 0 ? 3 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* APK Releases list */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Smartphone className="size-5 text-primary" /> Uploaded APK Releases ({releases.length})
          </h2>
        </div>

        {query.isLoading ? (
          <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            Loading Android releases…
          </div>
        ) : query.isError ? (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
            {query.error instanceof Error
              ? query.error.message
              : "Could not load Android releases."}
          </div>
        ) : releases.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card/60 px-6 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-primary/15 text-primary">
              <CloudUpload className="size-6" />
            </div>
            <h3 className="mt-4 text-lg font-semibold text-foreground">
              No Android APK uploaded yet
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              Upload your signed <code className="text-foreground">.apk</code> release to publish
              Movie Stream on <code className="text-foreground">moviestream.uk/app</code> and enable
              in-app update notifications for Android users.
            </p>
            <Button
              type="button"
              variant="hero"
              className="mt-5"
              onClick={openNewDialog}
              disabled={!schemaReady}
            >
              <Upload className="size-4" /> Upload First APK
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {releases.map((rel) => {
              const dlCount = downloadCountsByRelease.get(rel.id) ?? 0;
              return (
                <div
                  key={rel.id}
                  className="rounded-xl border border-border bg-card p-4 sm:p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg font-bold text-foreground">
                          {rel.app_name} v{rel.version_name}
                        </span>
                        <Badge variant="outline">Code {rel.version_code}</Badge>
                        {rel.is_latest && rel.is_published && (
                          <Badge className="bg-primary text-primary-foreground">
                            <Star className="mr-1 size-3 fill-current" /> Latest Release
                          </Badge>
                        )}
                        <Badge
                          variant={rel.is_published ? "secondary" : "outline"}
                          className={
                            rel.is_published
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                              : "border-muted-foreground/30 text-muted-foreground"
                          }
                        >
                          {rel.is_published ? "Published" : "Unpublished Draft"}
                        </Badge>
                        <Badge variant="outline" className="text-[11px] uppercase">
                          {rel.apk_storage_provider}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <FileArchive className="size-3.5" />
                          {rel.apk_file_name || "MovieStream.apk"} ({formatFileSize(rel.apk_file_size)})
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Calendar className="size-3.5" />
                          Released {formatReleaseDate(rel.release_date)}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Download className="size-3.5" />
                          {dlCount.toLocaleString()} download requests
                        </span>
                      </div>

                      {rel.release_notes && (
                        <p className="line-clamp-3 whitespace-pre-line rounded-lg bg-background/60 px-3 py-2 text-xs text-muted-foreground">
                          {rel.release_notes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                      <div className="mr-1 flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-1.5">
                        <span className="text-xs text-muted-foreground">Published</span>
                        <Switch
                          checked={rel.is_published}
                          disabled={publishMutation.isPending}
                          aria-label={`Publish version ${rel.version_name}`}
                          onCheckedChange={(checked) =>
                            publishMutation.mutate({ id: rel.id, isPublished: checked })
                          }
                        />
                      </div>

                      {rel.is_published && !rel.is_latest && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={markLatestMutation.isPending}
                          onClick={() => markLatestMutation.mutate(rel.id)}
                        >
                          <Sparkles className="size-3.5" /> Mark as Latest
                        </Button>
                      )}

                      {rel.is_published && (
                        <Button asChild variant="outline" size="sm">
                          <a href={`/api/app/download?releaseId=${encodeURIComponent(rel.id)}`}>
                            <Download className="size-3.5" /> Test APK
                          </a>
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditDialog(rel)}
                      >
                        <Pencil className="size-3.5" /> Edit / Replace
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setDeleteTarget(rel)}
                      >
                        <Trash2 className="size-3.5" /> Delete
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Upload / Edit / Replace Release Modal */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!uploadState.uploading && !saveMutation.isPending) {
            setDialogOpen(open);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {form.id ? "Edit or Replace Android APK Release" : "Upload New Android APK Release"}
            </DialogTitle>
            <DialogDescription>
              Upload a signed <code className="text-foreground">.apk</code> built with package{" "}
              <code className="text-foreground">{ANDROID_APP_PACKAGE_NAME}</code> so existing users
              can update smoothly without losing their account or downloads.
            </DialogDescription>
          </DialogHeader>

          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              saveMutation.mutate();
            }}
          >
            {/* APK File Dropzone */}
            <div className="space-y-2">
              <Label htmlFor="apk-file-input">
                Android APK File (.apk only, up to {formatFileSize(MAX_APK_FILE_SIZE_BYTES)})
              </Label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const dropped = e.dataTransfer.files?.[0] ?? null;
                  void handleFilePicked(dropped);
                }}
                className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-background/60 p-5 text-center transition-colors hover:border-primary/60"
              >
                <input
                  ref={fileInputRef}
                  id="apk-file-input"
                  type="file"
                  accept=".apk,application/vnd.android.package-archive"
                  className="hidden"
                  onChange={(e) => void handleFilePicked(e.target.files?.[0] ?? null)}
                />
                <FileArchive className="size-8 text-primary" />
                <p className="mt-2 text-sm font-medium text-foreground">
                  {selectedFile
                    ? selectedFile.name
                    : form.apkFileName
                      ? `Current APK: ${form.apkFileName}`
                      : "Drag & drop your Movie Stream .apk file here"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {form.apkFileSize > 0
                    ? `Detected file size: ${formatFileSize(form.apkFileSize)} (${form.apkFileSize.toLocaleString()} bytes)`
                    : "Only verified Android .apk packages are accepted"}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={uploadState.uploading || saveMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="size-3.5" />
                  {form.id ? "Choose Replacement .apk" : "Select .apk File"}
                </Button>
              </div>

              {uploadState.uploading && (
                <div className="space-y-1.5 rounded-lg border border-border bg-background/80 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">
                      Uploading APK to {storageProvider === "r2" ? "Cloudflare R2" : "Storage"}…
                    </span>
                    <span className="text-muted-foreground">
                      {uploadState.percent}% ({formatFileSize(uploadState.loadedBytes)} /{" "}
                      {formatFileSize(uploadState.totalBytes)})
                    </span>
                  </div>
                  <Progress value={uploadState.percent} className="h-2" />
                </div>
              )}

              {uploadState.completed && !uploadState.uploading && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-400">
                  <CheckCircle2 className="size-3.5" /> APK package verified and ready.
                </p>
              )}

              {uploadState.error && (
                <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {uploadState.error}
                </p>
              )}
            </div>

            {/* Metadata Grid */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="app-name">App Name</Label>
                <Input
                  id="app-name"
                  value={form.appName}
                  onChange={(e) => setForm((f) => ({ ...f, appName: e.target.value }))}
                  placeholder="Movie Stream"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="release-date">Release Date</Label>
                <Input
                  id="release-date"
                  type="date"
                  value={form.releaseDate}
                  onChange={(e) => setForm((f) => ({ ...f, releaseDate: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="version-name">App Version (e.g. 2.1.0)</Label>
                <Input
                  id="version-name"
                  value={form.versionName}
                  onChange={(e) => setForm((f) => ({ ...f, versionName: e.target.value }))}
                  placeholder="2.1.0"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="version-code">Version Code (integer)</Label>
                <Input
                  id="version-code"
                  type="number"
                  min={1}
                  step={1}
                  value={form.versionCode}
                  onChange={(e) => setForm((f) => ({ ...f, versionCode: e.target.value }))}
                  placeholder="3"
                  required
                />
                {versionCodeTooLow && (
                  <p className="text-[11px] text-amber-400">
                    Warning: Existing releases go up to version code {highestVersionCode}. Increment
                    versionCode so Android treats this as an upgrade.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="release-notes">Release Notes (What&apos;s New)</Label>
              <Textarea
                id="release-notes"
                rows={4}
                value={form.releaseNotes}
                onChange={(e) => setForm((f) => ({ ...f, releaseNotes: e.target.value }))}
                placeholder="• Faster Bunny Stream playback&#10;• Improved offline downloads&#10;• Bug fixes and stability improvements"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="install-instructions">Installation Instructions</Label>
              <Textarea
                id="install-instructions"
                rows={4}
                value={form.installationInstructions}
                onChange={(e) =>
                  setForm((f) => ({ ...f, installationInstructions: e.target.value }))
                }
              />
            </div>

            <div className="grid gap-3 rounded-xl border border-border bg-background/50 p-4 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-foreground">Publish Release</p>
                  <p className="text-xs text-muted-foreground">
                    Make this APK available on moviestream.uk/app
                  </p>
                </div>
                <Switch
                  checked={form.isPublished}
                  onCheckedChange={(checked) =>
                    setForm((f) => ({
                      ...f,
                      isPublished: checked,
                      isLatest: checked ? f.isLatest : false,
                    }))
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-foreground">Mark as Latest</p>
                  <p className="text-xs text-muted-foreground">
                    Promote as primary download &amp; update target
                  </p>
                </div>
                <Switch
                  checked={form.isPublished && form.isLatest}
                  disabled={!form.isPublished}
                  onCheckedChange={(checked) => setForm((f) => ({ ...f, isLatest: checked }))}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={uploadState.uploading || saveMutation.isPending}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="hero"
                disabled={uploadState.uploading || saveMutation.isPending}
              >
                <ShieldCheck className="size-4" />
                {uploadState.uploading
                  ? `Uploading (${uploadState.percent}%)…`
                  : saveMutation.isPending
                    ? "Saving…"
                    : form.id
                      ? "Save Changes"
                      : "Upload & Save Release"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Android APK release?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes{" "}
              <strong>
                {deleteTarget?.app_name} v{deleteTarget?.version_name} (code{" "}
                {deleteTarget?.version_code})
              </strong>{" "}
              and removes its stored <code className="text-foreground">.apk</code> file from cloud
              storage. Historical download analytics remain preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
              }}
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete Release"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
