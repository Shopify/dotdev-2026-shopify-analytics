import type { LoaderFunctionArgs } from "react-router";
import { Form, redirect } from "react-router";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return null;
};

export default function Index() {
  return (
    <main>
      <h1>Power Your App&apos;s Analytics with Shopify&apos;s Stack</h1>
      <p>Enter your development store to open the embedded workshop app.</p>
      <Form method="post" action="/auth/login">
        <label>
          Shop domain
          <input
            autoComplete="on"
            name="shop"
            placeholder="example.myshopify.com"
            type="text"
          />
        </label>
        <button type="submit">Log in</button>
      </Form>
    </main>
  );
}
