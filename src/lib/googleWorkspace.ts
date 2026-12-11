import {
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import { auth, googleWorkspaceProvider } from './firebase';

// Short-lived Google Workspace access token stored strictly in JS memory.
// Never written to localStorage, sessionStorage, or Firestore.
let cachedGoogleWorkspaceToken: string | null = null;
let listenerInitialized = false;

export function ensureGoogleWorkspaceAuthListener(): void {
  if (listenerInitialized) return;
  listenerInitialized = true;
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedGoogleWorkspaceToken = null;
    }
  });
}

export function getCachedGoogleWorkspaceToken(): string | null {
  ensureGoogleWorkspaceAuthListener();
  return cachedGoogleWorkspaceToken;
}

export function clearCachedGoogleWorkspaceToken(): void {
  cachedGoogleWorkspaceToken = null;
}

export async function authorizeGoogleWorkspacePopup(): Promise<string> {
  ensureGoogleWorkspaceAuthListener();
  const currentUser = auth.currentUser;

  let result;
  if (currentUser) {
    const hasGoogleLinked = currentUser.providerData.some(
      (p) => p.providerId === 'google.com'
    );
    if (hasGoogleLinked) {
      result = await reauthenticateWithPopup(currentUser, googleWorkspaceProvider);
    } else {
      try {
        result = await linkWithPopup(currentUser, googleWorkspaceProvider);
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/provider-already-linked') {
          result = await reauthenticateWithPopup(currentUser, googleWorkspaceProvider);
        } else if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
          throw new Error(
            'This Google account is already linked to another Specialist OS sign-in. Sign in with Google to authorize Drive and Gmail for this account.'
          );
        } else {
          throw err;
        }
      }
    }
  } else {
    result = await signInWithPopup(auth, googleWorkspaceProvider);
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'Google authorization completed without returning a Workspace access token. Please try again.'
    );
  }

  cachedGoogleWorkspaceToken = credential.accessToken;
  return credential.accessToken;
}
