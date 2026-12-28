import { getH1, getH2 } from '../support/app.po';

describe('3013-webpack-host/preload', () => {
  beforeEach(() => cy.visit('/preload'));

  describe('Welcome message', () => {
    it('should display welcome message', () => {
      getH2().contains('MF runtime can preload assets with');
    });
  });

  describe('Preloaded assets', () => {
    // Load times on a shared machine vary too much to compare. Check which
    // assets the browser requested before the user asked for either component.
    const requestedFrom = (win: Window, port: number) =>
      win.performance
        .getEntriesByType('resource')
        .map(({ name }) => new URL(name))
        .filter((url) => url.port === String(port))
        .map((url) => url.pathname);

    it('preloads the manifest provider component before it is loaded', () => {
      cy.get('#loadManifestProvider').should('be.visible');
      cy.window().should((win) => {
        expect(requestedFrom(win, 3011)).to.include(
          '/__federation_expose_Component.js',
        );
        // Nothing preloads the js entry provider, so only its entry is loaded.
        expect(requestedFrom(win, 3012)).to.deep.equal(['/remoteEntry.js']);
      });
      cy.get('#3011-rspack-manifest-provider').should('not.exist');

      cy.get('#loadManifestProvider').click();
      cy.get('#3011-rspack-manifest-provider', { timeout: 60000 }).should(
        'exist',
      );
      cy.get('#manifest-load-error').should('not.exist');

      cy.get('#loadJSEntryProvider').should('be.visible').click();
      cy.get('#3012-rspack-js-entry-provider', { timeout: 60000 }).should(
        'exist',
      );
    });
  });
});
