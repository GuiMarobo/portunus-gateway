import eslint from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import tseslint from 'typescript-eslint';

const FRAMEWORK_AND_DRIVER_PACKAGES = [
  '@nestjs/*',
  'fastify',
  'drizzle-orm',
  'ioredis',
  'amqplib',
  'bullmq',
];

const CONFIGURATION_ENTRY_POINTS = [
  'apps/*/src/main.ts',
  'apps/gateway/src/demo/ready-demo.mts',
  'libs/database/drizzle.config.ts',
];

const K6_SCRIPTS = ['load-tests/**/*.js'];

const NODE_TOOLING_SCRIPTS = ['scripts/**/*.mjs'];

const NETWORK_GLOBALS_RESTRICTION = [
  'error',
  {
    name: 'fetch',
    message:
      'domain/ and application/ never reach the network; call a port implemented in infrastructure/.',
  },
];

const OUTER_LAYERS_OF_DOMAIN = '(^|/)(application|infrastructure|presentation)(/|$)';
const OUTER_LAYERS_OF_APPLICATION = '(^|/)(infrastructure|presentation)(/|$)';

export default defineConfig(
  globalIgnores(['**/dist/', '**/coverage/']),
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            '*.mjs',
            '*.mts',
            'apps/*/vitest.config.mts',
            'libs/*/vitest.config.mts',
          ],
          defaultProject: 'tsconfig.base.json',
        },
      },
    },
    rules: {
      'no-console': 'error',
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message:
            'Only the entry point reads process.env; inject the validated config class instead.',
        },
      ],
      '@typescript-eslint/no-extraneous-class': [
        'error',
        { allowWithDecorator: true, allowConstructorOnly: true },
      ],
    },
  },
  {
    files: K6_SCRIPTS,
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { __ENV: 'readonly' },
    },
  },
  {
    files: NODE_TOOLING_SCRIPTS,
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { process: 'readonly' },
    },
  },
  {
    files: CONFIGURATION_ENTRY_POINTS,
    rules: {
      'no-restricted-properties': 'off',
    },
  },
  {
    files: ['**/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: FRAMEWORK_AND_DRIVER_PACKAGES,
              message: 'domain/ is pure TypeScript: no framework or driver imports.',
            },
            {
              regex: OUTER_LAYERS_OF_DOMAIN,
              message: 'domain/ must not depend on outer layers.',
            },
          ],
        },
      ],
      'no-restricted-globals': NETWORK_GLOBALS_RESTRICTION,
    },
  },
  {
    files: ['**/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: FRAMEWORK_AND_DRIVER_PACKAGES,
              message: 'application/ is framework-free: Nest wires it from the *.module.ts.',
            },
            {
              regex: OUTER_LAYERS_OF_APPLICATION,
              message: 'application/ depends only on domain/ ports, never on adapters.',
            },
          ],
        },
      ],
      'no-restricted-globals': NETWORK_GLOBALS_RESTRICTION,
    },
  },
  prettier,
);
