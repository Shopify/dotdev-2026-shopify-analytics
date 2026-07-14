import { startTransition, StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { HydratedRouter } from "react-router/dom";

const SHOPIFY_FONT_STYLESHEET =
  "https://cdn.shopify.com/static/fonts/inter/v4/styles.css";

// Polaris and Analytics UI insert duplicate Shopify font links when they load.
// Remove those duplicates before React hydrates the document.
document
  .querySelectorAll(
    `head link[rel="stylesheet"][href="${SHOPIFY_FONT_STYLESHEET}"][crossorigin]`,
  )
  .forEach((link) => link.remove());

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <HydratedRouter />
    </StrictMode>,
  );
});
