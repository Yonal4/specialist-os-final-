import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  applyActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User as FirebaseUser,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { ApiClientError, apiClient, setSessionExpiredListener } from '../lib/api';
import {
  auth,
  googleAuthProvider,
  listUserSessionsFromFirestore,
  recordUserSessionInFirestore,
  syncUserProfileToFirestore,
  updateFirestoreSessionStatus,
} from '../lib/firebase';
import type {
  AuthRouteId,
  AuthStatus,
  AuthUser,
  UserSessionView,
} from '../types';

interface AuthContextValue {
  user: AuthUser | null;
  sessionId: string | null;
  authStatus: AuthStatus;
  authRoute: AuthRouteId;
  actionCode: string | null;
  authError: string | null;
  isActionLoading: boolean;
  firebaseProjectId: string;
  setAuthRoute: (route: AuthRouteId) => void;
  clearAuthError: () => void;
  signUpWithEmail: (params: {
    displayName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  signInWithEmail: (params: { email: string; password: string }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  verifyEmailWithCode: (oobCode: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  verifyResetCode: (oobCode: string) => Promise<string>;
  confirmPasswordResetWithCode: (oobCode: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  acknowledgeSessionExpired: () => Promise<void>;
  listSessions: () => Promise<UserSessionView[]>;
  revokeSession: (targetSessionId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function getDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let browser = 'Browser';
  if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/') && !ua.includes('Edg/')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/') && !ua.includes('Chrome/')) browser = 'Safari';

  let os = 'Desktop';
  if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('Mac OS X')) os = 'macOS';
  else if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Linux')) os = 'Linux';

  return `${browser} on ${os}`;
}

function mapFirebaseUser(fbUser: FirebaseUser, overrideDisplayName?: string): AuthUser {
  const providerId = fbUser.providerData[0]?.providerId || 'password';
  const email = fbUser.email || '';
  return {
    uid: fbUser.uid,
    email,
    displayName:
      overrideDisplayName ||
      fbUser.displayName ||
      (email ? email.split('@')[0] : 'Specialist User'),
    emailVerified: fbUser.emailVerified,
    authProvider: providerId === 'google.com' ? 'google.com' : 'password',
  };
}

function formatAuthError(error: unknown, projectId: string): string {
  if (error instanceof ApiClientError) {
    if (error.code === 'RATE_LIMIT_EXCEEDED') {
      return 'Too many authentication attempts. Please wait a minute and try again.';
    }
    if (error.code === 'SESSION_EXPIRED') {
      return 'Your session has expired. Please sign in again.';
    }
    return error.message;
  }

  const fbCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  switch (fbCode) {
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with letters and numbers.';
    case 'auth/too-many-requests':
      return 'Too many attempts detected. Please wait a few minutes before trying again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact your workspace administrator.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups and try again.';
    case 'auth/expired-action-code':
      return 'This verification or password reset link has expired. Request a fresh link.';
    case 'auth/invalid-action-code':
      return 'This link is invalid or has already been used. Request a new one.';
    case 'auth/network-request-failed':
      return 'Network error reaching authentication service. Check your connection and retry.';
    case 'auth/operation-not-allowed':
      return `Email/Password sign-in is disabled in Firebase Console for project "${projectId}". Use Google sign-in above, or enable Email/Password under Authentication > Sign-in method in Firebase Console.`;
    default:
      if (error instanceof Error && error.message) {
        if (error.message.startsWith('{')) {
          try {
            const parsed = JSON.parse(error.message) as {
              error?: string;
              operationType?: string;
            };
            if (typeof parsed.error === 'string' && parsed.error.length > 0) {
              if (parsed.error.includes('the client is offline')) {
                return 'Unable to reach your workspace database because the Firestore client is offline. Please refresh or check your connection.';
              }
              return `Workspace sync failed (${parsed.operationType || 'write'}): ${parsed.error}`;
            }
          } catch {
            // Fall through to raw message
          }
        }
        return error.message;
      }
      return 'Authentication failed. Please try again.';
  }
}

function parseInitialAuthUrl(): { route: AuthRouteId | null; oobCode: string | null } {
  if (typeof window === 'undefined') return { route: null, oobCode: null };

  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  const oobCode = params.get('oobCode');

  if (mode === 'resetPassword' && oobCode) {
    return { route: 'reset-password', oobCode };
  }
  if (mode === 'verifyEmail' && oobCode) {
    return { route: 'verify-email', oobCode };
  }

  const hash = window.location.hash.replace(/^#/, '');
  if (
    hash === 'login' ||
    hash === 'signup' ||
    hash === 'forgot-password' ||
    hash === 'reset-password' ||
    hash === 'verify-email' ||
    hash === 'session-expired'
  ) {
    return { route: hash, oobCode: null };
  }

  return { route: null, oobCode: null };
}

async function sendVerificationSafely(fbUser: FirebaseUser): Promise<void> {
  try {
    await sendEmailVerification(fbUser, {
      url: `${window.location.origin}/#verify-email`,
    });
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri'
    ) {
      await sendEmailVerification(fbUser);
      return;
    }
    throw err;
  }
}

async function sendPasswordResetSafely(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email, {
      url: `${window.location.origin}/#login`,
    });
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri'
    ) {
      await sendPasswordResetEmail(auth, email);
      return;
    }
    throw err;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const initialUrl = useRef(parseInitialAuthUrl());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading');
  const [authRoute, setAuthRouteState] = useState<AuthRouteId>(
    initialUrl.current.route || 'login'
  );
  const [actionCode, setActionCode] = useState<string | null>(
    initialUrl.current.oobCode
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [isActionLoading, setIsActionLoading] = useState(false);

  const activeFlowRef = useRef(false);
  const explicitLogoutRef = useRef(false);
  const projectId = firebaseConfig.projectId;

  const setAuthRoute = useCallback((route: AuthRouteId) => {
    setAuthError(null);
    setAuthRouteState(route);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const establishSession = useCallback(
    async (fbUser: FirebaseUser, overrideDisplayName?: string): Promise<AuthUser> => {
      const idToken = await fbUser.getIdToken(true);
      const deviceLabel = getDeviceLabel();
      const sessionRes = await apiClient.auth.createSession(idToken, {
        deviceLabel,
      });

      const mappedUser = mapFirebaseUser(fbUser, overrideDisplayName);
      setUser(mappedUser);
      setSessionId(sessionRes.session.id);

      // Sync user profile and session metadata to Firestore in compliance with rules
      await syncUserProfileToFirestore(mappedUser);
      await recordUserSessionInFirestore(mappedUser.uid, {
        id: sessionRes.session.id,
        deviceLabel: sessionRes.session.deviceLabel,
        expiresAt: sessionRes.session.expiresAt,
      });

      if (mappedUser.emailVerified) {
        setAuthStatus('authenticated');
      } else {
        setAuthStatus('unverified');
        setAuthRouteState('verify-email');
      }

      return mappedUser;
    },
    []
  );

  useEffect(() => {
    setSessionExpiredListener(() => {
      setSessionId(null);
      setAuthStatus('session-expired');
      setAuthRouteState('session-expired');
      setAuthError('Your session has expired. Please sign in again.');
    });
    return () => setSessionExpiredListener(null);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (activeFlowRef.current) {
        return;
      }

      if (!fbUser) {
        setUser(null);
        setSessionId(null);
        if (explicitLogoutRef.current) {
          explicitLogoutRef.current = false;
          setAuthStatus('unauthenticated');
          setAuthRouteState('login');
          return;
        }

        // Check if browser holds an expired server session cookie
        try {
          await apiClient.auth.getMe();
        } catch (err) {
          if (err instanceof ApiClientError && err.code === 'SESSION_EXPIRED') {
            setAuthStatus('session-expired');
            setAuthRouteState('session-expired');
            return;
          }
        }

        setAuthStatus('unauthenticated');
        if (initialUrl.current.route && initialUrl.current.route !== 'session-expired') {
          setAuthRouteState(initialUrl.current.route);
        }
        return;
      }

      try {
        // If URL has an email action (reset password / verify email), let user complete it
        if (
          initialUrl.current.oobCode &&
          (initialUrl.current.route === 'reset-password' ||
            initialUrl.current.route === 'verify-email')
        ) {
          setUser(mapFirebaseUser(fbUser));
          setAuthStatus('unauthenticated');
          setAuthRouteState(initialUrl.current.route);
          return;
        }

        try {
          const me = await apiClient.auth.getMe();
          if (me.user.uid === fbUser.uid) {
            const mapped = mapFirebaseUser(fbUser);
            setUser(mapped);
            setSessionId(me.sessionId);
            await syncUserProfileToFirestore(mapped);
            setAuthStatus(mapped.emailVerified ? 'authenticated' : 'unverified');
            if (!mapped.emailVerified) {
              setAuthRouteState('verify-email');
            }
            return;
          }
        } catch (err) {
          if (err instanceof ApiClientError && err.code === 'SESSION_EXPIRED') {
            setUser(mapFirebaseUser(fbUser));
            setSessionId(null);
            setAuthStatus('session-expired');
            setAuthRouteState('session-expired');
            return;
          }
          // Otherwise no active server cookie yet; establish one using Firebase ID token
        }

        await establishSession(fbUser);
      } catch (err) {
        setAuthError(formatAuthError(err, projectId));
        setAuthStatus('unauthenticated');
      }
    });

    return () => unsubscribe();
  }, [establishSession, projectId]);

  const signUpWithEmail = useCallback(
    async ({
      displayName,
      email,
      password,
    }: {
      displayName: string;
      email: string;
      password: string;
    }) => {
      setIsActionLoading(true);
      setAuthError(null);
      activeFlowRef.current = true;
      try {
        const trimmedName = displayName.trim();
        const cred = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        await updateProfile(cred.user, { displayName: trimmedName });
        await sendVerificationSafely(cred.user);
        await establishSession(cred.user, trimmedName);
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        activeFlowRef.current = false;
        setIsActionLoading(false);
      }
    },
    [establishSession, projectId]
  );

  const signInWithEmail = useCallback(
    async ({ email, password }: { email: string; password: string }) => {
      setIsActionLoading(true);
      setAuthError(null);
      activeFlowRef.current = true;
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        await establishSession(cred.user);
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        activeFlowRef.current = false;
        setIsActionLoading(false);
      }
    },
    [establishSession, projectId]
  );

  const signInWithGoogle = useCallback(async () => {
    setIsActionLoading(true);
    setAuthError(null);
    activeFlowRef.current = true;
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      await establishSession(cred.user);
    } catch (err) {
      const message = formatAuthError(err, projectId);
      setAuthError(message);
      throw new Error(message);
    } finally {
      activeFlowRef.current = false;
      setIsActionLoading(false);
    }
  }, [establishSession, projectId]);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Sign in first to resend your verification email.');
    }
    setIsActionLoading(true);
    setAuthError(null);
    try {
      await sendVerificationSafely(auth.currentUser);
    } catch (err) {
      const message = formatAuthError(err, projectId);
      setAuthError(message);
      throw new Error(message);
    } finally {
      setIsActionLoading(false);
    }
  }, [projectId]);

  const refreshVerificationStatus = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) {
      throw new Error('No active account found. Please sign in again.');
    }
    setIsActionLoading(true);
    setAuthError(null);
    try {
      await auth.currentUser.reload();
      const refreshedUser = auth.currentUser;
      const idToken = await refreshedUser.getIdToken(true);

      let verified = refreshedUser.emailVerified;
      try {
        const res = await apiClient.auth.refreshVerification(idToken);
        verified = res.emailVerified;
      } catch (err) {
        if (err instanceof ApiClientError && err.code === 'UNAUTHORIZED') {
          await establishSession(refreshedUser);
          verified = refreshedUser.emailVerified;
        } else {
          throw err;
        }
      }

      const mapped = mapFirebaseUser(refreshedUser);
      mapped.emailVerified = verified;
      setUser(mapped);
      await syncUserProfileToFirestore(mapped);

      if (verified) {
        setAuthStatus('authenticated');
        if (window.location.hash === '#verify-email' || window.location.search.includes('oobCode=')) {
          window.history.replaceState(null, '', '/#dashboard');
        }
      }
      return verified;
    } catch (err) {
      const message = formatAuthError(err, projectId);
      setAuthError(message);
      throw new Error(message);
    } finally {
      setIsActionLoading(false);
    }
  }, [establishSession, projectId]);

  const verifyEmailWithCode = useCallback(
    async (oobCode: string) => {
      setIsActionLoading(true);
      setAuthError(null);
      try {
        await applyActionCode(auth, oobCode.trim());
        setActionCode(null);
        if (auth.currentUser) {
          await refreshVerificationStatus();
        }
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        setIsActionLoading(false);
      }
    },
    [projectId, refreshVerificationStatus]
  );

  const requestPasswordReset = useCallback(
    async (email: string) => {
      setIsActionLoading(true);
      setAuthError(null);
      try {
        await sendPasswordResetSafely(email.trim());
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        setIsActionLoading(false);
      }
    },
    [projectId]
  );

  const verifyResetCode = useCallback(
    async (oobCode: string): Promise<string> => {
      setIsActionLoading(true);
      setAuthError(null);
      try {
        return await verifyPasswordResetCode(auth, oobCode.trim());
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        setIsActionLoading(false);
      }
    },
    [projectId]
  );

  const confirmPasswordResetWithCode = useCallback(
    async (oobCode: string, newPassword: string) => {
      setIsActionLoading(true);
      setAuthError(null);
      try {
        await confirmPasswordReset(auth, oobCode.trim(), newPassword);
        setActionCode(null);
        if (window.location.search.includes('oobCode=')) {
          window.history.replaceState(null, '', '/#login');
        }
      } catch (err) {
        const message = formatAuthError(err, projectId);
        setAuthError(message);
        throw new Error(message);
      } finally {
        setIsActionLoading(false);
      }
    },
    [projectId]
  );

  const logout = useCallback(async () => {
    setIsActionLoading(true);
    setAuthError(null);
    explicitLogoutRef.current = true;
    try {
      const currentUid = user?.uid || auth.currentUser?.uid;
      const currentSid = sessionId;
      try {
        await apiClient.auth.logout();
      } catch {
        // Always complete Firebase client sign-out even if server call fails
      }
      if (currentUid && currentSid) {
        try {
          await updateFirestoreSessionStatus(currentUid, currentSid, 'revoked');
        } catch {
          // Non-fatal if session already revoked or token expired
        }
      }
      await signOut(auth);
      setUser(null);
      setSessionId(null);
      setAuthStatus('unauthenticated');
      setAuthRouteState('login');
      window.location.hash = 'login';
    } finally {
      setIsActionLoading(false);
    }
  }, [sessionId, user?.uid]);

  const acknowledgeSessionExpired = useCallback(async () => {
    setAuthError(null);
    explicitLogoutRef.current = true;
    try {
      await apiClient.auth.logout();
    } catch {
      // Ignore
    }
    if (auth.currentUser) {
      await signOut(auth);
    }
    setUser(null);
    setSessionId(null);
    setAuthStatus('unauthenticated');
    setAuthRouteState('login');
  }, []);

  const listSessions = useCallback(async (): Promise<UserSessionView[]> => {
    const serverRes = await apiClient.auth.listSessions();
    if (!user?.uid) {
      return serverRes.sessions;
    }

    // Combine authoritative active server sessions with persisted Firestore session history
    try {
      const firestoreSessions = await listUserSessionsFromFirestore(
        user.uid,
        sessionId
      );
      const merged = new Map<string, UserSessionView>();
      for (const fsSession of firestoreSessions) {
        merged.set(fsSession.id, fsSession);
      }
      for (const srvSession of serverRes.sessions) {
        merged.set(srvSession.id, srvSession);
      }
      return Array.from(merged.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    } catch {
      return serverRes.sessions;
    }
  }, [sessionId, user?.uid]);

  const revokeSession = useCallback(
    async (targetSessionId: string) => {
      if (targetSessionId === sessionId) {
        await logout();
        return;
      }
      await apiClient.auth.revokeSession(targetSessionId);
      if (user?.uid) {
        try {
          await updateFirestoreSessionStatus(user.uid, targetSessionId, 'revoked');
        } catch {
          // Ignore if Firestore doc wasn't created yet
        }
      }
    },
    [logout, sessionId, user?.uid]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        sessionId,
        authStatus,
        authRoute,
        actionCode,
        authError,
        isActionLoading,
        firebaseProjectId: projectId,
        setAuthRoute,
        clearAuthError,
        signUpWithEmail,
        signInWithEmail,
        signInWithGoogle,
        resendVerificationEmail,
        refreshVerificationStatus,
        verifyEmailWithCode,
        requestPasswordReset,
        verifyResetCode,
        confirmPasswordResetWithCode,
        logout,
        acknowledgeSessionExpired,
        listSessions,
        revokeSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
