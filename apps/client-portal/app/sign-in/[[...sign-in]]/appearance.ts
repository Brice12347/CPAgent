/** Clerk's sign-in form, dressed in the portal's tokens (see docs/DESIGN.md). */
export const clerkAppearance = {
  variables: {
    colorBackground: '#ffffff',
    colorForeground: '#10263f',
    colorMutedForeground: '#4a5d73',
    colorMuted: '#eaf1f8',
    colorPrimary: '#17548f',
    colorPrimaryForeground: '#ffffff',
    colorInput: '#ffffff',
    colorInputForeground: '#10263f',
    colorNeutral: '#10263f',
    colorBorder: '#7489a0',
    colorRing: '#17548f',
    colorDanger: '#a8322b',
    colorSuccess: '#1f6b47',
    colorShadow: 'transparent',
    fontFamily: 'var(--sans)',
    fontFamilyButtons: 'var(--sans)',
    fontSize: '16px',
    borderRadius: '8px',
  },
  options: {
    socialButtonsVariant: 'blockButton',
  },
  elements: {
    rootBox: { width: '100%', display: 'flex', justifyContent: 'center' },
    cardBox: {
      width: '100%',
      maxWidth: '420px',
      border: 0,
      borderRadius: '4px',
      boxShadow: '0 18px 40px -18px rgba(6, 26, 54, 0.55)',
    },
    card: { boxShadow: 'none', border: 0 },
    // The page's own headline says what this is, so Clerk's header is not repeated.
    header: { display: 'none' },
    formFieldLabel: { fontSize: '15px', fontWeight: 600, color: '#10263f' },
    // Clerk draws field edges with its own box-shadow, too faint to see, so the edge is set with
    // !important to win over Clerk's more specific rules. Focus uses the page's own outline ring.
    formFieldInput: {
      minHeight: '48px',
      fontSize: '16px',
      boxShadow: '0 0 0 1px #7489a0 !important',
      '&:hover': { boxShadow: '0 0 0 1px #10263f !important' },
    },
    formButtonPrimary: { minHeight: '48px', fontSize: '16px', fontWeight: 600, boxShadow: 'none' },
    socialButtonsBlockButton: { minHeight: '48px', boxShadow: '0 0 0 1px #7489a0 !important', '&:hover': { background: '#eaf1f8' } },
    socialButtonsBlockButtonText: { color: '#10263f', fontSize: '16px', fontWeight: 600 },
    dividerLine: { background: '#cbd8e5' },
    footer: { background: '#eaf1f8' },
    footerActionLink: { color: '#17548f', textDecoration: 'underline', textUnderlineOffset: '3px' },
  },
} as const;
