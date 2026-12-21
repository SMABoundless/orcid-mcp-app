import { render } from "preact";
import type { ReviewersOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { ReviewersView } from "./shared/components/ReviewersView";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<ReviewersOutput> toolName="orcid_find_reviewers">{(data, ctx) => <ReviewersView data={data} ctx={ctx} />}</AppShell>,
  document.getElementById("app")!
);
