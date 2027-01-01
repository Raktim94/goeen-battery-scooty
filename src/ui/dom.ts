export function esc(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Update `root` to match `html` while keeping existing elements alive, so CSS
 * transitions, focus and scroll position survive the 1 Hz data refresh.
 */
export function morph(root: HTMLElement, html: string): void {
  const next = document.createElement('div');
  next.innerHTML = html;
  syncChildren(root, next);
}

function syncChildren(a: Node, b: Node): void {
  const an = Array.from(a.childNodes);
  const bn = Array.from(b.childNodes);
  const n = Math.max(an.length, bn.length);
  for (let i = 0; i < n; i++) {
    const x = an[i];
    const y = bn[i];
    if (!y) {
      x.remove();
    } else if (!x) {
      a.appendChild(y.cloneNode(true));
    } else if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) {
      a.replaceChild(y.cloneNode(true), x);
    } else if (x.nodeType === Node.TEXT_NODE) {
      if (x.textContent !== y.textContent) x.textContent = y.textContent;
    } else if (x.nodeType === Node.ELEMENT_NODE) {
      syncElement(x as Element, y as Element);
    }
  }
}

function syncElement(x: Element, y: Element): void {
  for (const attr of Array.from(x.attributes)) if (!y.hasAttribute(attr.name)) x.removeAttribute(attr.name);
  for (const attr of Array.from(y.attributes)) {
    if (x.getAttribute(attr.name) !== attr.value) x.setAttribute(attr.name, attr.value);
  }
  if (x instanceof HTMLInputElement && y instanceof HTMLInputElement) {
    if (document.activeElement !== x) {
      x.checked = y.checked;
      x.value = y.value;
    }
    return;
  }
  if (x instanceof HTMLSelectElement && y instanceof HTMLSelectElement) {
    if (document.activeElement !== x) x.value = y.value;
    return;
  }
  syncChildren(x, y);
}
