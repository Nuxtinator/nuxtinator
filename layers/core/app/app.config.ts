export default defineAppConfig({
  // How system email looks (password resets, invites, notices from layers).
  // The host admin can change each field on /admin/email, and an org on its
  // email settings. `logoUrl`: a PNG, JPEG or GIF at a permanent public URL.
  email: {
    name: '',
    logoUrl: '',
    color: '#111827',
    footer: ''
  },
  rail: {
    // The desktop rail starts with names next to its icons.
    expanded: false,
    // The "All apps" link at the top of the rail; `{ title, icon, path }`
    // points it somewhere else.
    launcher: true,
    // The tenancy layer's organization settings link at the bottom of the rail.
    orgSettings: true,
    // Group org apps under category headings in the rail, the launcher and the
    // dashboard, arranged on the org's Apps settings page. `false`: one list.
    categories: true
  },
  ui: {
    colors: {
      primary: 'green',
      neutral: 'slate'
    },
    toast: {
      slots: {
        close: 'toast-countdown rounded-full'
      }
    },
    card: {
      defaultVariants: {
        variant: 'subtle'
      },
      variants: {
        variant: {
          subtle: {
            root: 'dark:ring-accented'
          }
        }
      }
    }
  }
})
