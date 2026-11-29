import { findOpenShadowRoots } from './roots';

type ShadowSelection = ShadowRoot & { getSelection?: () => Selection | null };
type ComposedSelection = Selection & {
  getComposedRanges?: (options: { shadowRoots: ShadowRoot[] }) => AbstractRange[];
};

/**
 * getRangeAt puede devolver un rango re-apuntado al host (incluso vacío)
 * aunque toString contenga la selección visible de un shadow root. Pedir los
 * extremos reales; nunca buscar el texto en la copia light DOM del componente.
 */
export function selectedRange(selection: Selection | null = getSelection()): Range | null {
  if (!selection || !selection.toString().trim()) return null;

  const materialize = (source: AbstractRange): Range | null => {
    // Un Range DOM no puede representar extremos en árboles distintos.
    if (source.collapsed || source.startContainer.getRootNode() !== source.endContainer.getRootNode()) return null;
    const range = document.createRange();
    range.setStart(source.startContainer, source.startOffset);
    range.setEnd(source.endContainer, source.endOffset);
    return range;
  };

  const roots = findOpenShadowRoots();
  const composed = selection as ComposedSelection;
  if (roots.length && composed.getComposedRanges) {
    try {
      const ranges = composed.getComposedRanges({ shadowRoots: roots });
      if (ranges.length) return materialize(ranges[0]!);
    } catch {
      // Implementaciones con la firma antigua pueden rechazar las opciones.
    }
  }

  // Chromium anterior a getComposedRanges expone la selección por raíz.
  for (const root of roots) {
    const scoped = (root as ShadowSelection).getSelection?.();
    if (!scoped?.rangeCount) continue;
    const source = scoped.getRangeAt(0);
    if (source.startContainer.getRootNode() !== root || source.endContainer.getRootNode() !== root) continue;
    const range = materialize(source);
    if (range) return range;
  }

  if (!selection.rangeCount) return null;
  const range = materialize(selection.getRangeAt(0));
  if (!range) return null;
  // Sin API shadow, un rango sobre el host podría traducir su copia oculta.
  if (roots.some(root => range.intersectsNode(root.host))) return null;
  // Selection y Range pueden stringificar distinto whitespace/DOM oculto.
  // En rangos nativos sin hosts shadow, conservar la geometría del navegador.
  return range;
}
