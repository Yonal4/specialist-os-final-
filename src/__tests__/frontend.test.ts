process.env.NODE_ENV = 'test';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { isTrustedOAuthPopupOrigin, safeExternalHttpUrl } from '../lib/urls.ts';

function collectSourceFiles(dir: string, out: string[]): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      collectSourceFiles(full, out);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
}

describe('Specialist OS Frontend Security & Component Tests', () => {
  it('renders FormattedMessage markdown safely and escapes raw HTML/XSS payloads', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-fe-test-'));
    const outFile = path.join(tmpDir, 'renderFormattedMessage.cjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            import React from 'react';
            import { renderToStaticMarkup } from 'react-dom/server';
            import { FormattedMessage } from './src/components/ai/FormattedMessage.tsx';
            export function renderMessage(content) {
              return renderToStaticMarkup(React.createElement(FormattedMessage, { content }));
            }
          `,
          resolveDir: process.cwd(),
          loader: 'tsx',
        },
        bundle: true,
        format: 'cjs',
        platform: 'node',
        jsx: 'automatic',
        outfile: outFile,
      });

      const mod = (await import(pathToFileURL(outFile).href)) as {
        renderMessage: (content: string) => string;
      };

      const maliciousPayload = [
        '# Quarterly Summary',
        '',
        'Hello **Partner** <script>alert("xss")</script> <img src=x onerror=alert(1)>',
        '',
        '- Bullet item `inline-code`',
        '',
        '```ts',
        'const safe = "<script>evil()</script>";',
        '```',
      ].join('\n');

      const html = mod.renderMessage(maliciousPayload);

      assert.ok(html.includes('<h3 class="sos-md-h1">Quarterly Summary</h3>'));
      assert.ok(html.includes('<strong>Partner</strong>'));
      assert.ok(html.includes('<code class="sos-inline-code">inline-code</code>'));
      assert.ok(!html.includes('<script>'));
      assert.ok(!html.includes('<img '));
      assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('sanitizes external URLs and blocks javascript:/data:/vbscript: schemes', () => {
    assert.equal(
      safeExternalHttpUrl('https://checkout.stripe.com/c/pay/cs_test_123'),
      'https://checkout.stripe.com/c/pay/cs_test_123'
    );
    assert.equal(safeExternalHttpUrl('javascript:alert(1)'), null);
    assert.equal(safeExternalHttpUrl('  DATA:text/html,<script>alert(1)</script>'), null);
    assert.equal(safeExternalHttpUrl('vbscript:msgbox(1)'), null);
    assert.equal(safeExternalHttpUrl('http://insecure.example.com/invoice.pdf'), null);
    assert.equal(
      safeExternalHttpUrl('http://localhost:3000/callback', { allowHttpLocalhost: true }),
      'http://localhost:3000/callback'
    );
    assert.equal(safeExternalHttpUrl('not a valid url'), null);
  });

  it('enforces strict OAuth popup postMessage origin allowlist', () => {
    const appOrigin = 'https://specialist-os-app.run.app';
    assert.equal(isTrustedOAuthPopupOrigin(appOrigin, appOrigin), true);
    assert.equal(
      isTrustedOAuthPopupOrigin('https://attacker-other.run.app', appOrigin),
      false
    );
    assert.equal(
      isTrustedOAuthPopupOrigin('http://localhost:9999', appOrigin),
      false
    );
    assert.equal(
      isTrustedOAuthPopupOrigin(
        'https://api.specialistos.com',
        appOrigin,
        'https://api.specialistos.com/api'
      ),
      true
    );
  });

  it('verifies frontend codebase contains no dangerouslySetInnerHTML, eval, wildcard postMessage, or alert calls', () => {
    const files: string[] = [];
    collectSourceFiles(path.resolve(process.cwd(), 'src'), files);
    assert.ok(files.length > 10);

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.ok(
        !content.includes('dangerouslySetInnerHTML'),
        `Disallowed dangerouslySetInnerHTML found in ${filePath}`
      );
      assert.ok(
        !/\beval\s*\(/.test(content),
        `Disallowed eval() found in ${filePath}`
      );
      assert.ok(
        !/\bwindow\.alert\s*\(/.test(content),
        `Disallowed window.alert() found in ${filePath}`
      );
      assert.ok(
        !/postMessage\([^,]+,\s*['"]\*['"]\)/.test(content),
        `Disallowed wildcard postMessage('*', ...) found in ${filePath}`
      );
    }
  });

  it('includes complete SEO metadata, JSON-LD schema, sitemap.xml, robots.txt, and favicons', () => {
    const rootDir = process.cwd();
    const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const robotsTxt = fs.readFileSync(path.join(rootDir, 'public/robots.txt'), 'utf8');
    const sitemapXml = fs.readFileSync(path.join(rootDir, 'public/sitemap.xml'), 'utf8');

    assert.ok(
      indexHtml.includes('<title>Specialist OS | AI-Powered Specialist Management Platform</title>')
    );
    assert.ok(indexHtml.includes('<link rel="canonical" href="https://specialist-os.ai.studio/" />'));
    assert.ok(indexHtml.includes('name="robots"'));
    assert.ok(indexHtml.includes('index, follow'));
    assert.ok(!indexHtml.toLowerCase().includes('noindex'));
    assert.ok(indexHtml.includes('property="og:title"'));
    assert.ok(indexHtml.includes('property="og:description"'));
    assert.ok(indexHtml.includes('property="og:image"'));
    assert.ok(indexHtml.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(indexHtml.includes('href="/favicon.svg"'));
    assert.ok(indexHtml.includes('href="/favicon.ico"'));
    assert.ok(indexHtml.includes('href="/apple-touch-icon.png"'));

    const jsonLdMatch = indexHtml.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/
    );
    assert.ok(jsonLdMatch && jsonLdMatch[1], 'Expected JSON-LD structured data in index.html');
    const schema = JSON.parse(jsonLdMatch[1]) as {
      '@graph'?: Array<{ '@type'?: string }>;
    };
    const types = new Set((schema['@graph'] || []).map((node) => node['@type']));
    assert.ok(types.has('Organization'));
    assert.ok(types.has('WebSite'));
    assert.ok(types.has('SoftwareApplication'));
    assert.ok(!jsonLdMatch[1].includes('aggregateRating'));

    assert.ok(robotsTxt.includes('Allow: /'));
    assert.ok(robotsTxt.includes('Disallow: /api/'));
    assert.ok(robotsTxt.includes('Sitemap: https://specialist-os.ai.studio/sitemap.xml'));
    assert.ok(sitemapXml.includes('<loc>https://specialist-os.ai.studio/</loc>'));

    for (const asset of [
      'public/favicon.svg',
      'public/favicon.ico',
      'public/apple-touch-icon.png',
      'public/og-image.png',
    ]) {
      assert.ok(fs.existsSync(path.join(rootDir, asset)), `Missing SEO asset: ${asset}`);
    }
  });

  it('uses unified Direct Chat without manual mode-selection toggles and hides completed orchestration telemetry', async () => {
    const aiWorkspaceSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/AIWorkspacePage.tsx'),
      'utf8'
    );
    assert.ok(!aiWorkspaceSource.includes('sos-orch-mode-toggle'));
    assert.ok(!aiWorkspaceSource.includes('setExecutionMode'));
    assert.ok(aiWorkspaceSource.includes("mode: 'auto'"));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-fe-orch-'));
    const outFile = path.join(tmpDir, 'renderTaskPanel.cjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            import React from 'react';
            import { renderToStaticMarkup } from 'react-dom/server';
            import { OrchestratorTaskPanel } from './src/components/ai/OrchestratorTaskPanel.tsx';
            export function renderPanel(bundle) {
              return renderToStaticMarkup(
                React.createElement(OrchestratorTaskPanel, {
                  bundle,
                  userRole: 'admin',
                  isOrganizationScope: true,
                  onRetryTask: async () => {},
                  onDecideEscalation: async () => {},
                })
              );
            }
          `,
          resolveDir: process.cwd(),
          loader: 'tsx',
        },
        bundle: true,
        format: 'cjs',
        platform: 'node',
        jsx: 'automatic',
        outfile: outFile,
      });

      const mod = (await import(pathToFileURL(outFile).href)) as {
        renderPanel: (bundle: unknown) => string;
      };

      const baseTask = {
        id: 'otask_1',
        organizationId: 'org_1',
        userId: 'user_1',
        conversationId: 'conv_1',
        scope: 'organization',
        title: 'Vendor onboarding',
        userPrompt: 'Create vendor checklist',
        attachmentsSummary: '',
        status: 'executing',
        intentCategory: 'operations_analysis',
        intentSummary: 'Internal routing text',
        selectedAgentId: 'business-operations',
        selectedAgentLabel: 'Business Operations Agent',
        routingRationale: 'Internal rationale',
        confidenceScore: 91,
        uncertaintyLevel: 'low',
        uncertaintyReason: '',
        requiresHumanEscalation: false,
        escalationReason: '',
        escalationStatus: 'none',
        totalSteps: 2,
        completedSteps: 1,
        retryCount: 0,
        maxRetries: 2,
        finalSummary: '',
        errorMessage: '',
        reviewedBy: '',
        decisionNote: '',
        provider: 'gemini-orchestrator',
        model: 'gemini-4-hydrogen',
        totalTokens: 100,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const runningHtml = mod.renderPanel({
        task: baseTask,
        steps: [
          {
            id: 'step_1',
            taskId: 'otask_1',
            organizationId: 'org_1',
            userId: 'user_1',
            stepIndex: 0,
            title: 'Search company knowledge',
            description: 'Check policy docs',
            targetAgentId: 'business-operations',
            targetAgentLabel: 'Business Operations Agent',
            toolId: 'knowledge:search',
            toolInput: {},
            riskLevel: 'read',
            permissionStatus: 'allowed',
            status: 'running',
            attemptCount: 1,
            maxAttempts: 2,
            outputSummary: '',
            errorMessage: '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        logs: [],
      });

      assert.ok(runningHtml.includes('Search company knowledge'));
      assert.ok(!runningHtml.includes('knowledge:search'));
      assert.ok(!runningHtml.includes('Confidence:'));
      assert.ok(!runningHtml.includes('Understanding &amp; Routing'));

      const completedHtml = mod.renderPanel({
        task: { ...baseTask, status: 'completed', completedSteps: 2 },
        steps: [],
        logs: [],
      });
      assert.equal(completedHtml, '');

      const approvalHtml = mod.renderPanel({
        task: {
          ...baseTask,
          status: 'awaiting_approval',
          requiresHumanEscalation: true,
          escalationStatus: 'pending',
          escalationReason: 'Sending external email requires your authorization.',
        },
        steps: [],
        logs: [],
      });
      assert.ok(approvalHtml.includes('Approval needed before continuing'));
      assert.ok(approvalHtml.includes('Approve'));
      assert.ok(approvalHtml.includes('Decline'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes accurate document statistics, file-type filtering, sorting, and pagination', async () => {
    const {
      computeDocumentStats,
      countFileTypeBuckets,
      filterAndSortDocuments,
      getDocumentFileTypeMeta,
      paginateDocuments,
    } = await import('../lib/documentUtils.ts');

    const baseDoc = (overrides: Record<string, unknown>) =>
      ({
        id: 'doc_1',
        organizationId: 'org_1',
        title: 'Invoice ELX',
        category: 'invoice',
        description: '',
        validationFocus: '',
        tags: [],
        fileName: 'invoice.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 245000,
        sha256: 'abc123',
        storageKey: 'key_1',
        status: 'completed',
        processingStage: 'completed',
        extractionMethod: 'text_parser',
        extractedCharCount: 500,
        rawExtractedTextPreview: '',
        fullExtractedText: 'Sample text',
        extractedFacts: [],
        tables: [],
        missingInformation: [],
        unreadableSections: [],
        aiAnalysis: {
          documentType: 'Invoice',
          summary: 'Vendor invoice',
          interpretations: [],
          keyRisks: [],
          overallConfidence: 98,
          uncertaintyScore: 4,
          uncertaintyNotes: '',
        },
        validationResult: {
          complianceStatus: 'verified_with_evidence',
          summary: 'Verified',
          checks: [],
          knowledgeCitations: [],
          warnings: [],
        },
        linkedKnowledgeSourceId: '',
        errorMessage: '',
        uploadedBy: 'user_1',
        updatedBy: 'user_1',
        createdAt: '2026-12-10T10:00:00.000Z',
        updatedAt: '2026-12-10T10:00:00.000Z',
        ...overrides,
      }) as unknown as import('../types/index.ts').DocumentRecord;

    const docs = [
      baseDoc({ id: 'd1', title: 'Invoice Alpha', fileName: 'alpha.pdf', createdAt: '2026-12-10T12:00:00Z' }),
      baseDoc({
        id: 'd2',
        title: 'Sales Report',
        fileName: 'sales.csv',
        mimeType: 'text/csv',
        createdAt: '2026-12-08T12:00:00Z',
      }),
      baseDoc({
        id: 'd3',
        title: 'Customs Declaration',
        fileName: 'customs.pdf',
        status: 'needs_review',
        missingInformation: [{ field: 'HS Code', reason: 'Missing', severity: 'high' }],
        createdAt: '2026-12-07T12:00:00Z',
      }),
      baseDoc({
        id: 'd4',
        title: 'Old Policy',
        fileName: 'policy.md',
        mimeType: 'text/markdown',
        status: 'archived',
        createdAt: '2026-11-15T12:00:00Z',
      }),
      baseDoc({
        id: 'd5',
        title: 'Broken Scan',
        fileName: 'scan.png',
        mimeType: 'image/png',
        status: 'failed',
        createdAt: '2026-12-02T12:00:00Z',
      }),
    ];

    const stats = computeDocumentStats(docs, null, new Date('2026-12-10T15:00:00Z'));
    assert.equal(stats.totalDocuments, 5);
    assert.equal(stats.processedDocuments, 2);
    assert.equal(stats.pendingReviewDocuments, 1);
    assert.equal(stats.issuesFoundDocuments, 2);
    assert.equal(stats.thisMonthDocuments, 4);

    assert.equal(getDocumentFileTypeMeta('sales.csv', 'text/csv').bucket, 'spreadsheet');
    assert.equal(getDocumentFileTypeMeta('policy.md', 'text/markdown').bucket, 'docs');
    assert.equal(getDocumentFileTypeMeta('scan.png', 'image/png').bucket, 'other');

    const bucketCounts = countFileTypeBuckets(docs, false);
    assert.equal(bucketCounts.all, 4);
    assert.equal(bucketCounts.pdf, 2);
    assert.equal(bucketCounts.spreadsheet, 1);
    assert.equal(bucketCounts.other, 1);

    const byName = filterAndSortDocuments(docs, {
      searchQuery: 'csv',
      fileTypeFilter: 'all',
      statusFilter: 'active',
      categoryFilter: 'all',
      sortBy: 'name_asc',
    });
    assert.equal(byName.length, 1);
    assert.equal(byName[0]?.id, 'd2');

    const issuesOnly = filterAndSortDocuments(docs, {
      searchQuery: '',
      fileTypeFilter: 'all',
      statusFilter: 'issues',
      categoryFilter: 'all',
      sortBy: 'name_asc',
    });
    assert.deepEqual(
      issuesOnly.map((d) => d.id),
      ['d5', 'd3']
    );

    const page1 = paginateDocuments(docs, 1, 2);
    assert.equal(page1.totalPages, 3);
    assert.equal(page1.startIndex, 1);
    assert.equal(page1.endIndex, 2);
    assert.equal(page1.pageItems.length, 2);

    const docPageSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/DocumentsPage.tsx'),
      'utf8'
    );
    for (const expectedMarker of [
      'Overview',
      'AI Analysis',
      'Extracted Data',
      'Related Info',
      'Total Documents',
      'Pending Review',
      'Issues Found',
      'This Month',
      'Separated from Verbatim Facts',
      'Publish to Knowledge Hub',
      'handleRequestSignOff',
      'handleDownloadOriginal',
      'handleExportReport',
    ]) {
      assert.ok(
        docPageSource.includes(expectedMarker),
        `DocumentsPage missing required capability/label: ${expectedMarker}`
      );
    }
  });

  it('registers Sales & Customers as a single main sidebar item with 7 dedicated sub-routes', async () => {
    const { NAV_ITEMS } = await import('../config/navigation.ts');
    const { SALES_SECTIONS, parseSalesSubroute } = await import('../config/sales.ts');

    const salesNavItems = NAV_ITEMS.filter((item) => item.id === 'sales-customers');
    assert.equal(salesNavItems.length, 1);
    assert.equal(salesNavItems[0]?.label, 'Sales & Customers');

    // Ensure the 7 internal subsections are NOT leaked as main sidebar entries
    const leakedIds = new Set([
      'overview',
      'customers',
      'leads',
      'pipeline',
      'messages',
      'follow-ups',
      'reports',
    ]);
    assert.equal(
      NAV_ITEMS.some((item) => leakedIds.has(item.id)),
      false
    );

    assert.deepEqual(
      SALES_SECTIONS.map((s) => s.id),
      [
        'overview',
        'customers',
        'leads',
        'pipeline',
        'messages',
        'follow-ups',
        'reports',
      ]
    );

    assert.deepEqual(parseSalesSubroute('#sales-customers'), {
      matched: true,
      valid: true,
      section: 'overview',
    });
    assert.deepEqual(parseSalesSubroute('#sales-customers/pipeline'), {
      matched: true,
      valid: true,
      section: 'pipeline',
    });
    assert.deepEqual(parseSalesSubroute('#sales-customers?section=follow-ups'), {
      matched: true,
      valid: true,
      section: 'follow-ups',
    });
    assert.deepEqual(parseSalesSubroute('#sales-customers/nonexistent'), {
      matched: true,
      valid: false,
      section: 'overview',
    });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sos-fe-sales-'));
    const outFile = path.join(tmpDir, 'renderSalesShell.cjs');

    try {
      await esbuild.build({
        stdin: {
          contents: `
            import React from 'react';
            import { renderToStaticMarkup } from 'react-dom/server';
            import { SalesModuleShell } from './src/components/sales/SalesModuleShell.tsx';
            export function renderShell() {
              return renderToStaticMarkup(
                React.createElement(
                  SalesModuleShell,
                  {
                    activeSection: 'overview',
                    organizationName: 'Acme Corp',
                    hasWorkspace: true,
                    canViewSales: true,
                    canViewReports: true,
                    loading: false,
                    error: null,
                    onSelectSection: () => {},
                    onRefresh: () => {},
                    onNavigate: () => {},
                  },
                  React.createElement('div', null, 'Stage 01 Ready')
                )
              );
            }
          `,
          resolveDir: process.cwd(),
          loader: 'tsx',
        },
        bundle: true,
        format: 'cjs',
        platform: 'node',
        jsx: 'automatic',
        outfile: outFile,
      });

      const mod = (await import(pathToFileURL(outFile).href)) as {
        renderShell: () => string;
      };
      const html = mod.renderShell();
      for (const label of [
        'Overview',
        'Customers',
        'Leads',
        'Sales Pipeline',
        'Messages',
        'Follow-ups',
        'Sales Reports',
        'Acme Corp',
        'Stage 01 Ready',
      ]) {
        assert.ok(html.includes(label), `Missing expected label in SalesModuleShell: ${label}`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});


