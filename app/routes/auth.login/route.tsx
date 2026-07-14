import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";

import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return { errors };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return {
    errors,
  };
};

export default function Auth() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const { errors } = actionData || loaderData;

  return (
    <main>
      <h1>Log in</h1>
      <Form method="post">
        <label>
          Shop domain
          <input
            aria-describedby={errors.shop ? "shop-error" : undefined}
            aria-invalid={Boolean(errors.shop)}
            autoComplete="on"
            name="shop"
            placeholder="example.myshopify.com"
            type="text"
          />
        </label>
        {errors.shop ? (
          <p id="shop-error" role="alert">
            {errors.shop}
          </p>
        ) : null}
        <button type="submit">Log in</button>
      </Form>
    </main>
  );
}
