import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: "automationai-bd16d.firebaseapp.com",
  projectId: "automationai-bd16d",
  storageBucket: "automationai-bd16d.firebasestorage.app",
  messagingSenderId: "195759383824",
  appId: "1:195759383824:web:e25b6191a05981f01db195",
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
// Always let users choose which Google account to sign in with
googleProvider.setCustomParameters({ prompt: "select_account" });
