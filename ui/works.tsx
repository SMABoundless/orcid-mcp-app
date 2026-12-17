import { render } from "preact";
import type { WorksOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { WorksPanel } from "./shared/components/WorksPanel";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<WorksOutput> toolName="orcid_read_works">
    {(data, ctx) => <WorksPanel data={data} ctx={ctx} onNavigate={ctx.navigate} busy={ctx.busy} />}
  </AppShell>,
  document.getElementById("app")!
);
