import { useLayoutEffect, type RefObject } from 'react';

/** Navegadores antigos medem uma cópia fora do fluxo para não deslocar o campo focado. */
export function useTextareaSize(ref: RefObject<HTMLTextAreaElement | null>, value: string, active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    const field = ref.current;
    if (!field || CSS.supports('field-sizing', 'content')) return;

    let width = 0;
    const fit = () => {
      width = field.getBoundingClientRect().width;
      const copy = field.cloneNode(false) as HTMLTextAreaElement;
      copy.removeAttribute('id');
      copy.setAttribute('aria-hidden', 'true');
      copy.tabIndex = -1;
      copy.value = value;
      Object.assign(copy.style, {
        position: 'fixed', top: '0', left: '0', visibility: 'hidden', pointerEvents: 'none',
        boxSizing: 'border-box', width: `${width}px`, height: '0', minHeight: '0', maxHeight: 'none', overflow: 'hidden',
      });
      field.after(copy);
      const style = getComputedStyle(copy);
      const height = copy.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      copy.remove();
      field.style.height = `${height}px`;
    };
    fit();
    const observer = new ResizeObserver(() => {
      if (field.getBoundingClientRect().width !== width) fit();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [ref, value, active]);
}
