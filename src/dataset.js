// Synthetic support dataset for FixOnce: 60 tickets, 15 root causes,
// 4 differently-worded reports per root cause (planted repeats).
// Deterministic: fixed seed shuffle, round-robin by variant round so the
// first 15 tickets are all first-time issues and the remaining 45 are repeats.
// Product is fictional ("Northwind Desk"); no real customer data.

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ISSUES = [
  {
    id: 'password-reset-loop',
    category: 'account',
    title: 'Password reset link loops back to login',
    fix: 'Clear the stale reset token: open Admin > Users > Reset tokens, revoke the pending token, then send a fresh reset email and ask the user to open it in a private window within 30 minutes.',
    variants: [
      'I clicked the password reset link from my email and it just sends me back to the login page. Tried three times, same loop.',
      'Reset password email arrives fine but the link never lets me set a new password, it bounces to sign in again.',
      'Cannot recover my account: the reset link redirects to login instead of the new password form.',
      'Password recovery is broken for me, every reset link loops. Colleague on same workspace reset fine yesterday.',
    ],
  },
  {
    id: 'invoice-vat-missing',
    category: 'billing',
    title: 'VAT number missing on invoices',
    fix: 'Add the VAT ID under Settings > Billing > Tax details, then regenerate the invoice from Billing > Invoices > Regenerate PDF so the VAT number prints in the header.',
    variants: [
      'Our invoices do not show our VAT number and accounting keeps rejecting them. Where do we add it?',
      'The PDF invoice is missing our company tax ID. We entered it during signup but it never appears.',
      'Finance needs the VAT registration number printed on every invoice, currently the field is blank.',
      'Invoice header lacks our VAT number, can you add it and reissue last month invoice?',
    ],
  },
  {
    id: 'sso-saml-clock-skew',
    category: 'account',
    title: 'SAML SSO fails with assertion expired',
    fix: 'The identity provider clock is skewed: sync the IdP server time with NTP, then increase the assertion validity window to 10 minutes in Settings > SSO > SAML > Advanced and retest login.',
    variants: [
      'SSO login fails for everyone with "SAML assertion expired" since this morning. Nothing changed on our side.',
      'Users cannot sign in via SAML, error says assertion is no longer valid. Direct password login works.',
      'Our IdP is Okta and SAML responses get rejected as expired even though they are fresh.',
      'Single sign-on broke overnight, assertion expired error for all staff. Urgent, nobody can log in.',
    ],
  },
  {
    id: 'csv-import-encoding',
    category: 'data',
    title: 'CSV import garbles accented characters',
    fix: 'Re-export the file as UTF-8 with BOM from the spreadsheet app, then re-run the import; the importer detects the BOM and preserves accented characters instead of reading the file as Latin-1.',
    variants: [
      'Imported contacts show garbled characters wherever there is an accent, like José becoming JosÃ©.',
      'CSV upload mangles special characters in names. The file looks fine in Excel before import.',
      'After importing our customer list, umlauts and accents turned into weird symbols.',
      'Names with é and ü are corrupted after CSV import. How do we keep the original spelling?',
    ],
  },
  {
    id: 'webhook-retry-storm',
    category: 'integrations',
    title: 'Webhook endpoint receives duplicate retries',
    fix: 'Return HTTP 200 within 5 seconds and process the event asynchronously; slow endpoints exceed the delivery timeout, so the same webhook is retried up to 5 times. Dedupe on the event id header as a safety net.',
    variants: [
      'Our webhook endpoint gets the same event five times. We process it once but duplicates keep arriving.',
      'Duplicate webhook deliveries are creating duplicate orders in our system. Why so many retries?',
      'Every webhook fires multiple times with the same event id. Our handler takes about 20 seconds.',
      'We receive repeated identical webhook POSTs for one change. Is there a dedupe key we should use?',
    ],
  },
  {
    id: 'mobile-push-delayed',
    category: 'mobile',
    title: 'Mobile push notifications arrive hours late',
    fix: 'Disable battery optimization for the app and re-enable notifications in Settings > Notifications > Push; aggressive battery savers defer the push channel, so alerts batch up hours later.',
    variants: [
      'Push notifications on Android arrive hours after the message. In-app they are instant.',
      'Mobile alerts are delayed by two or three hours on my phone, teammates on iPhone get them immediately.',
      'Notifications only show up when I open the app. Background push seems asleep.',
      'Why are phone notifications so late? Mentions from the morning ping me at lunch.',
    ],
  },
  {
    id: 'report-timezone-offset',
    category: 'data',
    title: 'Reports show times in UTC instead of local timezone',
    fix: 'Set the workspace timezone under Settings > General > Timezone; scheduled reports use the workspace zone, not each viewer browser zone, so exports were stamped in UTC.',
    variants: [
      'Exported reports show timestamps five hours off. It looks like everything is in UTC.',
      'The daily report email lists activity at 3am our time, but nobody works then. Timezone looks wrong.',
      'Report times do not match our local clock, they seem shifted. Where is the timezone setting?',
      'CSV export timestamps are UTC while the dashboard shows local time. Inconsistent and confusing finance.',
    ],
  },
  {
    id: 'seat-limit-invite',
    category: 'billing',
    title: 'Cannot invite teammate, seat limit reached',
    fix: 'Deactivated members still hold seats: open Settings > Members, filter by Deactivated, release their seats, then resend the invite. Add seats under Billing if the team truly grew.',
    variants: [
      'Inviting a new teammate fails with seat limit reached, but we only have 8 active people on a 10 seat plan.',
      'Cannot add a user, it says no seats left even though two colleagues left months ago.',
      'Invite blocked by seat limit. We removed old staff but the count never went down.',
      'Plan says 10 seats, 8 active users, still cannot invite. Where are the other seats going?',
    ],
  },
  {
    id: 'api-rate-limit-429',
    category: 'integrations',
    title: 'API returns 429 during nightly sync',
    fix: 'Batch requests and respect the Retry-After header: the nightly sync bursts past 600 requests per minute. Spread calls with exponential backoff and use the bulk endpoint for records.',
    variants: [
      'Our nightly sync hits 429 Too Many Requests halfway through and dies. Daytime calls are fine.',
      'API rate limit errors during bulk import, thousands of records fail after a few minutes.',
      'Getting 429 responses when syncing inventory at night. What is the actual limit?',
      'Integration works for small batches but large syncs get throttled with 429.',
    ],
  },
  {
    id: 'search-index-stale',
    category: 'data',
    title: 'Search does not find newly created records',
    fix: 'Trigger a reindex from Settings > Search > Rebuild index; the incremental indexer stalled after the last import, so new records were missing until the rebuild completes.',
    variants: [
      'Records created today do not appear in search, older ones show fine.',
      'Search results are stale, new customers are invisible until the next day.',
      'I created a ticket an hour ago and search cannot find its exact title.',
      'Global search misses recent entries. Browsing the list shows them, search does not.',
    ],
  },
  {
    id: 'email-spam-folder',
    category: 'account',
    title: 'Notification emails land in spam',
    fix: 'Add the SPF include and DKIM CNAME shown in Settings > Email > Domain authentication to DNS, then send a test; unauthenticated mail from the custom domain was failing DMARC alignment.',
    variants: [
      'All notification emails go to spam since we switched to our own domain.',
      'Customers say our emails land in junk. We use a custom sending domain.',
      'Password and alert emails are filtered as spam by Gmail. How do we fix deliverability?',
      'Emails from the workspace are marked spam, especially to Outlook users.',
    ],
  },
  {
    id: 'dashboard-widget-blank',
    category: 'ui',
    title: 'Dashboard widget renders blank after update',
    fix: 'Clear the cached dashboard layout: open the dashboard, choose Reset layout from the gear menu, then re-add the widget. The old layout referenced a removed chart type and rendered empty.',
    variants: [
      'One dashboard widget is completely blank since yesterday update, others load fine.',
      'The revenue chart widget shows an empty box. Refreshing does not help.',
      'Widget area is white with no error. It worked last week.',
      'Custom dashboard loads but the main graph never renders, just blank space.',
    ],
  },
  {
    id: 'file-upload-size',
    category: 'data',
    title: 'Large file uploads fail at 90 percent',
    fix: 'Files over 50 MB need the chunked uploader: enable Settings > Files > Chunked uploads, or compress the archive below 50 MB. Single-request uploads time out near completion.',
    variants: [
      'Uploading an 80 MB video fails at about 90 percent every time.',
      'Large attachments never finish uploading, small files are fine.',
      'File upload stalls near the end for big PDFs and then errors out.',
      'We cannot share the 120 MB design archive, upload dies close to done.',
    ],
  },
  {
    id: 'two-factor-recovery',
    category: 'account',
    title: 'Lost phone with authenticator app',
    fix: 'A workspace admin can reset two-factor from Settings > Members > user > Reset 2FA after verifying identity on a video call; the user then re-enrolls an authenticator and saves new recovery codes.',
    variants: [
      'I lost my phone with the authenticator app and cannot pass two-factor login.',
      'New phone, authenticator codes are gone, locked out by 2FA. Recovery codes also missing.',
      'Employee changed phones and cannot log in because of two factor. Admin help needed.',
      'Authenticator app was deleted, now every login asks for a code I cannot produce.',
    ],
  },
  {
    id: 'automation-double-trigger',
    category: 'integrations',
    title: 'Automation rule fires twice per event',
    fix: 'The rule exists in two workspaces connected to the same project: disable the duplicate under Automations > Rules, keep one owner, and add a condition on the status change so replays do not re-fire.',
    variants: [
      'Our automation sends the welcome email twice for every new signup.',
      'Rule triggers double, customers get two identical messages minutes apart.',
      'Automation action runs two times per event. We only created one rule, I think.',
      'Duplicate automation runs are spamming the channel with the same alert twice.',
    ],
  },
];

/** Small product knowledge base (runbooks). One doc per issue area, partial coverage on purpose. */
export const KB_DOCS = ISSUES.map((issue, i) => ({
  id: `kb-${issue.id}`,
  title: `Runbook: ${issue.title}`,
  body:
    `Symptoms: ${issue.variants[0]} ` +
    `Known resolution: ${issue.fix} ` +
    `Escalate to tier 2 if the steps above do not resolve it within one business day. ` +
    `Reference code NW-${1000 + i}.`,
}));

/**
 * Build the 60-ticket queue. Round-robin by variant round with a seeded
 * shuffle inside each round: round 0 = 15 first-time issues, rounds 1-3 = repeats.
 */
export function buildTickets(seed = 42) {
  const rand = mulberry32(seed);
  const tickets = [];
  for (let round = 0; round < 4; round++) {
    const order = ISSUES.map((issue) => ({ issue, variant: issue.variants[round] }));
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const { issue, variant } of order) {
      tickets.push({
        id: `T-${String(tickets.length + 1).padStart(3, '0')}`,
        issueId: issue.id,
        category: issue.category,
        subject: issue.title,
        body: variant,
        round,
        isRepeat: round > 0,
      });
    }
  }
  return tickets;
}

export function issueById(id) {
  return ISSUES.find((i) => i.id === id);
}
