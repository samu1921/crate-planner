import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig(({ mode }) => {
  // VITE_API_TARGET (the server to proxy to) and VITE_DEV_PORT come from the environment or an .env file, so two
  // checkouts or two server instances can run side by side
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const backend = env.VITE_API_TARGET || 'http://localhost:3000';
  const port = Number(env.VITE_DEV_PORT) || 5173;

  return {
    plugins: [vue()],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      // vue-i18n feature flags: composition API only, no devtools hooks in production
      __VUE_I18N_FULL_INSTALL__: true,
      __VUE_I18N_LEGACY_API__: false,
      __INTLIFY_PROD_DEVTOOLS__: false,
    },
    server: {
      port,
      // Everything the server owns: the REST API, the OAuth endpoints, discovery documents and the MCP endpoint
      proxy: Object.fromEntries(['/api', '/oauth', '/.well-known', '/mcp'].map((prefix) => [prefix, { target: backend }])),
    },
  };
});
