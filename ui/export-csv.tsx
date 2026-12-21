import { render } from "preact";
import type { CsvOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { CsvView } from "./shared/components/CsvView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<CsvOutput> toolName="orcid_export_csv">{(data, ctx) => <CsvView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
