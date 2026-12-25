import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useDispatch, useSelector } from "react-redux";
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Palette,
  Phone,
  RefreshCcw,
  Save,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  UserRound,
  Workflow,
  X,
} from "lucide-react";
import { FaGithub, FaInstagram, FaLinkedin, FaTwitter } from "react-icons/fa";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  checkUsernameAvailability,
  getProfile,
  logout,
  logoutAllDevices,
  updateProfile,
} from "@/features/auth";
import { setUserData } from "@/redux/userSlice";
import {
  COVER_PRESETS,
  getCoverPresetClass,
  isCoverImageUrl,
  processImageFile,
} from "@/lib/imageUtils";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

const ghostBtn =
  "rounded-xl border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 hover:text-white";

const inputCls =
  "h-10 rounded-xl border-white/10 bg-black/30 text-sm text-white placeholder:text-zinc-500 focus-visible:border-violet-400/60 focus-visible:ring-violet-400/20";

const STATUS_PRESETS = [
  "Available",
  "Building AI workflows",
  "Deep work mode",
  "In a meeting",
  "Shipping updates",
  "Away",
];

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const toFormState = (user) => ({
  name: user?.name || "",
  username: user?.username || "",
  about: user?.about || "",
  statusText: user?.statusText || "",
  location: user?.location || "",
  phone: user?.phone || "",
  website: user?.website || "",
  timezone: user?.timezone || "Asia/Kolkata",
  profilePicture: user?.profilePicture || "",
  coverPhoto: user?.coverPhoto || "preset:aurora",
  socialLinks: {
    github: user?.socialLinks?.github || "",
    linkedin: user?.socialLinks?.linkedin || "",
    twitter: user?.socialLinks?.twitter || "",
    instagram: user?.socialLinks?.instagram || "",
  },
});

const formatDate = (value, { withTime = false } = {}) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
};

const normalizeOptionalUrl = (raw) => {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

function Profile() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { userData } = useSelector((state) => state.user);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [processingImage, setProcessingImage] = useState("");
  const [banner, setBanner] = useState(null);
  const [stats, setStats] = useState({
    agents: 0,
    conversations: 0,
    integrations: 0,
    actions: 0,
  });

  const [initialForm, setInitialForm] = useState(() => toFormState(userData));
  const [form, setForm] = useState(() => toFormState(userData));
  const [profileMeta, setProfileMeta] = useState(userData || null);

  // Username availability live check
  const [usernameStatus, setUsernameStatus] = useState({
    state: "idle", // idle | checking | available | taken | invalid
    message: "",
  });

  // Modals / pickers
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [urlModal, setUrlModal] = useState(null); // null | "avatar" | "cover"
  const [urlInput, setUrlInput] = useState("");
  const [logoutBusy, setLogoutBusy] = useState(false);

  const avatarFileRef = useRef(null);
  const coverFileRef = useRef(null);

  const loadFullProfile = useCallback(async () => {
    try {
      const data = await getProfile();
      if (data?.user) {
        const mapped = toFormState(data.user);
        setProfileMeta(data.user);
        setInitialForm(mapped);
        setForm(mapped);
        dispatch(setUserData(data.user));
      }
      if (data?.stats) {
        setStats(data.stats);
      }
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message ||
          "Could not load full profile details. Showing cached account info.",
      });
    } finally {
      setLoading(false);
    }
  }, [dispatch]);

  useEffect(() => {
    let active = true;
    getProfile()
      .then((data) => {
        if (!active) return;
        if (data?.user) {
          const mapped = toFormState(data.user);
          setProfileMeta(data.user);
          setInitialForm(mapped);
          setForm(mapped);
          dispatch(setUserData(data.user));
        }
        if (data?.stats) {
          setStats(data.stats);
        }
      })
      .catch((error) => {
        if (!active) return;
        setBanner({
          type: "error",
          text:
            error?.response?.data?.message ||
            "Could not load full profile details.",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dispatch]);

  // Debounced live username availability check
  useEffect(() => {
    const cleaned = form.username.trim().replace(/^@+/, "").toLowerCase();
    const initialCleaned = initialForm.username
      .trim()
      .replace(/^@+/, "")
      .toLowerCase();

    if (!cleaned || cleaned === initialCleaned) {
      const timer = setTimeout(() => {
        setUsernameStatus({ state: "idle", message: "" });
      }, 0);
      return () => clearTimeout(timer);
    }

    if (
      cleaned.length < 3 ||
      cleaned.length > 30 ||
      cleaned.includes("..") ||
      !/^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])?$/.test(cleaned)
    ) {
      const timer = setTimeout(() => {
        setUsernameStatus({
          state: "invalid",
          message: "Use 3–30 lowercase letters, numbers, dots, or underscores.",
        });
      }, 0);
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(async () => {
      setUsernameStatus({ state: "checking", message: "Checking..." });
      try {
        const res = await checkUsernameAvailability(cleaned);
        if (res?.available) {
          setUsernameStatus({ state: "available", message: `@${cleaned} is available` });
        } else {
          setUsernameStatus({
            state: res?.valid === false ? "invalid" : "taken",
            message: res?.message || "Username is already taken",
          });
        }
      } catch {
        setUsernameStatus({ state: "idle", message: "" });
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [form.username, initialForm.username]);

  const isDirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(initialForm),
    [form, initialForm]
  );

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (banner?.type === "success") setBanner(null);
  };

  const updateSocial = (platform, value) => {
    setForm((prev) => ({
      ...prev,
      socialLinks: {
        ...prev.socialLinks,
        [platform]: value,
      },
    }));
    if (banner?.type === "success") setBanner(null);
  };

  const handleAvatarFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBanner(null);
    setProcessingImage("avatar");
    try {
      const dataUrl = await processImageFile(file, {
        targetWidth: 320,
        targetHeight: 320,
        quality: 0.84,
        maxChars: 320_000,
        label: "Profile picture",
      });
      updateField("profilePicture", dataUrl);
    } catch (error) {
      setBanner({ type: "error", text: error.message || "Could not process image." });
    } finally {
      setProcessingImage("");
    }
  };

  const handleCoverFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBanner(null);
    setProcessingImage("cover");
    try {
      const dataUrl = await processImageFile(file, {
        targetWidth: 1200,
        targetHeight: 400,
        quality: 0.82,
        maxChars: 600_000,
        label: "Cover photo",
      });
      updateField("coverPhoto", dataUrl);
      setCoverPickerOpen(false);
    } catch (error) {
      setBanner({ type: "error", text: error.message || "Could not process cover photo." });
    } finally {
      setProcessingImage("");
    }
  };

  const handleApplyImageUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlModal(null);
      setUrlInput("");
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") {
        setBanner({ type: "error", text: "Image URL must start with https://" });
        return;
      }
      if (urlModal === "avatar") {
        updateField("profilePicture", parsed.toString());
      } else if (urlModal === "cover") {
        updateField("coverPhoto", parsed.toString());
        setCoverPickerOpen(false);
      }
      setUrlModal(null);
      setUrlInput("");
      setBanner(null);
    } catch {
      setBanner({ type: "error", text: "Please enter a valid https:// image URL." });
    }
  };

  const handleDiscard = () => {
    setForm(initialForm);
    setUsernameStatus({ state: "idle", message: "" });
    setBanner(null);
  };

  const handleSave = async (e) => {
    e?.preventDefault();
    if (saving || !isDirty) return;

    const trimmedName = form.name.trim();
    if (trimmedName.length < 2) {
      setBanner({ type: "error", text: "Display name must be at least 2 characters." });
      return;
    }
    if (usernameStatus.state === "taken" || usernameStatus.state === "invalid") {
      setBanner({ type: "error", text: usernameStatus.message || "Fix your username first." });
      return;
    }

    setSaving(true);
    setBanner(null);

    try {
      const payload = {};
      if (form.name !== initialForm.name) payload.name = trimmedName;
      if (form.username !== initialForm.username) {
        payload.username = form.username.trim().replace(/^@+/, "").toLowerCase();
      }
      if (form.about !== initialForm.about) payload.about = form.about.trim();
      if (form.statusText !== initialForm.statusText) {
        payload.statusText = form.statusText.trim();
      }
      if (form.location !== initialForm.location) payload.location = form.location.trim();
      if (form.phone !== initialForm.phone) payload.phone = form.phone.trim();
      if (form.website !== initialForm.website) {
        payload.website = normalizeOptionalUrl(form.website);
      }
      if (form.timezone !== initialForm.timezone) payload.timezone = form.timezone;

      if (form.profilePicture !== initialForm.profilePicture) {
        if (!form.profilePicture) {
          payload.removeProfilePicture = true;
        } else {
          payload.profilePicture = form.profilePicture;
        }
      }

      if (form.coverPhoto !== initialForm.coverPhoto) {
        if (!form.coverPhoto) {
          payload.removeCoverPhoto = true;
        } else {
          payload.coverPhoto = form.coverPhoto;
        }
      }

      const socialDiff = {};
      for (const platform of ["github", "linkedin", "twitter", "instagram"]) {
        if (form.socialLinks[platform] !== initialForm.socialLinks[platform]) {
          socialDiff[platform] = normalizeOptionalUrl(form.socialLinks[platform]);
        }
      }
      if (Object.keys(socialDiff).length > 0) {
        payload.socialLinks = socialDiff;
      }

      const res = await updateProfile(payload);
      if (res?.user) {
        const nextForm = toFormState(res.user);
        setProfileMeta(res.user);
        setInitialForm(nextForm);
        setForm(nextForm);
        dispatch(setUserData(res.user));
        setUsernameStatus({ state: "idle", message: "" });
        setBanner({ type: "success", text: "Profile updated successfully!" });
      }
    } catch (error) {
      setBanner({
        type: "error",
        text:
          error?.response?.data?.message ||
          "Failed to update profile. Please check your inputs.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleLogOut = async () => {
    setLogoutBusy(true);
    try {
      await logout();
    } finally {
      dispatch(setUserData(null));
      navigate("/login", { replace: true });
    }
  };

  const handleLogOutAll = async () => {
    setLogoutBusy(true);
    try {
      await logoutAllDevices();
    } finally {
      dispatch(setUserData(null));
      navigate("/login", { replace: true });
    }
  };

  const activeUser = profileMeta || userData;
  const coverIsImage = isCoverImageUrl(form.coverPhoto);
  const coverGradientClass = getCoverPresetClass(form.coverPhoto);

  const socialItems = [
    { key: "github", label: "GitHub", Icon: FaGithub, value: form.socialLinks.github },
    { key: "linkedin", label: "LinkedIn", Icon: FaLinkedin, value: form.socialLinks.linkedin },
    { key: "twitter", label: "X / Twitter", Icon: FaTwitter, value: form.socialLinks.twitter },
    { key: "instagram", label: "Instagram", Icon: FaInstagram, value: form.socialLinks.instagram },
  ].filter((item) => item.value?.trim());

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[radial-gradient(ellipse_80%_60%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      {/* Hidden file inputs */}
      <input
        ref={avatarFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleAvatarFileChange}
      />
      <input
        ref={coverFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleCoverFileChange}
      />

      <div className="relative z-10 mx-auto max-w-4xl px-4 pb-28 sm:px-6">
        {/* Top bar */}
        <header className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 transition hover:bg-white/10 hover:text-white"
              aria-label="Back to chat"
            >
              <ArrowLeft size={16} />
            </Link>
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
                <Workflow size={17} />
              </span>
              <div>
                <h1 className="text-sm font-semibold leading-tight tracking-tight">
                  Profile
                </h1>
                <p className="text-[11px] text-zinc-400">
                  Identity, photo, about &amp; preferences
                </p>
              </div>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={loadFullProfile}
            disabled={loading}
            className={`${ghostBtn} h-9 gap-1.5 px-3 text-xs`}
          >
            <RefreshCcw size={13} className={loading ? "animate-spin" : ""} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </header>

        {/* Feedback banner */}
        {banner && (
          <div
            className={`mb-4 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm backdrop-blur-xl ${
              banner.type === "success"
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                : "border-red-400/25 bg-red-500/10 text-red-200"
            }`}
          >
            <div className="flex items-center gap-2.5">
              {banner.type === "success" ? (
                <CheckCircle2 size={16} className="shrink-0" />
              ) : (
                <AlertCircle size={16} className="shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="rounded-lg p-1 opacity-70 transition hover:bg-white/10 hover:opacity-100"
              aria-label="Dismiss message"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Profile Hero Card (X / Instagram / WhatsApp style) */}
        <section className={`overflow-hidden rounded-3xl ${darkPanel}`}>
          {/* Cover Banner */}
          <div className="group relative h-40 w-full sm:h-52">
            {coverIsImage ? (
              <img
                src={form.coverPhoto}
                alt="Profile cover"
                referrerPolicy="no-referrer"
                className="size-full object-cover"
              />
            ) : (
              <div className={`size-full ${coverGradientClass}`} />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-black/15 to-transparent" />

            {/* Cover actions */}
            <div className="absolute right-3 top-3 flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => setCoverPickerOpen((prev) => !prev)}
                disabled={processingImage === "cover"}
                className="h-8 gap-1.5 rounded-xl border border-white/15 bg-black/50 px-3 text-xs text-white backdrop-blur-md hover:bg-black/70"
              >
                {processingImage === "cover" ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Palette size={13} />
                )}
                Edit cover
              </Button>
            </div>

            {/* Cover picker popover */}
            {coverPickerOpen && (
              <div className="absolute right-3 top-13 z-20 w-72 rounded-2xl border border-white/15 bg-[#1b1e25]/95 p-3 shadow-2xl backdrop-blur-xl">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-200">
                    Choose cover banner
                  </span>
                  <button
                    type="button"
                    onClick={() => setCoverPickerOpen(false)}
                    className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {COVER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        updateField("coverPhoto", preset.id);
                        setCoverPickerOpen(false);
                      }}
                      className={`group/preset relative h-11 overflow-hidden rounded-lg border transition ${
                        form.coverPhoto === preset.id
                          ? "border-white ring-2 ring-white/30"
                          : "border-white/10 hover:border-white/40"
                      }`}
                      title={preset.label}
                    >
                      <div className={`size-full ${preset.className}`} />
                      <span className="absolute inset-x-0 bottom-0 bg-black/45 px-1 text-[10px] text-zinc-200">
                        {preset.label}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="mt-3 flex flex-col gap-1.5 border-t border-white/10 pt-2.5">
                  <button
                    type="button"
                    onClick={() => coverFileRef.current?.click()}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-zinc-200 transition hover:bg-white/10"
                  >
                    <ImagePlus size={14} className="text-violet-300" />
                    Upload cover image (JPG/PNG/WebP)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput(coverIsImage && form.coverPhoto.startsWith("https://") ? form.coverPhoto : "");
                      setUrlModal("cover");
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-zinc-200 transition hover:bg-white/10"
                  >
                    <Link2 size={14} className="text-sky-300" />
                    Paste image URL
                  </button>
                  {coverIsImage && (
                    <button
                      type="button"
                      onClick={() => {
                        updateField("coverPhoto", "preset:aurora");
                        setCoverPickerOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-red-300 transition hover:bg-red-500/10"
                    >
                      <Trash2 size={14} />
                      Reset to default gradient
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Avatar + Identity Overview */}
          <div className="px-5 pb-6 sm:px-7">
            <div className="-mt-14 flex flex-wrap items-end justify-between gap-4 sm:-mt-16">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    if (form.profilePicture) setAvatarPreviewOpen(true);
                    else avatarFileRef.current?.click();
                  }}
                  className="group relative flex size-28 items-center justify-center overflow-hidden rounded-full border-4 border-[#181a20] bg-zinc-800 shadow-xl ring-1 ring-white/10 sm:size-32"
                  title={form.profilePicture ? "View full photo" : "Upload profile photo"}
                >
                  {form.profilePicture ? (
                    <img
                      src={form.profilePicture}
                      alt={form.name || "Profile"}
                      referrerPolicy="no-referrer"
                      className="size-full object-cover transition duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <UserRound size={48} className="text-zinc-500" />
                  )}
                  {processingImage === "avatar" && (
                    <div className="absolute inset-0 grid place-items-center bg-black/60">
                      <Loader2 size={22} className="animate-spin text-white" />
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => avatarFileRef.current?.click()}
                  disabled={processingImage === "avatar"}
                  title="Change profile picture"
                  aria-label="Change profile picture"
                  className="absolute bottom-1 right-1 grid size-9 place-items-center rounded-full border-2 border-[#181a20] bg-white text-zinc-900 shadow-lg transition hover:scale-105 hover:bg-zinc-200"
                >
                  <Camera size={15} />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pb-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => avatarFileRef.current?.click()}
                  className={`${ghostBtn} h-8 gap-1.5 px-3 text-xs`}
                >
                  <ImagePlus size={13} />
                  Upload photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setUrlInput(
                      form.profilePicture.startsWith("https://")
                        ? form.profilePicture
                        : ""
                    );
                    setUrlModal("avatar");
                  }}
                  className={`${ghostBtn} h-8 gap-1.5 px-3 text-xs`}
                >
                  <Link2 size={13} />
                  Use URL
                </Button>
                {form.profilePicture && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => updateField("profilePicture", "")}
                    className="h-8 gap-1.5 rounded-xl border border-red-400/20 bg-red-500/10 px-3 text-xs text-red-300 hover:bg-red-500/20 hover:text-red-200"
                  >
                    <Trash2 size={13} />
                    Remove
                  </Button>
                )}
              </div>
            </div>

            {/* Preview Bio */}
            <div className="mt-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  {form.name || activeUser?.name || "Your Name"}
                </h2>
                {activeUser?.emailVerified && (
                  <BadgeCheck
                    size={18}
                    className="text-sky-400"
                    title="Verified email"
                  />
                )}
                {form.statusText && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    <Sparkles size={11} />
                    {form.statusText}
                  </span>
                )}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                {form.username && (
                  <span className="font-medium text-violet-300">
                    @{form.username.replace(/^@+/, "")}
                  </span>
                )}
                <span>{activeUser?.email || ""}</span>
              </div>

              {form.about && (
                <p className="mt-3 max-w-2xl whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                  {form.about}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-400">
                {form.location && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={13} className="text-zinc-500" />
                    {form.location}
                  </span>
                )}
                {form.website && (
                  <a
                    href={normalizeOptionalUrl(form.website)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                  >
                    <Globe size={13} />
                    {form.website.replace(/^https?:\/\//i, "")}
                    <ExternalLink size={11} />
                  </a>
                )}
                <span className="inline-flex items-center gap-1">
                  <CalendarDays size={13} className="text-zinc-500" />
                  Joined {formatDate(activeUser?.createdAt)}
                </span>
              </div>

              {socialItems.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {socialItems.map(({ key, label, Icon, value }) => (
                    <a
                      key={key}
                      href={normalizeOptionalUrl(value)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                    >
                      <Icon size={12} />
                      {label}
                    </a>
                  ))}
                </div>
              )}

              {/* Stats strip */}
              <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <Link
                  to="/agents"
                  className="rounded-2xl border border-white/10 bg-black/25 px-3.5 py-3 transition hover:border-white/20 hover:bg-white/[0.05]"
                >
                  <p className="text-lg font-semibold text-white">{stats.agents}</p>
                  <p className="text-[11px] text-zinc-400">Agents</p>
                </Link>
                <Link
                  to="/"
                  className="rounded-2xl border border-white/10 bg-black/25 px-3.5 py-3 transition hover:border-white/20 hover:bg-white/[0.05]"
                >
                  <p className="text-lg font-semibold text-white">
                    {stats.conversations}
                  </p>
                  <p className="text-[11px] text-zinc-400">Chats</p>
                </Link>
                <Link
                  to="/integrations"
                  className="rounded-2xl border border-white/10 bg-black/25 px-3.5 py-3 transition hover:border-white/20 hover:bg-white/[0.05]"
                >
                  <p className="text-lg font-semibold text-white">
                    {stats.integrations}
                  </p>
                  <p className="text-[11px] text-zinc-400">Connected Apps</p>
                </Link>
                <Link
                  to="/activity"
                  className="rounded-2xl border border-white/10 bg-black/25 px-3.5 py-3 transition hover:border-white/20 hover:bg-white/[0.05]"
                >
                  <p className="text-lg font-semibold text-white">{stats.actions}</p>
                  <p className="text-[11px] text-zinc-400">Tool Actions</p>
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Edit Profile Form */}
        <form onSubmit={handleSave} className="mt-5 space-y-5">
          {/* Identity & About */}
          <section className={`rounded-3xl p-5 sm:p-6 ${darkPanel}`}>
            <h3 className="text-sm font-semibold text-white">Identity &amp; About</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Your display name, handle, status, and short bio shown across Automate AI.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="profile-name" className="text-xs text-zinc-300">
                    Display Name
                  </Label>
                  <span className="text-[11px] text-zinc-500">
                    {form.name.length}/120
                  </span>
                </div>
                <Input
                  id="profile-name"
                  value={form.name}
                  onChange={(e) => updateField("name", e.target.value)}
                  maxLength={120}
                  placeholder="Your full name"
                  className={inputCls}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="profile-username" className="text-xs text-zinc-300">
                    Username
                  </Label>
                  <span className="text-[11px] text-zinc-500">
                    {form.username.length}/30
                  </span>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-zinc-500">
                    @
                  </span>
                  <Input
                    id="profile-username"
                    value={form.username}
                    onChange={(e) =>
                      updateField(
                        "username",
                        e.target.value.replace(/^@+/, "").toLowerCase()
                      )
                    }
                    maxLength={30}
                    placeholder="your_handle"
                    className={`${inputCls} pl-7 pr-8`}
                  />
                  {usernameStatus.state === "checking" && (
                    <Loader2
                      size={14}
                      className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-zinc-400"
                    />
                  )}
                  {usernameStatus.state === "available" && (
                    <Check
                      size={15}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-400"
                    />
                  )}
                  {(usernameStatus.state === "taken" ||
                    usernameStatus.state === "invalid") && (
                    <AlertCircle
                      size={15}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-red-400"
                    />
                  )}
                </div>
                {usernameStatus.message && (
                  <p
                    className={`text-[11px] ${
                      usernameStatus.state === "available"
                        ? "text-emerald-400"
                        : usernameStatus.state === "checking"
                          ? "text-zinc-400"
                          : "text-red-400"
                    }`}
                  >
                    {usernameStatus.message}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="profile-about" className="text-xs text-zinc-300">
                  About / Bio
                </Label>
                <span
                  className={`text-[11px] ${
                    form.about.length >= 150 ? "text-amber-300" : "text-zinc-500"
                  }`}
                >
                  {form.about.length}/160
                </span>
              </div>
              <Textarea
                id="profile-about"
                value={form.about}
                onChange={(e) => updateField("about", e.target.value)}
                maxLength={160}
                rows={3}
                placeholder="Tell people a bit about yourself, what you build, or your role..."
                className="rounded-xl border-white/10 bg-black/30 text-sm text-white placeholder:text-zinc-500 focus-visible:border-violet-400/60 focus-visible:ring-violet-400/20"
              />
            </div>

            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="profile-status" className="text-xs text-zinc-300">
                  Status Note (WhatsApp style)
                </Label>
                <span className="text-[11px] text-zinc-500">
                  {form.statusText.length}/80
                </span>
              </div>
              <Input
                id="profile-status"
                value={form.statusText}
                onChange={(e) => updateField("statusText", e.target.value)}
                maxLength={80}
                placeholder="e.g., Building AI workflows"
                className={inputCls}
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {STATUS_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateField("statusText", preset)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                      form.statusText === preset
                        ? "border-violet-400/50 bg-violet-500/20 text-violet-200"
                        : "border-white/10 bg-white/[0.03] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Details & Contact */}
          <section className={`rounded-3xl p-5 sm:p-6 ${darkPanel}`}>
            <h3 className="text-sm font-semibold text-white">Details &amp; Contact</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Optional details for your personal profile card and preferences.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-location" className="text-xs text-zinc-300">
                  Location
                </Label>
                <div className="relative">
                  <MapPin
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="profile-location"
                    value={form.location}
                    onChange={(e) => updateField("location", e.target.value)}
                    maxLength={80}
                    placeholder="City, Country"
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="profile-phone" className="text-xs text-zinc-300">
                  Phone Number
                </Label>
                <div className="relative">
                  <Phone
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="profile-phone"
                    value={form.phone}
                    onChange={(e) => updateField("phone", e.target.value)}
                    maxLength={24}
                    placeholder="+91 98765 43210"
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="profile-website" className="text-xs text-zinc-300">
                  Website / Portfolio
                </Label>
                <div className="relative">
                  <Globe
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="profile-website"
                    value={form.website}
                    onChange={(e) => updateField("website", e.target.value)}
                    maxLength={200}
                    placeholder="https://yoursite.com"
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="profile-timezone" className="text-xs text-zinc-300">
                  Timezone
                </Label>
                <div className="relative">
                  <Clock
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <select
                    id="profile-timezone"
                    value={form.timezone}
                    onChange={(e) => updateField("timezone", e.target.value)}
                    className="h-10 w-full rounded-xl border border-white/10 bg-black/30 pl-8 pr-3 text-sm text-white outline-none focus:border-violet-400/60"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz} className="bg-[#181a20] text-white">
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </section>

          {/* Social Links */}
          <section className={`rounded-3xl p-5 sm:p-6 ${darkPanel}`}>
            <h3 className="text-sm font-semibold text-white">Social Links</h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Connect links to your profiles on other platforms.
            </p>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="social-github" className="text-xs text-zinc-300">
                  GitHub
                </Label>
                <div className="relative">
                  <FaGithub
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="social-github"
                    value={form.socialLinks.github}
                    onChange={(e) => updateSocial("github", e.target.value)}
                    placeholder="https://github.com/username"
                    maxLength={200}
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="social-linkedin" className="text-xs text-zinc-300">
                  LinkedIn
                </Label>
                <div className="relative">
                  <FaLinkedin
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="social-linkedin"
                    value={form.socialLinks.linkedin}
                    onChange={(e) => updateSocial("linkedin", e.target.value)}
                    placeholder="https://linkedin.com/in/username"
                    maxLength={200}
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="social-twitter" className="text-xs text-zinc-300">
                  X (Twitter)
                </Label>
                <div className="relative">
                  <FaTwitter
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="social-twitter"
                    value={form.socialLinks.twitter}
                    onChange={(e) => updateSocial("twitter", e.target.value)}
                    placeholder="https://x.com/username"
                    maxLength={200}
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="social-instagram" className="text-xs text-zinc-300">
                  Instagram
                </Label>
                <div className="relative">
                  <FaInstagram
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    id="social-instagram"
                    value={form.socialLinks.instagram}
                    onChange={(e) => updateSocial("instagram", e.target.value)}
                    placeholder="https://instagram.com/username"
                    maxLength={200}
                    className={`${inputCls} pl-8`}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Read-only Account & Security */}
          <section className={`rounded-3xl p-5 sm:p-6 ${darkPanel}`}>
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Account &amp; Security</h3>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Read-only authentication metadata and session controls.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <p className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <Mail size={12} /> Email
                </p>
                <p className="mt-1 truncate text-xs font-medium text-white">
                  {activeUser?.email || "—"}
                </p>
                <p className="mt-0.5 text-[10px] text-sky-400">
                  {activeUser?.emailVerified ? "Verified" : "Unverified"}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <p className="text-[11px] text-zinc-400">Sign-in Method</p>
                <p className="mt-1 text-xs font-medium capitalize text-white">
                  {activeUser?.authProvider === "password"
                    ? "Email & Password"
                    : activeUser?.authProvider || "Google"}
                </p>
                <p className="mt-0.5 text-[10px] capitalize text-zinc-500">
                  Role: {activeUser?.role || "user"}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <p className="text-[11px] text-zinc-400">Last Login</p>
                <p className="mt-1 text-xs font-medium text-white">
                  {formatDate(activeUser?.lastLoginAt, { withTime: true })}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/25 p-3">
                <p className="text-[11px] text-zinc-400">Total Sign-ins</p>
                <p className="mt-1 text-xs font-medium text-white">
                  {activeUser?.loginCount || 1}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-white/10 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={handleLogOut}
                disabled={logoutBusy}
                className="h-9 gap-1.5 rounded-xl border border-red-400/25 bg-red-500/10 px-3.5 text-xs text-red-300 hover:bg-red-500/20 hover:text-red-200"
              >
                <LogOut size={14} /> Logout
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleLogOutAll}
                disabled={logoutBusy}
                className={`${ghostBtn} h-9 gap-1.5 px-3.5 text-xs text-zinc-300`}
              >
                <ShieldOff size={14} /> Logout all devices
              </Button>
            </div>
          </section>

          {/* Bottom Save Bar (always accessible when dirty, sticky on scroll) */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#14161b]/90 px-4 py-3 backdrop-blur-xl">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
              <p className="text-xs text-zinc-400">
                {isDirty ? (
                  <span className="text-amber-300">You have unsaved changes</span>
                ) : (
                  <span>All changes saved</span>
                )}
              </p>
              <div className="flex items-center gap-2">
                {isDirty && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleDiscard}
                    disabled={saving}
                    className={`${ghostBtn} h-9 px-3.5 text-xs`}
                  >
                    Discard
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={saving || !isDirty || usernameStatus.state === "taken" || usernameStatus.state === "invalid"}
                  className={`${whiteBtn} h-9 gap-1.5 px-4 text-xs font-medium disabled:opacity-45`}
                >
                  {saving ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save size={14} />
                      Save changes
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {/* Full-size avatar preview modal (WhatsApp style) */}
      {avatarPreviewOpen && form.profilePicture && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setAvatarPreviewOpen(false)}
        >
          <div
            className="relative max-w-md overflow-hidden rounded-3xl border border-white/15 bg-[#181a20] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={form.profilePicture}
              alt={form.name || "Profile photo"}
              referrerPolicy="no-referrer"
              className="aspect-square w-full max-w-[420px] object-cover"
            />
            <button
              type="button"
              onClick={() => setAvatarPreviewOpen(false)}
              className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
              aria-label="Close preview"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Image URL modal */}
      {urlModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setUrlModal(null)}
        >
          <div
            className={`w-full max-w-md rounded-3xl p-5 ${darkPanel} bg-[#181a20]/95`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-white">
                {urlModal === "avatar"
                  ? "Set profile picture URL"
                  : "Set cover banner URL"}
              </h4>
              <button
                type="button"
                onClick={() => setUrlModal(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X size={15} />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Paste a direct public <code className="text-zinc-300">https://</code> image URL.
            </p>
            <Input
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com/photo.jpg"
              className={`${inputCls} mt-3`}
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUrlModal(null)}
                className={`${ghostBtn} h-9 px-3.5 text-xs`}
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleApplyImageUrl}
                className={`${whiteBtn} h-9 px-4 text-xs font-medium`}
              >
                Apply image
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Profile;
