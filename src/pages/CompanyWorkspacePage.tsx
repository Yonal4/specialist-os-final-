import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Globe,
  Mail,
  MapPin,
  Palette,
  Phone,
  Plus,
  Settings,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  Button,
  EmptyState,
  GlassCard,
  Input,
  Modal,
  PageHeader,
  ProgressBar,
  SkeletonCard,
  StatusTag,
} from '../components/ui';
import { CompanyLogoMark } from '../components/workspace/CompanyLogoMark';
import { WorkspaceSwitcher } from '../components/workspace/WorkspaceSwitcher';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import type {
  CompanySize,
  OrganizationStatus,
  RouteId,
} from '../types';

type CompanyTab = 'dashboard' | 'profile' | 'business' | 'settings';

const BRAND_SWATCHES = [
  '#7047F5',
  '#438BFF',
  '#0EA5E9',
  '#10B981',
  '#EC4899',
  '#F59E0B',
  '#6366F1',
];

const SECONDARY_SWATCHES = [
  '#438BFF',
  '#7047F5',
  '#38BDF8',
  '#34D399',
  '#A855F7',
  '#60A5FA',
];

const INDUSTRY_OPTIONS = [
  'Technology & SaaS',
  'Financial Services',
  'Healthcare & Life Sciences',
  'Legal & Compliance',
  'Logistics & Supply Chain',
  'Retail & E-Commerce',
  'Manufacturing',
  'Consulting & Professional Services',
  'Real Estate',
  'Education',
  'Other',
];

const COMPANY_SIZES: CompanySize[] = ['1-10', '11-50', '51-200', '201-500', '500+'];
const CURRENCY_OPTIONS = ['USD', 'EUR', 'GBP', 'SGD', 'AUD', 'CAD', 'JPY', 'MYR'];
const FISCAL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function Banner({
  type,
  message,
}: {
  type: 'success' | 'error';
  message: string;
}) {
  const isError = type === 'error';
  return (
    <div
      role={isError ? 'alert' : 'status'}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        padding: '11px 14px',
        borderRadius: 14,
        marginBottom: 16,
        fontSize: 13,
        background: isError ? 'rgba(239, 68, 68, 0.08)' : 'rgba(34, 197, 94, 0.1)',
        border: isError
          ? '1px solid rgba(239, 68, 68, 0.25)'
          : '1px solid rgba(34, 197, 94, 0.28)',
        color: isError ? '#b91c1c' : '#15803d',
      }}
    >
      {isError ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
      <span>{message}</span>
    </div>
  );
}

export function CompanyWorkspacePage({
  onNavigate,
}: {
  onNavigate: (route: RouteId) => void;
}) {
  const { user } = useAuth();
  const {
    organizations,
    activeBundle,
    memberships,
    loading,
    mutating,
    error,
    clearError,
    setCreateModalOpen,
    updateOrganizationSettings,
    updateOrganizationProfile,
    deleteOrganization,
    hasPermission,
    effectiveRole,
    isOwner: workspaceIsOwner,
  } = useWorkspace();

  const [tab, setTab] = useState<CompanyTab>('dashboard');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // Profile & Branding Form State
  const [orgName, setOrgName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [industry, setIndustry] = useState('Technology & SaaS');
  const [subIndustry, setSubIndustry] = useState('');
  const [companySize, setCompanySize] = useState<CompanySize>('11-50');
  const [foundedYear, setFoundedYear] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [brandColor, setBrandColor] = useState('#7047F5');
  const [brandSecondaryColor, setBrandSecondaryColor] = useState('#438BFF');

  // Business Info & Address Form State
  const [taxId, setTaxId] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [currency, setCurrency] = useState('USD');
  const [fiscalYearStart, setFiscalYearStart] = useState('January');
  const [defaultLocale, setDefaultLocale] = useState('en-US');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [stateProvince, setStateProvince] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('');
  const [businessEmail, setBusinessEmail] = useState('');
  const [businessPhone, setBusinessPhone] = useState('');
  const [supportEmail, setSupportEmail] = useState('');

  // Company Settings & Deletion State
  const [slug, setSlug] = useState('');
  const [status, setStatus] = useState<OrganizationStatus>('active');
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [ackMemberRemoval, setAckMemberRemoval] = useState(false);

  useEffect(() => {
    setSaveMessage(null);
    setLocalError(null);
    clearError();
    if (!activeBundle) return;

    const { organization, profile } = activeBundle;
    setOrgName(organization.name);
    setSlug(organization.slug);
    setStatus(organization.status);

    setLegalName(profile.legalName);
    setTagline(profile.tagline);
    setDescription(profile.description);
    setIndustry(profile.industry);
    setSubIndustry(profile.subIndustry);
    setCompanySize(profile.companySize);
    setFoundedYear(profile.foundedYear);
    setWebsiteUrl(profile.websiteUrl);
    setLogoUrl(profile.logoUrl);
    setBrandColor(profile.brandColor);
    setBrandSecondaryColor(profile.brandSecondaryColor);

    setTaxId(profile.taxId);
    setRegistrationNumber(profile.registrationNumber);
    setTimezone(profile.timezone);
    setCurrency(profile.currency);
    setFiscalYearStart(profile.fiscalYearStart);
    setDefaultLocale(profile.defaultLocale);

    setAddressLine1(profile.addressLine1);
    setAddressLine2(profile.addressLine2);
    setCity(profile.city);
    setStateProvince(profile.stateProvince);
    setPostalCode(profile.postalCode);
    setCountry(profile.country);
    setBusinessEmail(profile.businessEmail);
    setBusinessPhone(profile.businessPhone);
    setSupportEmail(profile.supportEmail);
  }, [activeBundle, clearError]);

  const completeness = useMemo(() => {
    if (!activeBundle) return { percent: 0, missing: [] as string[] };
    const { organization, profile } = activeBundle;
    const checks: { label: string; filled: boolean }[] = [
      { label: 'Company & legal name', filled: Boolean(organization.name && profile.legalName) },
      { label: 'Tagline or description', filled: Boolean(profile.tagline || profile.description) },
      { label: 'Website or logo URL', filled: Boolean(profile.websiteUrl || profile.logoUrl) },
      { label: 'Business address', filled: Boolean(profile.addressLine1 && profile.city && profile.country) },
      { label: 'Business email or phone', filled: Boolean(profile.businessEmail || profile.businessPhone) },
      { label: 'Tax or registration ID', filled: Boolean(profile.taxId || profile.registrationNumber) },
    ];
    const doneCount = checks.filter((c) => c.filled).length;
    return {
      percent: Math.round((doneCount / checks.length) * 100),
      missing: checks.filter((c) => !c.filled).map((c) => c.label),
    };
  }, [activeBundle]);

  if (loading && organizations.length === 0) {
    return (
      <div>
        <PageHeader
          title="Company Workspace"
          subtitle="Loading your organization profile and settings…"
        />
        <div className="cards">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    );
  }

  if (!activeBundle) {
    return (
      <div>
        <PageHeader
          title="Company Workspace"
          subtitle="Manage your company profile, branding, business details, and settings."
          actions={
            <Button onClick={() => setCreateModalOpen(true)}>
              <Plus size={15} /> Create company
            </Button>
          }
        />
        <EmptyState
          icon={<Building2 size={22} />}
          title="Create your first company workspace"
          description="Organize company profile details, branding, address, and isolated business operations for your organization."
          actionLabel="Create company workspace"
          onAction={() => setCreateModalOpen(true)}
        />
      </div>
    );
  }

  const { organization, profile, membership } = activeBundle;
  const isOwner = workspaceIsOwner || organization.ownerId === user?.uid;
  const isAdmin = hasPermission('workspace:manage') || isOwner;
  const canDeleteWorkspace = hasPermission('workspace:delete') || isOwner;
  const activeError = localError || error;

  const handleSaveProfileAndBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMessage(null);
    setLocalError(null);

    if (!orgName.trim() || !legalName.trim()) {
      setLocalError('Company display name and legal name are required.');
      return;
    }
    if (logoUrl.trim() && !logoUrl.trim().startsWith('https://')) {
      setLocalError('Logo URL must start with https://');
      return;
    }
    if (
      websiteUrl.trim() &&
      !websiteUrl.trim().startsWith('https://') &&
      !websiteUrl.trim().startsWith('http://')
    ) {
      setLocalError('Website URL must start with https:// or http://');
      return;
    }
    if (foundedYear.trim() && !/^\d{4}$/.test(foundedYear.trim())) {
      setLocalError('Founded year must be a 4-digit year (e.g. 2021).');
      return;
    }

    try {
      if (orgName.trim() !== organization.name) {
        await updateOrganizationSettings(organization.id, {
          name: orgName.trim(),
        });
      }
      await updateOrganizationProfile(organization.id, {
        legalName: legalName.trim(),
        tagline: tagline.trim(),
        description: description.trim(),
        industry,
        subIndustry: subIndustry.trim(),
        companySize,
        foundedYear: foundedYear.trim(),
        websiteUrl: websiteUrl.trim(),
        logoUrl: logoUrl.trim(),
        brandColor,
        brandSecondaryColor,
      });
      setSaveMessage('Company profile and branding updated.');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to save profile changes.'
      );
    }
  };

  const handleSaveBusinessInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMessage(null);
    setLocalError(null);

    try {
      await updateOrganizationProfile(organization.id, {
        taxId: taxId.trim(),
        registrationNumber: registrationNumber.trim(),
        timezone: timezone.trim() || 'UTC',
        currency: currency.trim() || 'USD',
        fiscalYearStart,
        defaultLocale: defaultLocale.trim() || 'en-US',
        addressLine1: addressLine1.trim(),
        addressLine2: addressLine2.trim(),
        city: city.trim(),
        stateProvince: stateProvince.trim(),
        postalCode: postalCode.trim(),
        country: country.trim(),
        businessEmail: businessEmail.trim(),
        businessPhone: businessPhone.trim(),
        supportEmail: supportEmail.trim(),
      });
      setSaveMessage('Business information, address, and contact details saved.');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to save business information.'
      );
    }
  };

  const handleSaveCoreSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMessage(null);
    setLocalError(null);

    if (!slug.trim() || slug.trim().length < 2) {
      setLocalError('Workspace slug must be at least 2 characters.');
      return;
    }

    try {
      await updateOrganizationSettings(organization.id, {
        slug: slug.trim().toLowerCase(),
        status,
      });
      setSaveMessage('Company workspace settings updated.');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to update company settings.'
      );
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    try {
      await deleteOrganization(organization.id, {
        confirmText: deleteConfirmText.trim(),
        acknowledgeMemberRemoval: ackMemberRemoval,
      });
      setDeleteModalOpen(false);
      setDeleteConfirmText('');
      setAckMemberRemoval(false);
      setTab('dashboard');
      setSaveMessage(`Deleted company workspace "${organization.name}".`);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to delete workspace.'
      );
    }
  };

  const formattedAddress = [
    profile.addressLine1,
    profile.addressLine2,
    [profile.city, profile.stateProvince, profile.postalCode]
      .filter(Boolean)
      .join(', '),
    profile.country,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div>
      <PageHeader
        title="Company Workspace"
        subtitle={`Isolated multi-tenant operations and profile for ${organization.name}.`}
        actions={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <WorkspaceSwitcher onNavigate={onNavigate} />
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateModalOpen(true)}
            >
              <Plus size={14} /> New company
            </Button>
          </div>
        }
      />

      {/* Glassmorphic Tab Strip */}
      <div
        role="tablist"
        aria-label="Company workspace sections"
        style={{
          display: 'flex',
          gap: 8,
          flexWrap: 'wrap',
          marginBottom: 18,
        }}
      >
        {(
          [
            { id: 'dashboard', label: 'Company dashboard' },
            { id: 'profile', label: 'Profile & branding' },
            { id: 'business', label: 'Business info & address' },
            { id: 'settings', label: 'Company settings' },
          ] as { id: CompanyTab; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`btn sm ${tab === item.id ? '' : 'o'}`}
            onClick={() => {
              setTab(item.id);
              setSaveMessage(null);
              setLocalError(null);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {saveMessage && <Banner type="success" message={saveMessage} />}
      {activeError && <Banner type="error" message={activeError} />}

      {tab === 'dashboard' && (
        <div className="stack" style={{ gap: 18 }}>
          <GlassCard
            style={{
              background: `linear-gradient(135deg, rgba(255,255,255,0.82), rgba(255,255,255,0.62))`,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0 }}>
                <CompanyLogoMark
                  name={organization.name}
                  logoUrl={organization.logoUrl}
                  brandColor={organization.brandColor}
                  brandSecondaryColor={profile.brandSecondaryColor}
                  size={60}
                  radius={18}
                />
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <h2
                      style={{
                        fontSize: 22,
                        fontWeight: 800,
                        margin: 0,
                        color: 'var(--t)',
                      }}
                    >
                      {organization.name}
                    </h2>
                    <StatusTag
                      status={organization.status === 'active' ? 'ok' : 'wa'}
                      label={organization.status === 'active' ? 'Active' : 'Archived'}
                    />
                    <StatusTag status="off" label={organization.plan.toUpperCase()} />
                  </div>
                  <p className="sub" style={{ margin: '4px 0 0' }}>
                    {profile.tagline ||
                      `${organization.industry} · ${organization.companySize} employees · /${organization.slug}`}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTab('profile')}
                >
                  <Palette size={14} /> Edit branding
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTab('settings')}
                >
                  <Settings size={14} /> Settings
                </Button>
              </div>
            </div>
          </GlassCard>

          <div className="sos-grid">
            <div className="stack">
              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Company profile overview</h2>
                  <button type="button" onClick={() => setTab('profile')}>
                    Edit profile ›
                  </button>
                </div>
                <div className="row">
                  <span>Legal entity name</span>
                  <small>{profile.legalName}</small>
                </div>
                <div className="row">
                  <span>Industry</span>
                  <small>
                    {profile.industry}
                    {profile.subIndustry ? ` · ${profile.subIndustry}` : ''}
                  </small>
                </div>
                <div className="row">
                  <span>Company size</span>
                  <small>{profile.companySize} employees</small>
                </div>
                <div className="row">
                  <span>Website</span>
                  <small>{profile.websiteUrl || 'Not added yet'}</small>
                </div>
                <div className="row">
                  <span>Founded</span>
                  <small>{profile.foundedYear || 'Not specified'}</small>
                </div>
              </GlassCard>

              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Address &amp; contact details</h2>
                  <button type="button" onClick={() => setTab('business')}>
                    Update ›
                  </button>
                </div>
                <div className="row">
                  <span>Headquarters address</span>
                  <small style={{ textAlign: 'right' }}>
                    {formattedAddress || 'Not configured yet'}
                  </small>
                </div>
                <div className="row">
                  <span>Business email</span>
                  <small>{profile.businessEmail || 'Not configured'}</small>
                </div>
                <div className="row">
                  <span>Support email</span>
                  <small>{profile.supportEmail || 'Not configured'}</small>
                </div>
                <div className="row">
                  <span>Phone</span>
                  <small>{profile.businessPhone || 'Not configured'}</small>
                </div>
              </GlassCard>
            </div>

            <div className="stack">
              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Workspace setup</h2>
                  <StatusTag
                    status={completeness.percent === 100 ? 'ok' : 'wa'}
                    label={`${completeness.percent}% complete`}
                  />
                </div>
                <ProgressBar percent={completeness.percent} />
                {completeness.missing.length > 0 ? (
                  <p className="sub" style={{ margin: '10px 0 0', fontSize: 12 }}>
                    Recommended next: {completeness.missing.slice(0, 3).join(', ')}.
                  </p>
                ) : (
                  <p className="sub" style={{ margin: '10px 0 0', fontSize: 12 }}>
                    All company profile and contact records are complete.
                  </p>
                )}
              </GlassCard>

              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Operational defaults</h2>
                  <button type="button" onClick={() => setTab('business')}>
                    Configure ›
                  </button>
                </div>
                <div className="row">
                  <span>Timezone</span>
                  <small>{profile.timezone}</small>
                </div>
                <div className="row">
                  <span>Currency</span>
                  <small>{profile.currency}</small>
                </div>
                <div className="row">
                  <span>Fiscal year start</span>
                  <small>{profile.fiscalYearStart}</small>
                </div>
                <div className="row">
                  <span>Tax / registration ID</span>
                  <small>
                    {profile.taxId || profile.registrationNumber || 'Not specified'}
                  </small>
                </div>
              </GlassCard>

              <GlassCard>
                <div className="ch">
                  <h2 className="sos-h2">Tenant isolation</h2>
                  <StatusTag status="ok" label="Isolated" />
                </div>
                <div className="row">
                  <span>Your role</span>
                  <small style={{ textTransform: 'capitalize' }}>
                    {effectiveRole} ({isOwner ? 'Owner authority' : membership.status})
                  </small>
                </div>
                <div className="row">
                  <span>Active members</span>
                  <small>{memberships.length || 1}</small>
                </div>
              </GlassCard>
            </div>
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <form onSubmit={handleSaveProfileAndBranding} className="stack" style={{ maxWidth: 780 }}>
          <GlassCard>
            <div className="ch">
              <h2 className="sos-h2">Logo &amp; branding preview</h2>
              <StatusTag status="off" label={`/${organization.slug}`} />
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                padding: 14,
                borderRadius: 16,
                background: 'rgba(255,255,255,0.72)',
                border: '1px solid var(--bd)',
                marginBottom: 16,
              }}
            >
              <CompanyLogoMark
                name={orgName || organization.name}
                logoUrl={logoUrl.trim()}
                brandColor={brandColor}
                brandSecondaryColor={brandSecondaryColor}
                size={54}
                radius={16}
              />
              <div>
                <div style={{ fontWeight: 800, fontSize: 16 }}>
                  {orgName || organization.name}
                </div>
                <div style={{ fontSize: 13, color: 'var(--t2)' }}>
                  {tagline || 'Add a concise company tagline'}
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 14,
              }}
            >
              <Input
                label="Logo image URL (HTTPS)"
                placeholder="https://example.com/logo.png"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                hint="Leave blank to use your gradient brand monogram"
                disabled={!isAdmin || mutating}
              />

              <div className="sos-field">
                <span className="sos-label">Primary brand color</span>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    paddingTop: 4,
                  }}
                >
                  {BRAND_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      disabled={!isAdmin}
                      aria-label={`Primary color ${swatch}`}
                      onClick={() => setBrandColor(swatch)}
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: '50%',
                        background: swatch,
                        border:
                          brandColor === swatch
                            ? '2px solid #17172B'
                            : '2px solid rgba(255,255,255,0.9)',
                        cursor: isAdmin ? 'pointer' : 'not-allowed',
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="sos-field">
                <span className="sos-label">Secondary accent color</span>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    paddingTop: 4,
                  }}
                >
                  {SECONDARY_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      disabled={!isAdmin}
                      aria-label={`Secondary color ${swatch}`}
                      onClick={() => setBrandSecondaryColor(swatch)}
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: '50%',
                        background: swatch,
                        border:
                          brandSecondaryColor === swatch
                            ? '2px solid #17172B'
                            : '2px solid rgba(255,255,255,0.9)',
                        cursor: isAdmin ? 'pointer' : 'not-allowed',
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </GlassCard>

          <GlassCard>
            <h2 className="sos-h2" style={{ marginBottom: 14 }}>
              Industry &amp; company details
            </h2>
            <div
              className="stack"
              style={{ gap: 14 }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 14,
                }}
              >
                <Input
                  label="Workspace display name"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  disabled={!isAdmin || mutating}
                  required
                />
                <Input
                  label="Registered legal name"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  disabled={!isAdmin || mutating}
                  required
                />
              </div>

              <Input
                label="Tagline"
                placeholder="AI-assisted global operations"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                disabled={!isAdmin || mutating}
              />

              <div className="sos-field">
                <label className="sos-label" htmlFor="company-description">
                  Company description
                </label>
                <div className="sos-input-wrap">
                  <textarea
                    id="company-description"
                    rows={3}
                    placeholder="Describe your company's core operations, products, or service lines…"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={!isAdmin || mutating}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 14,
                }}
              >
                <div className="sos-field">
                  <label className="sos-label" htmlFor="profile-industry">
                    Primary industry
                  </label>
                  <div className="sos-input-wrap">
                    <select
                      id="profile-industry"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                      disabled={!isAdmin || mutating}
                    >
                      {INDUSTRY_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <Input
                  label="Sub-industry / specialty"
                  placeholder="e.g. Freight forwarding"
                  value={subIndustry}
                  onChange={(e) => setSubIndustry(e.target.value)}
                  disabled={!isAdmin || mutating}
                />

                <div className="sos-field">
                  <label className="sos-label" htmlFor="profile-size">
                    Company size
                  </label>
                  <div className="sos-input-wrap">
                    <select
                      id="profile-size"
                      value={companySize}
                      onChange={(e) => setCompanySize(e.target.value as CompanySize)}
                      disabled={!isAdmin || mutating}
                    >
                      {COMPANY_SIZES.map((s) => (
                        <option key={s} value={s}>
                          {s} employees
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 14,
                }}
              >
                <Input
                  label="Founded year"
                  placeholder="2021"
                  maxLength={4}
                  value={foundedYear}
                  onChange={(e) => setFoundedYear(e.target.value)}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="Company website"
                  placeholder="https://company.com"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  leftIcon={<Globe size={15} />}
                  disabled={!isAdmin || mutating}
                />
              </div>
            </div>

            {isAdmin && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                <Button type="submit" loading={mutating}>
                  Save profile &amp; branding
                </Button>
              </div>
            )}
          </GlassCard>
        </form>
      )}

      {tab === 'business' && (
        <form onSubmit={handleSaveBusinessInfo} className="stack" style={{ maxWidth: 780 }}>
          <GlassCard>
            <h2 className="sos-h2" style={{ marginBottom: 14 }}>
              Business information &amp; registration
            </h2>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 14,
              }}
            >
              <Input
                label="Tax ID / VAT / EIN"
                placeholder="e.g. 94-1234567"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                disabled={!isAdmin || mutating}
              />
              <Input
                label="Company registration number"
                placeholder="e.g. REG-2024-8821"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                disabled={!isAdmin || mutating}
              />
              <Input
                label="Timezone"
                placeholder="America/New_York"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                disabled={!isAdmin || mutating}
                required
              />
              <div className="sos-field">
                <label className="sos-label" htmlFor="business-currency">
                  Reporting currency
                </label>
                <div className="sos-input-wrap">
                  <select
                    id="business-currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    disabled={!isAdmin || mutating}
                  >
                    {CURRENCY_OPTIONS.map((curr) => (
                      <option key={curr} value={curr}>
                        {curr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sos-field">
                <label className="sos-label" htmlFor="business-fiscal">
                  Fiscal year start
                </label>
                <div className="sos-input-wrap">
                  <select
                    id="business-fiscal"
                    value={fiscalYearStart}
                    onChange={(e) => setFiscalYearStart(e.target.value)}
                    disabled={!isAdmin || mutating}
                  >
                    {FISCAL_MONTHS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <Input
                label="Default locale"
                placeholder="en-US"
                value={defaultLocale}
                onChange={(e) => setDefaultLocale(e.target.value)}
                disabled={!isAdmin || mutating}
              />
            </div>
          </GlassCard>

          <GlassCard>
            <h2 className="sos-h2" style={{ marginBottom: 14 }}>
              Business address &amp; contact information
            </h2>
            <div className="stack" style={{ gap: 14 }}>
              <Input
                label="Address line 1"
                placeholder="500 Market Street, Suite 400"
                value={addressLine1}
                onChange={(e) => setAddressLine1(e.target.value)}
                leftIcon={<MapPin size={15} />}
                disabled={!isAdmin || mutating}
              />
              <Input
                label="Address line 2 (optional)"
                placeholder="Floor, building, or unit"
                value={addressLine2}
                onChange={(e) => setAddressLine2(e.target.value)}
                disabled={!isAdmin || mutating}
              />
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: 14,
                }}
              >
                <Input
                  label="City"
                  placeholder="San Francisco"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="State / Province"
                  placeholder="California"
                  value={stateProvince}
                  onChange={(e) => setStateProvince(e.target.value)}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="Postal code"
                  placeholder="94105"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="Country"
                  placeholder="United States"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  disabled={!isAdmin || mutating}
                />
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 14,
                }}
              >
                <Input
                  label="Primary business email"
                  type="email"
                  placeholder="operations@company.com"
                  value={businessEmail}
                  onChange={(e) => setBusinessEmail(e.target.value)}
                  leftIcon={<Mail size={15} />}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="Support email"
                  type="email"
                  placeholder="support@company.com"
                  value={supportEmail}
                  onChange={(e) => setSupportEmail(e.target.value)}
                  leftIcon={<Mail size={15} />}
                  disabled={!isAdmin || mutating}
                />
                <Input
                  label="Business phone"
                  type="tel"
                  placeholder="+1 (415) 555-0140"
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                  leftIcon={<Phone size={15} />}
                  disabled={!isAdmin || mutating}
                />
              </div>
            </div>

            {isAdmin && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                <Button type="submit" loading={mutating}>
                  Save business information
                </Button>
              </div>
            )}
          </GlassCard>
        </form>
      )}

      {tab === 'settings' && (
        <div className="stack" style={{ maxWidth: 780 }}>
          <form onSubmit={handleSaveCoreSettings}>
            <GlassCard>
              <h2 className="sos-h2" style={{ marginBottom: 14 }}>
                Company workspace settings
              </h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 14,
                }}
              >
                <Input
                  label="Workspace URL slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase())}
                  hint="Unique lowercase identifier for this company"
                  disabled={!isAdmin || mutating}
                  required
                />

                <div className="sos-field">
                  <span className="sos-label">Subscription plan</span>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 12px',
                      borderRadius: 12,
                      background: 'rgba(248, 249, 255, 0.85)',
                      border: '1px solid var(--bd)',
                    }}
                  >
                    <StatusTag
                      status="ok"
                      label={
                        activeBundle.organization.plan.charAt(0).toUpperCase() +
                        activeBundle.organization.plan.slice(1)
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigate('billing')}
                    >
                      Manage billing
                    </Button>
                  </div>
                </div>

                <div className="sos-field">
                  <label className="sos-label" htmlFor="settings-status">
                    Workspace status
                  </label>
                  <div className="sos-input-wrap">
                    <select
                      id="settings-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value as OrganizationStatus)}
                      disabled={!isAdmin || mutating}
                    >
                      <option value="active">Active</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                </div>
              </div>

              {isAdmin && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
                  <Button type="submit" loading={mutating}>
                    Save workspace settings
                  </Button>
                </div>
              )}
            </GlassCard>
          </form>

          <GlassCard>
            <div className="ch">
              <h2 className="sos-h2">Organization membership foundation</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <StatusTag status="ok" label="Tenant-scoped" />
                <button
                  type="button"
                  onClick={() => onNavigate?.('team')}
                >
                  Manage team &amp; permissions ›
                </button>
              </div>
            </div>
            <p className="sub" style={{ margin: '0 0 12px' }}>
              Active user-to-organization relationships authorized to access {organization.name}.
            </p>
            {memberships.map((m) => (
              <div key={m.id} className="row">
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {m.userId === user?.uid ? `${user.displayName} (You)` : m.userId}
                  </div>
                  <small>
                    Joined {new Date(m.createdAt).toLocaleDateString()} · Organization ID:{' '}
                    {m.organizationId}
                  </small>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <StatusTag status="ok" label={m.role} />
                  <StatusTag
                    status={m.status === 'active' ? 'ok' : 'wa'}
                    label={m.status}
                  />
                </div>
              </div>
            ))}
          </GlassCard>

          <GlassCard
            style={{
              borderColor: 'rgba(239, 68, 68, 0.25)',
            }}
          >
            <div className="ch">
              <h2 className="sos-h2" style={{ color: '#b91c1c' }}>
                Danger zone
              </h2>
              <StatusTag status="wa" label="Safeguarded" />
            </div>
            <p className="sub" style={{ margin: '0 0 14px' }}>
              Permanently deleting <strong>{organization.name}</strong> removes its company
              profile, membership records, and isolated tenant settings. Only the workspace
              owner can perform this action.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Button
                variant="outline"
                size="sm"
                disabled={!canDeleteWorkspace || mutating}
                onClick={() => {
                  setDeleteConfirmText('');
                  setAckMemberRemoval(false);
                  setDeleteModalOpen(true);
                }}
                style={{ color: '#b91c1c', borderColor: 'rgba(239, 68, 68, 0.35)' }}
              >
                <Trash2 size={14} /> Delete company workspace
              </Button>
              {!canDeleteWorkspace && (
                <span style={{ fontSize: 12, color: 'var(--t2)' }}>
                  <Shield size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Only an authorized organization owner can delete this workspace.
                </span>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      <Modal
        isOpen={deleteModalOpen}
        onClose={() => {
          if (!mutating) setDeleteModalOpen(false);
        }}
        title="Confirm workspace deletion"
        subtitle={`This permanently deletes "${organization.name}" and cannot be undone.`}
        maxWidth={460}
      >
        <form onSubmit={handleConfirmDelete} className="stack" style={{ gap: 14 }}>
          <Input
            label={`Type "${organization.slug}" or "${organization.name}" to confirm`}
            placeholder={organization.slug}
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            disabled={mutating}
            required
          />

          {memberships.length > 1 && (
            <label
              style={{
                display: 'flex',
                gap: 8,
                alignItems: 'flex-start',
                fontSize: 13,
                color: 'var(--t)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={ackMemberRemoval}
                onChange={(e) => setAckMemberRemoval(e.target.checked)}
                style={{ marginTop: 3 }}
              />
              <span>
                I acknowledge that all {memberships.length} member associations in this
                organization will also be removed.
              </span>
            </label>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
              marginTop: 4,
              paddingTop: 12,
              borderTop: '1px solid rgba(119, 122, 150, 0.14)',
            }}
          >
            <Button
              variant="outline"
              onClick={() => setDeleteModalOpen(false)}
              disabled={mutating}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={mutating}
              style={{
                background: 'linear-gradient(135deg, #dc2626, #b91c1c)',
                boxShadow: '0 8px 18px rgba(220, 38, 38, 0.25)',
              }}
            >
              Permanently delete
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
