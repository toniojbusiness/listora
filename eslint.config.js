// @ts-check
import { builtinModules } from 'node:module';

import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Node runs .ts sources directly, so relative imports must name the real .ts file.
const noJsImports = {
  regex: '^\\.{1,2}/.*\\.js$',
  message: 'Import the .ts source file; Node type stripping has no .js output.',
};

// The web app (apps/web) runs in a browser: docs/features/web.md has each rule's reason.
const WEB_SOURCES = ['apps/web/src/**/*.{ts,tsx}'];
const WEB_TESTS = ['apps/web/src/**/*.test.{ts,tsx}', 'apps/web/src/**/testing/**'];
const nodeOnly = 'The web app runs in a browser: nothing of Node may be imported.';
const webImports = {
  paths: builtinModules
    .filter((name) => !name.startsWith('_'))
    .map((name) => ({ name, message: nodeOnly })),
  patterns: [
    noJsImports,
    { regex: '^node:', message: nodeOnly },
    {
      // Server packages must never reach the browser bundle.
      regex: '^@listora/(?!api-contract/types$)',
      message: 'Of the workspace, the web app may import only @listora/api-contract/types.',
    },
  ],
};
// Text never becomes markup or code.
const noMarkup = 'Draw text as text: nothing in the web app turns a string into markup or code.';
const webSyntax = [
  { selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]', message: noMarkup },
  { selector: 'Property[key.name="dangerouslySetInnerHTML"]', message: noMarkup },
  {
    selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML|srcdoc)$/]',
    message: noMarkup,
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(insertAdjacentHTML|setHTMLUnsafe|createContextualFragment)$/]',
    message: noMarkup,
  },
  {
    selector: 'CallExpression[callee.object.name="document"][callee.property.name=/^write(ln)?$/]',
    message: noMarkup,
  },
  {
    selector: 'JSXOpeningElement[name.name="a"] > JSXAttribute[name.name="target"]',
    message: 'A link that leaves the app is an ExternalLink, which checks the address.',
  },
];
// Nothing is kept between visits, and the sign-in is kept only where the session module says.
const noKeeping = 'The web app keeps nothing in the browser between visits.';
const sessionOnly = 'Only the session module keeps anything, and only for the life of the tab.';
const webStores = ['localStorage', 'indexedDB', 'caches', 'cookieStore'];
const webGlobals = [
  ...webStores.map((name) => ({ name, message: noKeeping })),
  { name: 'sessionStorage', message: sessionOnly },
];
const webProperties = [
  ...['window', 'globalThis', 'self'].flatMap((object) => [
    ...webStores.map((property) => ({ object, property, message: noKeeping })),
    { object, property: 'sessionStorage', message: sessionOnly },
  ]),
  { object: 'document', property: 'cookie', message: noKeeping },
  { object: 'navigator', property: 'serviceWorker', message: 'The web app has no service worker.' },
];

export default defineConfig(
  {
    ignores: [
      '**/node_modules/',
      '**/.tsbuild/',
      '.local/',
      '.build/',
      'coverage/',
      'infra/cdk.out/',
      'apps/ios/',
      'apps/web/dist/',
      // Generated from openapi.yaml by `npm run contract:generate`; checked for drift instead.
      'packages/api-contract/src/generated/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        // Root config files are outside every workspace tsconfig; lint them with defaults.
        projectService: {
          allowDefaultProject: ['*.js', '*.ts'],
          defaultProject: 'tsconfig.base.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-restricted-imports': ['error', { patterns: [noJsImports] }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      // Test doubles often return promises from non-async callbacks.
      '@typescript-eslint/require-await': 'off',
    },
  },
  {
    files: WEB_SOURCES,
    ignores: WEB_TESTS,
    languageOptions: {
      globals: {
        ...Object.fromEntries(Object.keys(globals.node).map((name) => [name, 'off'])),
        ...globals.browser,
      },
    },
    rules: {
      'no-restricted-imports': ['error', webImports],
      'no-restricted-syntax': ['error', ...webSyntax],
      'no-restricted-globals': ['error', ...webGlobals],
      'no-restricted-properties': ['error', ...webProperties],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    // The one place the sign-in is kept, in the tab's session storage (docs/features/web.md).
    files: ['apps/web/src/session/tab-store.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...webGlobals.filter((entry) => entry.name !== 'sessionStorage'),
      ],
    },
  },
  prettier,
);
