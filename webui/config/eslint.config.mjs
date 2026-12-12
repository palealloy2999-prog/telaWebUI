import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
export default ts.config(
  { ignores: ['user/**', 'runtime/**', 'downloads/**', '**/node_modules/**', 'dist/**', 'tela/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  { files: ['launcher/core.mjs'], rules: { 'no-control-regex': 'off' } },
);
