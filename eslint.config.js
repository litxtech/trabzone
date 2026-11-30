const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const nodeGlobals = require('globals').node;

module.exports = defineConfig([
  expoConfig,
  {
    files: ['scripts/**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: nodeGlobals,
    },
    rules: {
      'import/no-unresolved': 'off',
    },
  },
  {
    // Yönetim paneli yalnızca web derlemesinde bulunur (bkz. metro.config.js).
    // Uygulama ekranlarından admin koduna import yapılırsa panel native pakete
    // geri sızacağı için bu kural o yolu kapatır.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/app/admin/**',
      'src/features/admin/**',
      'src/features/**/admin/**',
      // Demo veri paneli yalnızca /admin/demo ekranından kullanılır.
      'src/features/demo/components/DemoDataPanel.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/features/admin', '@/features/admin/*'],
              message:
                'Yönetim paneli kodu yalnızca web derlemesinde bulunur; uygulama ekranlarından import edilemez.',
            },
          ],
        },
      ],
    },
  },
  {
    ignores: [
      "dist/*",
      ".expo/**/*",
      ".expo-verify/**/*",
      ".expo-export-check/**/*",
      ".cache-web-export/**/*",
      ".tmp-*/**/*",
      ".tmp-*",
      "tmp-*",
      "android/**/*",
      ".github/**/*",
      "node_modules/**/*",
      "supabase/functions/**/*",
      "api/**/*",
      "server/**/*"
    ],
  }
]);
