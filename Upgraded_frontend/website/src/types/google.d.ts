/**
 * The small part of Google Identity Services this app uses.
 *
 * Only the ID-token credential flow is declared: there is no access-token
 * client, no client secret and no profile scope in this app.
 */

interface GoogleCredentialResponse {
  /** The signed ID token (a JWT). This is the only value sent to the backend. */
  credential?: string
  /** How the user chose the account. Informational only. */
  select_by?: string
  clientId?: string
}

interface GoogleIdConfiguration {
  client_id: string
  callback: (response: GoogleCredentialResponse) => void
  /** Never reuse a previous choice silently: account switching must be explicit. */
  auto_select?: boolean
  cancel_on_tap_outside?: boolean
}

interface GoogleButtonConfiguration {
  type?: 'standard' | 'icon'
  theme?: 'outline' | 'filled_blue' | 'filled_black'
  size?: 'large' | 'medium' | 'small'
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
  shape?: 'rectangular' | 'pill' | 'circle' | 'square'
  logo_alignment?: 'left' | 'center'
  width?: number
}

interface GoogleIdentityServices {
  accounts: {
    id: {
      initialize(config: GoogleIdConfiguration): void
      renderButton(parent: HTMLElement, options: GoogleButtonConfiguration): void
      disableAutoSelect(): void
      cancel(): void
    }
  }
}

interface Window {
  google?: GoogleIdentityServices
}
