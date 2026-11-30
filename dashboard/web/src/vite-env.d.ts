/// <reference types="vite/client" />

/**
 * Build-time flags read by the frontend. VITE_MOCK=1 serves every API call from lib/mock.ts (development only);
 * VITE_MOCK_ROLE picks the mock session role (none, mod or admin).
 */
interface ImportMetaEnv {
  readonly VITE_MOCK?: string;
  readonly VITE_MOCK_ROLE?: string;
}
