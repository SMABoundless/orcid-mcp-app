import { render } from "preact";
import type { ConflictsOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { ConflictsView } from "./shared/components/ConflictsView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<ConflictsOutput> toolName="orcid_check_conflicts">{(data, ctx) => <ConflictsView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
