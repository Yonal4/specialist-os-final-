import React, { useEffect, useState } from 'react';
import { Building2, Globe, Mail, MapPin, Palette } from 'lucide-react';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import type { CompanySize, RouteId } from '../../types';
import { Button, Input, Modal } from '../ui';
import { CompanyLogoMark } from './CompanyLogoMark';

const BRAND_SWATCHES = [
  '#7047F5',
  '#438BFF',
  '#0EA5E9',
  '#10B981',
  '#EC4899',
  '#F59E0B',
  '#6366F1',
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

function toSlugPreview(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

interface CreateCompanyModalProps {
  onCreated?: (route: RouteId) => void;
}

export function CreateCompanyModal({ onCreated }: CreateCompanyModalProps) {
  const { createModalOpen, setCreateModalOpen, createOrganization, mutating } =
    useWorkspace();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [industry, setIndustry] = useState('Technology & SaaS');
  const [companySize, setCompanySize] = useState<CompanySize>('11-50');
  const [brandColor, setBrandColor] = useState('#7047F5');
  const [logoUrl, setLogoUrl] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [businessEmail, setBusinessEmail] = useState('');
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!createModalOpen) {
      setError(null);
    }
  }, [createModalOpen]);

  const handleNameChange = (value: string) => {
    setName(value);
    if (!slugEdited) {
      setSlug(toSlugPreview(value));
    }
  };

  const resetForm = () => {
    setName('');
    setSlug('');
    setSlugEdited(false);
    setIndustry('Technology & SaaS');
    setCompanySize('11-50');
    setBrandColor('#7047F5');
    setLogoUrl('');
    setWebsiteUrl('');
    setBusinessEmail('');
    setCountry('');
    setCity('');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Company name is required.');
      return;
    }
    if (logoUrl.trim() && !logoUrl.trim().startsWith('https://')) {
      setError('Logo URL must start with https://');
      return;
    }
    if (
      websiteUrl.trim() &&
      !websiteUrl.trim().startsWith('https://') &&
      !websiteUrl.trim().startsWith('http://')
    ) {
      setError('Website URL must start with https:// or http://');
      return;
    }

    try {
      await createOrganization({
        name: name.trim(),
        slug: slug.trim() || undefined,
        industry,
        companySize,
        brandColor,
        brandSecondaryColor: '#438BFF',
        logoUrl: logoUrl.trim() || undefined,
        websiteUrl: websiteUrl.trim() || undefined,
        businessEmail: businessEmail.trim() || undefined,
        country: country.trim() || undefined,
        city: city.trim() || undefined,
        timezone:
          Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
      resetForm();
      onCreated?.('company-workspace');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to create company workspace.'
      );
    }
  };

  return (
    <Modal
      isOpen={createModalOpen}
      onClose={() => {
        if (!mutating) setCreateModalOpen(false);
      }}
      title="Create company workspace"
      subtitle="Set up an isolated multi-tenant workspace for your organization."
      maxWidth={560}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => setCreateModalOpen(false)}
            disabled={mutating}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="create-company-workspace-form"
            loading={mutating}
          >
            Create workspace
          </Button>
        </>
      }
    >
      <form
        id="create-company-workspace-form"
        onSubmit={handleSubmit}
        className="stack"
        style={{ gap: 14 }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: 12,
            borderRadius: 16,
            background: 'rgba(255, 255, 255, 0.72)',
            border: '1px solid var(--bd)',
          }}
        >
          <CompanyLogoMark
            name={name || 'New Company'}
            logoUrl={logoUrl.trim()}
            brandColor={brandColor}
            size={44}
            radius={14}
          />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--t)' }}>
              {name.trim() || 'Your Company Name'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--t2)' }}>
              {industry} · {companySize} employees · /{slug || 'company-slug'}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              color: '#b91c1c',
              fontSize: 13,
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <Input
            label="Company name"
            placeholder="Acme Operations Inc."
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            leftIcon={<Building2 size={15} />}
            disabled={mutating}
            required
          />

          <Input
            label="Workspace URL slug"
            placeholder="acme-operations"
            value={slug}
            onChange={(e) => {
              setSlugEdited(true);
              setSlug(e.target.value.toLowerCase());
            }}
            hint="Lowercase letters, numbers, and hyphens"
            disabled={mutating}
          />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 12,
          }}
        >
          <div className="sos-field">
            <label className="sos-label" htmlFor="create-org-industry">
              Industry
            </label>
            <div className="sos-input-wrap">
              <select
                id="create-org-industry"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                disabled={mutating}
              >
                {INDUSTRY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sos-field">
            <label className="sos-label" htmlFor="create-org-size">
              Company size
            </label>
            <div className="sos-input-wrap">
              <select
                id="create-org-size"
                value={companySize}
                onChange={(e) => setCompanySize(e.target.value as CompanySize)}
                disabled={mutating}
              >
                {COMPANY_SIZES.map((sizeOpt) => (
                  <option key={sizeOpt} value={sizeOpt}>
                    {sizeOpt} people
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sos-field">
            <span className="sos-label">Starting plan</span>
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 12,
                background: 'rgba(248, 249, 255, 0.85)',
                border: '1px solid var(--bd)',
                fontSize: 12.5,
                color: 'var(--t2)',
                lineHeight: 1.4,
              }}
            >
              Starts on <strong style={{ color: 'var(--t)' }}>Starter</strong>. Upgrade anytime in{' '}
              <strong style={{ color: 'var(--t)' }}>Billing</strong>.
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <div className="sos-field">
            <span className="sos-label">Brand color</span>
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
                  aria-label={`Select color ${swatch}`}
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
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
                  }}
                />
              ))}
            </div>
          </div>

          <Input
            label="Logo URL (optional)"
            placeholder="https://company.com/logo.png"
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.target.value)}
            leftIcon={<Palette size={15} />}
            disabled={mutating}
          />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <Input
            label="Website (optional)"
            placeholder="https://company.com"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            leftIcon={<Globe size={15} />}
            disabled={mutating}
          />

          <Input
            label="Business email (optional)"
            type="email"
            placeholder="contact@company.com"
            value={businessEmail}
            onChange={(e) => setBusinessEmail(e.target.value)}
            leftIcon={<Mail size={15} />}
            disabled={mutating}
          />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <Input
            label="City (optional)"
            placeholder="San Francisco"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            leftIcon={<MapPin size={15} />}
            disabled={mutating}
          />

          <Input
            label="Country (optional)"
            placeholder="United States"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            disabled={mutating}
          />
        </div>

      </form>
    </Modal>
  );
}
