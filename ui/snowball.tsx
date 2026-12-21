import { render } from "preact";
import type { SnowballOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { SnowballList } from "./shared/components/SnowballList";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<SnowballOutput> toolName="orcid_snowball">
    {(data, ctx) => <SnowballList data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
