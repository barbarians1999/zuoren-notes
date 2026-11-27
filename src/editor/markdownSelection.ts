import { Direction, EditorView, RectangleMarker, layer } from '@codemirror/view';

// Keep CodeMirror's cursors, multiple ranges and document selection, but paint
// only selected text. The default code-editor layer fills whole wrapped lines
// and includes the centered content's padding, which is misleading in prose.
export const markdownTextSelection = [
  layer({
    above: false,
    class: 'cm-proseSelectionLayer',
    update: update => update.docChanged || update.selectionSet || update.viewportChanged,
    markers(view) {
      const scroll = view.scrollDOM.getBoundingClientRect();
      const left = (view.textDirection === Direction.LTR ? scroll.left : scroll.right - view.scrollDOM.clientWidth * view.scaleX) - view.scrollDOM.scrollLeft * view.scaleX;
      const top = scroll.top - view.scrollDOM.scrollTop * view.scaleY;
      const markers: RectangleMarker[] = [];
      const doc = view.dom.ownerDocument;
      for (const selection of view.state.selection.ranges) {
        if (selection.empty) continue;
        for (const visible of view.visibleRanges) {
          const from = Math.max(selection.from, visible.from), to = Math.min(selection.to, visible.to);
          if (from >= to) continue;
          const start = view.domAtPos(from), end = view.domAtPos(to);
          const range = doc.createRange();
          range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
          if (start.node === end.node && start.node.nodeType === Node.TEXT_NODE) {
            const parent = start.node.parentElement;
            if (!parent?.closest('[contenteditable="false"], .cm-widgetBuffer')) {
              for (const rect of range.getClientRects()) {
                if (rect.width > 0 && rect.height > 0) markers.push(new RectangleMarker('cm-proseSelectionBackground', rect.left - left, rect.top - top, rect.width, rect.height));
              }
            }
            continue;
          }
          const ancestor = range.commonAncestorContainer;
          const walker = doc.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
          const textRange = doc.createRange();
          let node: Node | null = null;
          if (start.node.nodeType === Node.TEXT_NODE && (ancestor === start.node || ancestor.contains(start.node))) {
            walker.currentNode = start.node;
            node = start.node;
          } else {
            if (start.node.nodeType === Node.ELEMENT_NODE && start.offset < start.node.childNodes.length) {
              const candidate = start.node.childNodes[start.offset];
              if (candidate && ancestor.contains(candidate)) walker.currentNode = candidate;
            }
            node = ancestor.nodeType === Node.TEXT_NODE ? ancestor : (walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode());
          }
          while (node) {
            if (range.comparePoint(node, 0) > 0) break;
            if (range.intersectsNode(node)) {
              const parent = node.parentElement;
              if (!parent || parent.classList.contains('cm-line') || !parent.closest('[contenteditable="false"], .cm-widgetBuffer')) {
                textRange.selectNodeContents(node);
                if (textRange.compareBoundaryPoints(Range.START_TO_START, range) < 0) textRange.setStart(range.startContainer, range.startOffset);
                if (textRange.compareBoundaryPoints(Range.END_TO_END, range) > 0) textRange.setEnd(range.endContainer, range.endOffset);
                for (const rect of textRange.getClientRects()) {
                  if (rect.width > 0 && rect.height > 0) markers.push(new RectangleMarker('cm-proseSelectionBackground', rect.left - left, rect.top - top, rect.width, rect.height));
                }
              }
            }
            node = walker.nextNode();
          }
        }
      }
      return markers;
    },
  }),
  EditorView.theme({
    '.cm-selectionLayer': { display: 'none' },
    '.cm-proseSelectionBackground': { backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)' },
  }),
];
