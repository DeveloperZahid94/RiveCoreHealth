import nx from '@nx/eslint-plugin';
import baseConfig from '../../eslint.config.mjs';

const areas = ['staff', 'portal', 'platform'];
const selector = (type, style) => ['error', { type, prefix: 'rc', style }];

export default [
  ...nx.configs['flat/angular'],
  ...nx.configs['flat/angular-template'],
  ...baseConfig,
  {
    files: ['**/*.ts'],
    rules: {
      '@angular-eslint/directive-selector': selector('attribute', 'camelCase'),
      '@angular-eslint/component-selector': selector('element', 'kebab-case'),
    },
  },
  // Rule U-11: the three areas never import from each other. Shared code lives in libs/.
  ...areas.map((area) => ({
    files: [`src/app/${area}/**/*.ts`, `apps/web/src/app/${area}/**/*.ts`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: areas.filter((a) => a !== area).flatMap((a) => [`**/${a}`, `**/${a}/**`]),
              message: 'Areas must not import from each other (rule U-11). Move shared code to libs/web.',
            },
          ],
        },
      ],
    },
  })),
];
