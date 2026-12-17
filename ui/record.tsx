import { render } from "preact";
import type { RecordOutput } from "../server/output-types";
import { AppShell } from "./shared/components/AppShell";
import { Profile } from "./shared/components/Profile";
import "./shared/styles/base.css";
import "./shared/styles/components.css";

render(
  <AppShell<RecordOutput> toolName="orcid_read_record">
    {(data, ctx) => <Profile data={data} ctx={ctx} />}
  </AppShell>,
  document.getElementById("app")!
);
