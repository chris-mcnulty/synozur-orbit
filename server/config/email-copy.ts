// Centralized Email Copy Configuration
// All email text content is managed here for easy maintenance and updates

export const EMAIL_CONFIG = {
  branding: {
    productName: 'Orbit',
    companyName: 'The Synozur Alliance',
    supportEmail: 'contactus@synozur.com',
    productUrl: 'https://orbit.synozur.com',
    appUrl: 'https://orbit.synozur.com/app',
    headerImageUrl: 'https://orbit.synozur.com/images/email-header.jpg',
  },
  
  expiry: {
    verificationLink: '24 hours',
    inviteLink: '7 days',
    passwordResetLink: '1 hour',
  },
};

// Helper to interpolate variables in templates
export function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? ''));
}

// ============================================
// VERIFICATION EMAIL
// ============================================
export const VERIFICATION_EMAIL = {
  subject: 'Verify your email address - Orbit by Synozur',
  heading: 'Verify your email address',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  body: `Thank you for signing up for Orbit! To complete your registration and set up your organization, please verify your email address by clicking the button below:`,
  buttonText: 'Verify Email Address',
  linkInstructions: 'Or copy and paste this link into your browser:',
  expiryNotice: `This verification link will expire in ${EMAIL_CONFIG.expiry.verificationLink}.`,
  postVerification: `Once verified, you'll be set up as the administrator for your organization and can start tracking competitors and generating AI-powered insights.`,
  disclaimer: `If you didn't create an account with Orbit, you can safely ignore this email.`,
  
  plainText: (name: string, verificationLink: string) => `
Hi ${name},

Thank you for signing up for Orbit! To complete your registration and set up your organization, please verify your email address by clicking the link below:

${verificationLink}

This verification link will expire in ${EMAIL_CONFIG.expiry.verificationLink}.

Once verified, you'll be set up as the administrator for your organization and can start tracking competitors and generating AI-powered insights.

If you didn't create an account with Orbit, you can safely ignore this email.

© ${new Date().getFullYear()} ${EMAIL_CONFIG.branding.companyName}, LLC. All rights reserved.
  `.trim(),
};

// ============================================
// WELCOME EMAIL
// ============================================
export const WELCOME_EMAIL = {
  subject: (companyName: string) => `Welcome to Orbit - ${companyName} is ready!`,
  heading: (name: string) => `Welcome to Orbit, ${name}!`,
  body: (companyName: string) => `Your email has been verified and <span class="highlight">${companyName}</span> is now set up on Orbit. As the organization administrator, you can invite team members and manage your competitive intelligence.`,
  nextStepsIntro: `Here's what you can do next:`,
  features: [
    {
      title: '1. Add Competitors',
      description: 'Enter competitor URLs and Orbit will automatically analyze their positioning and messaging.',
    },
    {
      title: '2. Upload Your Positioning Docs',
      description: 'Add your messaging guidelines, brand docs, or pitch decks for AI-powered comparison.',
    },
    {
      title: '3. Run AI Analysis',
      description: 'Let Claude analyze your positioning vs competitors and identify gaps and opportunities.',
    },
  ],
  buttonText: 'Get Started',
  
  plainText: (name: string, companyName: string) => 
    `Welcome to Orbit, ${name}! Your email has been verified and ${companyName} is now set up. Get started at ${EMAIL_CONFIG.branding.appUrl}`,
};

// ============================================
// TEAM INVITE EMAIL
// ============================================
export const TEAM_INVITE_EMAIL = {
  subject: (inviterName: string, companyName: string) => `${inviterName} invited you to join ${companyName} on Orbit`,
  heading: (companyName: string) => `You've been invited to join ${companyName} on Orbit`,
  body: (inviterName: string) => `<span class="highlight">${inviterName}</span> has invited you to join their team on Orbit, the AI-powered competitive intelligence platform.`,
  capabilitiesIntro: `As a team member, you'll be able to:`,
  features: [
    {
      title: 'Track Competitors',
      description: 'Monitor competitor websites, social media, and messaging in real-time.',
    },
    {
      title: 'Access AI Insights',
      description: 'Get AI-powered recommendations and gap analysis powered by Claude.',
    },
    {
      title: 'Generate Reports',
      description: 'Create branded PDF reports for stakeholders and leadership.',
    },
  ],
  buttonText: 'Accept Invitation',
  linkInstructions: 'Or copy and paste this link into your browser:',
  expiryNotice: `This invitation link will expire in ${EMAIL_CONFIG.expiry.inviteLink}.`,
  
  plainText: (inviterName: string, companyName: string, inviteLink: string) =>
    `${inviterName} has invited you to join ${companyName} on Orbit. Accept your invitation: ${inviteLink}`,
};

// ============================================
// USER PROVISIONED WELCOME EMAIL (Entra ID)
// ============================================
export const USER_PROVISIONED_EMAIL = {
  subject: (companyName: string) => `You've been added to ${companyName} on Orbit`,
  heading: 'Welcome to Orbit!',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  body: (addedByName: string, companyName: string, role: string) => 
    `<span class="highlight">${addedByName}</span> has added you to <span class="highlight">${companyName}</span>'s team on Orbit, our AI-powered competitive intelligence platform. Your role has been set to <span class="highlight">${role}</span>.`,
  gettingStartedTitle: 'Getting Started',
  gettingStartedBody: 'Since your organization uses Microsoft Entra ID for sign-in, you can access Orbit using your work account. Simply click the button below and sign in with your Microsoft credentials:',
  buttonText: 'Sign In to Orbit',
  capabilitiesTitle: 'What can you do in Orbit?',
  features: [
    {
      title: 'Track Competitors',
      description: 'Monitor competitor websites, social media presence, and messaging strategies in real-time.',
    },
    {
      title: 'AI-Powered Analysis',
      description: 'Get intelligent recommendations and gap analysis powered by Claude AI to strengthen your positioning.',
    },
    {
      title: 'Battle Cards',
      description: 'Access dynamically generated competitive battle cards with key differentiators and talk tracks.',
    },
    {
      title: 'Generate Reports',
      description: 'Create branded PDF reports for stakeholders, leadership, and sales teams.',
    },
  ],
  helpText: (guideLink: string) => `<strong>Need help?</strong> Check out our <a href="${guideLink}" class="link" style="font-size: 15px;">User Guide</a> for step-by-step instructions on using Orbit effectively.`,
  disclaimer: 'If you have any questions, reach out to your administrator or contact support.',
  
  plainText: (name: string, addedByName: string, companyName: string, role: string, loginLink: string, guideLink: string) => `
Hi ${name},

${addedByName} has added you to ${companyName}'s team on Orbit, our AI-powered competitive intelligence platform. Your role has been set to ${role}.

Getting Started:
Since your organization uses Microsoft Entra ID for sign-in, you can access Orbit using your work account. Simply visit ${loginLink} and sign in with your Microsoft credentials.

What can you do in Orbit?
- Track Competitors: Monitor competitor websites, social media presence, and messaging strategies.
- AI-Powered Analysis: Get intelligent recommendations and gap analysis powered by Claude AI.
- Battle Cards: Access dynamically generated competitive battle cards with key differentiators.
- Generate Reports: Create branded PDF reports for stakeholders and leadership.

Need help? Check out our User Guide at ${guideLink}

If you have any questions, reach out to your administrator or contact support.

© ${new Date().getFullYear()} ${EMAIL_CONFIG.branding.companyName}, LLC. All rights reserved.
  `.trim(),
};

// ============================================
// PASSWORD RESET EMAIL
// ============================================
export const PASSWORD_RESET_EMAIL = {
  subject: 'Reset your password - Orbit by Synozur',
  heading: 'Reset your password',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  body: 'We received a request to reset your password for your Orbit account. Click the button below to create a new password:',
  buttonText: 'Reset Password',
  linkInstructions: 'Or copy and paste this link into your browser:',
  expiryNotice: `This link will expire in ${EMAIL_CONFIG.expiry.passwordResetLink} for security reasons.`,
  disclaimer: `If you didn't request a password reset, you can safely ignore this email. Your password will remain unchanged.`,
  
  plainText: (name: string, resetLink: string) =>
    `Hi ${name}, Reset your Orbit password: ${resetLink}. This link expires in ${EMAIL_CONFIG.expiry.passwordResetLink}.`,
};

// ============================================
// TRIAL REMINDER EMAILS
// ============================================
export const TRIAL_REMINDER_EMAILS = {
  // 30-day trial. Keys are stored on the tenant (lastTrialReminderSent), so
  // rename them only together with TRIAL_REMINDER_SCHEDULE in trial-service.ts.
  week1: {
    subject: (name: string) => `How's your first week with Orbit, ${name}?`,
    heading: 'Your First Week with Orbit',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: `You've been using Orbit for a week. Here are a few quick ways to get more from your trial.`,
    tipsTitle: 'Quick tips to get more value:',
    features: [
      {
        title: 'Add your competitors',
        description: 'Orbit watches their websites and social channels and tells you what changed.',
      },
      {
        title: 'Build your GTM plan and messaging',
        description: 'Turn what Orbit learns about your market into a go-to-market plan and a messaging framework.',
      },
      {
        title: 'Create a campaign',
        description: 'Draft social posts and newsletters from your own positioning, ready to review and schedule.',
      },
    ],
    closing: (daysRemaining: number) => `You have <span class="highlight">${daysRemaining} days</span> left in your trial.`,
    includeContactCta: false,
  },

  halfway: {
    subject: (name: string) => `You're halfway through your Orbit trial, ${name}`,
    heading: 'Halfway Through Your Trial',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: `You're halfway through your 30-day Orbit trial. Have you tried these yet?`,
    tipsTitle: 'Worth trying before your trial ends:',
    features: [
      {
        title: 'Battle cards',
        description: 'Key differences and talk tracks for each competitor, ready for your sales team.',
      },
      {
        title: 'Intelligence briefings',
        description: 'A regular summary of what changed in your market and what it means for you.',
      },
      {
        title: 'Product roadmap',
        description: 'Plan features against competitor moves and customer feedback.',
      },
    ],
    closing: (daysRemaining: number) => `You have <span class="highlight">${daysRemaining} days</span> left in your trial.`,
    includeContactCta: false,
  },

  week_left: {
    subject: '7 days left in your Orbit trial',
    heading: 'Your Trial Ends in 7 Days',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: (companyName: string) => `Your Orbit trial for <span class="highlight">${companyName}</span> ends in <span class="highlight">7 days</span>. After that, your account moves to the Free plan automatically unless you upgrade.`,
    tipsTitle: 'What happens when your trial ends:',
    features: [
      {
        title: 'Free plan limits',
        description: 'The Free plan covers 1 competitor and 1 analysis. Battle cards, reports, monitoring, campaigns and the other trial features stop working.',
      },
      {
        title: 'Your data is kept',
        description: 'Nothing is deleted. Everything you created is available again as soon as you upgrade.',
      },
      {
        title: 'Before it ends',
        description: 'Download any PDF reports or battle cards you want to keep.',
      },
    ],
    includeContactCta: true,
  },

  three_days: {
    subject: '3 days left in your Orbit trial',
    heading: 'Only 3 Days Left',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: (companyName: string) => `Your Orbit trial for <span class="highlight">${companyName}</span> ends in <span class="highlight">3 days</span>. After that, your account moves to the Free plan automatically.`,
    closing: `If Orbit has been useful, we'd love to keep working with you.`,
    includeContactCta: true,
  },

  last_day: {
    subject: 'Tomorrow: your Orbit trial ends',
    heading: 'Your Trial Ends Tomorrow',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: (companyName: string) => `This is a final reminder that your Orbit trial for <span class="highlight">${companyName}</span> ends <span class="highlight">tomorrow</span>.`,
    postTrialNote: `After that you can keep using Orbit on the Free plan (1 competitor, 1 analysis). Your data is kept and comes back when you upgrade.`,
    closing: `To keep every feature you've been using, reach out to us today.`,
    includeContactCta: true,
  },

  ended: {
    subject: 'Your Orbit trial has ended',
    heading: 'Your Trial Has Ended',
    greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
    intro: (companyName: string) => `Your 30-day Orbit trial for <span class="highlight">${companyName}</span> has ended.`,
    transitionNote: `Your account is now on the <span class="highlight">Free plan</span>:`,
    tipsTitle: 'What this means:',
    features: [
      {
        title: 'Limited access',
        description: 'You can track 1 competitor and run 1 analysis. Trial features such as battle cards, reports, monitoring and campaigns are paused.',
      },
      {
        title: 'Your data is kept',
        description: 'Nothing was deleted. Everything you created comes back as soon as you upgrade.',
      },
    ],
    closing: `We'd love to hear how Orbit worked for you.`,
    includeContactCta: true,
  },

  // Contact CTA shown in the final week
  contactCta: {
    title: 'Ready to upgrade?',
    body: `If you'd like to keep using everything from your trial, we'd be happy to discuss how we can support your organization.`,
    description: (contactEmail: string) => `Contact us at <a href="mailto:${contactEmail}" class="link" style="font-size: 14px;">${contactEmail}</a> to discuss upgrading to a Pro or Enterprise plan.`,
  },
  
  // Common elements
  loginButton: 'Log in to Orbit',
  footerContact: (contactEmail: string) => `If you have any questions, contact us at <a href="mailto:${contactEmail}" class="link">${contactEmail}</a>.`,
  
  // Plain text templates for trial reminders
  plainText: {
    general: (name: string, heading: string, daysRemaining: number, companyName: string, loginLink: string, contactEmail: string, includeContactCta: boolean) => {
      const contactText = includeContactCta 
        ? `\n\nTo continue using Orbit's full features, contact us at ${contactEmail}.`
        : '';
      return `Hi ${name},\n\n${heading}\n\n${daysRemaining > 0 ? `You have ${daysRemaining} days left in your Orbit trial for ${companyName}.` : `Your Orbit trial for ${companyName} has ended and your account is now on the Free plan.`}${contactText}\n\nLog in: ${loginLink}\n\nContact: ${contactEmail}`;
    },
  },
};

// ============================================
// WEEKLY DIGEST EMAIL
// ============================================
export const WEEKLY_DIGEST_EMAIL = {
  subject: (companyName: string) => `Weekly Competitive Intelligence Update - ${companyName}`,
  heading: 'Your Weekly Competitive Update',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: `Here's what changed in your competitive landscape this week:`,
  noChangesHeading: 'All Quiet This Week',
  noChangesMessage: `No significant competitor changes were detected this week. We'll keep monitoring and alert you when something important happens.`,
  changesFoundHeading: (count: number) => `${count} Update${count === 1 ? '' : 's'} Detected`,
  websiteChangeLabel: 'Website Change',
  socialUpdateLabel: 'Social Update',
  blogPostLabel: 'Blog Post',
  buttonText: 'View Full Details',
  unsubscribeText: 'Manage your notification preferences',
  footerMessage: `You're receiving this email because you opted in to weekly competitive intelligence digests.`,
  plainText: (name: string, companyName: string, changesSummary: string, loginLink: string, settingsLink: string) => 
    `Hi ${name},\n\nYour Weekly Competitive Update for ${companyName}\n\n${changesSummary}\n\nView full details: ${loginLink}\n\nTo unsubscribe from weekly digests, update your preferences: ${settingsLink}`,
};

// ============================================
// INTELLIGENCE BRIEFING DIGEST EMAIL
// ============================================
export const INTELLIGENCE_BRIEFING_DIGEST_EMAIL = {
  subject: (companyName: string, periodLabel?: string, baselineMarketName?: string) => {
    const anchor = baselineMarketName || companyName;
    return periodLabel ? `Intelligence Briefing - ${anchor} (${periodLabel})` : `Intelligence Briefing - ${anchor}`;
  },
  heading: 'Your Intelligence Briefing',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (baselineMarketName?: string, baselineCompanyName?: string) => baselineMarketName
    ? `Here's your AI-synthesized intelligence briefing for the <span class="highlight">${baselineMarketName}</span> baseline market${baselineCompanyName ? `, anchored to <span class="highlight">${baselineCompanyName}</span>` : ''}.`
    : `Here's your AI-synthesized intelligence briefing for the past week:`,
  executiveSummaryHeading: 'Executive Summary',
  actionItemsHeading: 'Top Action Items',
  actionItemUrgencyLabels: {
    immediate: '🔴 Immediate',
    this_week: '🟡 This Week',
    this_month: '🔵 This Month',
    watch: '⚪ Watch',
  } as Record<string, string>,
  viewFullBriefingText: 'View Full Briefing',
  noChangesHeading: 'All Quiet This Week',
  noChangesMessage: `No significant competitor changes were detected this week. We'll keep monitoring and alert you when something important happens.`,
  riskAlertsHeading: 'Risk Alerts',
  riskSeverityLabels: {
    critical: '🚨 Critical',
    warning: '⚠️ Warning',
    watch: '👁️ Watch',
  } as Record<string, string>,
  buttonText: 'View Full Briefing',
  unsubscribeText: 'Manage your notification preferences',
  footerMessage: `You're receiving this email because you opted in to weekly competitive intelligence digests.`,
  plainText: (name: string, companyName: string, executiveSummary: string, actionItemsText: string, briefingLink: string, settingsLink: string, periodLabel?: string, baselineMarketName?: string, baselineCompanyName?: string) => {
    const anchor = baselineMarketName || companyName;
    const baselineLine = baselineMarketName
      ? `Baseline market: ${baselineMarketName}${baselineCompanyName ? ` (${baselineCompanyName})` : ''}\n\n`
      : '';
    return `Hi ${name},\n\nIntelligence Briefing for ${anchor}${periodLabel ? ` (${periodLabel})` : ''}\n\n${baselineLine}Executive Summary:\n${executiveSummary}\n\nTop Action Items:\n${actionItemsText}\n\nView full briefing: ${briefingLink}\n\nTo unsubscribe from weekly digests, update your preferences: ${settingsLink}`;
  },
};

// ============================================
// SUPPORT TICKET NOTIFICATION EMAIL
// ============================================
export const SUPPORT_TICKET_NOTIFICATION_EMAIL = {
  subject: (ticketNumber: number, subject: string) => `[Orbit Support #${ticketNumber}] ${subject}`,
  heading: 'New Support Ticket',
  body: (userName: string, category: string, priority: string, subject: string, description: string) =>
    `A new support ticket has been submitted by <span class="highlight">${userName}</span>.<br/><br/>
    <strong>Category:</strong> ${category}<br/>
    <strong>Priority:</strong> ${priority}<br/>
    <strong>Subject:</strong> ${subject}<br/><br/>
    <strong>Description:</strong><br/>${description.substring(0, 1000)}`,
  buttonText: 'View in Admin',
  plainText: (userName: string, ticketNumber: number, category: string, priority: string, subject: string, description: string) =>
    `New support ticket #${ticketNumber} from ${userName}\n\nCategory: ${category}\nPriority: ${priority}\nSubject: ${subject}\n\n${description.substring(0, 1000)}`,
};

// ============================================
// SUPPORT TICKET CONFIRMATION EMAIL
// ============================================
export const SUPPORT_TICKET_CONFIRMATION_EMAIL = {
  subject: (ticketNumber: number) => `Your support ticket #${ticketNumber} has been received`,
  heading: 'We received your request',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  body: (ticketNumber: number, subject: string) =>
    `Thank you for contacting Orbit support. Your ticket <span class="highlight">#${ticketNumber}</span> regarding "<strong>${subject}</strong>" has been received and our team will review it shortly.`,
  closing: 'You can track the status of your ticket and add replies from the Support page in Orbit.',
  buttonText: 'View My Tickets',
  plainText: (name: string, ticketNumber: number, subject: string) =>
    `Hi ${name},\n\nYour support ticket #${ticketNumber} regarding "${subject}" has been received. Our team will review it shortly.\n\nYou can track your ticket from the Support page in Orbit.`,
};

// ============================================
// SUPPORT TICKET REPLY EMAIL
// ============================================
export const SUPPORT_TICKET_REPLY_EMAIL = {
  subject: (ticketNumber: number, subject: string) => `[Orbit Support #${ticketNumber}] Re: ${subject}`,
  headingForOwner: 'New reply on your support ticket',
  headingForAssignee: 'New customer reply on a support ticket',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  bodyForOwner: (ticketNumber: number, subject: string, fromName: string, message: string) =>
    `<strong>${fromName}</strong> from Orbit Support replied to your ticket <span class="highlight">#${ticketNumber}</span> ("${subject}"):<br/><br/>
    <blockquote style="border-left: 3px solid #810FFB; margin: 0; padding: 8px 16px; background: rgba(129, 15, 251, 0.05); white-space: pre-wrap;">${message.substring(0, 2000)}</blockquote>`,
  bodyForAssignee: (ticketNumber: number, subject: string, fromName: string, message: string) =>
    `<strong>${fromName}</strong> replied to ticket <span class="highlight">#${ticketNumber}</span> ("${subject}"):<br/><br/>
    <blockquote style="border-left: 3px solid #810FFB; margin: 0; padding: 8px 16px; background: rgba(129, 15, 251, 0.05); white-space: pre-wrap;">${message.substring(0, 2000)}</blockquote>`,
  buttonTextOwner: 'View Ticket',
  buttonTextAssignee: 'View in Admin',
  plainTextOwner: (name: string, ticketNumber: number, subject: string, fromName: string, message: string) =>
    `Hi ${name},\n\n${fromName} from Orbit Support replied to your ticket #${ticketNumber} ("${subject}"):\n\n${message.substring(0, 2000)}\n\nView and reply: open the Support page in Orbit.`,
  plainTextAssignee: (name: string, ticketNumber: number, subject: string, fromName: string, message: string) =>
    `Hi ${name},\n\n${fromName} replied to ticket #${ticketNumber} ("${subject}"):\n\n${message.substring(0, 2000)}\n\nView and reply in the Admin console.`,
};

// ============================================
// SCHEDULED BRIEFING PODCAST EMAIL
// ============================================
export const SCHEDULED_BRIEFING_EMAIL = {
  subject: (companyName: string, baselineCompanyName?: string, periodLabel?: string, baselineMarketName?: string) => {
    const anchor = baselineMarketName || baselineCompanyName || companyName;
    return periodLabel ? `Your Weekly Intelligence Briefing — ${anchor} (${periodLabel})` : `Your Weekly Intelligence Briefing — ${anchor}`;
  },
  heading: 'Your Weekly Intelligence Briefing',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (baselineCompanyName?: string, baselineMarketName?: string) => baselineMarketName
    ? `Your scheduled weekly intelligence briefing is ready for the <span class="highlight">${baselineMarketName}</span> baseline market${baselineCompanyName ? `, anchored to <span class="highlight">${baselineCompanyName}</span>` : ''}. Here are the highlights:`
    : baselineCompanyName
    ? `Your scheduled weekly intelligence briefing is ready. This report is anchored to <span class="highlight">${baselineCompanyName}</span> as the baseline company. Here are the highlights:`
    : `Your scheduled weekly intelligence briefing is ready. Here are the highlights:`,
  executiveSummaryHeading: 'Executive Summary',
  actionItemsHeading: 'Top Action Items',
  actionItemUrgencyLabels: {
    immediate: '🔴 Immediate',
    this_week: '🟡 This Week',
    this_month: '🔵 This Month',
    watch: '⚪ Watch',
  } as Record<string, string>,
  riskAlertsHeading: 'Risk Alerts',
  riskSeverityLabels: {
    critical: '🚨 Critical',
    warning: '⚠️ Warning',
    watch: '👁️ Watch',
  } as Record<string, string>,
  podcastHeading: 'Listen to the Podcast',
  podcastDescription: 'Catch up on this week\'s competitive intelligence in our podcast-style audio briefing. Perfect for your commute or while multitasking.',
  podcastButtonText: 'Listen to Podcast',
  viewBriefingButtonText: 'View Full Briefing',
  unsubscribeText: 'Manage your briefing subscription preferences',
  footerMessage: `You're receiving this email because you subscribed to weekly intelligence briefing updates.`,
  plainText: (name: string, companyName: string, executiveSummary: string, actionItemsText: string, briefingLink: string, podcastLink: string, settingsLink: string, periodLabel?: string, baselineCompanyName?: string, baselineMarketName?: string) => {
    const anchor = baselineMarketName || baselineCompanyName || companyName;
    const anchorLine = baselineMarketName
      ? `Baseline market: ${baselineMarketName}${baselineCompanyName ? ` (${baselineCompanyName})` : ''}\n\n`
      : baselineCompanyName ? `Baseline company: ${baselineCompanyName}\n\n` : '';
    return `Hi ${name},\n\nYour Weekly Intelligence Briefing — ${anchor}${periodLabel ? ` (${periodLabel})` : ''}\n\n${anchorLine}Executive Summary:\n${executiveSummary}\n\nTop Action Items:\n${actionItemsText}\n\nListen to podcast: ${podcastLink}\n\nView full briefing: ${briefingLink}\n\nTo unsubscribe, update your preferences: ${settingsLink}`;
  },
};

// ============================================
// COMPETITOR ALERT EMAIL
// ============================================
export const SEO_MOVEMENT_ALERT_EMAIL = {
  subject: (companyName: string, marketLabel?: string) =>
    `📈 SEO movement detected — ${companyName}${marketLabel ? ` (${marketLabel})` : ''}`,
  heading: 'Weekly SEO movement alert',
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (companyName: string, marketLabel?: string) =>
    `Here are the biggest week-over-week ranking changes for <span class="highlight">${companyName}</span>${marketLabel ? ` in <span class="highlight">${marketLabel}</span>` : ''}.`,
  gainersHeading: 'Top gainers',
  losersHeading: 'Top losses',
  noMoversMessage: 'No significant week-over-week movement this run.',
  buttonText: 'Open SEO Dashboard',
  unsubscribeText: 'Manage your alert preferences in Settings',
  footerMessage: `You're receiving this because you enabled change alerts and your tenant has SEO tracking enabled.`,
  plainText: (
    name: string,
    companyName: string,
    marketLabel: string | undefined,
    gainersText: string,
    losersText: string,
    link: string,
    settingsLink: string,
  ) =>
    `Hi ${name},\n\nWeekly SEO movement alert for ${companyName}${marketLabel ? ` (${marketLabel})` : ''}\n\nTop gainers:\n${gainersText || '(none)'}\n\nTop losses:\n${losersText || '(none)'}\n\nView details: ${link}\n\nManage alert preferences: ${settingsLink}`,
};

export const COMPETITOR_TONE_SHIFT_EMAIL = {
  subject: (competitorName: string) => `🎙️ Tone shift detected — ${competitorName}`,
  heading: (competitorName: string) => `Tone shift: ${competitorName}`,
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (competitorName: string) =>
    `Our analyzer detected a meaningful change in how <span class="highlight">${competitorName}</span> is communicating across captured content.`,
  buttonText: 'Open competitor profile',
  unsubscribeText: 'Manage your alert preferences in Settings',
  footerMessage: `You're receiving this because tone-shift alerts are enabled for your tenant.`,
  plainText: (
    name: string,
    competitorName: string,
    reason: string,
    summary: string,
    link: string,
    settingsLink: string,
  ) =>
    `Hi ${name},\n\nTone shift detected for ${competitorName} (${reason}).\n\n${summary}\n\nOpen competitor: ${link}\n\nManage alert preferences: ${settingsLink}`,
};

export const FEEDBACK_STATUS_UPDATE_EMAIL = {
  subject: (productName: string, status: string) => {
    const emoji = status === 'shipped' ? '🚀' : status === 'planned' ? '📋' : '🔔';
    const label = status === 'shipped' ? 'Shipped' : status === 'planned' ? 'On the roadmap' : 'Status updated';
    return `${emoji} ${label}: your ${productName} feedback`;
  },
  heading: (status: string) =>
    status === 'shipped'
      ? `We shipped what you asked for`
      : status === 'planned'
      ? `Your idea is on the roadmap`
      : `Feedback status updated`,
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (productName: string, status: string) =>
    status === 'shipped'
      ? `Great news — feedback you shared on <span class="highlight">${productName}</span> has been shipped.`
      : status === 'planned'
      ? `Thanks for the idea on <span class="highlight">${productName}</span>. We've added it to the planned roadmap.`
      : `An update on feedback you shared for <span class="highlight">${productName}</span>:`,
  voterIntro: (productName: string, status: string) =>
    status === 'shipped'
      ? `An idea you upvoted on <span class="highlight">${productName}</span> has shipped.`
      : status === 'planned'
      ? `An idea you upvoted on <span class="highlight">${productName}</span> is now on the planned roadmap.`
      : `An idea you upvoted on <span class="highlight">${productName}</span> changed status.`,
  buttonText: 'View on the feedback board',
  footerMessage: `You're receiving this because you submitted or upvoted this feedback. The product owner can disable these emails per product.`,
  plainText: (
    name: string,
    productName: string,
    feedbackTitle: string,
    status: string,
    link: string,
    asVoter: boolean,
  ) =>
    `Hi ${name},\n\n${asVoter ? 'An idea you upvoted' : 'Your feedback'} on ${productName} is now ${status}.\n\nFeedback: ${feedbackTitle}\n\nView: ${link}\n`,
};

export const COMPETITOR_ALERT_EMAIL = {
  subject: (competitorName: string, significance: string) =>
    `${significance === 'high' ? '🔴' : significance === 'medium' ? '🟡' : '🔵'} ${competitorName} — ${significance}-significance change detected`,
  heading: (competitorName: string) => `Competitor Update: ${competitorName}`,
  greeting: (name: string) => `Hi <span class="highlight">${name}</span>,`,
  intro: (competitorName: string) =>
    `We detected a significant change on <span class="highlight">${competitorName}</span>'s website:`,
  buttonText: 'View Changes in Orbit',
  unsubscribeText: 'Manage your alert preferences in Settings',
  footerMessage: `You're receiving this email because you enabled competitor change alerts.`,
  plainText: (name: string, competitorName: string, summary: string, significance: string, link: string, settingsLink: string) =>
    `Hi ${name},\n\nCompetitor Update: ${competitorName}\nSignificance: ${significance}\n\n${summary}\n\nView changes: ${link}\n\nManage alert preferences: ${settingsLink}`,
};
