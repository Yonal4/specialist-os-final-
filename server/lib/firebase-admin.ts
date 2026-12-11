import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);

export type IdTokenVerifier = (idToken: string) => Promise<DecodedIdToken>;

let customTokenVerifier: IdTokenVerifier | null = null;

export function setIdTokenVerifierForTesting(verifier: IdTokenVerifier | null): void {
  customTokenVerifier = verifier;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  if (customTokenVerifier) {
    return customTokenVerifier(idToken);
  }
  return adminAuth.verifyIdToken(idToken);
}
