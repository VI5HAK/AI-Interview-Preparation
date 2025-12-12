/**
 * Firebase Configuration
 * This file initializes and exports the Firebase application instance
 * and Firestore database connection
 */

import { getApp, getApps, initializeApp } from "firebase/app";
import { getFirestore, initializeFirestore } from "firebase/firestore";

/**
 * Firebase Configuration Object
 * Contains all necessary Firebase configuration parameters
 * Loaded from environment variables for security
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Check if Firebase app already exists to avoid re-initialization
const apps = getApps();
const app = apps.length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with long polling fallback for better offline/network resilience
const db =
  apps.length > 0
    ? getFirestore(app)
    : initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
        useFetchStreams: false,
      });

export { db };
