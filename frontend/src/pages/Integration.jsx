import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ExternalLink,
  HardDrive,
  Mail,
  RefreshCcw,
  Unlink,
  Workflow,
} from "lucide-react";
import { FaInstagram } from "react-icons/fa";
import { Button } from "@/components/ui/button";
import {
  connectGoogle,
  connectInstagram,
  disconnectGoogle,
  disconnectInstagram,
  getIntegrations,
} from "@/features/integration";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

const ERROR_MESSAGES = {
  access_denied: "Authorization was cancelled or denied.",
  missing_code: "Missing authorization code from provider.",
  unable_to_identify_account: "Could not read your Google account profile.",
  no_business_account:
    "No Instagram Business or Creator account found linked to this Meta account.",
  not_configured:
    "Instagram OAuth credentials are not configured yet on the backend.",
  missing_access_token: "Provider did not return an access token.",
  callback_failed: "Connection failed during OAuth callback. Please retry.",
};

const getOAuthBannerFromParams = (searchParams) => {
  const googleStatus = searchParams.get("google");
  const instaStatus = searchParams.get("instagram");
  const reason = searchParams.get("reason");

  if (googleStatus === "connected") {
    return {
      type: "success",
      text: "Google connected! Gmail and Google Calendar are now ready.",
    };
  }
  if (googleStatus === "error") {
    return {
      type: "error",
      text:
        ERROR_MESSAGES[reason] ||
        "Failed to connect Google account. Please try again.",
    };
  }
  if (instaStatus === "connected") {
    return {
      type: "success",
      text: "Instagram Business account connected successfully!",
    };
  }
  if (instaStatus === "error") {
    return {
      type: "error",
      text:
        ERROR_MESSAGES[reason] ||
        "Failed to connect Instagram account. Please try again.",
    };
  }
  return null;
};

function Integration() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState("");
  const [banner, setBanner] = useState(() =>
    getOAuthBannerFromParams(searchParams)
  );
  const [configured, setConfigured] = useState({
    google: true,
    instagram: false,
  });
  const [integrations, setIntegrations] = useState({
    gmail: { connected: false, email: null },
    google_calendar: { connected: false, email: null },
    google_drive: { connected: false, email: null },
    instagram: { connected: false, username: null },
  });

  const loadIntegrations = useCallback(async (showSpinner = true, force = false) => {
    if (showSpinner) setLoading(true);
    try {
      const data = await getIntegrations({ force });
      if (data?.integrations) setIntegrations(data.integrations);
      if (data?.configured) setConfigured(data.configured);
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message ||
          "Failed to load integrations status.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getIntegrations()
      .then((data) => {
        if (!active) return;
        if (data?.integrations) setIntegrations(data.integrations);
        if (data?.configured) setConfigured(data.configured);
      })
      .catch((error) => {
        if (!active) return;
        setBanner({
          type: "error",
          text:
            error?.response?.data?.message ||
            "Failed to load integrations status.",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (searchParams.get("google") || searchParams.get("instagram")) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleConnectGoogle = async () => {
    setBanner(null);
    setActionLoading("google");
    try {
      const data = await connectGoogle();
      if (data?.url) {
        window.location.assign(data.url);
      } else {
        throw new Error(data?.message || "Missing OAuth URL");
      }
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message ||
          error?.message ||
          "Could not start Google OAuth.",
      });
      setActionLoading("");
    }
  };

  const handleDisconnectGoogle = async () => {
    setBanner(null);
    setActionLoading("google-disconnect");
    try {
      await disconnectGoogle();
      setBanner({
        type: "success",
        text: "Google account disconnected (Gmail & Calendar).",
      });
      await loadIntegrations();
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message || "Failed to disconnect Google.",
      });
    } finally {
      setActionLoading("");
    }
  };

  const handleConnectInstagram = async () => {
    setBanner(null);
    setActionLoading("instagram");
    try {
      const data = await connectInstagram();
      if (data?.url) {
        window.location.assign(data.url);
      } else {
        throw new Error(data?.message || "Missing OAuth URL");
      }
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message ||
          error?.message ||
          "Could not start Instagram OAuth.",
      });
      setActionLoading("");
    }
  };

  const handleDisconnectInstagram = async () => {
    setBanner(null);
    setActionLoading("instagram-disconnect");
    try {
      await disconnectInstagram();
      setBanner({
        type: "success",
        text: "Instagram account disconnected.",
      });
      await loadIntegrations();
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message || "Failed to disconnect Instagram.",
      });
    } finally {
      setActionLoading("");
    }
  };

  const googleConnected =
    integrations.gmail?.connected ||
    integrations.google_calendar?.connected ||
    integrations.google_drive?.connected;

  const cards = [
    {
      id: "gmail",
      name: "Gmail",
      description:
        "Search inbox messages, read and summarize threads, and send emails with approval cards.",
      icon: Mail,
      iconBg: "bg-sky-500/15 text-sky-300 border-sky-400/20",
      connected: Boolean(integrations.gmail?.connected),
      accountLabel: integrations.gmail?.email,
      capabilities: ["list_emails", "read_email", "send_email"],
      isConfigured: configured.google,
      connectHandler: handleConnectGoogle,
      disconnectHandler: handleDisconnectGoogle,
      connectKey: "google",
      disconnectKey: "google-disconnect",
      note: googleConnected
        ? "Shared with Google Calendar & Drive"
        : "Connects Gmail, Calendar & Google Drive",
    },
    {
      id: "google_calendar",
      name: "Google Calendar",
      description:
        "View upcoming schedule, create new events with attendees, and delete events with approval.",
      icon: Calendar,
      iconBg: "bg-emerald-500/15 text-emerald-300 border-emerald-400/20",
      connected: Boolean(integrations.google_calendar?.connected),
      accountLabel: integrations.google_calendar?.email,
      capabilities: [
        "list_calendar_events",
        "create_calendar_event",
        "delete_calendar_event",
      ],
      isConfigured: configured.google,
      connectHandler: handleConnectGoogle,
      disconnectHandler: handleDisconnectGoogle,
      connectKey: "google",
      disconnectKey: "google-disconnect",
      note: googleConnected
        ? "Shared with Gmail & Google Drive"
        : "Connects Gmail, Calendar & Google Drive",
    },
    {
      id: "google_drive",
      name: "Google Drive",
      description:
        "Search Drive, read Docs/Sheets/Slides/text files, create new files or folders, and trash files with approval.",
      icon: HardDrive,
      iconBg: "bg-amber-500/15 text-amber-300 border-amber-400/20",
      connected: Boolean(integrations.google_drive?.connected),
      accountLabel: integrations.google_drive?.email,
      capabilities: [
        "list_drive_files",
        "read_drive_file",
        "create_drive_file",
        "delete_drive_file",
      ],
      isConfigured: configured.google,
      connectHandler: handleConnectGoogle,
      disconnectHandler: handleDisconnectGoogle,
      connectKey: "google",
      disconnectKey: "google-disconnect",
      note: googleConnected
        ? "Shared with Gmail & Google Calendar"
        : "Connects Gmail, Calendar & Google Drive (reconnect if previously linked)",
    },
    {
      id: "instagram",
      name: "Instagram",
      description:
        "Read Business/Creator profile stats, list recent posts, and publish image posts with approval.",
      icon: FaInstagram,
      iconBg: "bg-pink-500/15 text-pink-300 border-pink-400/20",
      connected: Boolean(integrations.instagram?.connected),
      accountLabel: integrations.instagram?.username
        ? `@${integrations.instagram.username}`
        : null,
      capabilities: [
        "get_instagram_profile",
        "list_instagram_media",
        "publish_instagram_image",
      ],
      isConfigured: configured.instagram,
      connectHandler: handleConnectInstagram,
      disconnectHandler: handleDisconnectInstagram,
      connectKey: "instagram",
      disconnectKey: "instagram-disconnect",
      note: !configured.instagram
        ? "Requires INSTAGRAM_APP_ID & INSTAGRAM_APP_SECRET in Backend/.env"
        : "Requires an Instagram Business or Creator account linked to a Facebook Page",
    },
  ];

  return (
    <div className="relative min-h-screen bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      <div className="relative z-10">
        <header className="z-30 flex h-16 shrink-0 items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
              <Workflow size={17} />
            </span>
            <span className="text-sm font-medium tracking-tight">
              Automate AI
            </span>
          </Link>

          <Link
            to="/"
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} />
            <span>Back to chat</span>
          </Link>
        </header>

        <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="mb-3 text-xs font-medium uppercase tracking-[0.18em] text-violet-300/80">
                Connected Services
              </p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Integrations
              </h1>
              <p className="mt-2 max-w-xl text-sm text-zinc-400">
                Connect your Google and Instagram accounts so your AI agents can
                read data and perform approved actions on your behalf.
              </p>
            </div>

            <Button
              type="button"
              variant="ghost"
              onClick={() => loadIntegrations(true, true)}
              disabled={loading}
              className="h-9 gap-2 self-start rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs text-zinc-300 hover:bg-white/10 hover:text-white sm:self-auto"
            >
              <RefreshCcw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </Button>
          </div>

          {banner && (
            <div
              role="status"
              className={`mt-6 flex items-center gap-3 rounded-2xl border px-4 py-3 text-xs ${
                banner.type === "success"
                  ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                  : "border-red-400/25 bg-red-500/10 text-red-200"
              }`}
            >
              {banner.type === "success" ? (
                <CheckCircle2 size={16} className="shrink-0" />
              ) : (
                <AlertCircle size={16} className="shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
          )}

          {loading ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-zinc-500">
              <RefreshCcw size={22} className="animate-spin text-zinc-300" />
              <p className="text-sm">Checking connected accounts...</p>
            </div>
          ) : (
            <div className="mt-8 grid gap-5 md:grid-cols-2">
              {cards.map((card) => {
                const Icon = card.icon;
                const isConnecting = actionLoading === card.connectKey;
                const isDisconnecting = actionLoading === card.disconnectKey;

                return (
                  <div
                    key={card.id}
                    className={`flex flex-col rounded-2xl p-5 ${darkPanel}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`grid size-11 place-items-center rounded-xl border ${card.iconBg}`}
                      >
                        <Icon size={21} />
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                          card.connected
                            ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-300"
                            : card.isConfigured
                              ? "border-white/10 bg-white/[0.04] text-zinc-400"
                              : "border-amber-400/25 bg-amber-500/10 text-amber-300"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            card.connected
                              ? "bg-emerald-400"
                              : card.isConfigured
                                ? "bg-zinc-500"
                                : "bg-amber-400"
                          }`}
                        />
                        {card.connected
                          ? "Connected"
                          : card.isConfigured
                            ? "Not connected"
                            : "Needs API keys"}
                      </span>
                    </div>

                    <h2 className="mt-5 text-base font-medium text-white">
                      {card.name}
                    </h2>

                    <p className="mt-2 flex-1 text-xs leading-5 text-zinc-400">
                      {card.description}
                    </p>

                    {card.accountLabel && (
                      <div className="mt-4 truncate rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-xs text-zinc-200">
                        {card.accountLabel}
                      </div>
                    )}

                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {card.capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-400"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>

                    <p className="mt-3 text-[11px] text-zinc-500">{card.note}</p>

                    <div className="mt-5 flex items-center gap-2 border-t border-white/[0.08] pt-4">
                      {card.connected ? (
                        <>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={isConnecting || isDisconnecting}
                            onClick={card.connectHandler}
                            className="h-9 flex-1 rounded-xl border border-white/10 bg-white/[0.05] text-xs text-zinc-200 hover:bg-white/10 hover:text-white"
                          >
                            {isConnecting ? "Redirecting..." : "Reconnect"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={isConnecting || isDisconnecting}
                            onClick={card.disconnectHandler}
                            className="h-9 gap-1.5 rounded-xl border border-red-400/20 bg-red-500/10 px-3 text-xs text-red-300 hover:bg-red-500/20 hover:text-red-200"
                          >
                            <Unlink size={13} />
                            {isDisconnecting ? "..." : "Disconnect"}
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          disabled={isConnecting || !card.isConfigured}
                          onClick={card.connectHandler}
                          className={`h-9 w-full gap-2 text-xs font-medium ${whiteBtn} disabled:bg-white/10 disabled:text-zinc-500`}
                        >
                          <ExternalLink size={13} />
                          {isConnecting
                            ? "Redirecting..."
                            : card.isConfigured
                              ? `Connect ${card.name}`
                              : "Configure Keys in .env"}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default Integration;
