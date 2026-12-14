// The eve channel and the integrations page must present the same Connect
// subject issuer, or a grant made through one is invisible to the other. It
// lives here, outside both, so neither can quietly change it.
export const CONNECT_ISSUER = "better-auth";
