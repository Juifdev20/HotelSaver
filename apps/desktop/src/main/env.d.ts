// Variables injectees au build par electron-vite (prefixe MAIN_VITE_ pour le process principal).
interface ImportMetaEnv {
  readonly MAIN_VITE_API_URL?: string;
  readonly MAIN_VITE_SUPABASE_URL?: string;
  readonly MAIN_VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Injecté à la construction (electron.vite.config.ts) : vrai pour la version de TEST (HOTELSAVER_ENV=test). */
declare const __ENV_TEST__: boolean;
