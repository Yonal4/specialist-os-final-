import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  Button,
  GlassCard,
  Input,
  SkeletonCard,
  StatusPill,
  StatusTag,
} from '../components/ui';
import { useAuth } from '../contexts/AuthContext';

function AuthLayout({
  badge,
  badgeStatus = 'ok',
  title,
  subtitle,
  children,
}: {
  badge?: string;
  badgeStatus?: 'ok' | 'wa' | 'off';
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '28px 16px',
      }}
    >
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            marginBottom: 22,
          }}
        >
          <i className="sos-logo-mark" aria-hidden="true">
            ✦
          </i>
          <div>
            <div style={{ fontWeight: 800, fontSize: 19, color: 'var(--t)', lineHeight: 1.15 }}>
              Specialist OS
            </div>
            <div style={{ fontSize: 11, fontWeight: 500, color: 'var(--t2)' }}>
              Your AI workforce
            </div>
          </div>
        </div>

        <GlassCard style={{ padding: '28px 26px' }}>
          {badge && (
            <div style={{ marginBottom: 14 }}>
              <StatusTag status={badgeStatus} label={badge} />
            </div>
          )}

          <h1
            style={{
              fontSize: 24,
              fontWeight: 800,
              letterSpacing: '-0.02em',
              margin: 0,
              color: 'var(--t)',
            }}
          >
            {title}
          </h1>
          <p className="sub" style={{ margin: '6px 0 20px' }}>
            {subtitle}
          </p>

          {children}
        </GlassCard>

        <footer
          style={{
            marginTop: 18,
            textAlign: 'center',
            fontSize: 12,
            lineHeight: 1.5,
            color: 'var(--t2)',
          }}
        >
          Specialist OS — AI-powered specialist management platform for AI agents, workflows,
          document intelligence, and human approvals.
        </footer>
      </div>
    </main>
  );
}

function AuthBanner({
  type,
  message,
}: {
  type: 'error' | 'success' | 'info';
  message: string;
}) {
  const styles =
    type === 'error'
      ? {
          bg: 'rgba(239, 68, 68, 0.08)',
          border: '1px solid rgba(239, 68, 68, 0.25)',
          color: '#b91c1c',
          icon: <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />,
        }
      : type === 'success'
      ? {
          bg: 'rgba(34, 197, 94, 0.1)',
          border: '1px solid rgba(34, 197, 94, 0.28)',
          color: '#15803d',
          icon: <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />,
        }
      : {
          bg: 'rgba(112, 71, 245, 0.08)',
          border: '1px solid rgba(112, 71, 245, 0.24)',
          color: 'var(--p)',
          icon: <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 1 }} />,
        };

  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      style={{
        display: 'flex',
        gap: 9,
        alignItems: 'flex-start',
        padding: '11px 13px',
        borderRadius: 14,
        background: styles.bg,
        border: styles.border,
        color: styles.color,
        fontSize: 13,
        lineHeight: 1.45,
        marginBottom: 16,
      }}
    >
      {styles.icon}
      <span
        style={{
          minWidth: 0,
          flex: 1,
          overflowWrap: 'anywhere',
          wordBreak: 'break-word',
        }}
      >
        {message}
      </span>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.25 0-6.01-2.19-6.99-5.15H1.01v3.14C3.05 21.2 7.21 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.01 14.02c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.16H1.01C.37 7.45 0 8.9 0 10.42v2.48c0 1.52.37 2.97 1.01 4.26l4-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.79 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.01 6.86l4 3.14c.98-2.96 3.74-5.25 6.99-5.25z"
      />
    </svg>
  );
}

function AuthDivider({ label = 'or continue with email' }: { label?: string }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        margin: '16px 0',
        color: 'var(--t2)',
        fontSize: 12,
      }}
    >
      <div style={{ flex: 1, height: 1, background: 'rgba(119, 122, 150, 0.18)' }} />
      <span>{label}</span>
      <div style={{ flex: 1, height: 1, background: 'rgba(119, 122, 150, 0.18)' }} />
    </div>
  );
}

export function AuthLoadingScreen() {
  return (
    <AuthLayout
      title="Restoring your workspace"
      subtitle="Checking your encrypted session and verification status…"
    >
      <div style={{ marginBottom: 14 }}>
        <StatusPill label="Securing connection" />
      </div>
      <SkeletonCard lines={4} />
    </AuthLayout>
  );
}

function LoginView() {
  const {
    signInWithEmail,
    signInWithGoogle,
    setAuthRoute,
    authError,
    clearAuthError,
    isActionLoading,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorToDisplay = localError || authError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    if (!email.trim() || !email.includes('@')) {
      setLocalError('Please enter a valid work email address.');
      return;
    }
    if (!password) {
      setLocalError('Please enter your password.');
      return;
    }

    try {
      await signInWithEmail({ email, password });
    } catch {
      // Handled by AuthContext authError
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to access your Specialist OS AI workspace."
    >
      {errorToDisplay && <AuthBanner type="error" message={errorToDisplay} />}

      <Button
        variant="outline"
        onClick={() => {
          setLocalError(null);
          void signInWithGoogle().catch(() => {});
        }}
        disabled={isActionLoading}
        style={{ width: '100%', padding: '11px 18px' }}
      >
        <GoogleIcon />
        Continue with Google
      </Button>

      <AuthDivider />

      <form onSubmit={handleSubmit} className="stack" style={{ gap: 14 }} noValidate>
        <Input
          label="Work email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          leftIcon={<Mail size={16} />}
          disabled={isActionLoading}
          required
        />

        <div>
          <Input
            label="Password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            disabled={isActionLoading}
            rightElement={
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: 'var(--t2)',
                  cursor: 'pointer',
                  padding: 2,
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
            required
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
            <a
              href="/#forgot-password"
              onClick={(e) => {
                e.preventDefault();
                setAuthRoute('forgot-password');
              }}
              style={{
                color: 'var(--p)',
                fontSize: 12,
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              Forgot password?
            </a>
          </div>
        </div>

        <Button
          type="submit"
          loading={isActionLoading}
          style={{ width: '100%', padding: '12px 18px', marginTop: 4 }}
        >
          Sign in
        </Button>
      </form>

      <div
        style={{
          marginTop: 20,
          textAlign: 'center',
          fontSize: 13,
          color: 'var(--t2)',
        }}
      >
        New to Specialist OS?{' '}
        <a
          href="/#signup"
          onClick={(e) => {
            e.preventDefault();
            setAuthRoute('signup');
          }}
          style={{
            color: 'var(--p)',
            fontWeight: 700,
            fontSize: 13,
            textDecoration: 'none',
          }}
        >
          Create an account
        </a>
      </div>
    </AuthLayout>
  );
}

function SignupView() {
  const {
    signUpWithEmail,
    signInWithGoogle,
    setAuthRoute,
    authError,
    clearAuthError,
    isActionLoading,
  } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const errorToDisplay = localError || authError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    if (displayName.trim().length < 2) {
      setLocalError('Please enter your full name.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setLocalError('Please enter a valid work email address.');
      return;
    }
    if (password.length < 8) {
      setLocalError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    try {
      await signUpWithEmail({ displayName, email, password });
    } catch {
      // Handled by AuthContext authError
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Get started with Specialist OS for your organization."
    >
      {errorToDisplay && <AuthBanner type="error" message={errorToDisplay} />}

      <Button
        variant="outline"
        onClick={() => {
          setLocalError(null);
          void signInWithGoogle().catch(() => {});
        }}
        disabled={isActionLoading}
        style={{ width: '100%', padding: '11px 18px' }}
      >
        <GoogleIcon />
        Sign up with Google
      </Button>

      <AuthDivider />

      <form onSubmit={handleSubmit} className="stack" style={{ gap: 14 }} noValidate>
        <Input
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="Jordan Patel"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          leftIcon={<User size={16} />}
          disabled={isActionLoading}
          required
        />

        <Input
          label="Work email"
          type="email"
          autoComplete="email"
          placeholder="jordan@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          leftIcon={<Mail size={16} />}
          disabled={isActionLoading}
          required
        />

        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          hint="Use 8 or more characters with a mix of letters and numbers."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          leftIcon={<Lock size={16} />}
          disabled={isActionLoading}
          rightElement={
            <button
              type="button"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((prev) => !prev)}
              style={{
                border: 0,
                background: 'transparent',
                color: 'var(--t2)',
                cursor: 'pointer',
                padding: 2,
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          }
          required
        />

        <Input
          label="Confirm password"
          type={showPassword ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="Re-enter your password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          leftIcon={<Lock size={16} />}
          disabled={isActionLoading}
          required
        />

        <Button
          type="submit"
          loading={isActionLoading}
          style={{ width: '100%', padding: '12px 18px', marginTop: 4 }}
        >
          Create account
        </Button>
      </form>

      <div
        style={{
          marginTop: 20,
          textAlign: 'center',
          fontSize: 13,
          color: 'var(--t2)',
        }}
      >
        Already have an account?{' '}
        <a
          href="/#login"
          onClick={(e) => {
            e.preventDefault();
            setAuthRoute('login');
          }}
          style={{
            color: 'var(--p)',
            fontWeight: 700,
            fontSize: 13,
            textDecoration: 'none',
          }}
        >
          Sign in
        </a>
      </div>
    </AuthLayout>
  );
}

function ForgotPasswordView() {
  const {
    requestPasswordReset,
    setAuthRoute,
    authError,
    clearAuthError,
    isActionLoading,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const errorToDisplay = localError || authError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    if (!email.trim() || !email.includes('@')) {
      setLocalError('Please enter the email address associated with your account.');
      return;
    }

    try {
      await requestPasswordReset(email);
      setSent(true);
    } catch {
      // Error surfaced via authError
    }
  };

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="Enter your work email and we'll send a time-limited reset link."
    >
      {errorToDisplay && <AuthBanner type="error" message={errorToDisplay} />}

      {sent ? (
        <div className="stack" style={{ gap: 14 }}>
          <AuthBanner
            type="success"
            message={`If an account exists for ${email.trim()}, a secure password reset link has been sent. Check your inbox and spam folder.`}
          />
          <Button
            onClick={() => setAuthRoute('reset-password')}
            style={{ width: '100%', padding: '11px 18px' }}
          >
            <KeyRound size={15} />
            Enter reset code manually
          </Button>
          <Button
            variant="outline"
            onClick={() => setAuthRoute('login')}
            style={{ width: '100%', padding: '11px 18px' }}
          >
            <ArrowLeft size={15} />
            Back to sign in
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="stack" style={{ gap: 14 }} noValidate>
          <Input
            label="Work email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            leftIcon={<Mail size={16} />}
            disabled={isActionLoading}
            required
          />

          <Button
            type="submit"
            loading={isActionLoading}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            Send reset link
          </Button>

          <Button
            variant="outline"
            onClick={() => setAuthRoute('login')}
            disabled={isActionLoading}
            style={{ width: '100%', padding: '11px 18px' }}
          >
            <ArrowLeft size={15} />
            Back to sign in
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

function ResetPasswordView() {
  const {
    actionCode,
    verifyResetCode,
    confirmPasswordResetWithCode,
    setAuthRoute,
    authError,
    clearAuthError,
    isActionLoading,
  } = useAuth();

  const [codeInput, setCodeInput] = useState(actionCode || '');
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let active = true;
    if (actionCode) {
      verifyResetCode(actionCode)
        .then((email) => {
          if (active) setVerifiedEmail(email);
        })
        .catch(() => {
          // Handled via authError
        });
    }
    return () => {
      active = false;
    };
  }, [actionCode, verifyResetCode]);

  const errorToDisplay = localError || authError;

  const handleVerifyManualCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    if (!codeInput.trim()) {
      setLocalError('Please paste the reset code from your email.');
      return;
    }
    try {
      const email = await verifyResetCode(codeInput.trim());
      setVerifiedEmail(email);
    } catch {
      // Handled via authError
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    if (newPassword.length < 8) {
      setLocalError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    try {
      await confirmPasswordResetWithCode(codeInput.trim(), newPassword);
      setCompleted(true);
    } catch {
      // Handled via authError
    }
  };

  return (
    <AuthLayout
      badge={completed ? 'Password updated' : 'Time-limited reset'}
      badgeStatus={completed ? 'ok' : 'wa'}
      title={completed ? 'Password updated' : 'Set a new password'}
      subtitle={
        completed
          ? 'Your password has been changed securely.'
          : verifiedEmail
          ? `Choose a strong new password for ${verifiedEmail}.`
          : 'Confirm your password reset code to set a new password.'
      }
    >
      {errorToDisplay && <AuthBanner type="error" message={errorToDisplay} />}

      {completed ? (
        <div className="stack" style={{ gap: 14 }}>
          <AuthBanner
            type="success"
            message="You can now sign in to Specialist OS with your new password."
          />
          <Button
            onClick={() => setAuthRoute('login')}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            Continue to sign in
          </Button>
        </div>
      ) : !verifiedEmail ? (
        <form onSubmit={handleVerifyManualCode} className="stack" style={{ gap: 14 }}>
          <Input
            label="Reset code"
            type="text"
            placeholder="Paste reset code from your email"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            leftIcon={<KeyRound size={16} />}
            disabled={isActionLoading}
            required
          />
          <Button
            type="submit"
            loading={isActionLoading}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            Verify reset code
          </Button>
          <Button
            variant="outline"
            onClick={() => setAuthRoute('forgot-password')}
            disabled={isActionLoading}
            style={{ width: '100%', padding: '11px 18px' }}
          >
            Request a new reset link
          </Button>
        </form>
      ) : (
        <form onSubmit={handleResetSubmit} className="stack" style={{ gap: 14 }} noValidate>
          <Input
            label="New password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            disabled={isActionLoading}
            rightElement={
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: 'var(--t2)',
                  cursor: 'pointer',
                  padding: 2,
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            }
            required
          />

          <Input
            label="Confirm new password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            placeholder="Re-enter your new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            leftIcon={<Lock size={16} />}
            disabled={isActionLoading}
            required
          />

          <Button
            type="submit"
            loading={isActionLoading}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

function VerifyEmailView() {
  const {
    user,
    actionCode,
    verifyEmailWithCode,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    setAuthRoute,
    authError,
    clearAuthError,
    isActionLoading,
  } = useAuth();

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [codeVerified, setCodeVerified] = useState(false);

  useEffect(() => {
    let active = true;
    if (actionCode) {
      verifyEmailWithCode(actionCode)
        .then(() => {
          if (active) {
            setCodeVerified(true);
            setStatusMessage('Your email has been verified successfully.');
          }
        })
        .catch(() => {
          // Handled via authError
        });
    }
    return () => {
      active = false;
    };
  }, [actionCode, verifyEmailWithCode]);

  const handleCheckVerification = async () => {
    clearAuthError();
    setStatusMessage(null);
    try {
      const verified = await refreshVerificationStatus();
      if (!verified) {
        setStatusMessage(
          'Your email is not verified yet. Please click the verification link in your inbox and try again.'
        );
      }
    } catch {
      // Handled via authError
    }
  };

  const handleResend = async () => {
    clearAuthError();
    setStatusMessage(null);
    try {
      await resendVerificationEmail();
      setStatusMessage(
        `Verification email sent to ${user?.email || 'your email address'}. Check your inbox and spam folder.`
      );
    } catch {
      // Handled via authError
    }
  };

  return (
    <AuthLayout
      badge={codeVerified ? 'Email verified' : 'Verification pending'}
      badgeStatus={codeVerified ? 'ok' : 'wa'}
      title={codeVerified ? 'Email verified' : 'Verify your email address'}
      subtitle={
        user?.email
          ? `We sent a verification link to ${user.email}.`
          : 'Confirm your email address to activate your Specialist OS account.'
      }
    >
      {authError && <AuthBanner type="error" message={authError} />}
      {statusMessage && (
        <AuthBanner type={codeVerified ? 'success' : 'info'} message={statusMessage} />
      )}

      {codeVerified && !user ? (
        <Button
          onClick={() => setAuthRoute('login')}
          style={{ width: '100%', padding: '12px 18px' }}
        >
          Sign in to Specialist OS
        </Button>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <Button
            onClick={handleCheckVerification}
            loading={isActionLoading}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            <RefreshCw size={15} />
            I&apos;ve verified my email
          </Button>

          {user && (
            <Button
              variant="outline"
              onClick={handleResend}
              disabled={isActionLoading}
              style={{ width: '100%', padding: '11px 18px' }}
            >
              <Mail size={15} />
              Resend verification email
            </Button>
          )}

          <Button
            variant="outline"
            onClick={() => {
              if (user) {
                void logout();
              } else {
                setAuthRoute('login');
              }
            }}
            disabled={isActionLoading}
            style={{ width: '100%', padding: '11px 18px' }}
          >
            <LogOut size={15} />
            {user ? 'Sign out & use another account' : 'Back to sign in'}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}

function SessionExpiredView() {
  const { acknowledgeSessionExpired, setAuthRoute, isActionLoading } = useAuth();

  return (
    <AuthLayout
      badge="Session expired"
      badgeStatus="wa"
      title="Your session has expired"
      subtitle="For your workspace security, you were signed out after your session time limit elapsed."
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: 14,
          borderRadius: 16,
          background: 'rgba(255, 255, 255, 0.72)',
          border: '1px solid var(--bd)',
          marginBottom: 18,
          fontSize: 13,
          color: 'var(--t2)',
          lineHeight: 1.5,
        }}
      >
        <Clock size={18} style={{ color: 'var(--p)', flexShrink: 0 }} />
        <span>
          Sign in again to start a fresh encrypted session and return to your Specialist OS workspace.
        </span>
      </div>

      <div className="stack" style={{ gap: 12 }}>
        <Button
          onClick={() => {
            void acknowledgeSessionExpired();
          }}
          loading={isActionLoading}
          style={{ width: '100%', padding: '12px 18px' }}
        >
          Sign in again
        </Button>

        <Button
          variant="outline"
          onClick={() => {
            void acknowledgeSessionExpired().then(() => setAuthRoute('forgot-password'));
          }}
          disabled={isActionLoading}
          style={{ width: '100%', padding: '11px 18px' }}
        >
          Forgot password?
        </Button>
      </div>
    </AuthLayout>
  );
}

export function AuthRouter() {
  const { authStatus, authRoute } = useAuth();

  if (authStatus === 'loading') {
    return <AuthLoadingScreen />;
  }

  if (authStatus === 'session-expired' || authRoute === 'session-expired') {
    return <SessionExpiredView />;
  }

  if (authStatus === 'unverified' || authRoute === 'verify-email') {
    return <VerifyEmailView />;
  }

  switch (authRoute) {
    case 'signup':
      return <SignupView />;
    case 'forgot-password':
      return <ForgotPasswordView />;
    case 'reset-password':
      return <ResetPasswordView />;
    case 'login':
    default:
      return <LoginView />;
  }
}
