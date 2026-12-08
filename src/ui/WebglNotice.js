/**
 * WebglNotice — shown when the browser gives the page no 3D scene, where the journey would
 * otherwise be a blank screen with no way forward. It is a modal dialog, so the browser keeps
 * focus off everything behind it.
 */
export class WebglNotice {
  /**
   * @param {Object} [options]
   * @param {Array<{title: string, url: string, isDownload?: boolean}>} [options.channels]
   *   The contact links, so the visitor is not left empty-handed
   */
  constructor({ channels = [] } = {}) {
    this.channels = channels;
    this.element = null;
  }

  mount(container) {
    const links = this.channels.map((channel) => {
      let attributes = '';
      if (channel.isDownload) attributes = 'download';
      else if (!channel.url.startsWith('mailto:')) attributes = 'target="_blank" rel="noopener noreferrer"';
      return `<a href="${channel.url}" ${attributes}>${channel.title}</a>`;
    }).join('');

    const dialog = document.createElement('dialog');
    dialog.className = 'webgl-notice';
    dialog.setAttribute('aria-labelledby', 'webgl-notice-title');
    dialog.innerHTML = `
      <p class="webgl-notice-kicker">DON'T PANIC</p>
      <h2 id="webgl-notice-title" tabindex="-1" autofocus>This browser cannot draw 3D</h2>
      <p class="webgl-notice-text">This site is a 3D journey and needs WebGL, which is turned off or unavailable here. Open it in another browser, such as Chrome, or enable WebGL.</p>
      <nav class="webgl-notice-links" aria-label="Contacts">${links}</nav>
    `;
    // Escape must not dismiss it: there is only a blank page behind
    dialog.addEventListener('cancel', (event) => event.preventDefault());
    container.appendChild(dialog);

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    this.element = dialog;
  }

  dispose() {
    this.element?.remove();
    this.element = null;
  }
}
