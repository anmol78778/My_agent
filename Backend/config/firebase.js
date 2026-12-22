import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cert, getApps, initializeApp } from "firebase-admin/app";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const resolveServiceAccount = () => {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  }

  const candidates = [
    path.resolve(__dirname, "../serviceAccountKey.json"),
    path.resolve(__dirname, "../serviceAccountkey.json"),
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  }

  throw new Error(
    "Firebase service account key not found. Provide Backend/serviceAccountKey.json or FIREBASE_SERVICE_ACCOUNT_JSON."
  );
};

export const app =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({
        credential: cert(resolveServiceAccount()),
      });
