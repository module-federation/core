import { defineConfig } from 'cypress';

export default defineConfig({
  defaultBrowser: 'chrome',
  e2e: {
    specPattern: 'cypress/e2e/**/*.cy.{js,jsx,ts,tsx}',
    supportFile: 'cypress/support/e2e.ts',
    fixturesFolder: 'cypress/fixtures',
  },
  defaultCommandTimeout: 10000,
  retries: {
    runMode: 3,
    openMode: 2,
  },
});
