import { render } from "preact";
import type { PanelOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { PanelView } from "./shared/components/PanelView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<PanelOutput> toolName="orcid_build_panel">{(data, ctx) => <PanelView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
