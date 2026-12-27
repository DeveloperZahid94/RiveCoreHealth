import nx from '@nx/eslint-plugin';

const only = (sourceTag, ...tags) => ({ sourceTag, onlyDependOnLibsWithTags: tags });

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  { ignores: ['**/dist', '**/*.timestamp*'] },
  {
    files: ['**/*.ts', '**/*.js'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          // The second one removes test data; API and browser tests share it. The third is the restore tool, under test.
          allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$', '^.*/tools/db/test-data\\.mjs$', '^.*/tools/platform/restore-clinic\\.mjs$'],
          depConstraints: [
            // Framework-free code shared by the API and the web app.
            only('scope:shared', 'scope:shared'),
            // Angular code never reaches the API, and the API never reaches the web app.
            only('scope:web', 'scope:web', 'scope:shared'),
            only('scope:api', 'scope:api', 'scope:shared'),
          ],
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
];
