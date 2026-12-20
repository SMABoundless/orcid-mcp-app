import type { ExpertsOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { PeopleResults } from "./PeopleList";

const LABEL: Record<ExpertsOutput["search_in"][number], string> = {
  titles: "work titles",
  keywords: "keywords",
  biography: "biographies",
  funding: "grant titles",
};

const quoted = (terms: string[]): string => terms.map((t) => `“${t}”`).join(" or ");

/** Researchers a topic search found, with the filters that narrowed them. */
export function ExpertsList({ data, ctx }: { data: ExpertsOutput; ctx: ShellContext }) {
  const searched = data.search_in.map((f) => LABEL[f]);
  const searchedText = searched.length > 1 ? `${searched.slice(0, -1).join(", ")} and ${searched.at(-1)}` : searched[0];
  const recent = data.sort === "recently_updated";
  return (
    <PeopleResults
      page={data.page}
      capped={data.capped}
      people={data.people}
      solrQuery={data.solr_query}
      ctx={ctx}
      subtitle={
        <>
          Topic: {quoted([data.topic, ...data.synonyms])}
          {data.also_require.length > 0 && <>, with {data.also_require.map((t) => `“${t}”`).join(" and ")}</>}
          {" "}· in {searchedText}
        </>
      }
      notice={
        <>
          {data.filters.length > 0 && <p class="results-subtitle">Only people {data.filters.join(" · ")}</p>}
          {data.notes.map((n) => <div key={n} class="notice" role="note">{n}</div>)}
          {data.people.length > 0 && (
            <p class="results-subtitle">
              {recent ? "Most recently updated first" : "In ORCID's relevance order"}, not ranked by how much each person has published on the topic. Open someone's works to judge.
            </p>
          )}
        </>
      }
    />
  );
}
