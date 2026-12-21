/** The colour groups of the family style. Works take the app's accent. */
export type Category = "works" | "authors" | "institutions" | "sources" | "topics" | "funders";

const CATEGORY_OF_TOOL: Record<string, { category: Category; label: string }> = {
  orcid_search: { category: "authors", label: "Researchers" },
  orcid_find_experts: { category: "authors", label: "Experts" },
  orcid_snowball: { category: "authors", label: "Snowball" },
  orcid_read_record: { category: "authors", label: "Researcher" },
  orcid_read_works: { category: "works", label: "Works" },
  orcid_read_funding: { category: "funders", label: "Funding" },
  orcid_export_ris: { category: "works", label: "Export" },
  orcid_export_bibtex: { category: "works", label: "Export" },
  orcid_check_conflicts: { category: "authors", label: "Conflicts" },
  orcid_export_csv: { category: "authors", label: "Export" },
  orcid_find_reviewers: { category: "authors", label: "Reviewers" },
  orcid_build_panel: { category: "authors", label: "Panel" },
  orcid_collect_works: { category: "works", label: "Works" },
};

/** The kind of thing a tool's view shows, and its colour group. */
export function categoryOf(toolName: string, _data?: unknown): { category: Category; label: string } {
  return CATEGORY_OF_TOOL[toolName] ?? { category: "works", label: "Works" };
}

/**
 * Where the data comes from, at the top of an open view. The kind of record
 * shown is on the fold strip above it. It deliberately carries no logo or
 * symbol, and no ORCID iD icon, so the app is not mistaken for ORCID's own.
 */
export function BrandNote() {
  return (
    <p class="brand-note">
      Unofficial app · data from{" "}
      <a href="https://orcid.org" target="_blank" rel="noopener noreferrer">ORCID</a>
    </p>
  );
}
