import { render } from "preact";
import type { FundingListOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { FundingList } from "./shared/components/FundingList";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<FundingListOutput> toolName="orcid_read_funding">
    {(data, ctx) => <FundingList data={data} />}
  </AppShell>,
  document.getElementById("app")!
);
