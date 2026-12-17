import { render } from "preact";
import type { ExportOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { ExportView } from "./shared/components/ExportView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<ExportOutput> toolName="orcid_export_bibtex">{(data, ctx) => <ExportView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
