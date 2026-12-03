/**
 * Keeps React from crashing when the browser translates the page.
 *
 * Chrome's built-in translate (on by default on Android for visitors whose
 * phone language differs from the page) replaces text nodes with its own
 * `<font>` elements. When React later removes or moves one of those text
 * nodes, e.g. when the booking time dropdown opens, the node is no longer
 * where React left it, the DOM throws "Failed to execute 'removeChild' on
 * 'Node'", and the whole page falls into the error screen.
 *
 * This guard makes those two calls tolerate a node the translator has
 * already moved instead of throwing. It is the long-standing workaround
 * from facebook/react#11538 and has to run before React hydrates, so it is
 * inlined in the root layout's <head>. Translation keeps working.
 */
export const TRANSLATE_DOM_GUARD_SCRIPT = `(function () {
  if (typeof Node !== "function" || !Node.prototype || Node.prototype.__duckTranslateGuard) return;
  Node.prototype.__duckTranslateGuard = true;
  var removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function (child) {
    if (child.parentNode !== this) {
      if (child.parentNode) return removeChild.call(child.parentNode, child);
      return child;
    }
    return removeChild.apply(this, arguments);
  };
  var insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function (newNode, referenceNode) {
    if (referenceNode && referenceNode.parentNode !== this) {
      return this.appendChild(newNode);
    }
    return insertBefore.apply(this, arguments);
  };
})();`
