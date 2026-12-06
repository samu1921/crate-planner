import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const backend = 'http://localhost:3000';

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    // vue-i18n feature flags: composition API only, no devtools hooks in production
    __VUE_I18N_FULL_INSTALL__: true,
    __VUE_I18N_LEGACY_API__: false,
    __INTLIFY_PROD_DEVTOOLS__: false,
  },
  server: {
    port: 5173,
    // Everything the server owns: the REST API, the OAuth endpoints, discovery documents and the MCP endpoint
    proxy: Object.fromEntries(['/api', '/oauth', '/.well-known', '/mcp'].map((prefix) => [prefix, { target: backend }])),
  },
});
