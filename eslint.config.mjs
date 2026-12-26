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
          allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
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
