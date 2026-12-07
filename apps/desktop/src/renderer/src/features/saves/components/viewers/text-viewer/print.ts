/**
 * Prints a Note as it reads, without the app around it: the document is
 * copied into a hidden frame with the page's styles and theme, then printed
 * from there.
 */
export function printNote(documentElement: HTMLElement, title: string): void {
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = `Print ${title}`;
  document.body.append(frame);
  const target = frame.contentDocument;
  const win = frame.contentWindow;
  if (!target || !win) {
    frame.remove();
    return;
  }
  for (const attribute of document.documentElement.attributes) {
    target.documentElement.setAttribute(attribute.name, attribute.value);
  }
  target.title = title;
  for (const node of document.querySelectorAll(
    'style, link[rel="stylesheet"]',
  )) {
    target.head.append(node.cloneNode(true));
  }
  const style = target.createElement("style");
  style.textContent =
    "@page { margin: 18mm; } body { margin: 0; background: none; } [data-print-hidden] { display: none !important; }";
  target.head.append(style);
  const copy = documentElement.cloneNode(true);
  target.body.append(copy);
  const print = () => {
    win.focus();
    win.print();
    window.setTimeout(() => frame.remove(), 1000);
  };
  /** Linked stylesheets load before the page is laid out for print. */
  const pending = [
    ...target.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ].map(
    (link) =>
      new Promise<void>((resolve) => {
        link.addEventListener("load", () => resolve(), { once: true });
        link.addEventListener("error", () => resolve(), { once: true });
      }),
  );
  void Promise.all(pending).then(print);
}
