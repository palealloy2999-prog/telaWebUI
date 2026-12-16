import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';
export default ts.config(
  { ignores: ['user/**', 'runtime/**', 'downloads/**', '**/node_modules/**', 'dist/**', 'tela/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['webui/src/**/*.{js,mjs,jsx,ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  { files: ['launcher/core.mjs'], rules: { 'no-control-regex': 'off' } },
);
