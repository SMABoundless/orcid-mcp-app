import { render } from "preact";
import type { ExpertsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { ExpertsList } from "./shared/components/ExpertsList";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<ExpertsOutput> toolName="orcid_find_experts">
    {(data, ctx) => <ExpertsList data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
