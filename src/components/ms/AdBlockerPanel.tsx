import React, { useState } from "react";
import {
  Ban,
  Check,
  Info,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  addCustomAllowedDomain,
  addCustomBlockedDomain,
  clearAdShieldEvents,
  removeCustomAllowedDomain,
  removeCustomBlockedDomain,
  resetAdShieldBlockedCount,
  setAdShieldCategory,
  setAdShieldEnabled,
  setAdShieldProtectionLevel,
  useAdShieldState,
  type AdBlockCategory,
} from "@/lib/ad-shield-store";
import { AD_BLOCKER_FILTER_STATS } from "@/lib/site-ad-blocker";
import { cn } from "@/lib/utils";

type PanelTab = "filters" | "log" | "rules";

const CATEGORY_META: Array<{
  key: AdBlockCategory;
  title: string;
  description: string;
  ruleSummary: string;
}> = [
  {
    key: "clickShield",
    title: "VidSrc Click-Shield (Block New-Tab Clicks)",
    description:
      "Absorbs clicks over the VidSrc player and routes Play, Pause, Seek, and Fullscreen through MovieStream so clicks never spawn ad tabs.",
    ruleSummary: "Active player guard",
  },
  {
    key: "popups",
    title: "Popups, Popunders & Redirects",
    description:
      "Blocks window.open, detached synthetic links, middle-click hijackers, external _blank redirects, and popunder networks.",
    ruleSummary: `${AD_BLOCKER_FILTER_STATS.popupsRules} rules`,
  },
  {
    key: "ads",
    title: "Ads & Banners (EasyList Core)",
    description:
      "Blocks ad networks, prebid scripts, VAST/VPAID ad tags, and banner slots on fetch, XHR, WebSocket, and DOM injections.",
    ruleSummary: `${AD_BLOCKER_FILTER_STATS.adsRules} rules`,
  },
  {
    key: "trackers",
    title: "Trackers & Analytics (EasyPrivacy)",
    description:
      "Blocks third-party tracking beacons, sendBeacon telemetry, and cross-site fingerprinting scripts.",
    ruleSummary: `${AD_BLOCKER_FILTER_STATS.trackersRules} rules`,
  },
  {
    key: "cosmetic",
    title: "Cosmetic & Overlay Cleaner",
    description:
      "Prunes injected ad containers, meta-refresh redirects, and invisible full-screen click-trap layers.",
    ruleSummary: "DOM mutation guard",
  },
];

function formatEventTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

export interface AdBlockerPanelProps {
  onClose?: () => void;
  className?: string;
}

export const AdBlockerPanel: React.FC<AdBlockerPanelProps> = ({ onClose, className }) => {
  const shield = useAdShieldState();
  const [activeTab, setActiveTab] = useState<PanelTab>("filters");
  const [ruleInput, setRuleInput] = useState("");
  const [ruleType, setRuleType] = useState<"block" | "allow">("block");
  const [ruleError, setRuleError] = useState<string | null>(null);

  const handleAddRule = (event: React.FormEvent) => {
    event.preventDefault();
    const ok =
      ruleType === "block"
        ? addCustomBlockedDomain(ruleInput)
        : addCustomAllowedDomain(ruleInput);
    if (!ok) {
      setRuleError("Enter a valid domain such as ads.example.com");
      return;
    }
    setRuleError(null);
    setRuleInput("");
  };

  const popupsAndClicksBlocked =
    shield.categoryCounts.popups + shield.categoryCounts.clickShield;
  const adsAndTrackersBlocked =
    shield.categoryCounts.ads +
    shield.categoryCounts.trackers +
    shield.categoryCounts.cosmetic;

  return (
    <div
      data-testid="ad-shield-panel"
      data-ms-ui="ad-blocker-panel"
      className={cn(
        "border-b border-white/10 bg-zinc-950 px-4 py-4 text-xs text-white/85",
        className,
      )}
    >
      {/* Top Header: Master Power & Protection Level */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-lg border",
              shield.enabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                : "border-amber-500/40 bg-amber-500/15 text-amber-400",
            )}
          >
            {shield.enabled ? (
              <ShieldCheck className="size-5" />
            ) : (
              <ShieldAlert className="size-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-white">MovieStream AdBlock Shield</p>
              <span className="text-white/35" aria-hidden="true">
                ·
              </span>
              <span
                className={cn(
                  "text-xs font-medium",
                  shield.enabled ? "text-emerald-400" : "text-amber-400",
                )}
              >
                {shield.enabled
                  ? shield.protectionLevel === "strict"
                    ? "Strict protection active"
                    : "Standard protection active"
                  : "Paused"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-white/60">
              {AD_BLOCKER_FILTER_STATS.totalBuiltInRules + shield.customBlockedDomains.length}{" "}
              filter rules loaded · Blocks incoming ads, trackers, and new-tab popups
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Protection Level Segmented Control */}
          <div
            role="group"
            aria-label="Ad blocker protection level"
            className="inline-flex items-center rounded-lg border border-white/15 bg-black/70 p-0.5"
          >
            <button
              type="button"
              onClick={() => setAdShieldProtectionLevel("strict")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors",
                shield.protectionLevel === "strict"
                  ? "bg-primary text-white"
                  : "text-white/65 hover:text-white",
              )}
            >
              Strict
            </button>
            <button
              type="button"
              onClick={() => setAdShieldProtectionLevel("standard")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors",
                shield.protectionLevel === "standard"
                  ? "bg-white/15 text-white"
                  : "text-white/65 hover:text-white",
              )}
            >
              Standard
            </button>
          </div>

          {/* Master On/Off Switch */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-white/75">
              {shield.enabled ? "Protected" : "Off"}
            </span>
            <Switch
              checked={shield.enabled}
              onCheckedChange={(checked) => setAdShieldEnabled(checked)}
              aria-label="Toggle Ad Shield"
            />
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AdBlock panel"
              className="inline-flex size-7 items-center justify-center rounded-md border border-white/15 bg-white/5 text-white/75 transition hover:bg-white/15 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Session Metrics Row (flat hairline divider, tabular numerals, no nested cards) */}
      <div className="grid grid-cols-3 gap-4 border-y border-white/10 py-3">
        <div>
          <p className="text-[11px] text-white/55">Total blocked</p>
          <p
            data-testid="adblock-total-metric"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-white"
          >
            {shield.blockedCount}
          </p>
        </div>
        <div className="border-l border-white/10 pl-4">
          <p className="text-[11px] text-white/55">Popups &amp; click traps</p>
          <p
            data-testid="adblock-popups-metric"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-400"
          >
            {popupsAndClicksBlocked}
          </p>
        </div>
        <div className="border-l border-white/10 pl-4">
          <p className="text-[11px] text-white/55">Ads &amp; trackers</p>
          <p
            data-testid="adblock-ads-metric"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-white"
          >
            {adsAndTrackersBlocked}
          </p>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-black/60 p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab("filters")}
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              activeTab === "filters"
                ? "bg-white/15 text-white"
                : "text-white/60 hover:text-white",
            )}
          >
            Filter Lists
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("log")}
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              activeTab === "log" ? "bg-white/15 text-white" : "text-white/60 hover:text-white",
            )}
          >
            Blocked Log ({shield.recentEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("rules")}
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              activeTab === "rules"
                ? "bg-white/15 text-white"
                : "text-white/60 hover:text-white",
            )}
          >
            Custom Rules ({shield.customBlockedDomains.length + shield.customAllowedDomains.length})
          </button>
        </div>

        {shield.blockedCount > 0 && (
          <button
            type="button"
            onClick={() => resetAdShieldBlockedCount()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-white/60 transition hover:text-white"
          >
            <RotateCcw className="size-3" />
            Reset counters
          </button>
        )}
      </div>

      {/* Tab 1: Standard Filter Lists */}
      {activeTab === "filters" && (
        <div className="mt-3 divide-y divide-white/10 border-t border-white/10">
          {CATEGORY_META.map((item) => {
            const isChecked = shield.categories[item.key];
            const count = shield.categoryCounts[item.key];
            return (
              <div
                key={item.key}
                className="flex items-start justify-between gap-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-white">{item.title}</span>
                    <span className="text-white/30" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-white/55">
                      {item.ruleSummary}
                    </span>
                    {count > 0 && (
                      <>
                        <span className="text-white/30" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-emerald-400">
                          {count} blocked
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-white/60">
                    {item.description}
                  </p>
                </div>
                <Switch
                  checked={shield.enabled && isChecked}
                  disabled={!shield.enabled}
                  onCheckedChange={(checked) => setAdShieldCategory(item.key, checked)}
                  aria-label={`Toggle ${item.title}`}
                  className="mt-0.5 shrink-0"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Tab 2: Live Blocked Activity Log */}
      {activeTab === "log" && (
        <div className="mt-3 border-t border-white/10 pt-3">
          {shield.recentEvents.length === 0 ? (
            <div className="py-5 text-center text-white/60">
              <p className="font-medium text-white/80">No blocked attempts yet in this session</p>
              <p className="mt-1 text-[11px]">
                Blocked popups, new-tab redirects, ad requests, and Click-Shield interceptions
                appear here in real time.
              </p>
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] text-white/60">
                  Showing latest {shield.recentEvents.length} intercepted events
                </span>
                <button
                  type="button"
                  onClick={() => clearAdShieldEvents()}
                  className="text-[11px] font-medium text-white/65 underline-offset-2 hover:text-white hover:underline"
                >
                  Clear log
                </button>
              </div>
              <div className="max-h-48 divide-y divide-white/10 overflow-y-auto border-y border-white/10">
                {shield.recentEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-mono text-white">{ev.target}</span>
                      <span className="mx-1.5 text-white/30" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-white/60">{ev.rule}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] tabular-nums text-white/55">
                      <span className="text-emerald-400">{ev.method}</span>
                      <span>{formatEventTime(ev.timestamp)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 3: Custom User Domain Rules */}
      {activeTab === "rules" && (
        <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
          <form onSubmit={handleAddRule} className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Rule action"
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value === "allow" ? "allow" : "block")}
              className="h-8 rounded-md border border-white/15 bg-black px-2 text-xs text-white outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="block">Block domain</option>
              <option value="allow">Allow domain</option>
            </select>
            <Input
              value={ruleInput}
              onChange={(e) => {
                setRuleInput(e.target.value);
                if (ruleError) setRuleError(null);
              }}
              placeholder="e.g. popads.example.com"
              aria-label="Custom domain rule"
              className="h-8 min-w-[180px] flex-1 border-white/15 bg-black text-xs text-white"
            />
            <Button
              type="submit"
              size="sm"
              className="h-8 px-3 text-xs font-semibold"
            >
              <Plus className="mr-1 size-3.5" />
              Add Rule
            </Button>
          </form>

          {ruleError && <p className="text-[11px] text-amber-400">{ruleError}</p>}

          <div className="grid gap-4 pt-1 sm:grid-cols-2">
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-white/80">
                <Ban className="size-3.5 text-primary" />
                Custom Blocked ({shield.customBlockedDomains.length})
              </p>
              {shield.customBlockedDomains.length === 0 ? (
                <p className="text-[11px] text-white/50">No custom blocked domains added.</p>
              ) : (
                <ul className="divide-y divide-white/10 border-t border-white/10">
                  {shield.customBlockedDomains.map((dom) => (
                    <li
                      key={dom}
                      className="flex items-center justify-between gap-2 py-1.5 font-mono text-[11px]"
                    >
                      <span className="truncate text-white/90">{dom}</span>
                      <button
                        type="button"
                        onClick={() => removeCustomBlockedDomain(dom)}
                        aria-label={`Remove blocked domain ${dom}`}
                        className="text-white/50 transition hover:text-primary"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-white/80">
                <Check className="size-3.5 text-emerald-400" />
                Custom Allowed ({shield.customAllowedDomains.length})
              </p>
              {shield.customAllowedDomains.length === 0 ? (
                <p className="text-[11px] text-white/50">No custom allowlisted domains added.</p>
              ) : (
                <ul className="divide-y divide-white/10 border-t border-white/10">
                  {shield.customAllowedDomains.map((dom) => (
                    <li
                      key={dom}
                      className="flex items-center justify-between gap-2 py-1.5 font-mono text-[11px]"
                    >
                      <span className="truncate text-white/90">{dom}</span>
                      <button
                        type="button"
                        onClick={() => removeCustomAllowedDomain(dom)}
                        aria-label={`Remove allowed domain ${dom}`}
                        className="text-white/50 transition hover:text-primary"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Technical Protection Scope Disclosure */}
      <div className="mt-3.5 flex items-start gap-2 border-t border-white/10 pt-3 text-[11px] leading-relaxed text-white/70">
        <Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <p>
          <strong className="text-white">How Click-Shield stops new-tab ads:</strong> Keeping{" "}
          <span className="inline-flex items-center gap-0.5 font-medium text-emerald-400">
            <Lock className="size-3" /> Click-Shield locked
          </span>{" "}
          intercepts clicks over the VidSrc frame and controls playback through MovieStream&apos;s
          safe controls so VidSrc&apos;s inner popunder traps never receive clicks. If you unlock
          direct player clicks to use VidSrc&apos;s inner menus, browser Same-Origin Policy
          prevents host JavaScript from blocking scripts inside a cross-origin iframe — re-lock
          Click-Shield right after selecting your server or subtitles, or pair with{" "}
          <strong className="text-white">uBlock Origin</strong> /{" "}
          <strong className="text-white">Brave Shields</strong>.
        </p>
      </div>
    </div>
  );
};
