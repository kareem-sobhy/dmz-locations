// =====================================================================
//  DMZ Locations — online settings
// =====================================================================
//  While FIREBASE_CONFIG is null, the app runs in DEMO MODE:
//  points are saved only on this one device/browser.
//
//  To share your points with everyone, follow README.md:
//   1. Create a free Firebase project and paste its config below.
//   2. Put your Google email(s) in ADMIN_EMAILS (they become admin on first sign-in).
//   3. Put the same email(s) in bootstrapAdmin() in firestore.rules.
// =====================================================================

// Firebase project "DMZ project" (dmz-project-45e26). The apiKey is not a secret;
// firestore.rules decide who may edit.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCq-WvvpM7E3C6BRmQsWtc2mgnL9du4wIY",
  authDomain: "dmz-project-45e26.firebaseapp.com",
  projectId: "dmz-project-45e26",
  storageBucket: "dmz-project-45e26.firebasestorage.app",
  messagingSenderId: "572911194644",
  appId: "1:572911194644:web:eaaef833b70a200e294d01"
};

// Google accounts that become admin the first time they sign in. Admins create everyone else
// (username + password) in the Dashboard.
// Keep this list the same as bootstrapAdmin() in firestore.rules.
window.ADMIN_EMAILS = [
  "astronicinstrumentationvalue@gmail.com",
];
