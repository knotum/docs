import type { Root } from "mdast";
import { headingAnchors, titleHeading } from "./markdown.ts";

/**
 * Prepares an imported product page for rendering.
 *
 * It gives every heading the anchor id that validation computed for it, so
 * links that were checked against those ids work on the site. Then it
 * removes the opening H1, because the page layout renders the title.
 *
 * Run it before the heading plugin of the site, which keeps an id that is
 * already set.
 */
export function remarkProductPage() {
  return (tree: Root): void => {
    for (const { node, id } of headingAnchors(tree)) {
      node.data = {
        ...node.data,
        hProperties: { ...node.data?.hProperties, id },
      };
    }

    const title = titleHeading(tree);
    if (title) tree.children.splice(tree.children.indexOf(title), 1);
  };
}
