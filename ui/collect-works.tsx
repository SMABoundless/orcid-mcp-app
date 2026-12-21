import { render } from "preact";
import type { CollectedWorksOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { CollectedWorksView } from "./shared/components/CollectedWorksView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<CollectedWorksOutput> toolName="orcid_collect_works">{(data, ctx) => <CollectedWorksView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
