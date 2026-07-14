import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-04";
const DEFAULT_ORDER_COUNT = 24;
const DEFAULT_BATCH_SIZE = 4;
const DEFAULT_BATCH_DELAY_MS = 65_000;
const APP_METAFIELD_NAMESPACE = "$app:loyalty";
const SEED_TAG = "dotdev-loyalty-seed";
const REQUIRED_ACCESS_SCOPES = ["write_orders"];
const SHOPIFY_APP_CONFIG_PATH = join(process.cwd(), "shopify.app.toml");
let cachedClientId;

const rewardTiers = [
  { name: "Bronze", min: 35, max: 85 },
  { name: "Silver", min: 80, max: 160 },
  { name: "Gold", min: 150, max: 280 },
  { name: "Diamond", min: 275, max: 560 },
];

const campaigns = [
  "Summer Rewards",
  "VIP Weekend",
  "Winback Offer",
  "DotDev 2026",
];

const products = [
  "Muffin gift box",
  "Coffee subscription",
  "Bakery bundle",
  "Limited edition tin",
  "Breakfast catering kit",
  "Chef's sampler",
];

const metafieldDefinitions = [
  {
    description: "Reward tier assigned by the loyalty app.",
    key: "reward_tier",
    name: "Reward tier",
    namespace: APP_METAFIELD_NAMESPACE,
  },
  {
    description: "Campaign name assigned by the loyalty app.",
    key: "campaign_name",
    name: "Campaign name",
    namespace: APP_METAFIELD_NAMESPACE,
  },
];

function parseArgs(argv) {
  const args = {
    batchDelayMs: DEFAULT_BATCH_DELAY_MS,
    batchSize: DEFAULT_BATCH_SIZE,
    orders: DEFAULT_ORDER_COUNT,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--") {
      continue;
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--orders" && next) {
      args.orders = Number.parseInt(next, 10);
      index += 1;
    } else if (arg.startsWith("--orders=")) {
      args.orders = Number.parseInt(arg.split("=")[1], 10);
    } else if (arg === "--batch-size" && next) {
      args.batchSize = Number.parseInt(next, 10);
      index += 1;
    } else if (arg.startsWith("--batch-size=")) {
      args.batchSize = Number.parseInt(arg.split("=")[1], 10);
    } else if (arg === "--batch-delay-ms" && next) {
      args.batchDelayMs = Number.parseInt(next, 10);
      index += 1;
    } else if (arg.startsWith("--batch-delay-ms=")) {
      args.batchDelayMs = Number.parseInt(arg.split("=")[1], 10);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(args.orders) || args.orders <= 0) {
    throw new Error("--orders must be a positive integer");
  }

  if (!Number.isInteger(args.batchSize) || args.batchSize <= 0) {
    throw new Error("--batch-size must be a positive integer");
  }

  if (!Number.isInteger(args.batchDelayMs) || args.batchDelayMs < 0) {
    throw new Error("--batch-delay-ms must be a non-negative integer");
  }

  return args;
}

function normalizeShop(shop) {
  if (!shop) return undefined;

  const normalizedShop = shop
    .replace(/^https?:\/\//, "")
    .replace(/^admin\.shopify\.com\/store\//, "")
    .replace(/\/.*$/, "")
    .trim();

  if (!normalizedShop) return undefined;
  if (normalizedShop.includes(".")) return normalizedShop;

  return `${normalizedShop}.myshopify.com`;
}

function printHelp() {
  console.log(`Seed loyalty sample orders.

Usage:
  pnpm seed -- --orders 24

Environment:
  SHOPIFY_API_VERSION   Optional Admin API version. Default: ${API_VERSION}

Options:
  --orders <count>     Number of orders to create. Default: ${DEFAULT_ORDER_COUNT}
  --batch-size <count> Orders per bulk mutation batch. Default: ${DEFAULT_BATCH_SIZE}
  --batch-delay-ms <ms> Delay between batches. Default: ${DEFAULT_BATCH_DELAY_MS}

This script uses Shopify CLI's app execute and app bulk execute commands, so run
it from a linked Shopify app project after authenticating with Shopify CLI. By
default, it uses the dev store from Shopify CLI's app project state.
`);
}

function getAppClientId() {
  if (cachedClientId !== undefined) return cachedClientId;

  cachedClientId =
    readTomlString(join(process.cwd(), "shopify.app.toml"), "client_id") ||
    getClientIdFromShopifyProject() ||
    "";

  return cachedClientId;
}

function readTomlString(filePath, key) {
  if (!existsSync(filePath)) return undefined;

  const match = readFileSync(filePath, "utf8").match(
    new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"),
  );

  return match?.[1]?.trim() || undefined;
}

function assertRequiredAccessScopes() {
  if (!existsSync(SHOPIFY_APP_CONFIG_PATH)) {
    throw new Error(
      `Missing Shopify app configuration: ${SHOPIFY_APP_CONFIG_PATH}`,
    );
  }

  const configuredScopes = new Set(
    (readTomlString(SHOPIFY_APP_CONFIG_PATH, "scopes") ?? "")
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
  const missingScopes = REQUIRED_ACCESS_SCOPES.filter(
    (scope) => !configuredScopes.has(scope),
  );

  if (missingScopes.length > 0) {
    throw new Error(
      [
        "Shopify app configuration is missing required access scopes.",
        `Missing: ${missingScopes.join(", ")}`,
        "",
        "Add the missing scopes to [access_scopes] in shopify.app.toml, for example:",
        'scopes = "read_orders,read_reports,write_orders"',
        "",
        "Then run `pnpm dev` once so Shopify applies the updated configuration",
        "before running `pnpm seed` again.",
      ].join("\n"),
    );
  }
}

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function randomMoney(min, max) {
  const value = min + Math.random() * (max - min);
  return Number(value.toFixed(2));
}

function randomProcessedAt() {
  const now = new Date();
  const startOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const latestDay = Math.max(1, now.getUTCDate());
  const dayOffset = Math.floor(Math.random() * latestDay);
  const hour = 9 + Math.floor(Math.random() * 10);
  const minute = Math.floor(Math.random() * 60);

  const processedAt = new Date(startOfMonth);
  processedAt.setUTCDate(startOfMonth.getUTCDate() + dayOffset);
  processedAt.setUTCHours(hour, minute, 0, 0);

  if (processedAt > now) return now.toISOString();
  return processedAt.toISOString();
}

function buildOrder(index, currencyCode) {
  const tier = rewardTiers[index % rewardTiers.length];
  const campaign =
    campaigns[(index + Math.floor(index / 2)) % campaigns.length];
  const product = randomItem(products);
  const amount = randomMoney(tier.min, tier.max);
  const batch = Date.now();

  return {
    currency: currencyCode,
    email: `dotdev-loyalty-${batch}-${index + 1}@example.com`,
    processedAt: randomProcessedAt(),
    test: false,
    tags: [SEED_TAG],
    note: `DotDev loyalty seed order: ${tier.name} / ${campaign}`,
    lineItems: [
      {
        title: `${product} - ${tier.name}`,
        priceSet: {
          shopMoney: {
            amount,
            currencyCode,
          },
        },
        quantity: 1,
      },
    ],
    metafields: [
      {
        namespace: APP_METAFIELD_NAMESPACE,
        key: "reward_tier",
        type: "single_line_text_field",
        value: tier.name,
      },
      {
        namespace: APP_METAFIELD_NAMESPACE,
        key: "campaign_name",
        type: "single_line_text_field",
        value: campaign,
      },
    ],
    transactions: [
      {
        kind: "SALE",
        status: "SUCCESS",
        amountSet: {
          shopMoney: {
            amount,
            currencyCode,
          },
        },
      },
    ],
  };
}

function createTempDir() {
  return mkdtempSync(join(tmpdir(), "dotdev-loyalty-seed-"));
}

async function runShopifyCli(args) {
  const env = {
    ...process.env,
    SHOPIFY_FLAG_NO_COLOR: "1",
  };
  const clientId = getAppClientId();

  delete env.SHOP;
  delete env.SHOPIFY_FLAG_STORE;
  delete env.SHOPIFY_SHOP;
  delete env.SHOPIFY_STORE;
  delete env.STORE;

  if (clientId) {
    env.SHOPIFY_FLAG_CLIENT_ID = clientId;
  }

  try {
    return await execFileAsync("shopify", args, {
      env,
      maxBuffer: 1024 * 1024 * 20,
    });
  } catch (error) {
    const details = [
      error.stdout?.trim(),
      error.stderr?.trim(),
      error.message,
    ].filter(Boolean);

    throw new Error(`Shopify CLI command failed:\n${details.join("\n")}`);
  }
}

function readShopifyCliOutput(outputFile, result, operation) {
  if (existsSync(outputFile)) {
    return readFileSync(outputFile, "utf8");
  }

  const cliOutput = [result.stdout?.trim(), result.stderr?.trim()]
    .filter(Boolean)
    .join("\n");
  const accessScopeHint =
    /Access denied for (metafieldDefinitionCreate|metafieldDefinitionUpdate|orderCreate)/i.test(
      cliOutput,
    )
      ? [
          "This operation requires `write_orders`.",
          "Check [access_scopes] in shopify.app.toml and ensure the updated",
          "configuration has been applied to the development store.",
        ].join("\n")
      : undefined;

  throw new Error(
    [
      `${operation} failed without creating an output file.`,
      cliOutput,
      accessScopeHint,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
}

async function getShopFromShopifyCli() {
  const projectShop = getShopFromShopifyProject();
  if (projectShop) return projectShop;

  let appInfo;
  try {
    const { stdout } = await runShopifyCli(["app", "info", "--json"]);
    appInfo = JSON.parse(stdout);
  } catch {
    return undefined;
  }

  return normalizeShop(appInfo._hiddenConfig?.dev_store_url);
}

function getShopFromShopifyProject() {
  const stores = new Set(
    readShopifyProjectEntries()
      .map(([, configuration]) => configuration)
      .map((configuration) => normalizeShop(configuration.dev_store_url))
      .filter(Boolean),
  );

  if (stores.size === 1) {
    return stores.values().next().value;
  }

  return undefined;
}

function getClientIdFromShopifyProject() {
  const entries = readShopifyProjectEntries().filter(([, configuration]) =>
    normalizeShop(configuration.dev_store_url),
  );

  if (entries.length === 0) return undefined;
  if (entries.length === 1) return entries[0][0];

  const stores = new Set(
    entries.map(([, configuration]) =>
      normalizeShop(configuration.dev_store_url),
    ),
  );

  if (stores.size === 1) {
    return entries[entries.length - 1][0];
  }

  return undefined;
}

function readShopifyProjectEntries() {
  const projectPath = join(process.cwd(), ".shopify", "project.json");
  if (!existsSync(projectPath)) return [];

  return Object.entries(JSON.parse(readFileSync(projectPath, "utf8")));
}

async function shopifyExecute(shop, query, variables = undefined) {
  if (!shop) {
    throw new Error(
      "Missing development store. Run `shopify app dev` once so Shopify CLI records the linked store for this app project.",
    );
  }

  const tempDir = createTempDir();
  const queryFile = join(tempDir, "operation.graphql");
  const outputFile = join(tempDir, "output.json");
  const args = [
    "app",
    "execute",
    "--store",
    shop,
    "--version",
    API_VERSION,
    "--query-file",
    queryFile,
    "--output-file",
    outputFile,
  ];

  writeFileSync(queryFile, query);

  if (variables) {
    const variablesFile = join(tempDir, "variables.json");
    writeFileSync(variablesFile, JSON.stringify(variables));
    args.push("--variable-file", variablesFile);
  }

  try {
    const result = await runShopifyCli(args);
    const parsedOutput = JSON.parse(
      readShopifyCliOutput(outputFile, result, "Shopify CLI GraphQL operation"),
    );
    const data = parsedOutput.data ?? parsedOutput;

    if (parsedOutput.errors?.length) {
      throw new Error(`GraphQL errors: ${JSON.stringify(parsedOutput.errors)}`);
    }

    return data;
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}

async function getShopCurrencyCode(shop) {
  const data = await shopifyExecute(
    shop,
    `#graphql
      query ShopCurrency {
        shop {
          currencyCode
        }
      }
    `,
  );

  return data.shop.currencyCode;
}

function buildCreateOrderMutation() {
  return `#graphql
    mutation CreateLoyaltySeedOrder($order: OrderCreateOrderInput!) {
      orderCreate(order: $order) {
        userErrors {
          field
          message
        }
        order {
          id
          name
          metafield(namespace: "$app:loyalty", key: "reward_tier") {
            value
          }
        }
      }
    }
  `;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isOrderCreateRateLimit(userErrors) {
  return userErrors.some((error) => /too many attempts/i.test(error.message));
}

async function createOrderBatch(shop, batch) {
  const tempDir = createTempDir();
  const queryFile = join(tempDir, "create-loyalty-seed-order.graphql");
  const variablesFile = join(tempDir, "orders.jsonl");
  const outputFile = join(tempDir, "created-orders.jsonl");

  writeFileSync(queryFile, buildCreateOrderMutation());
  writeFileSync(
    variablesFile,
    `${batch.map((item) => JSON.stringify({ order: item.order })).join("\n")}\n`,
  );

  try {
    const result = await runShopifyCli([
      "app",
      "bulk",
      "execute",
      "--store",
      shop,
      "--version",
      API_VERSION,
      "--query-file",
      queryFile,
      "--variable-file",
      variablesFile,
      "--watch",
      "--output-file",
      outputFile,
    ]);

    const lines = readShopifyCliOutput(
      outputFile,
      result,
      "Shopify CLI bulk GraphQL operation",
    )
      .split(/\r?\n/)
      .filter(Boolean);
    const outcomes = new Map();

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const result = JSON.parse(line);
      const lineNumber = Number.isInteger(result.__lineNumber)
        ? result.__lineNumber
        : index;
      const item = batch[lineNumber];
      const orderCreate = result.data?.orderCreate;

      if (!item) {
        throw new Error(
          `Bulk orderCreate returned an unexpected line number ${lineNumber}: ${line}`,
        );
      }

      if (result.errors?.length) {
        throw new Error(
          `Bulk orderCreate GraphQL errors on line ${lineNumber + 1}: ${JSON.stringify(result.errors)}`,
        );
      }

      if (!orderCreate) {
        throw new Error(
          `Bulk orderCreate did not return order data on line ${lineNumber + 1}: ${line}`,
        );
      }

      if (orderCreate.userErrors.length > 0) {
        if (isOrderCreateRateLimit(orderCreate.userErrors)) {
          outcomes.set(lineNumber, {
            item,
            status: "rate_limited",
            userErrors: orderCreate.userErrors,
          });
          continue;
        }

        outcomes.set(lineNumber, {
          item,
          status: "error",
          userErrors: orderCreate.userErrors,
        });
        continue;
      }

      outcomes.set(lineNumber, {
        order: orderCreate.order,
        item,
        status: "created",
      });
    }

    const sawRateLimit = Array.from(outcomes.values()).some(
      (outcome) => outcome.status === "rate_limited",
    );

    return batch.map((item, index) => {
      const outcome = outcomes.get(index);
      if (!outcome) {
        if (sawRateLimit) {
          return {
            item,
            status: "rate_limited",
            userErrors: [{ message: "No result returned after rate limit." }],
          };
        }

        throw new Error(
          `Bulk orderCreate did not return a result for line ${index + 1}.`,
        );
      }

      return outcome;
    });
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}

async function createOrders(shop, orders, summaries, options) {
  let pending = orders.map((order, index) => ({
    index,
    order,
    summary: summaries[index],
  }));
  const created = [];

  while (pending.length > 0) {
    const batch = pending.slice(0, options.batchSize);
    pending = pending.slice(options.batchSize);

    const outcomes = await createOrderBatch(shop, batch);
    const retry = [];

    for (const outcome of outcomes) {
      if (outcome.status === "created") {
        created.push({
          index: outcome.item.index,
          order: outcome.order,
          summary: outcome.item.summary,
        });
        continue;
      }

      if (outcome.status === "rate_limited") {
        retry.push(outcome.item);
        continue;
      }

      throw new Error(
        `Bulk orderCreate user errors on line ${outcome.item.index + 1}: ${JSON.stringify(outcome.userErrors)}`,
      );
    }

    if (retry.length > 0) {
      const retryDelayMs = options.batchDelayMs || DEFAULT_BATCH_DELAY_MS;
      pending = [...retry, ...pending];
      console.log(
        `Development store order limit reached; waiting ${Math.ceil(retryDelayMs / 1000)} seconds before retrying ${retry.length} order(s)...`,
      );
      await sleep(retryDelayMs);
      continue;
    }

    if (pending.length > 0 && options.batchDelayMs > 0) {
      console.log(
        `Waiting ${Math.ceil(options.batchDelayMs / 1000)} seconds before the next order batch...`,
      );
      await sleep(options.batchDelayMs);
    }
  }

  return created.sort((left, right) => left.index - right.index);
}

async function findMetafieldDefinition(shop, definition) {
  const data = await shopifyExecute(
    shop,
    `#graphql
      query MetafieldDefinition(
        $ownerType: MetafieldOwnerType!,
        $namespace: String!,
        $key: String!
      ) {
        metafieldDefinitions(
          ownerType: $ownerType,
          namespace: $namespace,
          key: $key,
          first: 1
        ) {
          nodes {
            id
            name
            namespace
            key
            type {
              name
            }
            capabilities {
              analyticsQueryable {
                eligible
                enabled
              }
            }
          }
        }
      }
    `,
    {
      key: definition.key,
      namespace: definition.namespace,
      ownerType: "ORDER",
    },
  );

  return data.metafieldDefinitions.nodes[0];
}

function buildMetafieldDefinitionInput(definition) {
  return {
    capabilities: {
      analyticsQueryable: {
        enabled: true,
      },
    },
    description: definition.description,
    key: definition.key,
    name: definition.name,
    namespace: definition.namespace,
    ownerType: "ORDER",
    pin: true,
    type: "single_line_text_field",
  };
}

async function createMetafieldDefinition(shop, definition) {
  const data = await shopifyExecute(
    shop,
    `#graphql
      mutation CreateMetafieldDefinition(
        $definition: MetafieldDefinitionInput!
      ) {
        metafieldDefinitionCreate(definition: $definition) {
          createdDefinition {
            id
            name
            namespace
            key
            capabilities {
              analyticsQueryable {
                enabled
              }
            }
          }
          userErrors {
            field
            message
            code
          }
        }
      }
    `,
    { definition: buildMetafieldDefinitionInput(definition) },
  );

  const userErrors = data.metafieldDefinitionCreate.userErrors;
  if (userErrors.length > 0) {
    throw new Error(
      `metafieldDefinitionCreate user errors: ${JSON.stringify(userErrors)}`,
    );
  }

  return data.metafieldDefinitionCreate.createdDefinition;
}

async function updateMetafieldDefinition(shop, definition) {
  const data = await shopifyExecute(
    shop,
    `#graphql
      mutation UpdateMetafieldDefinition(
        $definition: MetafieldDefinitionUpdateInput!
      ) {
        metafieldDefinitionUpdate(definition: $definition) {
          updatedDefinition {
            id
            name
            namespace
            key
            capabilities {
              analyticsQueryable {
                enabled
              }
            }
          }
          userErrors {
            field
            message
            code
          }
        }
      }
    `,
    {
      definition: {
        capabilities: {
          analyticsQueryable: {
            enabled: true,
          },
        },
        key: definition.key,
        namespace: definition.namespace,
        ownerType: "ORDER",
        pin: true,
      },
    },
  );

  const userErrors = data.metafieldDefinitionUpdate.userErrors;
  if (userErrors.length > 0) {
    throw new Error(
      `metafieldDefinitionUpdate user errors: ${JSON.stringify(userErrors)}`,
    );
  }

  return data.metafieldDefinitionUpdate.updatedDefinition;
}

async function ensureMetafieldDefinitions(shop) {
  console.log("Preparing analytics-queryable order metafields...");
  const readyDefinitions = [];

  for (const definition of metafieldDefinitions) {
    const existingDefinition = await findMetafieldDefinition(shop, definition);

    if (!existingDefinition) {
      const createdDefinition = await createMetafieldDefinition(
        shop,
        definition,
      );

      readyDefinitions.push(createdDefinition);
      console.log(
        `- Created ${createdDefinition.namespace}.${createdDefinition.key}`,
      );
      continue;
    }

    if (existingDefinition.type.name !== "single_line_text_field") {
      throw new Error(
        [
          `${definition.namespace}.${definition.key} already exists with type`,
          existingDefinition.type.name,
          "but this workshop expects single_line_text_field.",
        ].join(" "),
      );
    }

    if (!existingDefinition.capabilities.analyticsQueryable.eligible) {
      throw new Error(
        `${definition.namespace}.${definition.key} is not eligible for analytics queries.`,
      );
    }

    if (!existingDefinition.capabilities.analyticsQueryable.enabled) {
      const updatedDefinition = await updateMetafieldDefinition(
        shop,
        definition,
      );

      readyDefinitions.push(updatedDefinition);
      console.log(
        `- Enabled analytics queries for ${updatedDefinition.namespace}.${updatedDefinition.key}`,
      );
      continue;
    }

    readyDefinitions.push(existingDefinition);
    console.log(
      `- Ready ${existingDefinition.namespace}.${existingDefinition.key}`,
    );
  }

  return readyDefinitions;
}

function groupBy(items, getKey) {
  return items.reduce((groups, item) => {
    const key = getKey(item);
    groups[key] ||= [];
    groups[key].push(item);
    return groups;
  }, {});
}

function summarizeOrder(order) {
  const tier = order.metafields.find(
    (metafield) => metafield.key === "reward_tier",
  );
  const campaign = order.metafields.find(
    (metafield) => metafield.key === "campaign_name",
  );
  const amount = order.transactions[0].amountSet.shopMoney.amount;

  return {
    amount,
    campaign: campaign.value,
    tier: tier.value,
  };
}

function buildAnalyticsExplorationUrl(namespace) {
  const campaignPath = `order.metafields."${namespace}".campaign_name`;
  const rewardTierPath = `order.metafields."${namespace}".reward_tier`;
  const query = `FROM sales
  SHOW orders
  GROUP BY ${campaignPath}, ${rewardTierPath} WITH TOTALS
  SINCE startOfDay(-30d) UNTIL today
VISUALIZE orders TYPE stacked_bar`;

  const params = new URLSearchParams({ ql: query });
  return `https://admin.shopify.com/analytics/reports/explore?${params}`;
}

function buildAdminGraphqlVerificationQuery() {
  return `query SeedOrders {
  orders(first: 5, reverse: true, query: "tag:${SEED_TAG}") {
    nodes {
      name
      rewardTier: metafield(namespace: "$app:loyalty", key: "reward_tier") {
        value
      }
      campaignName: metafield(namespace: "$app:loyalty", key: "campaign_name") {
        value
      }
    }
  }
}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  assertRequiredAccessScopes();

  const shop = await getShopFromShopifyCli();

  if (!shop) {
    throw new Error(
      "Missing development store. Run `shopify app dev` once so Shopify CLI records the linked store for this app project.",
    );
  }

  console.log(`Using Shopify CLI for ${shop}`);
  const currencyCode = await getShopCurrencyCode(shop);
  console.log(`Using shop currency ${currencyCode}`);
  const readyMetafieldDefinitions = await ensureMetafieldDefinitions(shop);
  const orderInputs = Array.from({ length: args.orders }, (_, index) =>
    buildOrder(index, currencyCode),
  );
  const summaries = orderInputs.map(summarizeOrder);

  console.log(
    `Creating ${args.orders} loyalty sample orders with Shopify CLI bulk execute in batches of ${args.batchSize}...`,
  );
  console.log(
    "Development stores limit order creation, so this can take a few minutes.",
  );
  const createdOrders = await createOrders(shop, orderInputs, summaries, {
    batchDelayMs: args.batchDelayMs,
    batchSize: args.batchSize,
  });

  for (let index = 0; index < createdOrders.length; index += 1) {
    const { order, summary } = createdOrders[index];
    console.log(
      `${index + 1}/${args.orders} ${order.name} ${summary.tier} / ${summary.campaign} / $${summary.amount}`,
    );
  }

  const byTier = groupBy(summaries, (summary) => summary.tier);
  const byCampaign = groupBy(summaries, (summary) => summary.campaign);

  console.log("\nCreated reward tiers:");
  for (const [tier, orders] of Object.entries(byTier)) {
    console.log(`- ${tier}: ${orders.length}`);
  }

  console.log("\nCreated campaigns:");
  for (const [campaign, orders] of Object.entries(byCampaign)) {
    console.log(`- ${campaign}: ${orders.length}`);
  }

  console.log("\nDone. Open an order tagged dotdev-loyalty-seed and verify:");
  console.log('- metafield(namespace: "$app:loyalty", key: "reward_tier")');
  console.log('- metafield(namespace: "$app:loyalty", key: "campaign_name")');

  console.log("\nAdmin GraphQL verification query:");
  console.log(buildAdminGraphqlVerificationQuery());

  console.log("\nShopifyQL field paths:");
  for (const definition of readyMetafieldDefinitions) {
    console.log(
      `- order.metafields."${definition.namespace}".${definition.key}`,
    );
  }

  const loyaltyNamespace = readyMetafieldDefinitions[0]?.namespace;
  if (loyaltyNamespace) {
    console.log("\nAnalytics Exploration:");
    console.log(buildAnalyticsExplorationUrl(loyaltyNamespace));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
