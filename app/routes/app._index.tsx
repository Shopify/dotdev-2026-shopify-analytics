import { useLoaderData } from "react-router";

import styles from "../styles/app-index.module.css";

export default function Index() {
  const { analyticsAvailable } = useLoaderData<typeof clientLoader>();

  return (
    <s-page heading="Loyalty campaigns">
      <CampaignsTable />
    </s-page>
  );
}

function CampaignsTable() {
  return (
    <s-section heading="Campaigns">
      <s-table>
        <s-table-header-row>
          <s-table-header listSlot="primary">Campaign</s-table-header>
          <s-table-header listSlot="secondary">Active dates</s-table-header>
          <s-table-header listSlot="labeled">Eligible tiers</s-table-header>
          <s-table-header listSlot="labeled">Status</s-table-header>
          <s-table-header listSlot="labeled" format="numeric">
            Redemptions
          </s-table-header>
        </s-table-header-row>
        <s-table-body>
          {campaigns.map((campaign) => (
            <s-table-row key={campaign.name}>
              <s-table-cell>{campaign.name}</s-table-cell>
              <s-table-cell>{campaign.activeDates}</s-table-cell>
              <s-table-cell>{campaign.eligibleTiers}</s-table-cell>
              <s-table-cell>{campaign.status}</s-table-cell>
              <s-table-cell>{campaign.redemptions}</s-table-cell>
            </s-table-row>
          ))}
        </s-table-body>
      </s-table>
    </s-section>
  );
}

const campaigns = [
  {
    name: "Summer Rewards",
    activeDates: "Jun 1 - Jun 30",
    eligibleTiers: "Bronze, Silver",
    status: "Active",
    redemptions: "1,248",
  },
  {
    name: "VIP Weekend",
    activeDates: "Jun 14 - Jun 16",
    eligibleTiers: "Gold, Diamond",
    status: "Complete",
    redemptions: "426",
  },
  {
    name: "Winback Offer",
    activeDates: "Jun 10 - Jun 24",
    eligibleTiers: "Silver, Gold",
    status: "Active",
    redemptions: "739",
  },
  {
    name: "DotDev 2026",
    activeDates: "Jun 21 - Jul 21",
    eligibleTiers: "Gold, Diamond",
    status: "Scheduled",
    redemptions: "0",
  },
];

export const clientLoader = async () => {
  const available = await window.shopify.shopifyQL.available();
  return { analyticsAvailable: available };
};

export function HydrateFallback() {
  return null;
}
