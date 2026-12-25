// Client-side image compression & safe resizing (zero external dependencies)

const ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const MAX_RAW_BYTES = 10 * 1024 * 1024; // 10 MB raw upload limit

const loadImageFromFile = (file) =>
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not read image file. Please try another image."));
    };
    img.src = objectUrl;
  });

const canvasToCompressedDataUrl = (canvas, preferredQuality = 0.84, maxChars = 320_000) => {
  const mimeCandidates = ["image/webp", "image/jpeg"];

  for (const mime of mimeCandidates) {
    let quality = preferredQuality;
    let dataUrl = canvas.toDataURL(mime, quality);

    // Confirm browser actually honored image/webp before using it
    if (mime === "image/webp" && !dataUrl.startsWith("data:image/webp")) {
      continue;
    }

    while (dataUrl.length > maxChars && quality > 0.45) {
      quality = Math.max(0.42, quality - 0.12);
      dataUrl = canvas.toDataURL(mime, quality);
    }

    if (dataUrl.length <= maxChars) {
      return dataUrl;
    }
  }

  throw new Error("Image is still too large after compression. Please pick a simpler image.");
};

/**
 * Resize and crop an uploaded image file to a crisp, lightweight base64 data URL.
 */
export async function processImageFile(
  file,
  {
    targetWidth = 320,
    targetHeight = 320,
    quality = 0.84,
    maxChars = 320_000,
    label = "Image",
  } = {}
) {
  if (!file) {
    throw new Error(`Please select a ${label.toLowerCase()} file.`);
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error(`${label} must be a JPG, PNG, or WebP image.`);
  }
  if (file.size > MAX_RAW_BYTES) {
    throw new Error(`${label} must be smaller than 10 MB.`);
  }

  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  if (!srcWidth || !srcHeight) {
    throw new Error("Invalid image dimensions.");
  }

  // Center-crop to match target aspect ratio (object-cover equivalent)
  const targetRatio = targetWidth / targetHeight;
  const srcRatio = srcWidth / srcHeight;

  let sx = 0;
  let sy = 0;
  let sw = srcWidth;
  let sh = srcHeight;

  if (srcRatio > targetRatio) {
    sw = srcHeight * targetRatio;
    sx = (srcWidth - sw) / 2;
  } else if (srcRatio < targetRatio) {
    sh = srcWidth / targetRatio;
    sy = (srcHeight - sh) / 2;
  }

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Your browser could not process this image.");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

  return canvasToCompressedDataUrl(canvas, quality, maxChars);
}

export const COVER_PRESETS = [
  {
    id: "preset:aurora",
    label: "Aurora",
    className:
      "bg-[radial-gradient(ellipse_at_20%_20%,#4f46e5_0%,transparent_55%),radial-gradient(ellipse_at_80%_70%,#0ea5e9_0%,transparent_55%),linear-gradient(135deg,#111827_0%,#1e1b4b_100%)]",
  },
  {
    id: "preset:midnight",
    label: "Midnight",
    className:
      "bg-[radial-gradient(ellipse_at_70%_20%,#334155_0%,transparent_55%),linear-gradient(135deg,#09090b_0%,#18181b_50%,#0f172a_100%)]",
  },
  {
    id: "preset:ocean",
    label: "Ocean",
    className:
      "bg-[radial-gradient(ellipse_at_15%_80%,#0284c7_0%,transparent_55%),radial-gradient(ellipse_at_85%_15%,#0d9488_0%,transparent_55%),linear-gradient(135deg,#082f49_0%,#0f172a_100%)]",
  },
  {
    id: "preset:sunset",
    label: "Sunset",
    className:
      "bg-[radial-gradient(ellipse_at_20%_25%,#ea580c_0%,transparent_55%),radial-gradient(ellipse_at_80%_75%,#db2777_0%,transparent_55%),linear-gradient(135deg,#1f1024_0%,#2d121c_100%)]",
  },
  {
    id: "preset:emerald",
    label: "Emerald",
    className:
      "bg-[radial-gradient(ellipse_at_25%_30%,#059669_0%,transparent_55%),radial-gradient(ellipse_at_85%_80%,#0891b2_0%,transparent_55%),linear-gradient(135deg,#022c22_0%,#0f172a_100%)]",
  },
  {
    id: "preset:graphite",
    label: "Graphite",
    className:
      "bg-[radial-gradient(ellipse_at_50%_0%,#52525b_0%,transparent_65%),linear-gradient(180deg,#18181b_0%,#09090b_100%)]",
  },
];

export const getCoverPresetClass = (coverPhoto) => {
  if (!coverPhoto) return COVER_PRESETS[0].className;
  const found = COVER_PRESETS.find((preset) => preset.id === coverPhoto);
  return found ? found.className : COVER_PRESETS[0].className;
};

export const isCoverImageUrl = (coverPhoto) =>
  Boolean(coverPhoto && !coverPhoto.startsWith("preset:"));
