import { render } from "preact";
import type { SearchOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { PeopleList } from "./shared/components/PeopleList";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<SearchOutput> toolName="orcid_search">
    {(data, ctx) => <PeopleList data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
