import { describe, it, expect, afterEach } from 'vitest';
import { PortfolioApp } from '../src/core/PortfolioApp.js';

// The app on a page whose browser answers the request for a 3D context in a given way.
function open(getContext) {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  canvas.getContext = getContext;
  container.appendChild(canvas);
  document.body.appendChild(container);
  const app = new PortfolioApp({ container, canvas });
  return { app, container, notice: () => container.querySelector('dialog.webgl-notice') };
}

describe('A browser that cannot draw 3D', () => {
  let page;
  afterEach(() => {
    page.app.destroy();
    document.body.innerHTML = '';
  });

  it('says why the screen would be blank and still offers GitHub, the CV and email', () => {
    page = open(() => null); // WebGL turned off
    expect(page.notice().open).toBe(true);
    expect(page.notice().textContent).toContain('WebGL');
    const links = [...page.notice().querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://github.com/ZGr3Y',
      './resume_PaoloMariaScarlata.pdf',
      'mailto:contact.zgr3y@gmail.com'
    ]);
  });

  it('says so too when a context is given but the renderer cannot start', () => {
    page = open(() => ({})); // a context that answers nothing
    expect(page.notice().open).toBe(true);
  });

  it('cannot be dismissed onto the blank page, and leaves with the app', () => {
    page = open(() => null);
    const cancel = new Event('cancel', { cancelable: true }); // Escape on a modal dialog
    page.notice().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);

    page.app.destroy();
    expect(page.notice()).toBeNull();
  });
});
